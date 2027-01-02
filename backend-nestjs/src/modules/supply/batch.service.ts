/**
 * 批次核心（真批次核算 · 先进先出 · 批次结算）
 *
 * 管什么：
 *  - 一张 inventory_batch（批次结存）+ product.batch_manage / product_category.batch_manage 两级开关；
 *  - 全局成本口径放 sys_config.cost_method：'batch' = 全部商品按批（默认全开），
 *    'moving' = 默认按移动加权，只有商品或品类把 batch_manage 打开才按批（老客户零影响）；
 *  - 入库落批（同批号累加、价格加权），出库按 in_date 先进先出逐批扣，扣出来的每一段都带批次成本。
 *
 * 关键口径（改动这里之前先把这几条想清楚，不然毛利会歪）：
 *  1. 库存数量永远以 inventory.quantity 为准，批次结存只是它的「拆解账」，两者必须同步加同步减；
 *  2. 批次成本只用于「出库成本」和「批次结存金额」；inventory.cost_price 仍按移动加权维护，
 *     作为「批次扣完还不够」那一段的兜底成本，所以老口径不会被打断；
 *  3. 同批号再入库（补货、二次到货）按数量加权更新批次单价，不新建行，避免同批次两个价；
 *  4. 批号由来源单号生成，不让人手工录（手工录必重、必冲突）；没有来源单号时按时间戳兜底；
 *  5. 不加唯一键：客户机上可能已有脏数据，唯一键会让启动迁移失败、整站起不来，
 *     业务侧统一「先 SELECT ... FOR UPDATE 再改」，同一批号只会有被锁住的那一行在动。
 */
import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbLike } from '../../infra/db';

/** 成本核算口径：批次核算 / 移动加权平均 */
export type CostMethod = 'batch' | 'moving';

/** 一次出库命中的批次段 */
export interface BatchHit {
  batchNo: string;
  qty: Decimal;
  cost: Decimal;
}

/** 原出库明细的一段（退货按段退回用） */
export interface OutSegment {
  warehouseId: number;
  batchNo: string | null;
  qty: Decimal;
  price: Decimal;
}

/** 退货回加的一笔分摊（仓库 + 批号 + 数量 + 该批成本） */
export interface SegmentRestore {
  warehouseId: number;
  batchNo: string | null;
  qty: Decimal;
  price: Decimal;
}

@Injectable()
export class BatchService {
  /**
   * 读全局成本核算口径（初始化设置里选的那个）。
   * 只有明确选了「批次」才返回 batch，缺值/写错一律按移动加权，避免老站突然改口径。
   */
  async method(db: DbLike): Promise<CostMethod> {
    const row = await db.one<any>(
      `SELECT config_value FROM sys_config WHERE store_id=0 AND config_key='cost_method' LIMIT 1`, [],
    );
    return String(row?.config_value || '') === 'batch' ? 'batch' : 'moving';
  }

  /**
   * 这个商品这一刻要不要按批管理：
   *  - 全局口径 = 批次 → 全部按批（商品开关不看）；
   *  - 全局口径 = 移动加权 → 商品自己开了，或它所属品类开了，才按批。
   */
  async managed(db: DbLike, productId: number, method: CostMethod): Promise<boolean> {
    if (method === 'batch') return true;
    const row = await db.one<any>(
      `SELECT p.batch_manage, c.batch_manage AS cat_batch
         FROM product p LEFT JOIN product_category c ON c.id = p.category_id
        WHERE p.id = ? LIMIT 1`,
      [productId],
    );
    return Number(row?.batch_manage ?? 0) === 1 || Number(row?.cat_batch ?? 0) === 1;
  }

  /**
   * 生成批号：来源单号后 6 位 + 行号，形如 「01B275-2」。
   * 单号本身已含门店与日期序列，取后 6 位足够区分同一天的多张单；
   * 没有来源单号（报损、盘盈这类内部入库）就用时间戳，保证唯一。
   */
  batchNoOf(sourceNo: string | undefined | null, lineNo: number, prefix = 'NB'): string {
    const s = String(sourceNo || '').replace(/[^0-9A-Za-z]/g, '');
    const tail = s ? s.slice(-6) : `${prefix}${new Date().toISOString().replace(/[-:T.Z]/g, '').slice(2, 14)}`;
    return `${tail}-${Math.max(1, Number(lineNo) || 1)}`;
  }

