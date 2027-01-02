import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService, DbLike } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
import { BizException, Code } from '../../common/result';
import { assertStoreRequest, assertStoreCanDeliver } from '../../common/store-policy';
import { currentStoreId, currentUser, assertStoreAccess } from '../../common/context';
import { addSettleLedger } from '../../common/settle-ledger';
import { ymd } from '../../common/datetime';
// 1.46.1：调拨也要落批次账，所以这里注入批次核心（见 doOut / doIn）
import { BatchService } from '../supply/batch.service';

/** 配送/调拨单状态 */
const DIST_STATUS_TEXT = ['未知', '待发货', '在途', '已收货', '有差异', '已完成'];
/** 要货申请状态 */
const REQ_STATUS_TEXT = ['草稿', '待审核', '已审核', '已完成', '已取消'];
// 要货单来源：1手工 2建议补货 3常购清单 4节日备货（与 distribution_request.source tinyint 对应）
const REQ_SOURCE_TEXT = ['', '手工', '建议补货', '常购清单', '节日备货'];
const REQ_SOURCE_MAP: Record<string, number> = { manual: 1, suggest: 2, frequent: 3, holiday: 4 };
/** 单据类型 */
const DIST_TYPE_TEXT = ['未知', '配送', '调拨', '退货配送'];
// 日期口径统一走 common/datetime（1.37.0），本文件不再自带 localDate。

/**
 * 连锁配送域：仓库调拨 / 门店调拨 / 总部配送 / 门店要货。
 *
 * 核心模型（对齐连锁零售通行做法）：
 * 1. 门店在连锁体系里等价于一个「默认收货仓库」，调拨/配送默认落到对方主仓（is_default=1），
 *    门店收货后再自行做仓库调拨，把货分到冷仓/货架仓等具体仓位。
 * 2. 单据统一存 distribution_order：store_id=调出方，to_store_id=调入方，
 *    并带 from_warehouse_id / to_warehouse_id 精确定位到仓。
 * 3. 两段式流转：发货时扣调出仓（流水 type=8 转仓出），收货时入调入仓（type=9 转仓入）。
 *    两者之间的差额即「在途库存」。
 * 4. 同一门店内的仓→仓调拨没有在途概念，直接一步完成（同时写 type=8 与 type=9）。
 * 5. 跨门店调拨/配送按成本价生成内部往来（party_type=2 门店），供门店结算单核对。
 */
@Injectable()
export class DistributionService {
  constructor(
    private db: DbService,
    private seq: SequenceService,
    private batch: BatchService,
  ) {}

  // ============================================================
  // 仓库 / 门店 基础信息
  // ============================================================

  /** 取门店主仓库：优先 is_default=1，其次该门店第一个仓；总部回退到总部中心仓 */
  async mainWarehouseId(db: DbLike, storeId: number): Promise<number | null> {
    const w = await db.one<any>(
      `SELECT id FROM warehouse WHERE store_id=? AND is_deleted=0
       ORDER BY is_default DESC, id ASC LIMIT 1`, [storeId],
    );
    if (w?.id) return Number(w.id);
    if (storeId !== 0) {
      const hq = await db.one<any>(
        `SELECT id FROM warehouse WHERE store_id=0 AND is_deleted=0
         ORDER BY is_default DESC, id ASC LIMIT 1`, [],
      );
      if (hq?.id) return Number(hq.id);
    }
    return null;
  }

  /** 总部门店 ID（type=1） */
  async headquartersStoreId(db: DbLike): Promise<number | null> {
    const s = await db.one<any>(
      'SELECT id FROM store WHERE type=1 AND is_deleted=0 ORDER BY id LIMIT 1', [],
    );
    return s?.id ? Number(s.id) : null;
  }

  /** 可选仓库列表（按门店分组，用于调拨弹窗选择） */
  async warehouseOptions(storeId?: number) {
    // 仓库下拉是「按门店看仓」，门店账号点名看别店仓库属于越权，统一过门店范围校验
    if (Number(storeId) > 0) assertStoreAccess(Number(storeId));
    const rows = await this.db.query<any[]>(
      `SELECT w.id, w.store_id, w.name, w.code, w.type, w.is_default, w.category,
              s.name store_name
       FROM warehouse w LEFT JOIN store s ON s.id=w.store_id
       WHERE w.is_deleted=0 AND w.status=1 ${storeId ? 'AND w.store_id=?' : ''}
       ORDER BY w.store_id, w.is_default DESC, w.id`,
      storeId ? [storeId] : [],
    );
    return rows.map((r) => ({
      id: Number(r.id), storeId: Number(r.store_id),
      storeName: r.store_name ?? (Number(r.store_id) === 0 ? '总部' : `门店${r.store_id}`),
      name: r.name, code: r.code, type: Number(r.type),
      isDefault: Number(r.is_default) === 1, category: r.category ?? '',
    }));
  }

  /** 门店在途库存汇总（已发货未收货） */
  async inTransitSummary() {
    const rows = await this.db.query<any[]>(
      `SELECT d.to_store_id store_id, s.name store_name,
              COUNT(DISTINCT d.id) order_count, SUM(i.send_qty) qty
       FROM distribution_order d
       JOIN distribution_order_item i ON i.distribution_id=d.id
       LEFT JOIN store s ON s.id=d.to_store_id
       WHERE d.status=2
       GROUP BY d.to_store_id, s.name ORDER BY d.to_store_id`,
    );
    return rows.map((r) => ({
      storeId: Number(r.store_id), storeName: r.store_name ?? `门店${r.store_id}`,
      orderCount: Number(r.order_count), qty: Number(r.qty ?? 0),
    }));
  }

  // ============================================================
  // 配送 / 调拨单
  // ============================================================

