import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService } from '../../infra/db';
import { CacheService } from '../../infra/cache';
import { SequenceService } from '../../infra/sequence';
import { ProductRulesService } from '../../infra/product-rules';
import { currentUser, currentStoreId, requirePerm } from '../../common/context';
import { BizException, Code } from '../../common/result';
import { readRoundingRule } from '../../common/rounding';
import { allowNegativeForStore } from '../../common/store-policy';
import { memberPriceCap } from '../../common/member-pricing';
import { applyStorePrices } from '../../common/store-price';
import { stockCostOf, readStockCostMode, StockCostMode } from '../../common/stock-cost';
import { InventoryCoreService } from '../supply/inventory-core.service';
import { PRODUCT_STATUS_META } from '../product-status/product-status.service';
import { FinService } from '../fin/fin.service';
import { entriesOfPayment, periodOf } from '../fin/fin-rules';

const HUNDRED = new Decimal(100);

/**
 * 离线订单同步：Win 端断网时的本地单据上报。
 *
 * 关键点：上报成功的离线单必须与在线单走同一套「落库 + 扣库存 + 写出库流水」逻辑，
 * 否则会出现「有销售流水、库存不扣减」的历史问题。
 *
 * 2026-12-27（1.33.0）补四个断点：
 *   1. 原始交易时间：以前一律写 new Date()，昨天断网的单今天补传就被记成今天，
 *      日报/月结/交班归班全错。现在优先用客户端上报的 bizTime / createdAt / paidAt。
 *   2. 账务流水：以前落单不走 FinService，账务中心天然少这笔，只能手工 rebuild。
 *      现在落单后按同一套 entriesOfPayment 记账（唯一键幂等，重投不会翻倍）。
 *   3. 失败可见：新增队列列表接口 + 后台「离线单队列」页面，失败原因、次数一眼看到。
 *   4. 强制同步：商品停售、库存不足、积分已被花掉这类硬失败，人工确认后可降级入账。
 */
@Injectable()
export class SyncService {
  constructor(
    private db: DbService,
    private cache: CacheService,
    private seq: SequenceService,
    private rules: ProductRulesService,
    private invCore: InventoryCoreService,
    private fin: FinService,
  ) {}

  async pushOfflineOrders(orders: any[]) {
    const storeId = currentStoreId();
    let accepted = 0, duplicated = 0, failed = 0;
    const details: any[] = [];

    for (const order of orders) {
      try {
        if (!order?.externalNo) throw new BizException(Code.PARAM_ERROR, '离线单号不能为空');
        const exist = await this.db.one<any>(
          'SELECT id FROM sync_offline_order WHERE store_id=? AND external_no=? LIMIT 1', [storeId, order.externalNo],
        );
        if (exist) {
          duplicated++;
          details.push({ externalNo: order.externalNo, status: 'duplicated' });
          continue;
        }
        await this.db.insert('sync_offline_order', {
          store_id: storeId,
          external_no: order.externalNo,
          payload: JSON.stringify(order),
          sync_status: 0,
          created_at: new Date(),
        });
        accepted++;
        details.push({ externalNo: order.externalNo, status: 'accepted' });
      } catch {
        failed++;
        details.push({ externalNo: order.externalNo, status: 'failed' });
      }
    }
    return { accepted, duplicated, failed, details };
  }

  /**
   * 处理离线队列：把待同步的离线单落成正式销售单，并扣减库存。
   * 单号幂等（external_no 唯一），重复处理不会重复扣库存。
   */
  async processQueue(limit = 50, opts: { force?: boolean } = {}) {
    const storeId = currentStoreId();
    const rows = await this.db.query<any[]>(
      opts.force
        ? 'SELECT * FROM sync_offline_order WHERE store_id=? AND sync_status IN (0,3) ORDER BY id LIMIT ?'
        : 'SELECT * FROM sync_offline_order WHERE store_id=? AND sync_status=0 ORDER BY id LIMIT ?',
      [storeId, limit],
    );
    let succeeded = 0, failed = 0;
    const details: any[] = [];
    for (const row of rows) {
      try {
        const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
        await this.materializeOrder(storeId, payload, row.external_no, opts);
        await this.db.update('sync_offline_order', row.id, {
          sync_status: 1, synced_at: new Date(), fail_reason: null,
        });
        succeeded++;
        details.push({ externalNo: row.external_no, status: 'synced' });
      } catch (e: any) {
        await this.db.update('sync_offline_order', row.id, {
          sync_status: 3, fail_reason: String(e?.message ?? e).slice(0, 300), retry_count: Number(row.retry_count || 0) + 1,
        });
        failed++;
        details.push({ externalNo: row.external_no, status: 'failed', reason: String(e?.message ?? e) });
      }
    }
    return { total: rows.length, succeeded, failed, details };
  }

