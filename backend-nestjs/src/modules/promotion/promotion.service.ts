import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService } from '../../infra/db';
import { assertStoreAccess, currentStoreId, currentUser, requirePerm } from '../../common/context';
import { BizException, Code } from '../../common/result';
import { loadMemberPricePolicy, memberPriceOf, memberPriceCap, policyAppliesToStore } from '../../common/member-pricing';
import { applyStorePrices } from '../../common/store-price';
import { PROMOTION_MODES, findScheme, MODE_NAME } from './promotion.defs';
import { PromotionPricingService } from './promotion-pricing.service';
import { ymdParsed } from '../../common/datetime';

/** 促销单可写字段（前端传什么就落什么，白名单过滤） */
const HEAD_FIELDS = [
  'mode', 'scheme', 'scope', 'store_id', 'cust_group', 'remark',
  'start_date', 'end_date', 'day_type', 'weekdays', 'monthdays',
  'time_start', 'time_end', 'member_stack', 'member_day_limit', 'member_month_limit',
  'join_subsidy', 'join_coupon',
  'threshold_amount', 'threshold_qty', 'discount_rate', 'reduce_amount',
  'gift_desc', 'gift_qty', 'coupon_desc', 'exchange_price', 'exchange_desc', 'multiple',
] as const;

// 1.37.0：促销起止日期统一走 common/datetime 的 ymdParsed（Date / 字符串都能吃），
// 本文件原来的 dOnly 已删除，避免再出现第二套日期口径。

/**
 * 促销活动：报价试算（quote）、活动 CRUD 与审核、冲突检测（conflicts）。
 * 主要表：promotion / promotion_item；参与商品与范围条件都挂在 item 上。
 * 注意：结算金额一律以服务端 quote 为准，收银台传上来的金额只做核对；
 *      同一商品命中多个活动时先看 conflicts，别在调用方自己挑，避免前后端算出两个价。
 */
@Injectable()
export class PromotionService {
  constructor(private db: DbService, private pricing: PromotionPricingService) {}

  /**
   * 购物车试算：收银界面把商品和数量发上来，返回每行成交价、促销优惠与整单优惠。
   * 会员价优先；促销单勾了「会员折上折」才在会员价上叠加。
   */
  async quote(body: any) {
    const storeId = currentStoreId();
    if (!(storeId > 0)) throw new BizException(Code.PARAM_ERROR, '当前是总部账号，请先选择门店再试算');
    const memberId = Number(body?.memberId || 0) || undefined;
    const raw = Array.isArray(body?.items) ? body.items : [];
    if (!raw.length) throw new BizException(Code.CART_EMPTY, '购物车为空');
    const ids = [...new Set(raw.map((i: any) => Number(i.productId || 0)).filter((n: number) => n > 0))];
    if (!ids.length) throw new BizException(Code.CART_EMPTY, '购物车为空');
    const marks = ids.map(() => '?').join(',');
    const products = await this.db.query<any[]>(
      `SELECT id, name, sale_price, member_price, member_price1, member_price2, member_price3,
              category_id, brand_id, supplier_id, cost_price
         FROM product WHERE id IN (${marks}) AND is_deleted=0`,
      ids,
    );
    // 门店价覆盖（1.52.2 修）：调价单按门店审核后，共享商品的新价写在 store_product_price 里，
    // 商品档案价不动。这里原来只读 product.sale_price，于是购物车行价被试算结果覆盖回档案旧价，
    // 而右侧商品区走的是合并了门店价的接口——同一个商品两个价，收银台按旧价收钱。
    await applyStorePrices(this.db, storeId, products);
    // 会员类别决定怎么优惠：价格优惠取会员价（一/二/三档），折扣优惠不给会员价、由整单折扣体现
    const policy = await loadMemberPricePolicy(this.db, memberId);
    const usable = policy && policyAppliesToStore(policy, storeId) ? policy : null;
    const byId = new Map<number, any>(products.map((p) => [Number(p.id), p]));
    const lines = raw
      .map((i: any) => {
        const p = byId.get(Number(i.productId || 0));
        if (!p) return null;
        // 没有会员类别时按档案 member_price，但不得高于零售价（1.53.2 会员价倒挂）
        const memRaw = memberPriceCap(p.member_price, p.sale_price);
        let memberPrice: number | null = memRaw != null ? Number(memRaw) : null;
        if (usable) {
          if (usable.mode === 1) {
            const lv = memberPriceOf(p, usable.priceLevel);
            memberPrice = lv ? lv.toNumber() : null;
          } else {
            memberPrice = null;   // 折扣优惠：不加会员价，避免折上折
          }
        }
        return {
          productId: Number(p.id),
          qty: Number(i.qty || 0),
          salePrice: p.sale_price,
          memberPrice,
          categoryId: p.category_id,
          brandId: p.brand_id,
          supplierId: p.supplier_id,
          cost: p.cost_price,
        };
      })
      .filter(Boolean) as any[];
    const result = await this.pricing.quote(storeId, !!memberId, lines);
    const names = new Map<number, string>(products.map((p) => [Number(p.id), p.name]));
    return {
      ...result,
      memberDiscount: usable && usable.mode === 2
        ? { categoryName: usable.categoryName, rate: usable.discountRate }
        : null,
      lines: result.lines.map((l) => ({ ...l, name: names.get(l.productId) || '' })),
    };
  }