  /**
   * 入库落批（收货、退货入库、盘盈、调拨入）。
   * 同批号已存在 → 数量累加、入库数量累加、单价按数量加权（补货同批不同价不会出现两个价）。
   * amount 是结存金额冗余，每次按「结存数量 × 批次单价」重算，保证与数量口径一致。
   */
  async addIn(tx: DbLike, p: {
    storeId: number; warehouseId: number; productId: number;
    batchNo: string; qty: Decimal; price: Decimal;
    productionDate?: string | null; expireDate?: string | null;
    sourceType?: number; sourceNo?: string | null;
  }): Promise<string> {
    const qty = new Decimal(p.qty ?? 0);
    if (qty.lte(0)) return p.batchNo;
    const price = new Decimal(p.price ?? 0);
    const cur = await tx.one<any>(
      `SELECT id, quantity, in_qty, cost_price FROM inventory_batch
        WHERE store_id=? AND warehouse_id=? AND product_id=? AND batch_no=? FOR UPDATE`,
      [p.storeId, p.warehouseId, p.productId, p.batchNo],
    );
    if (cur) {
      const oldQty = new Decimal(cur.quantity ?? 0);
      const newQty = oldQty.add(qty);
      // 同批补货：按数量加权，旧结存为 0 时直接用新价（避免 0 除）
      const oldCost = new Decimal(cur.cost_price ?? 0);
      const cost = newQty.gt(0)
        ? oldQty.mul(oldCost).add(qty.mul(price)).div(newQty).toDecimalPlaces(4)
        : price;
      await tx.update('inventory_batch', cur.id, {
        quantity: newQty.toString(),
        in_qty: new Decimal(cur.in_qty ?? 0).add(qty).toString(),
        cost_price: cost.toDecimalPlaces(2).toString(),
        amount: newQty.mul(cost).toDecimalPlaces(2).toString(),
        status: 1,
      });
      return p.batchNo;
    }
    await tx.insert('inventory_batch', {
      store_id: p.storeId, warehouse_id: p.warehouseId, product_id: p.productId,
      batch_no: p.batchNo,
      quantity: qty.toString(), in_qty: qty.toString(),
      amount: qty.mul(price).toDecimalPlaces(2).toString(),
      cost_price: price.toDecimalPlaces(2).toString(),
      production_date: p.productionDate || null, expire_date: p.expireDate || null,
      in_date: new Date(), source_type: p.sourceType ?? 1, source_no: p.sourceNo || null,
      status: 1,
    });
    return p.batchNo;
  }

  /**
   * 出库按先进先出扣批。
   * 返回命中的每一段（批号 + 数量 + 该批单价）与「批次不够的剩余量」：
   *  - 剩余量由调用方按老办法处理（记无批次、用 inventory.cost_price 兜底，或直接拦库存不足）；
   *  - 结存扣到 0 的批次把 status 置 0，报表里就不会再挂一行 0 结存。
   * 注意：调用方必须已经在同一事务里扣过 inventory（行锁在本事务内有效）。
   */
  async deductFifo(tx: DbLike, p: {
    storeId: number; warehouseId: number; productId: number; qty: Decimal;
  }): Promise<{ hits: BatchHit[]; remain: Decimal }> {
    const hits: BatchHit[] = [];
    let remain = new Decimal(p.qty ?? 0);
    if (remain.lte(0)) return { hits, remain };
    const rows = await tx.query<any[]>(
      `SELECT id, batch_no, quantity, cost_price FROM inventory_batch
        WHERE store_id=? AND warehouse_id=? AND product_id=? AND quantity>0
        ORDER BY in_date ASC, id ASC FOR UPDATE`,
      [p.storeId, p.warehouseId, p.productId],
    );
    for (const r of rows) {
      if (remain.lte(0)) break;
      const available = new Decimal(r.quantity ?? 0);
      if (available.lte(0)) continue;
      const take = Decimal.min(available, remain);
      const cost = new Decimal(r.cost_price ?? 0);
      const left = available.minus(take);
      await tx.update('inventory_batch', Number(r.id), {
        quantity: left.toString(),
        amount: left.mul(cost).toDecimalPlaces(2).toString(),
        status: left.lte(0) ? 0 : 1,
      });
      hits.push({ batchNo: String(r.batch_no), qty: take, cost });
      remain = remain.minus(take);
    }
    return { hits, remain };
  }

  /**
   * 退货回批（老包装）：按新批入库。
   *
   * 注意：这里走的是 addIn，会把 in_qty（累计入库数量）一起加上，
   * 只适合「同批补货」；销售退货请用 addBackAtCost（只加结存、不改单价、不抬累计入库）。
   */
  async addBack(tx: DbLike, p: {
    storeId: number; warehouseId: number; productId: number;
    batchNo?: string | null; qty: Decimal; price: Decimal;
    sourceType?: number; sourceNo?: string | null; lineNo?: number;
  }): Promise<string> {
    const no = p.batchNo || this.batchNoOf(p.sourceNo, p.lineNo ?? 1, 'TH');
    return this.addIn(tx, { ...p, batchNo: no });
  }