  /**
   * 队列列表（后台「离线单队列」页面用）：按状态/关键词分页，带失败原因与重试次数。
   * 以前只有「按单号查一条」和「按状态计数」，门店根本看不到自己有几单没同步成功。
   */
  async listQueue(q: any = {}) {
    requirePerm('pos:sync', '离线单队列');
    const storeId = currentStoreId();
    const page = Math.max(1, Number(q.page) || 1);
    const size = Math.min(Math.max(Number(q.size) || 20, 5), 200);
    const where = ['o.store_id=?'];
    const args: any[] = [storeId];
    const st = q.status === '' || q.status == null ? null : Number(q.status);
    if (st != null && Number.isFinite(st)) { where.push('o.sync_status=?'); args.push(st); }
    const kw = String(q.keyword || '').trim();
    if (kw) { where.push('o.external_no LIKE ?'); args.push(`%${kw}%`); }
    if (q.start) { where.push('o.created_at >= ?'); args.push(`${q.start} 00:00:00`); }
    if (q.end) { where.push('o.created_at <= ?'); args.push(`${q.end} 23:59:59`); }
    const w = where.join(' AND ');
    const total = await this.db.one<any>(`SELECT COUNT(*) c FROM sync_offline_order o WHERE ${w}`, args);
    const rows = await this.db.query<any[]>(
      `SELECT o.id, o.external_no externalNo, o.sync_status syncStatus, o.fail_reason failReason,
              o.retry_count retryCount, o.synced_at syncedAt,
              DATE_FORMAT(o.created_at,'%Y-%m-%d %H:%i:%s') createdAt,
              o.payload
         FROM sync_offline_order o WHERE ${w}
        ORDER BY o.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, args,
    );
    const stat = await this.db.query<any[]>(
      'SELECT sync_status syncStatus, COUNT(*) c FROM sync_offline_order WHERE store_id=? GROUP BY sync_status', [storeId],
    );
    // 明细摘要只回必要字段，payload 原文不下发（体积大且含顾客信息）
    const list = rows.map((r) => {
      let brief: any = {};
      try {
        const p = typeof r.payload === 'string' ? JSON.parse(r.payload) : (r.payload || {});
        brief = {
          itemCount: Array.isArray(p.items) ? p.items.length : 0,
          payable: Number(p.payableAmount ?? p.paidAmount ?? 0),
          channel: p.channel || '',
          memberId: p.memberId ?? null,
          bizTime: p.bizTime || p.createdAt || p.paidAt || null,
        };
      } catch { brief = {}; }
      return {
        id: Number(r.id), externalNo: r.externalNo, syncStatus: Number(r.syncStatus),
        failReason: r.failReason || '', retryCount: Number(r.retryCount || 0),
        syncedAt: r.syncedAt, createdAt: r.createdAt, ...brief,
      };
    });
    const map: any = { 0: 0, 1: 0, 2: 0, 3: 0 };
    for (const s of stat) map[Number(s.syncStatus)] = Number(s.c || 0);
    return { total: Number(total?.c || 0), page, size, list, stat: map };
  }

  /** 强制同步：对硬失败（停售/库存不足/积分不足/数量不合规）的离线单做降级入账，人工确认后使用 */
  async forceSync(externalNos: string[]) {
    requirePerm('pos:sync', '离线单强制同步');
    const storeId = currentStoreId();
    const list = (externalNos || []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 100);
    if (!list.length) throw new BizException(Code.PARAM_ERROR, '请选择要强制同步的离线单');
    // 只放开失败单，已同步的不重复处理（幂等靠 external_no 唯一键兜底）
    await this.db.execute(
      `UPDATE sync_offline_order SET sync_status=0
        WHERE store_id=? AND sync_status=3 AND external_no IN (${list.map(() => '?').join(',')})`,
      [storeId, ...list],
    );
    return this.processQueue(list.length, { force: true });
  }

  /**
   * 重投失败的离线单（sync_status=3）：把状态归零清掉失败原因，再跑一次队列。
   * 2026-12-22 修复：以前失败单没有任何重试入口，业务数据（营业额/库存）永久少一笔。
   */
  async retryFailed(externalNos?: string[]) {
    const storeId = currentStoreId();
    requirePerm('pos:sell', '离线单重投');
    let sql = 'UPDATE sync_offline_order SET sync_status=0, fail_reason=NULL WHERE store_id=? AND sync_status=3';
    const params: any[] = [storeId];
    const list = (externalNos || []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 200);
    if (list.length) {
      sql += ` AND external_no IN (${list.map(() => '?').join(',')})`;
      params.push(...list);
    }
    const r: any = await this.db.execute(sql, params);
    const reset = Number(r?.affectedRows ?? 0);
    const done = await this.processQueue(Math.max(reset, 50));
    return { reset, ...done };
  }

  /**
   * 离线单落库：写销售单 + 明细 + 支付流水 + 扣库存 + 出库流水，落完再补记账务流水。
   *
   * @param opts.force 强制同步（人工降级）：商品停售、数量不合规、库存不足、积分不足
   *                   这几类硬失败放行，并在单据备注里标记「强制同步」，便于事后追责。
   */
  private async materializeOrder(storeId: number, payload: any, externalNo: string, opts: { force?: boolean } = {}) {
    const items = Array.isArray(payload?.items) ? payload.items : [];
    if (!items.length) throw new BizException(Code.CART_EMPTY, '离线单明细为空');
    const force = !!opts.force;
    // 断网期间门店价被调过时，收银台手里还是档案旧价：这些行按顾客实付的旧价记账，
    // 商品名收在这里，最后写进单据备注，方便事后对账（1.54.4）
    const legacyPriceNotes: string[] = [];
    /** 本次涉及门店的成本口径，第一次用到时读一次（1.54.4） */
    let costMode: StockCostMode | undefined;
    // 原始交易时间：断网期间的单要按当时的时点归日报/月结/交班，不能用补传时间
    const bizTime = this.pickBizTime(payload);

    const lockKey = `pos:offline:${externalNo}`;
    if (!this.cache.tryLock(lockKey, 10000)) {
      throw new BizException(Code.IDEMPOTENT_CONFLICT, '该离线单正在处理中');
    }
    try {
      // 落单结果（支付单号/金额）要带到事务外记账务流水
      let payInfo: { payId: number; payNo: string; orderNo: string; payable: string; memberId: number | null } | null = null;
      await this.db.transaction(async (tx) => {
        // 幂等：已落成正式订单则直接返回
        const exist = await tx.one<any>(
          'SELECT id FROM sales_order WHERE store_id=? AND external_no=? LIMIT 1', [storeId, externalNo],
        );
        if (exist) return;

        const user = currentUser();
        requirePerm('pos:sell', '离线单同步');
        // P0：离线单同样是「收银动作」，改价 / 打折 / 抹零 / 积分抵扣 / 低于成本
        //     都要按角色权限与限价复核 —— 否则断网期间改的价，一同步就绕过了全部管控。
        const limits = user.limits;
        const memberId = payload?.memberId ? Number(payload.memberId) : null;
        let original = new Decimal(0);
        let totalQty = 0;
        const lines: any[] = [];
        for (const it of items) {
          const p = await tx.one<any>(
            'SELECT * FROM product WHERE id=? AND is_deleted=0 AND (store_id=0 OR store_id=?)',
            [it.productId, storeId],
          );
          if (!p) throw new BizException(Code.PRODUCT_NOT_FOUND, `商品不存在：${it.productId}`);
          // 套门店价之前先留一份档案价：断网期间收银台缓存的可能就是它（1.54.4）
          const archiveSale = p.sale_price;
          const archiveMember = p.member_price;
          // 1.54.3：离线单基准价必须同样套门店价（调价单按门店生效后档案价不动），
          // 否则客户端上报门店新价会被判成「离线单改价」，没改价权限的收银员整单卡在队列里。
          await applyStorePrices(tx as any, storeId, [p]);
          // 停售/淘汰商品不允许通过离线单卖出（和在线开单同一口径）。
          // 强制同步时放行：顾客货已经拿走了，拦着只会让营业额永久缺这笔，事后靠备注追责。
          const pMeta = PRODUCT_STATUS_META[Number(p.status ?? 0)];
          if (!pMeta?.canSell && !force) {
            const label = pMeta?.label ?? (Number(p.status) === 0 ? '未设置状态' : '未知状态');
            throw new BizException(Code.PRODUCT_OFF_SHELF, `商品「${p.name}」当前为「${label}」，不允许销售`);
          }
          const qty = new Decimal(it.qty ?? 0);
          if (qty.lte(0)) continue;
          // 离线单同样按「允许小数销售」拦：标品不许小数，生鲜/称重最多 3 位（强制同步放行）
          const allowDec = Number(p.allow_decimal_qty) === 1;
          if (!force) {
            if (!allowDec && !qty.isInteger()) {
              throw new BizException(Code.PARAM_ERROR, `商品「${p.name}」按件销售，数量必须为整数`);
            }
            if (allowDec && qty.decimalPlaces() > 3) {
              throw new BizException(Code.PARAM_ERROR, `商品「${p.name}」数量最多 3 位小数`);
            }
          }

          // 会员价只在低于零售价时生效（1.53.2 会员价倒挂），否则按零售价
          const cappedMember = memberId ? memberPriceCap(p.member_price, p.sale_price) : null;
          const basePrice = cappedMember ?? new Decimal(p.sale_price);
          let price = basePrice;
          if (it.unitPrice != null) {
            const given = new Decimal(it.unitPrice);
            if (!given.isFinite() || given.lt(0)) throw new BizException(Code.PARAM_ERROR, `货价不合法：${p.name}`);
            // 按「档案会员价」上报的不算改价（同 pos 口径，1.53.2）
            const isArchiveMember = memberId && p.member_price != null && !cappedMember
              && given.eq(new Decimal(p.member_price));
            // 断网期间门店价被调过：收银台手里还是档案价，顾客也按那个价付的钱。
            // 既不是人工改价，也不能按新价重算（钱会跟实收对不上），按上报的旧价记账并留痕（1.54.4）。
            // 只放「旧价低于现价」这一侧（门店价刚涨上去）；门店价降了还按旧价卖是卖贵了，
            // 必须照常走改价校验，别拿这个豁免当多收钱的口子。
            const isLegacyArchive = !isArchiveMember && given.lt(basePrice)
              && ((archiveSale != null && given.eq(new Decimal(archiveSale)))
                || (archiveMember != null && given.eq(new Decimal(archiveMember))));
            if (!given.eq(basePrice) && !isArchiveMember && !isLegacyArchive) {
              requirePerm('pos:price', '离线单改价');
              if (basePrice.gt(0)) {
                const diffRate = given.minus(basePrice).abs().div(basePrice).mul(HUNDRED);
                if (limits.maxPriceChangeRate <= 0) {
                  throw new BizException(Code.FORBIDDEN, `当前角色不允许改价：${p.name}`);
                }
                if (diffRate.gt(limits.maxPriceChangeRate)) {
                  throw new BizException(Code.FORBIDDEN,
                    `「${p.name}」离线单改价幅度 ${diffRate.toDecimalPlaces(2)}% 超过角色上限 ${limits.maxPriceChangeRate}%`);
                }
              }
              price = given;
            } else if (isLegacyArchive && !given.eq(basePrice)) {
              // 按缓存旧价记账（顾客实付多少记多少），并在备注里留痕
              price = given;
              legacyPriceNotes.push(`${p.name} 按缓存旧价 ${given.toFixed(2)}（门店现价 ${basePrice.toFixed(2)}）`);
            }
          }

          const rate = it.discountRate != null ? new Decimal(it.discountRate) : HUNDRED;
          if (rate.lt(HUNDRED)) {
            requirePerm('pos:discount', '离线单打折');
            if (rate.lte(0)) throw new BizException(Code.PARAM_ERROR, `折扣率必须大于 0：${p.name}`);
            if (limits.maxDiscountRate > 0 && rate.lt(limits.maxDiscountRate)) {
              throw new BizException(Code.FORBIDDEN,
                `「${p.name}」离线单折扣 ${rate.toDecimalPlaces(2)}% 低于角色允许的最低折扣 ${limits.maxDiscountRate}%`);
            }
          }

          // 成本与在线开单、收银端下发同一算法（设置中心「库存成本口径」，1.54.3）
          // 1.54.4：口径一单读一次（补传常常一次几十单，别每行都去读参数）
          if (!costMode) costMode = await readStockCostMode(tx as any, storeId);
          const stockCost = await stockCostOf(tx as any, storeId, Number(p.id), costMode);
          const cost = stockCost ?? new Decimal(p.cost_price ?? 0);
          if (cost.gt(0) && price.lt(cost)) {
            requirePerm('pos:price:below-cost', '离线单低于成本价销售');
            if (!limits.allowBelowCost) throw new BizException(Code.FORBIDDEN, `当前角色不允许低于成本价销售：${p.name}`);
          }

          const subtotal = price.mul(qty).mul(rate).div(HUNDRED).toDecimalPlaces(2);
          original = original.add(subtotal);
          totalQty += qty.toNumber();
          // cost 落库要的是字符串/数字，别把 Decimal 对象塞进去（会变成 '"1.5"' 被 MySQL 拒）
          lines.push({ product: p, qty, price, rate, subtotal, cost: cost.gt(0) ? cost.toFixed(2) : null });
        }
        if (!lines.length) throw new BizException(Code.CART_EMPTY, '离线单明细为空');

        const discount = new Decimal(payload?.discountAmount ?? 0);
        if (!discount.isFinite() || discount.lt(0)) throw new BizException(Code.PARAM_ERROR, '优惠金额不能为负数');
        if (discount.gt(0)) {
          requirePerm('pos:discount', '离线单整单折扣');
          if (original.gt(0)) {
            const afterRate = original.sub(discount).div(original).mul(HUNDRED);
            if (limits.maxDiscountRate > 0 && afterRate.lt(limits.maxDiscountRate)) {
              throw new BizException(Code.FORBIDDEN,
                `离线单整单折扣 ${afterRate.toDecimalPlaces(2)}% 低于角色允许的最低折扣 ${limits.maxDiscountRate}%`);
            }
          }
        }
        const rounding = new Decimal(payload?.roundingAmount ?? 0);
        if (!rounding.isFinite()) throw new BizException(Code.PARAM_ERROR, '抹零金额不合法');
        if (rounding.lt(0)) {
          // 负数 = 四舍五入的「入」（顾客多付几分），只有后台开了四舍五入才认
          const rule = await readRoundingRule(this.db as any, storeId);
          const carryAllowed = rule.enabled && (Number(rule.mode) === 3 || Number(rule.mode) === 4);
          if (!carryAllowed) throw new BizException(Code.PARAM_ERROR, '抹零金额不能为负数');
        }
        if (rounding.gt(0)) requirePerm('pos:rounding', '离线单抹零');

        // 积分抵扣：先验额度，扣减与累加在落单后同一事务里做，避免「用掉积分但账户没减」
        let pointsUsed = Math.max(0, Math.floor(Number(payload?.pointsUsed ?? 0)));
        let pointsAmount = new Decimal(0);
        let pointsRate = new Decimal(0.01);
        if (pointsUsed > 0) {
          requirePerm('pos:points', '离线单积分抵扣');
          if (!memberId) throw new BizException(Code.PARAM_ERROR, '使用积分抵扣需先识别会员');
          pointsRate = await this.configNumber(tx, 'points_deduct_rate', 0.01);
          // 先按会员当前余额核一次：硬失败如果等到落单后才发现，整单就永远同步不了。
          // 强制同步时按可用积分降级抵扣（顾客确实只能抵这么多），并在备注里留痕。
          const cur = await tx.one<any>('SELECT points FROM member WHERE id=? AND is_deleted=0', [memberId]);
          if (!cur) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
          const avail = Math.max(0, Math.floor(Number(cur.points ?? 0)));
          if (avail < pointsUsed) {
            if (!force) throw new BizException(Code.POINTS_NOT_ENOUGH, '会员积分不足，离线单无法同步');
            pointsUsed = avail;
          }
          pointsAmount = new Decimal(pointsUsed).mul(pointsRate).toDecimalPlaces(2);
        }

        const payable = original.sub(discount).sub(rounding).sub(pointsAmount).toDecimalPlaces(2);
        if (payable.lte(0)) throw new BizException(Code.PAY_AMOUNT_ERROR, '应收金额必须大于0');

        const orderId = await tx.insert('sales_order', {
          store_id: storeId,
          order_no: this.seq.ticketNo(storeId),
          external_no: externalNo,
          shift_id: payload?.shiftId ?? null,
          cashier_id: user.userId,
          member_id: memberId,
          order_type: payload?.orderType ?? 1,
          source: payload?.source ?? 'POS-OFFLINE',
          total_qty: totalQty,
          original_amount: original.toString(),
          discount_amount: discount.toString(),
          rounding_amount: rounding.toString(),
          payable_amount: payable.toString(),
          refunded_amount: '0.00',
          points_used: pointsUsed,
          points_amount: pointsAmount.toString(),
          points_rate: pointsRate.toString(),
          status: 2,
          sync_status: 1,
          remark: (() => {
            const base = String(payload?.remark ?? '离线订单同步');
            // 缓存旧价的行挂一句话在备注末尾，财务对账时能看出这笔为什么跟现价不符（1.54.4）
            const tip = legacyPriceNotes.length
              ? `；缓存旧价：${Array.from(new Set(legacyPriceNotes)).slice(0, 3).join('、')}`
              : '';
            const txt = base + tip;
            return force ? `${txt}（强制同步）`.slice(0, 200) : txt.slice(0, 200);
          })(),
          created_at: bizTime,
        });

        for (const l of lines) {
          await tx.insert('sales_order_item', {
            order_id: orderId, store_id: storeId, product_id: l.product.id,
            product_name: l.product.name, barcode: l.product.barcode ?? null,
            qty: l.qty.toString(), unit_price: l.price.toString(), discount_rate: l.rate.toString(),
            subtotal: l.subtotal.toString(), cost_price: l.cost ?? null,
            is_presale: l.product.is_presale ?? 0, refund_qty: '0.000',
          });
        }

        // 支付流水（paid_at 用原始交易时间，否则交班归班会把它算到补传那天）
        const payNo = this.seq.payNo();
        const payId = await tx.insert('sales_payment', {
          store_id: storeId, order_id: orderId, pay_no: payNo,
          channel: payload?.channel ?? 'cash',
          channel_trade_no: payload?.channelTradeNo ?? null,
          amount: payable.toString(), refunded_amount: '0.00', status: 1, paid_at: bizTime,
        });

        // 扣库存 + 出库流水（与在线支付完全同一套口径）
        // 是否允许负库存：门店档案里选了「允许/不允许」就以门店为准，否则回落系统设置。
        // 强制同步一律放开负库存：实物已经出店，库存拦着只会让这笔销售永远不入账。
        const allowNegative = force ? true : await allowNegativeForStore(this.db, storeId, this.rules);
        const itemRows = await tx.query<any[]>('SELECT * FROM sales_order_item WHERE order_id=?', [orderId]);
        const deducted = await this.invCore.deduct(tx, storeId, itemRows, allowNegative);
        const orderNo = (await tx.one<any>('SELECT order_no FROM sales_order WHERE id=?', [orderId]))?.order_no;
        await this.invCore.writeSalesOutbound(tx, storeId, orderNo, deducted);

        await tx.update('sales_order', orderId, {
          status: 2, payment_method: payload?.channel ?? 'cash',
          paid_amount: payable.toString(), change_amount: '0.00',
          refunded_amount: '0.00', paid_at: bizTime,
        });

        // 会员积分：先扣抵扣积分，再按实收累加消费积分（与在线支付同口径，避免「积分用了但没扣」）
        if (memberId) {
          const member = await tx.one<any>(
            'SELECT id, points FROM member WHERE id=? AND is_deleted=0 FOR UPDATE', [memberId],
          );
          if (!member) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
          let points = Number(member.points ?? 0);
          if (pointsUsed > 0) {
            // 前面已按可用积分核过（强制同步会降级成实际可用数），这里只兜底一次
            if (points < pointsUsed) throw new BizException(Code.POINTS_NOT_ENOUGH, '会员积分不足，离线单无法同步');
            points -= pointsUsed;
            await tx.insert('member_account_log', {
              store_id: storeId, member_id: memberId,
              account_type: 2, change_type: 2, amount: null, points: -pointsUsed, times: null,
              balance_after: null, points_after: points, related_no: orderNo,
              remark: '积分抵扣（离线单）', created_at: bizTime,
            });
          }
          const earnRate = await this.configNumber(tx, 'points_earn_rate', 1);
          const earn = payable.mul(earnRate).floor().toNumber();
          if (earn > 0) {
            points += earn;
            await tx.insert('member_account_log', {
              store_id: storeId, member_id: memberId,
              account_type: 2, change_type: 3, amount: null, points: earn, times: null,
              balance_after: null, points_after: points, related_no: orderNo,
              remark: '消费积分（离线单）', created_at: bizTime,
            });
          }
          await tx.execute(
            'UPDATE member SET total_consumption=total_consumption+?, points=? WHERE id=?',
            [payable.toNumber(), points, memberId],
          );
        }
        // 记账务流水要用的信息带到事务外（落单成功才算收入）
        payInfo = {
          payId: Number(payId), payNo, orderNo,
          payable: payable.toString(),
          memberId,
        };
      });
      // 事务外补记账务流水：唯一键（biz_type+biz_no+line_no）幂等，重投不会翻倍；
      // 期间已月结或写库异常的，FinService 会落到 fin_post_fail，账务中心能看见并补记。
      if (payInfo) {
        const info: { payId: number; payNo: string; orderNo: string; payable: string; memberId: number | null } = payInfo;
        await this.fin.post(entriesOfPayment({
          id: info.payId,
          payNo: info.payNo,
          orderNo: info.orderNo,
          storeId,
          memberId: info.memberId,
          channel: String(payload?.channel ?? 'cash'),
          amount: info.payable,
          paidAt: bizTime,
        })).catch(() => null);
      }
    } finally {
      this.cache.unlock(lockKey);
    }
  }

  /**
   * 取离线单的原始交易时间。
   *
   * 客户端按 bizTime（成交时刻）上报；老客户端只带 createdAt / paidAt，也认。
   * 全都没有才退回当前时间——退回时会把时间当「补传时间」，报表口径就偏了，
   * 所以这里对「未来时间」和「超过 30 天前」做保护，避免脏值把期间搅乱。
   */
  private pickBizTime(payload: any): Date {
    const raw = payload?.bizTime ?? payload?.createdAt ?? payload?.paidAt ?? payload?.paid_at;
    if (!raw) return new Date();
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return new Date();
    const now = Date.now();
    const min = now - 30 * 24 * 3600 * 1000;
    if (d.getTime() > now + 5 * 60 * 1000) return new Date();   // 未来时间不认（时钟漂移容差 5 分钟）
    if (d.getTime() < min) return new Date(min);                 // 太老的单夹到 30 天内，别写进史前期间
    return d;
  }

  /** 读取全局数值配置（sys_config.store_id=0） */
  private async configNumber(db: any, key: string, fallback: number): Promise<Decimal> {
    const row: any = await db.one(
      'SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=? LIMIT 1', [key],
    );
    const v = Number(row?.config_value);
    return new Decimal(Number.isFinite(v) ? v : fallback);
  }

  async status(externalNo?: string) {
    const storeId = currentStoreId();
    if (externalNo) {
      return this.db.query<any[]>(
        `SELECT external_no, sync_status, fail_reason, synced_at, created_at FROM sync_offline_order
         WHERE external_no=? AND store_id=?`, [externalNo, storeId],
      );
    }
    return this.db.query<any[]>(
      'SELECT sync_status, COUNT(*) c FROM sync_offline_order WHERE store_id=? GROUP BY sync_status', [storeId],
    );
  }
}