  /** 促销模式定义（前端渲染卡片用，不在前端写死文案） */
  modes() {
    return {
      modes: PROMOTION_MODES,
      scopes: [
        { value: 'all', name: '全场' },
        { value: 'category', name: '按类别' },
        { value: 'brand', name: '按品牌' },
        { value: 'item', name: '按单品' },
      ],
      modes_filter: PROMOTION_MODES.map((m) => ({ value: m.code, name: m.name })),
    };
  }

  /** 促销单门店归属校验：store_id=0 表示全场促销，总部/门店都可看 */
  private assertPromoStore(storeId: any) {
    if (Number(storeId || 0) === 0) return;
    assertStoreAccess(storeId);
  }

  /** 列表：默认浏览态，按查询条件过滤 */
  async list(q: any) {
    const storeId = currentStoreId();
    const page = Math.max(1, Number(q.page || 1));
    const size = Math.min(200, Math.max(1, Number(q.size || 20)));
    const where: string[] = ['p.is_deleted=0'];
    const params: any[] = [];

    // 普通门店账号只看本门店与全场（store_id=0）
    const user = currentUser();
    if (!user.isHeadquarters) { where.push('(p.store_id=? OR p.store_id=0)'); params.push(storeId); }
    // 总部账号：当前已选定门店时按该门店看（与详情/审核的越权校验保持一致），未选门店才看全部
    else if (Number(storeId) > 0) { where.push('(p.store_id=? OR p.store_id=0)'); params.push(Number(storeId)); }
    else if (Number(q.storeId || 0) > 0) { where.push('p.store_id=?'); params.push(Number(q.storeId)); }

    if (q.code) { where.push('p.code LIKE ?'); params.push(`%${String(q.code).trim()}%`); }
    if (q.mode) { where.push('p.mode=?'); params.push(q.mode); }
    if (q.creator) { where.push('p.creator LIKE ?'); params.push(`%${q.creator}%`); }
    if (q.auditStatus === '0' || q.auditStatus === '1') { where.push('p.status=?'); params.push(Number(q.auditStatus)); }
    // 生效状态：未审核 / 未开始 / 生效中 / 已结束（按审核状态 + 日期算）
    if (q.effective === 'unaudit') where.push('p.status=0');
    else if (q.effective === 'active') where.push('p.status=1 AND p.start_date<=CURDATE() AND p.end_date>=CURDATE()');
    else if (q.effective === 'pending') where.push('p.status=1 AND p.start_date>CURDATE()');
    else if (q.effective === 'expired') where.push('p.status=1 AND p.end_date<CURDATE()');
    if (q.dateFrom) { where.push('p.created_at >= ?'); params.push(q.dateFrom); }
    if (q.dateTo) { where.push('p.created_at < DATE_ADD(?, INTERVAL 1 DAY)'); params.push(q.dateTo); }
    if (q.startFrom) { where.push('p.start_date >= ?'); params.push(q.startFrom); }
    if (q.startTo) { where.push('p.start_date<=?'); params.push(q.startTo); }

    const w = where.join(' AND ');
    const totalRow = await this.db.one<any>(`SELECT COUNT(*) c FROM promotion p WHERE ${w}`, params);
    const rows = await this.db.query<any[]>(
      `SELECT p.*,
              DATE_FORMAT(p.start_date,'%Y-%m-%d') start_date,
              DATE_FORMAT(p.end_date,'%Y-%m-%d') end_date,
              IFNULL(s.name, IF(p.store_id=0,'全部门店','')) store_name,
              (SELECT COUNT(*) FROM promotion_item i WHERE i.promotion_id=p.id) item_count
         FROM promotion p LEFT JOIN store s ON s.id=p.store_id
        WHERE ${w} ORDER BY p.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return { records: rows.map((r) => this.vo(r)), total: Number(totalRow?.c || 0), page, size };
  }

  /** 明细里哪些商品已经有生效中的促销（列表上标黄用） */
  async conflicts(ids: string, excludeId?: number) {
    const list = String(ids || '').split(',').map((s) => Number(s.trim())).filter((n) => n > 0);
    if (!list.length) return { ids: [] };
    const marks = list.map(() => '?').join(',');
    const rows = await this.db.query<any[]>(
      `SELECT DISTINCT i.product_id FROM promotion_item i
         JOIN promotion p ON p.id=i.promotion_id
        WHERE i.product_id IN (${marks}) AND p.status IN (1,2,3) AND p.is_deleted=0
          AND p.end_date>=CURDATE() AND (?=0 OR p.id<>?)`,
      [...list, Number(excludeId || 0), Number(excludeId || 0)],
    );
    return { ids: rows.map((r) => Number(r.product_id)) };
  }

  /** 详情（含商品明细） */
  async detail(id: number) {
    const row = await this.db.one<any>(
      `SELECT p.*, DATE_FORMAT(p.start_date,'%Y-%m-%d') start_date, DATE_FORMAT(p.end_date,'%Y-%m-%d') end_date
         FROM promotion p WHERE p.id=? AND p.is_deleted=0`, [id],
    );
    if (!row) throw new BizException(Code.PARAM_ERROR, '促销单不存在');
    this.assertPromoStore(row.store_id);
    const items = await this.db.query<any[]>(
      'SELECT * FROM promotion_item WHERE promotion_id=? ORDER BY sort,id', [id],
    );
    return { ...this.vo(row), items: items.map((i) => this.itemVo(i)) };
  }

  /** 新增：单据编号 PX0001 + 日期 + 当日流水 */
  async create(body: any) {
    requirePerm('promotion:add', '新增促销单');
    const head = await this.buildHead(body, null);
    // 促销单的门店（store_id=0 表示全场）：报文能直接给，门店账号给别店就等于替别店做促销，
    // 上线后别店的收银价格会被改，必须挡在写库之前。
    this.assertPromoStore(head.store_id);
    const items = Array.isArray(body?.items) ? body.items : [];
    this.validate(head, items);

    const code = await this.nextCode();
    const user = currentUser();
    const id = await this.db.insert('promotion', {
      ...head,
      code,
      status: 0,
      creator_id: user.userId,
      creator: user.realName || user.username,
    });
    await this.saveItems(id, items);
    return this.detail(id);
  }

  async update(id: number, body: any) {
    requirePerm('promotion:edit', '修改促销单');
    const cur = await this.db.one<any>('SELECT * FROM promotion WHERE id=? AND is_deleted=0', [id]);
    if (!cur) throw new BizException(Code.PARAM_ERROR, '促销单不存在');
    this.assertPromoStore(cur.store_id);
    if (Number(cur.status) === 1) throw new BizException(Code.PARAM_ERROR, '促销单已审核，先反审核再修改');

    const head = await this.buildHead(body, cur);
    // 改单时门店也可能被报文改掉（把本店促销挪到别店），原单门店过完还要过新门店
    this.assertPromoStore(head.store_id);
    const items = Array.isArray(body?.items) ? body.items : [];
    this.validate(head, items);

    await this.db.update('promotion', id, head);
    await this.db.execute('DELETE FROM promotion_item WHERE promotion_id=?', [id]);
    await this.saveItems(id, items);
    return this.detail(id);
  }

  /** 审核 / 反审核（审核后才生效，收银台只认已审核且在有效期内的单） */
  async audit(id: number, action: 'audit' | 'cancel') {
    requirePerm('promotion:audit', '审核促销单');
    const cur = await this.db.one<any>('SELECT * FROM promotion WHERE id=? AND is_deleted=0', [id]);
    if (!cur) throw new BizException(Code.PARAM_ERROR, '促销单不存在');
    this.assertPromoStore(cur.store_id);
    const user = currentUser();
    if (action === 'audit') {
      if (Number(cur.status) === 1) throw new BizException(Code.PARAM_ERROR, '该促销单已审核');
      const cnt = await this.db.one<any>('SELECT COUNT(*) c FROM promotion_item WHERE promotion_id=?', [id]);
      if (!Number(cnt?.c || 0) && ['item_special', 'qty_special', 'combo_special', 'multiple_special', 'item_discount', 'qty_discount', 'brand_gift', 'cheapest_gift', 'brand_exchange', 'merge_promotion'].includes(cur.scheme)) {
        throw new BizException(Code.PARAM_ERROR, '这种促销方式必须选商品明细，请先选商品');
      }
      await this.db.execute(
        'UPDATE promotion SET status=1, audit_by=?, audit_name=?, audit_at=NOW() WHERE id=?',
        [user.userId, user.realName || user.username, id],
      );
    } else {
      if (Number(cur.status) !== 1) throw new BizException(Code.PARAM_ERROR, '该促销单还未审核');
      await this.db.execute(
        'UPDATE promotion SET status=0, audit_by=0, audit_name=\'\', audit_at=NULL WHERE id=?', [id],
      );
    }
    return this.detail(id);
  }

  async remove(id: number) {
    requirePerm('promotion:del', '删除促销单');
    const cur = await this.db.one<any>('SELECT * FROM promotion WHERE id=? AND is_deleted=0', [id]);
    if (!cur) throw new BizException(Code.PARAM_ERROR, '促销单不存在');
    this.assertPromoStore(cur.store_id);
    if (Number(cur.status) === 1) throw new BizException(Code.PARAM_ERROR, '已审核的促销单不能删除，先反审核');
    await this.db.execute('UPDATE promotion SET is_deleted=1 WHERE id=?', [id]);
    return { id };
  }

  // ---------------- 内部 ----------------

  private async buildHead(body: any, cur: any) {
    const schemeCode = String(body?.scheme ?? cur?.scheme ?? '');
    const hit = findScheme(schemeCode);
    if (!hit) throw new BizException(Code.PARAM_ERROR, '促销方式不正确');
    const raw: any = {
      scheme: schemeCode,
      mode: hit.mode.code,
      scope: String(body?.scope ?? cur?.scope ?? (hit.scheme.scopes[0] || '')),
      store_id: Number(body?.storeId ?? body?.store_id ?? cur?.store_id ?? 0) || 0,
      cust_group: String(body?.custGroup ?? body?.cust_group ?? cur?.cust_group ?? ''),
      remark: String(body?.remark ?? cur?.remark ?? ''),
      start_date: String(body?.startDate ?? body?.start_date ?? cur?.start_date ?? '') || null,
      end_date: String(body?.endDate ?? body?.end_date ?? cur?.end_date ?? '') || null,
      day_type: String(body?.dayType ?? body?.day_type ?? cur?.day_type ?? 'weekly'),
      weekdays: Array.isArray(body?.weekdays) ? body.weekdays.join(',') : String(body?.weekdays ?? cur?.weekdays ?? '1,2,3,4,5,6,7'),
      monthdays: Array.isArray(body?.monthdays) ? body.monthdays.join(',') : String(body?.monthdays ?? cur?.monthdays ?? ''),
      time_start: String(body?.timeStart ?? body?.time_start ?? cur?.time_start ?? '00:00'),
      time_end: String(body?.timeEnd ?? body?.time_end ?? cur?.time_end ?? '23:59'),
      member_stack: toBool(body?.memberStack ?? body?.member_stack ?? cur?.member_stack) ? 1 : 0,
      member_day_limit: Number(body?.memberDayLimit ?? body?.member_day_limit ?? cur?.member_day_limit ?? 0) || 0,
      member_month_limit: Number(body?.memberMonthLimit ?? body?.member_month_limit ?? cur?.member_month_limit ?? 0) || 0,
      join_subsidy: toBool(body?.joinSubsidy ?? body?.join_subsidy ?? cur?.join_subsidy) ? 1 : 0,
      join_coupon: toBool(body?.joinCoupon ?? body?.join_coupon ?? cur?.join_coupon ?? 1) ? 1 : 0,
      threshold_amount: money(body?.thresholdAmount ?? body?.threshold_amount ?? cur?.threshold_amount),
      threshold_qty: money(body?.thresholdQty ?? body?.threshold_qty ?? cur?.threshold_qty),
      discount_rate: money(body?.discountRate ?? body?.discount_rate ?? cur?.discount_rate),
      reduce_amount: money(body?.reduceAmount ?? body?.reduce_amount ?? cur?.reduce_amount),
      gift_desc: String(body?.giftDesc ?? body?.gift_desc ?? cur?.gift_desc ?? ''),
      gift_qty: Number(body?.giftQty ?? body?.gift_qty ?? cur?.gift_qty ?? 0) || 0,
      coupon_desc: String(body?.couponDesc ?? body?.coupon_desc ?? cur?.coupon_desc ?? ''),
      exchange_price: money(body?.exchangePrice ?? body?.exchange_price ?? cur?.exchange_price),
      exchange_desc: String(body?.exchangeDesc ?? body?.exchange_desc ?? cur?.exchange_desc ?? ''),
      multiple: Number(body?.multiple ?? cur?.multiple ?? 1) || 1,
    };
    // 只能落白名单字段，避免前端塞 status / code 之类的关键列
    const head: Record<string, any> = {};
    for (const k of HEAD_FIELDS) head[k] = raw[k];
    return head;
  }

  private validate(head: any, items: any[]) {
    if (!head.start_date || !head.end_date) throw new BizException(Code.PARAM_ERROR, '起始日期与结束日期必填');
    if (head.end_date < head.start_date) throw new BizException(Code.PARAM_ERROR, '结束日期不能早于起始日期');
    if (head.day_type === 'weekly' && !head.weekdays) throw new BizException(Code.PARAM_ERROR, '按周促销至少要选一天促销日');
    if (head.day_type === 'monthly' && !head.monthdays) throw new BizException(Code.PARAM_ERROR, '按月促销要填促销日期');
    if (head.scope && !['all', 'category', 'brand', 'item'].includes(head.scope)) {
      throw new BizException(Code.PARAM_ERROR, '适用范围不合法');
    }
    const hit = findScheme(head.scheme)!;
    if (hit.scheme.scopes.length && !head.scope) throw new BizException(Code.PARAM_ERROR, '请选择适用范围');
    if (hit.scheme.scopes.length && !hit.scheme.scopes.includes(head.scope)) {
      throw new BizException(Code.PARAM_ERROR, `「${hit.scheme.name}」不支持该适用范围`);
    }
    if (head.discount_rate > 0 && (head.discount_rate >= 100 || head.discount_rate < 1)) {
      throw new BizException(Code.PARAM_ERROR, '折扣率要填 1~99（如 70 表示 7 折）');
    }
    if (hit.scheme.needItems && !items.length) {
      throw new BizException(Code.PARAM_ERROR, `「${hit.scheme.name}」要先选促销商品，请到「促销明细」里挑商品`);
    }
    if (items.length) {
      for (const it of items) {
        const sale = Number(it.salePrice ?? it.sale_price ?? 0);
        const promo = Number(it.promoPrice ?? it.promo_price ?? 0);
        if (promo <= 0) throw new BizException(Code.PARAM_ERROR, `商品「${it.name || ''}」的促销价必须大于 0`);
        if (promo > sale && sale > 0) {
          throw new BizException(Code.PARAM_ERROR, `商品「${it.name || ''}」的促销价不能高于零售价 ${sale}`);
        }
      }
    }
  }

  private async saveItems(promotionId: number, items: any[]) {
    let sort = 0;
    for (const it of items) {
      sort += 1;
      const productId = Number(it.productId ?? it.product_id ?? 0) || 0;
      let p: any = null;
      if (productId) {
        // 商品信息以后台档案为准，不信任前端传的名称/价格
        p = await this.db.one<any>(
          'SELECT p.id,p.sku,p.barcode,p.name,p.spec,p.sale_price,p.cost_price,u.name unit FROM product p LEFT JOIN product_unit u ON u.id=p.unit_id WHERE p.id=?',
          [productId],
        );
      }
      await this.db.insert('promotion_item', {
        promotion_id: promotionId,
        product_id: productId,
        product_code: p?.sku ?? String(it.productCode ?? it.product_code ?? ''),
        barcode: p?.barcode ?? String(it.barcode ?? ''),
        name: p?.name ?? String(it.name ?? ''),
        unit: p?.unit ?? String(it.unit ?? ''),
        spec: p?.spec ?? String(it.spec ?? ''),
        ref_in_price: p ? money(p.cost_price) : money(it.refInPrice ?? it.ref_in_price),
        ref_gross: p ? money(Number(p.sale_price || 0) - Number(p.cost_price || 0)) : money(it.refGross ?? it.ref_gross),
        sale_price: p ? money(p.sale_price) : money(it.salePrice ?? it.sale_price),
        promo_price: money(it.promoPrice ?? it.promo_price),
        exchange_points: Number(it.exchangePoints ?? it.exchange_points ?? 0) || 0,
        limit_qty: money(it.limitQty ?? it.limit_qty),
        fee_rate: money(it.feeRate ?? it.fee_rate),
        sort,
      });
    }
  }

  private async nextCode() {
    const d = new Date();
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const prefix = `PX0001${ymd}`;
    const row = await this.db.one<any>(
      'SELECT code FROM promotion WHERE code LIKE ? ORDER BY code DESC LIMIT 1', [`${prefix}%`],
    );
    const last = row?.code ? Number(String(row.code).slice(prefix.length)) || 0 : 0;
    return `${prefix}${String(last + 1).padStart(4, '0')}`;
  }

  private vo(r: any) {
    // 生效状态按日期算，列表上直接能看到「未开始 / 生效中 / 已结束」
    const today = new Date();
    const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const start = ymdParsed(r.start_date);
    const end = ymdParsed(r.end_date);
    let effective = '未生效';
    if (Number(r.status) !== 1) effective = '未审核';
    else if (start && ymd < start) effective = '未开始';
    else if (end && ymd > end) effective = '已结束';
    else effective = '生效中';

    return {
      id: Number(r.id),
      code: r.code,
      mode: r.mode,
      modeName: MODE_NAME[r.mode] || r.mode,
      scheme: r.scheme,
      schemeName: findScheme(r.scheme)?.scheme.name || r.scheme,
      scope: r.scope || '',
      storeId: Number(r.store_id || 0),
      storeName: r.store_name || (Number(r.store_id || 0) === 0 ? '全部门店' : ''),
      custGroup: r.cust_group || '',
      remark: r.remark || '',
      startDate: start,
      endDate: end,
      dayType: r.day_type,
      weekdays: r.weekdays,
      monthdays: r.monthdays,
      timeStart: r.time_start,
      timeEnd: r.time_end,
      memberStack: Number(r.member_stack) === 1,
      memberDayLimit: Number(r.member_day_limit || 0),
      memberMonthLimit: Number(r.member_month_limit || 0),
      joinSubsidy: Number(r.join_subsidy) === 1,
      joinCoupon: Number(r.join_coupon) === 1,
      thresholdAmount: Number(r.threshold_amount || 0),
      thresholdQty: Number(r.threshold_qty || 0),
      discountRate: Number(r.discount_rate || 0),
      reduceAmount: Number(r.reduce_amount || 0),
      giftDesc: r.gift_desc || '',
      giftQty: Number(r.gift_qty || 0),
      couponDesc: r.coupon_desc || '',
      exchangePrice: Number(r.exchange_price || 0),
      exchangeDesc: r.exchange_desc || '',
      multiple: Number(r.multiple || 1),
      status: Number(r.status || 0),
      effective,
      auditName: r.audit_name || '',
      auditAt: r.audit_at,
      creator: r.creator || '',
      createdAt: r.created_at,
      itemCount: Number(r.item_count || 0),
    };
  }

  private itemVo(i: any) {
    return {
      id: Number(i.id),
      productId: Number(i.product_id || 0),
      productCode: i.product_code || '',
      barcode: i.barcode || '',
      name: i.name || '',
      unit: i.unit || '',
      spec: i.spec || '',
      refInPrice: Number(i.ref_in_price || 0),
      refGross: Number(i.ref_gross || 0),
      salePrice: Number(i.sale_price || 0),
      promoPrice: Number(i.promo_price || 0),
      exchangePoints: Number(i.exchange_points || 0),
      limitQty: Number(i.limit_qty || 0),
      feeRate: Number(i.fee_rate || 0),
    };
  }
}

function toBool(v: any): boolean {
  return v === true || v === 1 || v === '1' || v === 'true';
}

/** 金额/数量统一按两位或三位小数存，NaN 归零 */
function money(v: any): string {
  const n = new Decimal(Number(v ?? 0) || 0);
  return n.toFixed(2);
}