  /**
   * 退货「按原出库段」分摊（纯计算，便于单测）。
   *
   * 为什么要有这一条：一笔销售如果是从两个批次凑出来的，退款时把整笔数量压回「最后出库的那一批」，
   * 就会出现「A 批欠账、B 批多货」，而且 addBack 走 addIn 的同批加权，会把 B 批的单价也改掉 ——
   * 历史批成本和门店毛利报表都跟着偏。正确做法是按当初出库的每一段原样退回：哪个批号出的、
   * 多少数量、多少成本，就退回哪里，单价不动。
   *
   * 参数：
   *  - segments：原出库明细（按出库顺序排好，每段带仓库 / 批号 / 数量 / 成本）
   *  - qty：本次要退的数量
   *  - skip：本行在这之前已经退过的数量（同一订单行多次部分退货时，不能重复退到同一段）
   *  - fallback：出库流水缺失（老单、手工单）时的兜底仓库与成本，按新批退回
   */
  allocBack(segments: OutSegment[], qty: Decimal, skip: Decimal, fallback: { warehouseId: number; price: Decimal }): SegmentRestore[] {
    const out: SegmentRestore[] = [];
    let left = new Decimal(qty ?? 0);
    if (left.lte(0)) return out;
    let rest = new Decimal(skip ?? 0).lt(0) ? new Decimal(0) : new Decimal(skip ?? 0);
    for (const seg of segments || []) {
      if (left.lte(0)) break;
      let segQty = new Decimal(seg.qty ?? 0);
      if (segQty.lte(0)) continue;
      // 先跳过前面已经退掉的数量，剩下的才是这一段还能退的额度
      if (rest.gte(segQty)) { rest = rest.minus(segQty); continue; }
      if (rest.gt(0)) { segQty = segQty.minus(rest); rest = new Decimal(0); }
      if (segQty.lte(0)) continue;
      const take = Decimal.min(segQty, left);
      left = left.minus(take);
      out.push({ warehouseId: seg.warehouseId, batchNo: seg.batchNo, qty: take, price: new Decimal(seg.price ?? 0) });
    }
    // 还有剩余说明出库流水对不上（老单、改过单、跨店调拨），退回兜底仓库的新批，至少数量对得上
    if (left.gt(0)) {
      out.push({ warehouseId: fallback.warehouseId, batchNo: null, qty: left, price: new Decimal(fallback.price ?? 0) });
    }
    return out;
  }

  /**
   * 退货回批「原价回加」（配合 allocBack 用：一个分摊段调一次）。
   *
   * 和 addIn 的区别只有一处，但很关键：**不改批次单价**。
   *  - addIn 是「同批补货」，新货不同价要按数量加权，所以会重算 cost_price；
   *  - 这里是「原货退回」，货就是当初从这批出去的，单价本来就是批单价，加权只会把历史成本搅乱，
   *    所以数量加上去、单价保持原值、amount 按「新数量 × 原单价」重算（金额口径仍自洽）。
   * 原批结存被扣空（status=0）时回加后恢复 status=1；原批行缺失（被清理）就按回退价新建一批。
   */
  async addBackAtCost(tx: DbLike, p: {
    storeId: number; warehouseId: number; productId: number;
    batchNo?: string | null; qty: Decimal; price: Decimal;
    sourceType?: number; sourceNo?: string | null; lineNo?: number;
  }): Promise<string> {
    const no = p.batchNo || this.batchNoOf(p.sourceNo, p.lineNo ?? 1, 'TH');
    const qty = new Decimal(p.qty ?? 0);
    if (qty.lte(0)) return no;
    const price = new Decimal(p.price ?? 0);
    const cur = await tx.one<any>(
      `SELECT id, quantity, in_qty, cost_price FROM inventory_batch
        WHERE store_id=? AND warehouse_id=? AND product_id=? AND batch_no=? FOR UPDATE`,
      [p.storeId, p.warehouseId, p.productId, no],
    );
    if (cur) {
      const newQty = new Decimal(cur.quantity ?? 0).add(qty);
      // 原批单价为 0（期初没录价）才用回退价兜底，否则一律保持原值
      const keep = new Decimal(cur.cost_price ?? 0);
      const unit = keep.gt(0) ? keep : price;
      // 1.54.5：退货回加只加「结存数量」，不动 in_qty（累计入库数量）。
      // 以前这里连 in_qty 一起加，退了 5 件看起来就像又进货 5 件，
      // 「批次结存 / 入库汇总」把退货算成入库，累计入库永久虚高。
      await tx.update('inventory_batch', cur.id, {
        quantity: newQty.toString(),
        cost_price: unit.toDecimalPlaces(2).toString(),
        amount: newQty.mul(unit).toDecimalPlaces(2).toString(),
        status: 1,
      });
      return no;
    }
    // 退货没有原批可退（老单、原批被清理）时新建一行「退货批」：
    // 只记结存数量，in_qty 记 0 —— 退货不是进货，累计入库数量不能跟着涨（1.54.5）
    await tx.insert('inventory_batch', {
      store_id: p.storeId, warehouse_id: p.warehouseId, product_id: p.productId, batch_no: no,
      quantity: qty.toString(), in_qty: '0.000',
      amount: qty.mul(price).toDecimalPlaces(2).toString(),
      cost_price: price.toDecimalPlaces(2).toString(),
      production_date: null, expire_date: null, in_date: new Date(),
      source_type: p.sourceType ?? 5, source_no: p.sourceNo || null, status: 1,
    });
    return no;
  }