  async listDistributions(opts: { type?: number; status?: number; keyword?: string; distributionNo?: string;
    fromStoreId?: number; toStoreId?: number; dateFrom?: string; dateTo?: string; page?: number; size?: number }) {
    const { type, status, keyword, distributionNo, fromStoreId, toStoreId, dateFrom, dateTo } = opts;
    const page = opts.page && opts.page > 0 ? opts.page : 1;
    const size = opts.size && opts.size > 0 ? opts.size : 20;
    const where: string[] = ['1=1'];
    const params: any[] = [];
    if (type) { where.push('d.type=?'); params.push(type); }
    if (status) { where.push('d.status=?'); params.push(status); }
    if (distributionNo) { where.push('d.distribution_no LIKE ?'); params.push(`%${distributionNo}%`); }
    if (fromStoreId) { where.push('d.store_id=?'); params.push(fromStoreId); }
    if (toStoreId) { where.push('d.to_store_id=?'); params.push(toStoreId); }
    if (dateFrom) { where.push('d.created_at>=?'); params.push(`${dateFrom} 00:00:00`); }
    if (dateTo) { where.push('d.created_at<=?'); params.push(`${dateTo} 23:59:59`); }
    if (keyword) {
      where.push('(d.distribution_no LIKE ? OR d.related_request_no LIKE ? OR s1.name LIKE ? OR s2.name LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
    }
    const w = where.join(' AND ');
    const from = `FROM distribution_order d
      LEFT JOIN store s1 ON s1.id=d.store_id
      LEFT JOIN store s2 ON s2.id=d.to_store_id
      LEFT JOIN warehouse w1 ON w1.id=d.from_warehouse_id
      LEFT JOIN warehouse w2 ON w2.id=d.to_warehouse_id`;
    const total = (await this.db.one<any>(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT d.*, s1.name from_store_name2, s2.name to_store_name2,
              w1.name from_wh_name, w2.name to_wh_name
       ${from} WHERE ${w} ORDER BY d.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return {
      records: rows.map((r) => this.distributionVO(r)),
      total: Number(total), page, size,
    };
  }

  private distributionVO(r: any) {
    return {
      id: Number(r.id),
      distributionNo: r.distribution_no,
      type: Number(r.type),
      typeText: DIST_TYPE_TEXT[Number(r.type)] ?? '未知',
      fromStoreId: Number(r.store_id),
      fromStoreName: r.from_store_name2 ?? r.from_store_name ?? `门店${r.store_id}`,
      toStoreId: Number(r.to_store_id),
      toStoreName: r.to_store_name2 ?? r.to_store_name ?? `门店${r.to_store_id}`,
      fromWarehouseId: r.from_warehouse_id ? Number(r.from_warehouse_id) : null,
      fromWarehouseName: r.from_wh_name ?? '-',
      toWarehouseId: r.to_warehouse_id ? Number(r.to_warehouse_id) : null,
      toWarehouseName: r.to_wh_name ?? '-',
      relatedRequestNo: r.related_request_no ?? undefined,
      totalQty: Number(r.total_qty ?? 0),
      totalAmount: Number(r.total_amount ?? 0),
      status: Number(r.status),
      statusText: DIST_STATUS_TEXT[Number(r.status)] ?? '未知',
      remark: r.remark ?? undefined,
      createdAt: r.created_at,
      receivedAt: r.received_at ?? undefined,
    };
  }

  async distributionDetail(id: number) {
    const o = await this.db.one<any>(
      `SELECT d.*, s1.name from_store_name2, s2.name to_store_name2,
              w1.name from_wh_name, w2.name to_wh_name
       FROM distribution_order d
       LEFT JOIN store s1 ON s1.id=d.store_id
       LEFT JOIN store s2 ON s2.id=d.to_store_id
       LEFT JOIN warehouse w1 ON w1.id=d.from_warehouse_id
       LEFT JOIN warehouse w2 ON w2.id=d.to_warehouse_id
       WHERE d.id=?`, [id],
    );
    if (!o) throw new BizException(Code.PARAM_ERROR, '单据不存在');
    // 明细带出商品条码（1.33.7）：门店收货时扫码枪扫到的是商品条码，
    // 前端要靠它把「扫的这一下」对到具体明细行，不再靠人眼找行手填数量。
    const items = await this.db.query<any[]>(
      `SELECT i.*, p.name product_name2, p.sku sku2, p.barcode barcode2
       FROM distribution_order_item i LEFT JOIN product p ON p.id=i.product_id
       WHERE i.distribution_id=? ORDER BY i.id`, [id],
    );
    return {
      ...this.distributionVO(o),
      items: items.map((i) => ({
        id: Number(i.id), productId: Number(i.product_id),
        productName: i.product_name2 ?? i.product_name ?? `#${i.product_id}`,
        sku: i.sku2 ?? i.sku ?? undefined,
        barcode: i.barcode2 ?? undefined,
        sendQty: Number(i.send_qty), receiveQty: Number(i.receive_qty ?? 0),
        diffQty: Number(i.diff_qty ?? 0), costPrice: Number(i.cost_price ?? 0),
        // 1.34.5：配送价（默认=成本价，未发货前可改）与行金额，前端明细表直接显示
        price: Number(i.price ?? i.cost_price ?? 0),
        // 行金额按「实收优先、未收货则按应收」算。
        // 坑：mysql 把 DECIMAL 返回成字符串，未收货时 receive_qty 是 '0.000' 而不是数字 0，
        // 直接写 receive_qty || send_qty 会拿到字符串 '0.000'（truthy），金额恒为 0。
        // 必须先转数字再判大小。
        amount: Number(
          (Number(i.price ?? i.cost_price ?? 0)
            * (Number(i.receive_qty) > 0 ? Number(i.receive_qty) : Number(i.send_qty))).toFixed(2),
        ),
      })),
    };
  }

  /**
   * 改配送价（1.34.5）。
   *
   * 口径（老板定的）：直营内部配送的配送价默认就是成本价，不默认加价；但允许调整，
   * 比如总部按月初议定的内部结算价走、或要给某家店摊一点配送服务费。
   *
   * 三条硬约束：
   *   1. 只有「待发货」能改：发货之后扣的是成本、门店按实收挂账，再改价会让账对不上；
   *   2. 只改配送价，成本价一动不动——成本价决定库存成本与总部毛利，任何界面都不许改；
   *   3. 改完按明细重算单据金额（后端算，不信前端传的合计），并在单据备注里留一行谁改的。
   *
   * 关键表：distribution_order_item.price、distribution_order.total_amount|remark。
   */
  async updateItemPrices(id: number, body: any) {
    const o = await this.db.one<any>('SELECT id, status, remark, total_amount FROM distribution_order WHERE id=?', [id]);
    if (!o) throw new BizException(Code.PARAM_ERROR, '单据不存在');
    if (Number(o.status) !== 1) throw new BizException(Code.ORDER_STATUS_ERROR, '只有待发货的单据能改配送价，在途/已收货的单据请走差异结案');
    const list = Array.isArray(body?.items) ? body.items : [];
    if (!list.length) throw new BizException(Code.PARAM_ERROR, '没有要修改的明细');

    // 先整体校验再落库：一行不合法就整批不动，避免改一半
    const wanted: Array<{ itemId: number; price: number }> = [];
    for (const it of list) {
      const itemId = Number(it?.itemId ?? it?.id) || 0;
      const price = Math.round((Number(it?.price) || 0) * 100) / 100;
      if (!itemId) throw new BizException(Code.PARAM_ERROR, '明细行 id 不能为空');
      if (!(price >= 0)) throw new BizException(Code.PARAM_ERROR, '配送价不能为负数');
      if (price > 999999) throw new BizException(Code.PARAM_ERROR, '配送价超出合理范围');
      wanted.push({ itemId, price });
    }

    const me = currentUser();
    const out = await this.db.transaction(async (tx) => {
      for (const w of wanted) {
        const row = await tx.one<any>(
          'SELECT id, send_qty, cost_price, price FROM distribution_order_item WHERE id=? AND distribution_id=?',
          [w.itemId, id],
        );
        if (!row) throw new BizException(Code.PARAM_ERROR, `明细行 ${w.itemId} 不属于这张单据`);
        await tx.update('distribution_order_item', w.itemId, { price: w.price.toFixed(2) });
      }
      // 重算单据金额：配送价为 0 的老行回落成本价，与收货结算口径保持一致
      const rows = await tx.query<any[]>(
        'SELECT send_qty, price, cost_price FROM distribution_order_item WHERE distribution_id=?', [id],
      );
      const total = rows
        .reduce((s, r) => {
          const p = new Decimal(r.price ?? 0);
          const unit = p.gt(0) ? p : new Decimal(r.cost_price ?? 0);
          return s.add(new Decimal(r.send_qty ?? 0).mul(unit));
        }, new Decimal(0))
        .toDecimalPlaces(2);

      const stamp = new Date();
      const at = `${stamp.getFullYear()}-${String(stamp.getMonth() + 1).padStart(2, '0')}-${String(stamp.getDate()).padStart(2, '0')} ${String(stamp.getHours()).padStart(2, '0')}:${String(stamp.getMinutes()).padStart(2, '0')}`;
      const note = `配送价调整 ${wanted.length} 行，合计 ${total.toString()}（${me?.realName || me?.username || ''} ${at}）`;
      const remark = `${o.remark ? `${o.remark} | ` : ''}${note}`.slice(0, 255);
      await tx.update('distribution_order', id, { total_amount: total.toString(), remark });
      return { totalAmount: total.toNumber(), changed: wanted.length, remark };
    });
    return out;
  }

  /**
   * 新建调拨单（type=2）或配送单（type=1）。
   * 同门店 → 仓间调拨，立即完成；跨门店 → 待发货，走两段式。
   */
  async createDistribution(body: any) {
    const type = Number(body?.type) === 1 ? 1 : 2;
    const curStore = currentStoreId();
    const fromStoreId = Number(body?.fromStoreId) || curStore;
    const toStoreId = Number(body?.toStoreId);
    if (!toStoreId) throw new BizException(Code.PARAM_ERROR, '请选择调入门店');
    if (!body?.items?.length) throw new BizException(Code.PARAM_ERROR, '明细不能为空');

    const fromStore = await this.db.one<any>('SELECT * FROM store WHERE id=? AND is_deleted=0', [fromStoreId]);
    const toStore = await this.db.one<any>('SELECT * FROM store WHERE id=? AND is_deleted=0', [toStoreId]);
    if (!fromStore) throw new BizException(Code.PARAM_ERROR, '调出门店不存在');
    if (!toStore) throw new BizException(Code.PARAM_ERROR, '调入门店不存在');
    // 「允许配送」＝这家机构能不能给别人配货（总部/配送中心才有这个能力）
    await assertStoreCanDeliver(this.db, fromStoreId);

    const fromWh = Number(body?.fromWarehouseId) || (await this.mainWarehouseId(this.db, fromStoreId));
    const toWh = Number(body?.toWarehouseId) || (await this.mainWarehouseId(this.db, toStoreId));
    if (!fromWh) throw new BizException(Code.PARAM_ERROR, '调出门店未配置仓库');
    if (!toWh) throw new BizException(Code.PARAM_ERROR, '调入门店未配置仓库');
    if (fromWh === toWh) throw new BizException(Code.PARAM_ERROR, '调出仓与调入仓不能相同');

    // 校验明细并锁定成本
    const lines: Array<{ productId: number; productName: string; sku: string | null; qty: Decimal; cost: Decimal }> = [];
    for (const it of body.items) {
      const productId = Number(it.productId);
      const qty = new Decimal(it.qty ?? 0);
      if (qty.lte(0)) throw new BizException(Code.PARAM_ERROR, '数量必须大于 0');
      const p = await this.db.one<any>('SELECT id,name,sku FROM product WHERE id=? AND is_deleted=0', [productId]);
      if (!p) throw new BizException(Code.PRODUCT_NOT_FOUND, `商品 #${productId} 不存在`);
      const inv = await this.db.one<any>(
        'SELECT cost_price, available_quantity FROM inventory WHERE warehouse_id=? AND product_id=?',
        [fromWh, productId],
      );
      if (!inv) {
        throw new BizException(Code.STOCK_NOT_ENOUGH, `商品「${p.name}」在调出仓没有库存`);
      }
      if (new Decimal(inv.available_quantity ?? 0).lt(qty)) {
        throw new BizException(
          Code.STOCK_NOT_ENOUGH,
          `商品「${p.name}」调出仓可用 ${Number(inv.available_quantity ?? 0)}，不足 ${qty.toString()}`,
        );
      }
      lines.push({
        productId, productName: p.name, sku: p.sku ?? null, qty,
        cost: new Decimal(inv.cost_price ?? 0),
      });
    }

    const totalQty = lines.reduce((s, l) => s.add(l.qty), new Decimal(0));
    const totalAmount = lines.reduce((s, l) => s.add(l.qty.mul(l.cost)), new Decimal(0));
    const prefix = type === 1 ? 'PS' : 'DB';
    const distributionNo = this.seq.orderNo(fromStoreId, prefix);
    const sameStore = fromStoreId === toStoreId;

    return await this.db.transaction(async (tx) => {
      const id = await tx.insert('distribution_order', {
        store_id: fromStoreId, to_store_id: toStoreId,
        from_warehouse_id: fromWh, to_warehouse_id: toWh,
        from_store_name: fromStore.name, to_store_name: toStore.name,
        distribution_no: distributionNo, type,
        related_request_no: body?.relatedRequestNo ?? null,
        total_qty: totalQty.toString(), total_amount: totalAmount.toDecimalPlaces(2).toString(),
        status: 1, operator_id: currentUser().userId,
        remark: body?.remark ?? null, created_at: new Date(),
      });
      for (const l of lines) {
        await tx.insert('distribution_order_item', {
          distribution_id: id, product_id: l.productId, product_name: l.productName,
          sku: l.sku, send_qty: l.qty.toString(), receive_qty: '0.000', diff_qty: '0.000',
          cost_price: l.cost.toFixed(2),
          // 配送价默认取成本价；要按内部结算价走，建单后未发货前改（见 updateItemPrices）
          price: l.cost.toFixed(2),
        });
      }
      // 同门店仓间调拨：没有在途概念，一步完成（出库+入库同时生效）
      if (sameStore) {
        await this.doOut(tx, id, fromStoreId, fromWh, toWh, lines, distributionNo);
        await this.doIn(tx, id, toStoreId, toWh, fromWh, lines, distributionNo);
        // 同步实收数量，保证单据明细与「配送差异」口径一致
        await tx.execute(
          'UPDATE distribution_order_item SET receive_qty=send_qty, diff_qty=0 WHERE distribution_id=?', [id],
        );
        await tx.update('distribution_order', id, {
          status: 5, received_at: new Date(),
        });
      }
      return { id, distributionNo, status: sameStore ? 5 : 1 };
    });
  }

  /** 发货：扣调出仓，写 type=8 流水，单据转在途 */
  async ship(id: number) {
    return await this.db.transaction(async (tx) => {
      const o = await tx.one<any>('SELECT * FROM distribution_order WHERE id=?', [id]);
      if (!o) throw new BizException(Code.PARAM_ERROR, '单据不存在');
      if (Number(o.status) !== 1) throw new BizException(Code.PARAM_ERROR, '只有待发货的单据可以发货');
      const items = await tx.query<any[]>('SELECT * FROM distribution_order_item WHERE distribution_id=?', [id]);
      if (!items.length) throw new BizException(Code.PARAM_ERROR, '单据没有明细');

      const lines = items.map((i) => ({
        productId: Number(i.product_id),
        productName: i.product_name ?? `#${i.product_id}`,
        sku: i.sku ?? null,
        qty: new Decimal(i.send_qty),
        cost: new Decimal(i.cost_price ?? 0),
      }));
      const changeNo = await this.doOut(
        tx, id, Number(o.store_id), Number(o.from_warehouse_id), Number(o.to_warehouse_id),
        lines, o.distribution_no,
      );
      await tx.update('distribution_order', id, { status: 2, out_change_no: changeNo });
      return { id, status: 2, outChangeNo: changeNo };
    });
  }

  /** 收货：入调入仓，写 type=9 流水，按实收数量记差异 */
  async receive(id: number, body: any) {
    return await this.db.transaction(async (tx) => {
      const o = await tx.one<any>('SELECT * FROM distribution_order WHERE id=?', [id]);
      if (!o) throw new BizException(Code.PARAM_ERROR, '单据不存在');
      if (Number(o.status) !== 2) throw new BizException(Code.PARAM_ERROR, '只有在途的单据可以收货');
      const items = await tx.query<any[]>('SELECT * FROM distribution_order_item WHERE distribution_id=? ORDER BY id', [id]);

      // 实收数量：未传则默认全收
      const receiveMap = new Map<number, Decimal>();
      if (body?.items?.length) {
        for (const it of body.items) {
          const itemId = Number(it.itemId ?? it.id);
          const q = new Decimal(it.receiveQty ?? it.qty ?? 0);
          if (q.lt(0)) throw new BizException(Code.PARAM_ERROR, '实收数量不能为负');
          receiveMap.set(itemId, q);
        }
      }

      const inLines: Array<{ productId: number; productName: string; sku: string | null; qty: Decimal; cost: Decimal }> = [];
      let hasDiff = false;
      // 门店往来结算金额 = 配送价 × 实收数量（1.34.5）。配送价默认等于成本价，未发货前可人工调整；
      // 老单据没有 price（迁移会回填成 cost_price），这里再兜一次 0 值回落成本价。
      let settleAmount = new Decimal(0);
      for (const i of items) {
        const sendQty = new Decimal(i.send_qty);
        const recvQty = receiveMap.has(Number(i.id)) ? receiveMap.get(Number(i.id))! : sendQty;
        if (recvQty.gt(sendQty)) {
          throw new BizException(Code.PARAM_ERROR, `「${i.product_name ?? i.product_id}」实收不能大于发货 ${sendQty.toString()}`);
        }
        const diff = sendQty.sub(recvQty);
        if (diff.gt(0)) hasDiff = true;
        await tx.update('distribution_order_item', Number(i.id), {
          receive_qty: recvQty.toString(), diff_qty: diff.toString(),
        });
        if (recvQty.gt(0)) {
          inLines.push({
            productId: Number(i.product_id),
            productName: i.product_name ?? `#${i.product_id}`,
            sku: i.sku ?? null,
            qty: recvQty,
            // 入库成本永远用成本价：库存成本口径不能被配送价影响
            cost: new Decimal(i.cost_price ?? 0),
          });
          const unitPrice = new Decimal(i.price ?? 0);
          settleAmount = settleAmount.add(recvQty.mul(unitPrice.gt(0) ? unitPrice : new Decimal(i.cost_price ?? 0)));
        }
      }

      let changeNo: string | null = null;
      if (inLines.length) {
        changeNo = await this.doIn(
          tx, id, Number(o.to_store_id), Number(o.to_warehouse_id), Number(o.from_warehouse_id),
          inLines, o.distribution_no,
        );
      }
      const status = hasDiff ? 4 : 5;
      await tx.update('distribution_order', id, {
        status, received_at: new Date(), in_change_no: changeNo,
      });

      // 门店间内部往来（按「配送价 × 实收数量」，配送价默认=成本价）
      if (Number(o.store_id) !== Number(o.to_store_id)) {
        const amount = settleAmount.toDecimalPlaces(2);
        if (amount.gt(0)) {
          await this.applySettleLedger(
            tx, Number(o.to_store_id), 2, Number(o.store_id), 3, amount, o.distribution_no,
            `${DIST_TYPE_TEXT[Number(o.type)] ?? '调拨'} 内部往来`,
          );
        }
      }

      // 要货单联动完成
      if (o.related_request_no) {
        await tx.execute(
          'UPDATE distribution_request SET status=3 WHERE request_no=? AND status IN (1,2)',
          [o.related_request_no],
        );
      }
      return { id, status, statusText: DIST_STATUS_TEXT[status], inChangeNo: changeNo, hasDiff };
    });
  }

  /**
   * 配送差异结案（1.33.0）。
   *
   * 为什么要有：发货按 send_qty 扣了调出仓、收货只按 recv_qty 入调入仓，
   * 差额只写进明细字段，单据置 status=4 之后没有任何处理入口 —— 调出仓少货、
   * 调入仓没收、损耗没科目，「有差异」成了死状态，账实永久不平。
   *
   * 两种结案口径（业务上够用且都不动错账）：
   *   loss   确认损耗：货确实没了（丢件/破损/短装）。库存不用再动（调出已扣、调入未入，
   *          实际库存已经反映），只把单据结案并留痕，供月结对账说明。
   *   receive 差异补收：差额其实收到了、只是收货时漏登记，把差额补入调入仓并写转仓入流水。
   */
  async resolveDifference(id: number, body: any) {
    const action = String(body?.action || '').trim();
    const note = String(body?.remark || '').trim().slice(0, 200);
    if (action !== 'loss' && action !== 'receive') {
      throw new BizException(Code.PARAM_ERROR, '请选择差异处理方式：确认损耗 / 补收货');
    }
    return await this.db.transaction(async (tx) => {
      const o = await tx.one<any>('SELECT * FROM distribution_order WHERE id=? FOR UPDATE', [id]);
      if (!o) throw new BizException(Code.PARAM_ERROR, '单据不存在');
      if (Number(o.status) !== 4) throw new BizException(Code.PARAM_ERROR, '只有「有差异」的单据可以结案');
      const items = await tx.query<any[]>(
        'SELECT * FROM distribution_order_item WHERE distribution_id=? AND diff_qty > 0 ORDER BY id', [id],
      );
      if (!items.length) throw new BizException(Code.PARAM_ERROR, '这张单据没有差异明细');

      if (action === 'receive') {
        // 差额补收：按差额入调入仓，并把差异清零（后续再查差异就查不到了，符合「已处理」）
        const lines = items.map((i) => ({
          productId: Number(i.product_id),
          productName: i.product_name ?? `#${i.product_id}`,
          sku: i.sku ?? null,
          qty: new Decimal(i.diff_qty),
          cost: new Decimal(i.cost_price ?? 0),
        }));
        await this.doIn(
          tx, id, Number(o.to_store_id), Number(o.to_warehouse_id), Number(o.from_warehouse_id),
          lines, o.distribution_no,
        );
        for (const i of items) {
          await tx.execute(
            'UPDATE distribution_order_item SET receive_qty=send_qty, diff_qty=0 WHERE id=?', [Number(i.id)],
          );
        }
        // 门店间内部往来按补收成本价补记
        if (Number(o.store_id) !== Number(o.to_store_id)) {
          const amount = lines.reduce((s, l) => s.add(l.qty.mul(l.cost)), new Decimal(0)).toDecimalPlaces(2);
          if (amount.gt(0)) {
            await this.applySettleLedger(
              tx, Number(o.to_store_id), 2, Number(o.store_id), 3, amount, o.distribution_no,
              `${DIST_TYPE_TEXT[Number(o.type)] ?? '调拨'} 差异补收`,
            );
          }
        }
      }

      await tx.update('distribution_order', id, {
        status: 5,
        resolve_type: action === 'loss' ? 1 : 2,
        resolve_remark: note || (action === 'loss' ? '差异确认损耗' : '差异补收'),
        resolved_at: new Date(),
        resolved_by: currentUser().realName || currentUser().username || '',
      });
      return { id, status: 5, action };
    });
  }

  /** 删除单据（仅待发货可删，已发货需先处理） */  async deleteDistribution(id: number) {
    const o = await this.db.one<any>('SELECT * FROM distribution_order WHERE id=?', [id]);
    if (!o) throw new BizException(Code.PARAM_ERROR, '单据不存在');
    if (Number(o.status) !== 1) {
      throw new BizException(Code.FORBIDDEN, '已发货的单据不能删除，请走收货或差异处理');
    }
    await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM distribution_order_item WHERE distribution_id=?', [id]);
      await tx.execute('DELETE FROM distribution_order WHERE id=?', [id]);
    });
    return { id };
  }

  /** 配送差异列表：有实收差异的单据明细 */
  async listDifferences(f: any = {}, page = 1, size = 20) {
    const where = ['d.status IN (4,5)', 'i.diff_qty > 0'];
    const params: any[] = [];
    const keyword = f.keyword;
    if (f.distributionNo) { where.push('d.distribution_no LIKE ?'); params.push(`%${f.distributionNo}%`); }
    if (Number(f.type) > 0) { where.push('d.type=?'); params.push(Number(f.type)); }
    if (Number(f.toStoreId) > 0) { where.push('d.to_store_id=?'); params.push(Number(f.toStoreId)); }
    if (f.dateFrom) { where.push('d.received_at>=?'); params.push(`${f.dateFrom} 00:00:00`); }
    if (f.dateTo) { where.push('d.received_at<=?'); params.push(`${f.dateTo} 23:59:59`); }
    if (f.productName) { where.push('p.name LIKE ?'); params.push(`%${f.productName}%`); }
    if (keyword) {
      where.push('(d.distribution_no LIKE ? OR s1.name LIKE ? OR s2.name LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
    }
    const w = where.join(' AND ');
    const from = `FROM distribution_order_item i
      JOIN distribution_order d ON d.id=i.distribution_id
      LEFT JOIN store s1 ON s1.id=d.store_id
      LEFT JOIN store s2 ON s2.id=d.to_store_id
      LEFT JOIN product p ON p.id=i.product_id`;
    const total = (await this.db.one<any>(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT i.*, d.id did, d.status dstatus, d.resolve_type, d.resolve_remark,
              d.distribution_no, d.type, d.store_id, d.to_store_id, d.received_at,
              s1.name from_name, s2.name to_name, p.name pname
       ${from} WHERE ${w} ORDER BY d.id DESC, i.id LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return {
      records: rows.map((r) => ({
        id: Number(r.id), distributionNo: r.distribution_no,
        // 结案要用单据 id（不是明细 id），并且要告诉前端这张单现在是「有差异」还是已结案
        distributionId: Number(r.did),
        docStatus: Number(r.dstatus),
        docStatusText: DIST_STATUS_TEXT[Number(r.dstatus)] ?? '',
        resolveType: Number(r.resolve_type || 0),
        resolveRemark: r.resolve_remark || '',
        typeText: DIST_TYPE_TEXT[Number(r.type)] ?? '未知',
        fromStoreName: r.from_name ?? `门店${r.store_id}`,
        toStoreName: r.to_name ?? `门店${r.to_store_id}`,
        productName: r.pname ?? r.product_name ?? `#${r.product_id}`,
        sendQty: Number(r.send_qty), receiveQty: Number(r.receive_qty ?? 0),
        diffQty: Number(r.diff_qty ?? 0), costPrice: Number(r.cost_price ?? 0),
        amount: new Decimal(r.diff_qty ?? 0).mul(r.cost_price ?? 0).toDecimalPlaces(2).toNumber(),
        receivedAt: r.received_at,
      })),
      total: Number(total), page, size,
    };
  }

  // ============================================================
  // 门店要货申请
  // ============================================================

  async listRequests(opts: { status?: number; keyword?: string; requestNo?: string; storeId?: number;
    dateFrom?: string; dateTo?: string; page?: number; size?: number }) {
    const page = opts.page && opts.page > 0 ? opts.page : 1;
    const size = opts.size && opts.size > 0 ? opts.size : 20;
    const where: string[] = ['1=1'];
    const params: any[] = [];
    // 0=草稿也要能筛，不能用 if (opts.status)
    const stRaw = opts.status as any;
    if (stRaw !== undefined && stRaw !== null && String(stRaw) !== '') {
      where.push('r.status=?'); params.push(Number(stRaw));
    }
    if (opts.requestNo) { where.push('r.request_no LIKE ?'); params.push(`%${opts.requestNo}%`); }
    // 按门店筛要货单：门店账号点名查别店属于越权，统一过门店范围校验
    if (opts.storeId) { assertStoreAccess(Number(opts.storeId)); where.push('r.store_id=?'); params.push(opts.storeId); }
    if (opts.dateFrom) { where.push('r.created_at>=?'); params.push(`${opts.dateFrom} 00:00:00`); }
    if (opts.dateTo) { where.push('r.created_at<=?'); params.push(`${opts.dateTo} 23:59:59`); }
    if (opts.keyword) {
      where.push('(r.request_no LIKE ? OR s.name LIKE ?)');
      params.push(`%${opts.keyword}%`, `%${opts.keyword}%`);
    }
    const w = where.join(' AND ');
    const from = `FROM distribution_request r LEFT JOIN store s ON s.id=r.store_id`;
    const total = (await this.db.one<any>(`SELECT COUNT(*) c ${from} WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT r.*, s.name store_name,
              -- 1.33.2：审核时被总部库存截断的缺口合计，列表直接标出来，
              -- 不然门店只看到「申请 10 收到 6」，单据上找不到原因
              (SELECT COALESCE(SUM(i.short_qty),0) FROM distribution_request_item i
                WHERE i.request_id=r.id) shortQty,
              (SELECT MAX(NULLIF(i.audit_note,'')) FROM distribution_request_item i
                WHERE i.request_id=r.id) auditNote
         ${from} WHERE ${w} ORDER BY r.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return {
      records: rows.map((r) => ({
        id: Number(r.id), requestNo: r.request_no,
        storeId: Number(r.store_id), storeName: r.store_name ?? `门店${r.store_id}`,
        fromStoreId: r.from_store_id ? Number(r.from_store_id) : null,
        distributionNo: r.distribution_no ?? undefined,
        totalQty: Number(r.total_qty ?? 0),
        // 被总部库存截断的缺口（0 表示按申请量足额配货）
        shortQty: Number(r.shortQty ?? 0), auditNote: r.auditNote || '',
        status: Number(r.status),
        statusText: REQ_STATUS_TEXT[Number(r.status)] ?? '未知',
        source: Number(r.source ?? 1),
        sourceText: REQ_SOURCE_TEXT[Number(r.source ?? 1)] || '手工',
        expectDate: ymd(r.expect_date) || undefined,
        remark: r.remark ?? undefined,
        createdAt: r.created_at, auditedAt: r.audited_at ?? undefined,
      })),
      total: Number(total), page, size,
    };
  }

  async requestDetail(id: number) {
    const r = await this.db.one<any>(
      'SELECT r.*, s.name store_name FROM distribution_request r LEFT JOIN store s ON s.id=r.store_id WHERE r.id=?', [id],
    );
    if (!r) throw new BizException(Code.PARAM_ERROR, '要货单不存在');
    const items = await this.db.query<any[]>(
      `SELECT i.*, p.name pname, p.sku psku, p.sale_price
       FROM distribution_request_item i LEFT JOIN product p ON p.id=i.product_id
       WHERE i.request_id=? ORDER BY i.id`, [id],
    );
    return {
      id: Number(r.id), requestNo: r.request_no,
      storeId: Number(r.store_id), storeName: r.store_name ?? `门店${r.store_id}`,
      fromStoreId: r.from_store_id ? Number(r.from_store_id) : null,
      distributionNo: r.distribution_no ?? undefined,
      totalQty: Number(r.total_qty ?? 0),
      status: Number(r.status), statusText: REQ_STATUS_TEXT[Number(r.status)] ?? '未知',
      source: Number(r.source ?? 1),
      sourceText: REQ_SOURCE_TEXT[Number(r.source ?? 1)] || '手工',
      expectDate: ymd(r.expect_date) || undefined,
      remark: r.remark ?? undefined, createdAt: r.created_at,
      items: items.map((i) => ({
        id: Number(i.id), productId: Number(i.product_id),
        productName: i.pname ?? i.product_name ?? `#${i.product_id}`,
        sku: i.psku ?? i.sku ?? undefined,
        qty: Number(i.qty), approvedQty: Number(i.approved_qty ?? 0),
        // 1.33.0 起审核时按总部库存截断会把缺口写回明细，这里一并返回，
        // 门店在单据详情里能直接看到「申请 10 / 实发 6 / 缺口 4 + 原因」
        shortQty: Number(i.short_qty ?? 0), auditNote: i.audit_note || '',
        salePrice: Number(i.sale_price ?? 0),
        suggestQty: i.suggest_qty === null || i.suggest_qty === undefined ? null : Number(i.suggest_qty),
        saleQty: i.sale_qty === null || i.sale_qty === undefined ? null : Number(i.sale_qty),
        stockQty: i.stock_qty === null || i.stock_qty === undefined ? null : Number(i.stock_qty),
        calcNote: i.calc_note || '',
        manualAdjusted: Number(i.manual_adjusted) === 1,
      })),
    };
  }

  /** 门店提交要货申请（draft=true 时先存草稿，不校验要货时段） */
  async createRequest(body: any) {
    const storeId = Number(body?.storeId) || currentStoreId();
    // 要货单的收货门店来自报文：门店账号传别店 id 就能把要货单建到别店，
    // 总部的配送计划、别店的待收货全跟着脏，所以先过门店范围再查门店档案。
    if (storeId > 0) assertStoreAccess(storeId);
    const store = await this.db.one<any>('SELECT * FROM store WHERE id=? AND is_deleted=0', [storeId]);
    if (!store) throw new BizException(Code.PARAM_ERROR, '要货门店不存在');
    // 门店档案「允许配送」+「要货时段」：没开配送不能要货，也不允许在时段外要货
    // 草稿先放过，提交（submitRequest）时再校验，避免门店盘点时被时段挡住
    const draft = body?.draft === true || Number(body?.status) === 0;
    if (!draft) await assertStoreRequest(this.db, storeId);
    if (!body?.items?.length) throw new BizException(Code.PARAM_ERROR, '要货明细不能为空');

    const hqId = await this.headquartersStoreId(this.db);
    const lines: Array<{
      productId: number; productName: string; sku: string | null; qty: Decimal;
      suggestQty: string | null; saleQty: string | null; stockQty: string | null;
      calcNote: string; manualAdjusted: number;
    }> = [];
    for (const it of body.items) {
      const productId = Number(it.productId);
      const qty = new Decimal(it.qty ?? 0);
      if (qty.lte(0)) throw new BizException(Code.PARAM_ERROR, '要货数量必须大于 0');
      const p = await this.db.one<any>('SELECT id,name,sku FROM product WHERE id=? AND is_deleted=0', [productId]);
      if (!p) throw new BizException(Code.PRODUCT_NOT_FOUND, `商品 #${productId} 不存在`);
      const num = (v: any) => (v === undefined || v === null || v === '' ? null : new Decimal(v).toString());
      const sug = num(it.suggestQty);
      const sameAsSuggest = sug !== null && new Decimal(sug).eq(qty);
      lines.push({
        productId, productName: p.name, sku: p.sku ?? null, qty,
        suggestQty: sug, saleQty: num(it.saleQty), stockQty: num(it.stockQty),
        calcNote: String(it.calcNote ?? '').slice(0, 255),
        manualAdjusted: it.manualAdjusted === true || it.manualAdjusted === 1 || (sug !== null && !sameAsSuggest) ? 1 : 0,
      });
    }
    const totalQty = lines.reduce((s, l) => s.add(l.qty), new Decimal(0));
    const requestNo = this.seq.orderNo(storeId, 'YH');
    const sourceRaw: any = body?.source;
    const source = typeof sourceRaw === 'number'
      ? Math.max(1, Math.min(4, Math.round(sourceRaw)))
      : (REQ_SOURCE_MAP[String(sourceRaw || 'manual')] || 1);
    return await this.db.transaction(async (tx) => {
      const id = await tx.insert('distribution_request', {
        store_id: storeId, request_no: requestNo, from_store_id: hqId,
        total_qty: totalQty.toString(), status: draft ? 0 : 1,
        source,
        expect_date: body?.expectDate || null,
        operator_id: currentUser().userId, remark: body?.remark ?? null,
        created_at: new Date(),
      });
      for (const l of lines) {
        await tx.insert('distribution_request_item', {
          request_id: id, product_id: l.productId, product_name: l.productName,
          sku: l.sku, qty: l.qty.toString(), approved_qty: '0.000',
          suggest_qty: l.suggestQty, sale_qty: l.saleQty, stock_qty: l.stockQty,
          calc_note: l.calcNote, manual_adjusted: l.manualAdjusted,
        });
      }
      return { id, requestNo, status: draft ? 0 : 1 };
    });
  }

  /** 草稿提交审核：校验门店要货资格与时段，状态 0 → 1 */
  async submitRequest(id: number) {
    const r = await this.db.one<any>('SELECT * FROM distribution_request WHERE id=?', [id]);
    if (!r) throw new BizException(Code.PARAM_ERROR, '要货单不存在');
    if (Number(r.status) !== 0) throw new BizException(Code.PARAM_ERROR, '只有草稿才能提交');
    const items = await this.db.query<any[]>(
      'SELECT id FROM distribution_request_item WHERE request_id=? AND qty>0', [id],
    );
    if (!items.length) throw new BizException(Code.PARAM_ERROR, '草稿里还没有商品，不能提交');
    await assertStoreRequest(this.db, Number(r.store_id));
    await this.db.update('distribution_request', id, { status: 1 });
    return { id, status: 1, requestNo: r.request_no };
  }

  /**
   * 总部审核要货申请：可调整审核数量，通过后直接生成一张待发货的配送单。
   * 审核数量为 0 的商品不进入配送单（表示总部无法供货）。
   */
  async auditRequest(id: number, body: any) {
    const r = await this.db.one<any>('SELECT * FROM distribution_request WHERE id=?', [id]);
    if (!r) throw new BizException(Code.PARAM_ERROR, '要货单不存在');
    if (Number(r.status) === 0) throw new BizException(Code.PARAM_ERROR, '这张还是草稿，门店没提交，不能审核');
    if (Number(r.status) !== 1) throw new BizException(Code.PARAM_ERROR, '该要货单已处理，不能重复审核');

    const items = await this.db.query<any[]>(
      'SELECT * FROM distribution_request_item WHERE request_id=? ORDER BY id', [id],
    );
    // 审核数量：body.items=[{itemId, approvedQty}]，未传则按申请量
    const approveMap = new Map<number, Decimal>();
    if (body?.items?.length) {
      for (const it of body.items) {
        approveMap.set(Number(it.itemId ?? it.id), new Decimal(it.approvedQty ?? it.qty ?? 0));
      }
    }
    const approved: Array<{ itemId: number; productId: number; productName: string; sku: string | null; qty: Decimal }> = [];
    // 审核数量为 0 的明细也要回写（表示总部不供货），但要等事务里再落库：
    // 以前这里在事务外直接 update，后面「库存不足 / 仓库没配」任一处抛错，
    // 单据还停在「待审核」，approved_qty 却已经被改掉，下次重审的默认值就成了被改过的数。
    const zeroItems: Array<{ itemId: number; qty: Decimal }> = [];
    for (const i of items) {
      const qty = approveMap.has(Number(i.id)) ? approveMap.get(Number(i.id))! : new Decimal(i.qty);
      if (qty.lt(0)) throw new BizException(Code.PARAM_ERROR, '审核数量不能为负');
      if (qty.gt(0)) {
        approved.push({
          itemId: Number(i.id),
          productId: Number(i.product_id), productName: i.product_name ?? `#${i.product_id}`,
          sku: i.sku ?? null, qty,
        });
      } else {
        zeroItems.push({ itemId: Number(i.id), qty });
      }
    }
    if (!approved.length) throw new BizException(Code.PARAM_ERROR, '审核数量全为 0，无法生成配送单');

    const hqId = Number(r.from_store_id) || (await this.headquartersStoreId(this.db)) || 3;
    const fromWh = await this.mainWarehouseId(this.db, hqId);
    const toWh = await this.mainWarehouseId(this.db, Number(r.store_id));
    if (!fromWh || !toWh) throw new BizException(Code.PARAM_ERROR, '总部或门店未配置仓库，无法配送');

    // 校验总部库存：一次 IN 查询把整批商品的可用量与成本价取回来，
    // 不再逐条查（要货单 100 行时以前是 100 次查询，插入明细时又重复查一遍成本价）。
    const pids = Array.from(new Set(approved.map((l) => l.productId)));
    const invRows = pids.length
      ? await this.db.query<any[]>(
        'SELECT product_id, available_quantity, cost_price FROM inventory WHERE warehouse_id=? AND product_id IN (?)',
        [fromWh, pids],
      )
      : [];
    const invMap = new Map<number, any>(invRows.map((x) => [Number(x.product_id), x]));

    // finalLines 里 qty 是「实际可发量」，approveQty 是「审核想发的量」，两者不一致就是被库存截断了
    const finalLines: Array<typeof approved[number] & { cost: Decimal; approveQty: Decimal }> = [];
    const shortage: string[] = [];
    for (const l of approved) {
      const inv = invMap.get(l.productId);
      const avail = new Decimal(inv?.available_quantity ?? 0);
      // 库存不足时按可用量截断（连锁配送常见做法：有多少发多少），成本价沿用同一行的值
      if (avail.lte(0)) { shortage.push(l.productName); continue; }
      const qty = Decimal.min(l.qty, avail);
      if (qty.lt(l.qty)) shortage.push(`${l.productName}(申请${l.qty.toString()}/可供${avail.toString()})`);
      finalLines.push({ ...l, qty, cost: new Decimal(inv?.cost_price ?? 0), approveQty: l.qty });
    }
    if (!finalLines.length) throw new BizException(Code.STOCK_NOT_ENOUGH, '总部中心仓无可供商品，无法配送');

    const totalQty = finalLines.reduce((s, l) => s.add(l.qty), new Decimal(0));
    // 单据金额 = 配送价 × 发货数量。1.34.5 起配送价单独成列（默认取成本价，未发货前可调），
    // 以前这里写死 '0.00'，导致「要货审核生成」的配送单永远没有金额，跟手工建单对不上。
    const totalAmount = finalLines.reduce((s, l) => s.add(l.qty.mul(l.cost)), new Decimal(0)).toDecimalPlaces(2);
    const distributionNo = this.seq.orderNo(hqId, 'PS');
    const store = await this.db.one<any>('SELECT name FROM store WHERE id=?', [Number(r.store_id)]);
    const hqStore = await this.db.one<any>('SELECT name FROM store WHERE id=?', [hqId]);

    return await this.db.transaction(async (tx) => {
      // 先在事务里「抢单」：状态从待审核(1)条件更新到已处理(2)。
      // 上面那次 SELECT 没有行锁，双击或两个人同时审都能读到 status=1，
      // 以前末尾才 update 状态，于是同一张要货单能生成两张配送单，各自发货时各扣一次总部库存。
      // 抢不到（affectedRows=0）说明已经被人处理过，直接退出，不再往下建单。
      const claim: any = await tx.execute(
        `UPDATE distribution_request SET status=2, distribution_no=?, audited_at=NOW()
          WHERE id=? AND status=1`,
        [distributionNo, id],
      );
      if (!Number(claim?.affectedRows || 0)) {
        throw new BizException(Code.PARAM_ERROR, '该要货单已被处理（可能刚被其他账号审核过），请刷新后再看');
      }
      // 审核数量落到明细上：审核数量 0 的也写（表示总部不供货），全部在事务内做
      for (const it of approved) {
        await tx.update('distribution_request_item', it.itemId, { approved_qty: it.qty.toString() });
      }
      for (const it of zeroItems) {
        await tx.update('distribution_request_item', it.itemId, {
          approved_qty: '0', audit_note: '总部不供货（审核数量 0）',
        });
      }

      const distId = await tx.insert('distribution_order', {
        store_id: hqId, to_store_id: Number(r.store_id),
        from_warehouse_id: fromWh, to_warehouse_id: toWh,
        from_store_name: hqStore?.name ?? '总部', to_store_name: store?.name ?? `门店${r.store_id}`,
        distribution_no: distributionNo, type: 1,
        related_request_no: r.request_no,
        total_qty: totalQty.toString(), total_amount: totalAmount.toString(),
        status: 1, operator_id: currentUser().userId,
        remark: `由要货单 ${r.request_no} 审核生成`, created_at: new Date(),
      });
      for (const l of finalLines) {
        await tx.insert('distribution_order_item', {
          distribution_id: distId, product_id: l.productId, product_name: l.productName,
          sku: l.sku, send_qty: l.qty.toString(), receive_qty: '0.000', diff_qty: '0.000',
          cost_price: l.cost.toFixed(2),
          // 配送价默认就等于成本价（直营内部不加价），后续未发货前可在配送单上人工调整
          price: l.cost.toFixed(2),
        });
        // 总部库存不足被截断的，把实际可发数量回写到要货单明细（1.33.0）。
        // 以前要货单上 approved_qty 还是申请量，门店只看到「申请 10 收到 6」，
        // 单据上看不出为什么少，也不知道是库存不够还是审核少批。
        // 按 itemId 定位明细（同一商品可能在要货单上出现两行，按 productId 找会写错行）。
        if (l.qty.lt(l.approveQty)) {
          const shortQty = l.approveQty.sub(l.qty);
          await tx.execute(
            `UPDATE distribution_request_item
                SET approved_qty=?, short_qty=?, audit_note=?
              WHERE id=?`,
            [
              l.qty.toString(), shortQty.toString(),
              `总部库存不足：审核 ${l.approveQty.toString()}，实发 ${l.qty.toString()}，缺口 ${shortQty.toString()}`,
              l.itemId,
            ],
          );
        }
      }
      // 状态已经在事务开头抢单时置成 2，这里不再重复更新
      return { id: distId, distributionNo, requestNo: r.request_no, shortage };
    });
  }

  async cancelRequest(id: number) {
    const r = await this.db.one<any>('SELECT * FROM distribution_request WHERE id=?', [id]);
    if (!r) throw new BizException(Code.PARAM_ERROR, '要货单不存在');
    if (Number(r.status) === 3) throw new BizException(Code.PARAM_ERROR, '已完成的要货单不能取消');
    if (Number(r.status) === 2) throw new BizException(Code.PARAM_ERROR, '已生成配送单，请处理配送单');
    await this.db.update('distribution_request', id, { status: 4 });
    return { id, status: 4 };
  }

  // ============================================================
  // 内部：库存增减与流水
  // ============================================================

  /** 调出：扣减调出仓并写 type=8 流水，返回流水单号 */
  private async doOut(
    tx: DbLike, distId: number, storeId: number, fromWh: number, toWh: number,
    lines: Array<{ productId: number; productName: string; sku: string | null; qty: Decimal; cost: Decimal }>,
    relatedNo: string,
  ): Promise<string> {
    const changeNo = this.seq.orderNo(storeId, 'DC');
    let totalQty = new Decimal(0);
    let totalAmount = new Decimal(0);
    // 成本口径一单只读一次；调出时哪些商品要动批次账按同一口径判（与销售出库一致）
    const method = await this.batch.method(tx);
    // 每个商品扣到的第一批号，写进出库明细，方便顺批号追来源
    const batchOf = new Map<number, string>();
    for (const l of lines) {
      const inv = await tx.one<any>(
        'SELECT * FROM inventory WHERE warehouse_id=? AND product_id=?', [fromWh, l.productId],
      );
      if (!inv) throw new BizException(Code.STOCK_NOT_ENOUGH, `商品「${l.productName}」在调出仓没有库存`);
      const avail = new Decimal(inv.available_quantity ?? 0);
      if (avail.lt(l.qty)) {
        throw new BizException(
          Code.STOCK_NOT_ENOUGH,
          `商品「${l.productName}」调出仓可用 ${avail.toString()}，不足 ${l.qty.toString()}`,
        );
      }
      await tx.execute(
        'UPDATE inventory SET quantity=quantity-?, available_quantity=available_quantity-? WHERE id=?',
        [l.qty.toString(), l.qty.toString(), inv.id],
      );
      // 1.46.1：调拨出库必须同步扣批次账。以前只改 inventory，源仓批次结存比库存多，
      // 下次销售 FIFO 会去扣「其实已经调走」的批，出库成本就串了。
      // 先按出库前的库存补一条期初批（仅该商品该仓一条批次都没有时生效），再先进先出扣。
      if (await this.batch.managed(tx, l.productId, method)) {
        const batchStoreId = Number(inv.store_id) || storeId;
        await this.batch.ensureOpening(tx, {
          storeId: batchStoreId, warehouseId: fromWh, productId: l.productId,
          qty: new Decimal(inv.quantity ?? 0), price: new Decimal(inv.cost_price ?? 0),
        });
        const { hits } = await this.batch.deductFifo(tx, {
          storeId: batchStoreId, warehouseId: fromWh, productId: l.productId, qty: l.qty,
        });
        if (hits.length) batchOf.set(l.productId, hits[0].batchNo);
      }
      totalQty = totalQty.add(l.qty);
      totalAmount = totalAmount.add(l.qty.mul(l.cost));
    }
    const changeId = await tx.insert('stock_change_order', {
      store_id: storeId, change_no: changeNo, type: 8,
      warehouse_id: fromWh, to_warehouse_id: toWh, related_no: relatedNo,
      total_qty: totalQty.toString(), total_amount: totalAmount.toDecimalPlaces(2).toString(),
      status: 2, operator_id: currentUser().userId,
      remark: `调拨出库 ${relatedNo}`, created_at: new Date(),
    });
    for (const l of lines) {
      await tx.insert('stock_change_item', {
        change_id: changeId, store_id: storeId, product_id: l.productId,
        qty: l.qty.toString(), cost_price: l.cost.toFixed(2),
        amount: l.qty.mul(l.cost).toDecimalPlaces(2).toString(),
        batch_no: batchOf.get(l.productId) ?? null,
      });
    }
    return changeNo;
  }

  /** 调入：增加调入仓并写 type=9 流水，返回流水单号 */
  private async doIn(
    tx: DbLike, distId: number, storeId: number, toWh: number, fromWh: number,
    lines: Array<{ productId: number; productName: string; sku: string | null; qty: Decimal; cost: Decimal }>,
    relatedNo: string,
  ): Promise<string> {
    const changeNo = this.seq.orderNo(storeId, 'DR');
    let totalQty = new Decimal(0);
    let totalAmount = new Decimal(0);
    // 调入侧同样只在「按批管理」的商品上动批次账（口径见 batch.service 文件头）
    const method = await this.batch.method(tx);
    const batchOf = new Map<number, string>();
    for (const [idx, l] of lines.entries()) {
      const inv = await tx.one<any>(
        'SELECT * FROM inventory WHERE warehouse_id=? AND product_id=?', [toWh, l.productId],
      );
      if (inv) {
        const oldQty = new Decimal(inv.quantity ?? 0);
        const newQty = oldQty.add(l.qty);
        const oldCost = new Decimal(inv.cost_price ?? 0);
        // 内部调拨按调出方成本入账，移动加权保持口径一致
        const cost = newQty.gt(0)
          ? oldQty.mul(oldCost).add(l.qty.mul(l.cost)).div(newQty).toDecimalPlaces(2)
          : oldCost;
        await tx.update('inventory', Number(inv.id), {
          store_id: storeId,
          quantity: newQty.toString(),
          available_quantity: new Decimal(inv.available_quantity ?? 0).add(l.qty).toString(),
          cost_price: cost.toString(),
        });
      } else {
        await tx.insert('inventory', {
          store_id: storeId, warehouse_id: toWh, product_id: l.productId,
          quantity: l.qty.toString(), locked_quantity: '0.000', available_quantity: l.qty.toString(),
          cost_price: l.cost.toFixed(2), safety_stock: '0.000',
        });
      }
      // 1.46.1：调入侧按「调拨单号 + 行号」建批，数量和库存同步加，批次结存合计不再比库存少。
      // 调拨明细本身不带批号，目标仓这边是新批号，靠 source_no 追回调拨单；
      // 源仓本来就缺批次账的老库存，出库侧兜成「无批次一段」，这里照数量补批，两边合计能对上。
      if (await this.batch.managed(tx, l.productId, method)) {
        const no = this.batch.batchNoOf(relatedNo, idx + 1, 'DB');
        await this.batch.addIn(tx, {
          storeId, warehouseId: toWh, productId: l.productId, batchNo: no,
          qty: l.qty, price: l.cost, sourceType: 5, sourceNo: relatedNo,
        });
        batchOf.set(l.productId, no);
      }
      totalQty = totalQty.add(l.qty);
      totalAmount = totalAmount.add(l.qty.mul(l.cost));
    }
    const changeId = await tx.insert('stock_change_order', {
      store_id: storeId, change_no: changeNo, type: 9,
      warehouse_id: toWh, to_warehouse_id: fromWh, related_no: relatedNo,
      total_qty: totalQty.toString(), total_amount: totalAmount.toDecimalPlaces(2).toString(),
      status: 2, operator_id: currentUser().userId,
      remark: `调拨入库 ${relatedNo}`, created_at: new Date(),
    });
    for (const l of lines) {
      await tx.insert('stock_change_item', {
        change_id: changeId, store_id: storeId, product_id: l.productId,
        qty: l.qty.toString(), cost_price: l.cost.toFixed(2),
        amount: l.qty.mul(l.cost).toDecimalPlaces(2).toString(),
        batch_no: batchOf.get(l.productId) ?? null,
      });
    }
    return changeNo;
  }

  /** 往来账（party_type 2=门店；change_type 3=配送/调拨往来）
   *  2026-12-22：改成走 addSettleLedger（余额表 + FOR UPDATE 行锁），
   *  原来「读最后一行 balance_after 再相加」在两单并发时会算出同一个基准，
   *  台账余额跳变甚至倒退，而且从来不更新 settle_account。 */
  private async applySettleLedger(
    tx: DbLike, storeId: number, partyType: number, partyId: number,
    changeType: number, amount: Decimal, relatedNo: string, remark: string,
  ) {
    await addSettleLedger(tx, {
      storeId, partyType, partyId, changeType, amount, relatedNo, remark,
    });
  }
}