  /**
   * 补期初批（1.46.0）：
   * 商品原来是移动加权、库存已有数但没有任何批次行，一旦按批管理就必须先给它一条「期初」批，
   * 否则先进先出从空批次里扣，批次结存与库存总量永远差一截。
   * 已经有批次行的商品直接跳过，绝不覆盖真批次。
   */
  async ensureOpening(tx: DbLike, p: {
    storeId: number; warehouseId: number; productId: number; qty: Decimal; price: Decimal;
  }): Promise<void> {
    const qty = new Decimal(p.qty ?? 0);
    if (qty.lte(0)) return;
    const has = await tx.one<any>(
      `SELECT id FROM inventory_batch
        WHERE store_id=? AND warehouse_id=? AND product_id=? LIMIT 1`,
      [p.storeId, p.warehouseId, p.productId],
    );
    if (has) return;
    await this.addIn(tx, {
      storeId: p.storeId, warehouseId: p.warehouseId, productId: p.productId,
      batchNo: '期初', qty, price: p.price, sourceType: 0, sourceNo: null,
    });
  }

  /**
   * 批次结存查询（供界面/报表）：按商品、仓库、批号过滤，只列有结存的。
   * storeId=0 表示不限制门店（总部视角）。
   */
  async list(db: DbLike, f: {
    storeId?: number; warehouseId?: number; productId?: number;
    keyword?: string; onlyStock?: boolean; limit?: number;
  } = {}): Promise<any[]> {
    const where: string[] = [];
    const params: any[] = [];
    if (f.storeId) { where.push('b.store_id=?'); params.push(f.storeId); }
    if (f.warehouseId) { where.push('b.warehouse_id=?'); params.push(f.warehouseId); }
    if (f.productId) { where.push('b.product_id=?'); params.push(f.productId); }
    if (f.keyword) {
      where.push('(b.batch_no LIKE ? OR p.name LIKE ? OR p.sku LIKE ? OR p.barcode=?)');
      const like = `%${f.keyword}%`;
      params.push(like, like, like, f.keyword);
    }
    if (f.onlyStock !== false) where.push('b.quantity>0');
    const sql = `SELECT b.id, b.store_id, b.warehouse_id, b.product_id, b.batch_no,
                        b.quantity, b.in_qty, b.cost_price, b.amount,
                        DATE_FORMAT(b.production_date,'%Y-%m-%d') production_date,
                        DATE_FORMAT(b.expire_date,'%Y-%m-%d') expire_date,
                        DATE_FORMAT(b.in_date,'%Y-%m-%d %H:%i') in_date,
                        b.source_type, b.source_no, b.status,
                        p.name product_name, p.sku, p.barcode, w.name warehouse_name
                   FROM inventory_batch b
                   JOIN product p ON p.id=b.product_id
                   LEFT JOIN warehouse w ON w.id=b.warehouse_id
                  ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                  ORDER BY b.in_date ASC, b.id ASC
                  LIMIT ${Math.min(Math.max(Number(f.limit) || 200, 1), 2000)}`;
    const rows = await db.query<any[]>(sql, params);
    return rows.map((r) => ({
      id: Number(r.id), storeId: Number(r.store_id), warehouseId: Number(r.warehouse_id),
      warehouseName: r.warehouse_name || '-', productId: Number(r.product_id),
      productName: r.product_name, sku: r.sku, barcode: r.barcode,
      batchNo: r.batch_no, quantity: Number(r.quantity), inQty: Number(r.in_qty ?? 0),
      outQty: Number((Number(r.in_qty ?? 0) - Number(r.quantity || 0)).toFixed(3)),
      costPrice: Number(r.cost_price ?? 0), amount: Number(r.amount ?? 0),
      productionDate: r.production_date || '', expireDate: r.expire_date || '',
      inDate: r.in_date || '', sourceType: Number(r.source_type ?? 1),
      sourceNo: r.source_no || '', status: Number(r.status ?? 1),
    }));
  }
}
