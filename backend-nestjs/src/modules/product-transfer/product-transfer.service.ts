import { Injectable } from '@nestjs/common';
import { DbService, DbLike } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
import { currentStoreId, currentUser, requirePerm } from '../../common/context';
import { BizException, Code } from '../../common/result';
import { logDocTransition } from '../../common/doc-flow';

const STATUS_TEXT: Record<number, string> = { 1: '待审核', 2: '已生效', 3: '已作废' };

function fmtDt(v: any): string {
  if (!v) return '';
  const d = v instanceof Date ? v : new Date(v);
  if (isNaN(d.getTime())) return String(v);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function num(v: any): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 商品转供应商单
 *
 * 用途：供应商要改经营方式（购销 / 联营 / 代销）时，得先把挂在它名下的商品转到别家。
 * 为什么单据化：换供应商动的是商品主数据，一次几十上百个，必须留痕、必须审核，
 * 不能靠人在商品档案里一个个改（改漏一个，供应商的经营方式就核验不过）。
 *
 * 硬规则：商品库存必须为 0 才能转。库存怎么清（盘点、退货、报损、调拨）是用户自己的事，
 * 本单只管「换供应商」，不碰库存。
 */
@Injectable()
export class ProductTransferService {
  constructor(private db: DbService, private seq: SequenceService) {}

  /** 每个商品的全部门店库存合计（转供应商看的是全局，不是某一个门店） */
  private async stocksOf(productIds: number[]): Promise<Map<number, number>> {
    const map = new Map<number, number>();
    if (!productIds.length) return map;
    const rows = await this.db.query<any[]>(
      `SELECT product_id, SUM(quantity) qty FROM inventory WHERE product_id IN (?) GROUP BY product_id`,
      [productIds],
    );
    for (const r of rows) map.set(Number(r.product_id), num(r.qty));
    return map;
  }

  async list(q: any = {}, page = 1, size = 20) {
    const where: string[] = ['1=1'];
    const params: any[] = [];
    if (q.keyword) {
      where.push('(t.transfer_no LIKE ? OR fs.name LIKE ? OR ts.name LIKE ?)');
      const k = `%${String(q.keyword).trim()}%`;
      params.push(k, k, k);
    }
    if (q.status) { where.push('t.status=?'); params.push(Number(q.status)); }
    if (q.toSupplierId) { where.push('t.to_supplier_id=?'); params.push(Number(q.toSupplierId)); }
    if (q.fromSupplierId) { where.push('t.from_supplier_id=?'); params.push(Number(q.fromSupplierId)); }
    const w = where.join(' AND ');
    const total = Number(((await this.db.one<any>(
      `SELECT COUNT(*) c FROM product_supplier_transfer t
         LEFT JOIN supplier fs ON fs.id=t.from_supplier_id
         LEFT JOIN supplier ts ON ts.id=t.to_supplier_id WHERE ${w}`, params)) || {}).c || 0);
    const rows = await this.db.query<any[]>(
      `SELECT t.*, fs.name from_supplier_name, ts.name to_supplier_name
         FROM product_supplier_transfer t
         LEFT JOIN supplier fs ON fs.id=t.from_supplier_id
         LEFT JOIN supplier ts ON ts.id=t.to_supplier_id
        WHERE ${w} ORDER BY t.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return {
      total, page, size,
      records: rows.map((r) => ({
        id: Number(r.id), transferNo: r.transfer_no,
        fromSupplierId: Number(r.from_supplier_id || 0), fromSupplierName: r.from_supplier_name || '',
        toSupplierId: Number(r.to_supplier_id || 0), toSupplierName: r.to_supplier_name || '',
        itemCount: Number(r.item_count || 0), totalStock: num(r.total_stock),
        status: Number(r.status || 1), statusText: STATUS_TEXT[Number(r.status || 1)] || '-',
        remark: r.remark || '',
        createdByName: r.created_by_name || '', createdAt: fmtDt(r.created_at),
        auditedByName: r.audited_by_name || '', auditedAt: fmtDt(r.audited_at),
      })),
    };
  }

  async detail(id: number) {
    const h = await this.db.one<any>(
      `SELECT t.*, fs.name from_supplier_name, ts.name to_supplier_name
         FROM product_supplier_transfer t
         LEFT JOIN supplier fs ON fs.id=t.from_supplier_id
         LEFT JOIN supplier ts ON ts.id=t.to_supplier_id WHERE t.id=?`, [Number(id)],
    );
    if (!h) throw new BizException(Code.PARAM_ERROR, '转供应商单不存在');
    const items = await this.db.query<any[]>(
      `SELECT i.*, p.name live_name, p.sku live_sku, p.supplier_id live_supplier_id
         FROM product_supplier_transfer_item i LEFT JOIN product p ON p.id=i.product_id
        WHERE i.transfer_id=? ORDER BY i.id`, [Number(id)],
    );
    const stocks = await this.stocksOf(items.map((i) => Number(i.product_id)));
    return {
      id: Number(h.id), transferNo: h.transfer_no,
      fromSupplierId: Number(h.from_supplier_id || 0), fromSupplierName: h.from_supplier_name || '',
      toSupplierId: Number(h.to_supplier_id || 0), toSupplierName: h.to_supplier_name || '',
      status: Number(h.status || 1), statusText: STATUS_TEXT[Number(h.status || 1)] || '-',
      remark: h.remark || '', createdByName: h.created_by_name || '', createdAt: fmtDt(h.created_at),
      auditedByName: h.audited_by_name || '', auditedAt: fmtDt(h.audited_at),
      items: items.map((i) => {
        const stock = stocks.has(Number(i.product_id)) ? stocks.get(Number(i.product_id))! : 0;
        return {
          id: Number(i.id), productId: Number(i.product_id),
          productName: i.live_name || i.product_name || '', sku: i.live_sku || i.sku || '',
          barcode: i.barcode || '', stock,
          supplierChanged: Number(i.live_supplier_id || 0) !== Number(i.from_supplier_id || 0),
        };
      }),
    };
  }

  /** 选商品用：只列还能转的（未删除），库存一起带出来给前端提示 */
  async productOptions(q: any = {}, page = 1, size = 50) {
    const where: string[] = ['p.is_deleted=0'];
    const params: any[] = [];
    if (q.keyword) {
      where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?)');
      const k = `%${String(q.keyword).trim()}%`;
      params.push(k, k, k);
    }
    if (q.supplierId) { where.push('p.supplier_id=?'); params.push(Number(q.supplierId)); }
    const w = where.join(' AND ');
    const total = Number(((await this.db.one<any>(
      `SELECT COUNT(*) c FROM product p WHERE ${w}`, params)) || {}).c || 0);
    const rows = await this.db.query<any[]>(
      `SELECT p.id, p.name, p.sku, p.barcode, p.supplier_id, s.name supplier_name,
              COALESCE((SELECT SUM(i.quantity) FROM inventory i WHERE i.product_id=p.id),0) stock
         FROM product p LEFT JOIN supplier s ON s.id=p.supplier_id
        WHERE ${w} ORDER BY p.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return {
      total, page, size,
      records: rows.map((r) => ({
        id: Number(r.id), name: r.name, sku: r.sku || '', barcode: r.barcode || '',
        supplierId: Number(r.supplier_id || 0), supplierName: r.supplier_name || '',
        stock: num(r.stock),
      })),
    };
  }

  /** 保存（新增 / 修改）：只存单，不动商品；真正的换供应商在审核时做 */
  async save(body: any) {
    requirePerm('product:transfer:edit', '商品转供应商单');
    const id = Number(body?.id || 0);
    // 先卡状态：已生效的单不让改，别让用户看着像能改、填一堆才被拒
    if (id) {
      const cur = await this.db.one<any>('SELECT status, transfer_no FROM product_supplier_transfer WHERE id=?', [id]);
      if (!cur) throw new BizException(Code.PARAM_ERROR, '转供应商单不存在');
      if (Number(cur.status) === 2) {
        throw new BizException(Code.FORBIDDEN, `${cur.transfer_no} 已审核生效，不能再修改。要调整请重新制单`);
      }
      if (Number(cur.status) !== 1) throw new BizException(Code.FORBIDDEN, '只有待审核的单子能改');
    }
    const toId = Number(body?.toSupplierId || 0);
    if (!toId) throw new BizException(Code.PARAM_ERROR, '请选择新的供应商');
    const to = await this.db.one<any>('SELECT id, name FROM supplier WHERE id=? AND status=1', [toId]);
    if (!to) throw new BizException(Code.PARAM_ERROR, '新供应商不存在或已停用');
    const rawItems = Array.isArray(body?.items) ? body.items : [];
    if (!rawItems.length) throw new BizException(Code.PARAM_ERROR, '请先选择要转的商品');

    const ids: number[] = Array.from(new Set<number>(
      rawItems.map((i: any) => Number(i.productId || i.id)).filter((n: number) => n > 0),
    ));
    if (!ids.length) throw new BizException(Code.PARAM_ERROR, '请先选择要转的商品');
    const products = await this.db.query<any[]>(
      `SELECT p.id, p.name, p.sku, p.barcode, p.supplier_id FROM product p WHERE p.id IN (?) AND p.is_deleted=0`, [ids],
    );
    if (products.length !== ids.length) throw new BizException(Code.PARAM_ERROR, '有商品已删除，请刷新后重选');
    const fromIds = [...new Set(products.map((p) => Number(p.supplier_id || 0)))];
    if (fromIds.length > 1) {
      throw new BizException(Code.PARAM_ERROR,
        '一张单只能转同一家供应商的商品：请分几张单做，或先在商品档案里统一供应商');
    }
    const fromId = fromIds[0] || 0;
    if (fromId === toId) throw new BizException(Code.PARAM_ERROR, '新供应商和原供应商是同一家，不用转');
    const from = fromId
      ? await this.db.one<any>('SELECT id, name FROM supplier WHERE id=?', [fromId])
      : null;

    // 库存不是 0 的不许进单：先让用户自己把库存清干净（盘点 / 退货 / 报损）
    const stocks = await this.stocksOf(ids);
    const dirty = products
      .map((p) => ({ name: p.name, stock: stocks.get(Number(p.id)) ?? 0 }))
      .filter((x) => Math.abs(x.stock) > 0.0005);
    if (dirty.length) {
      const sample = dirty.slice(0, 3).map((d) => `${d.name}（${d.stock}）`).join('、');
      throw new BizException(Code.PARAM_ERROR,
        `还有 ${dirty.length} 个商品库存不为 0，不能转：${sample}${dirty.length > 3 ? ' 等' : ''}。`
        + '请先盘点 / 退货 / 报损把库存清到 0，再回来做这张单');
    }

    const storeId = currentStoreId();
    const u = currentUser();
    const totalStock = [...stocks.values()].reduce((s, v) => s + num(v), 0);

    return this.db.transaction(async (tx) => {
      let tid = id;
      if (tid) {
        const old = await tx.one<any>('SELECT * FROM product_supplier_transfer WHERE id=?', [tid]);
        if (!old) throw new BizException(Code.PARAM_ERROR, '转供应商单不存在');
        if (Number(old.status) !== 1) throw new BizException(Code.FORBIDDEN, '只有待审核的单子能改');
        await tx.execute(
          `UPDATE product_supplier_transfer
              SET from_supplier_id=?, to_supplier_id=?, item_count=?, total_stock=?, remark=? WHERE id=?`,
          [fromId, toId, ids.length, totalStock.toFixed(3), body?.remark || null, tid],
        );
        await tx.execute('DELETE FROM product_supplier_transfer_item WHERE transfer_id=?', [tid]);
      } else {
        const no = this.seq.orderNo(storeId, 'ZG');
        tid = await tx.insert('product_supplier_transfer', {
          store_id: storeId, transfer_no: no, from_supplier_id: fromId, to_supplier_id: toId,
          item_count: ids.length, total_stock: totalStock.toFixed(3), status: 1,
          remark: body?.remark || null,
          created_by: u.userId ?? null, created_by_name: u.realName || u.username || '',
          created_at: new Date(),
        });
        await tx.execute('UPDATE product_supplier_transfer SET transfer_no=? WHERE id=?',
          [(await tx.one<any>('SELECT transfer_no FROM product_supplier_transfer WHERE id=?', [tid])).transfer_no, tid]);
      }
      const h = await tx.one<any>('SELECT transfer_no FROM product_supplier_transfer WHERE id=?', [tid]);
      for (const p of products) {
        await tx.insert('product_supplier_transfer_item', {
          transfer_id: tid, transfer_no: h.transfer_no, product_id: Number(p.id),
          product_name: p.name, sku: p.sku || '', barcode: p.barcode || '',
          from_supplier_id: fromId, to_supplier_id: toId,
          stock: num(stocks.get(Number(p.id)) || 0).toFixed(3), created_at: new Date(),
        });
      }
      await this.writeOpLog(tx, id ? '修改' : '新增',
        `${h.transfer_no}：${(from && from.name) || '无供应商'} → ${to.name}，${ids.length} 个商品`);
      return { id: tid };
    });
  }

  async remove(id: number) {
    requirePerm('product:transfer:edit', '商品转供应商单');
    const h = await this.db.one<any>('SELECT * FROM product_supplier_transfer WHERE id=?', [Number(id)]);
    if (!h) throw new BizException(Code.PARAM_ERROR, '转供应商单不存在');
    if (Number(h.status) === 2) throw new BizException(Code.FORBIDDEN, '已生效的单子不能删除');
    await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM product_supplier_transfer_item WHERE transfer_id=?', [Number(id)]);
      await tx.execute('DELETE FROM product_supplier_transfer WHERE id=?', [Number(id)]);
      await this.writeOpLog(tx, '删除', h.transfer_no);
    });
    return { id: Number(id) };
  }

  /**
   * 审核生效：把商品档案的供应商改成新供应商，门店实际供应商一起跟随。
   * 审核时再核一遍库存与商品当前供应商——制单到审核之间可能又进货了。
   */
  async audit(id: number) {
    requirePerm('product:transfer:audit', '转供应商单审核');
    const tid = Number(id);
    const h = await this.db.one<any>('SELECT * FROM product_supplier_transfer WHERE id=?', [tid]);
    if (!h) throw new BizException(Code.PARAM_ERROR, '转供应商单不存在');
    if (Number(h.status) === 2) throw new BizException(Code.FORBIDDEN, '这张单已经生效了');
    if (Number(h.status) === 3) throw new BizException(Code.FORBIDDEN, '这张单已作废');
    const items = await this.db.query<any[]>(
      'SELECT * FROM product_supplier_transfer_item WHERE transfer_id=?', [tid],
    );
    if (!items.length) throw new BizException(Code.PARAM_ERROR, '单据没有明细，无法生效');
    const ids = items.map((i) => Number(i.product_id));
    const products = await this.db.query<any[]>(
      'SELECT id, name, supplier_id, is_deleted FROM product WHERE id IN (?)', [ids],
    );
    const pmap = new Map<number, any>(products.map((p) => [Number(p.id), p]));
    const stocks = await this.stocksOf(ids);
    const dirty: string[] = [];
    const changed: string[] = [];
    for (const i of items) {
      const p = pmap.get(Number(i.product_id));
      if (!p || Number(p.is_deleted) === 1) { dirty.push(`${i.product_name || i.product_id}（商品已删除）`); continue; }
      if (Math.abs(stocks.get(Number(i.product_id)) ?? 0) > 0.0005) {
        dirty.push(`${i.product_name || p.name}（库存 ${stocks.get(Number(i.product_id))}）`);
        continue;
      }
      if (Number(p.supplier_id || 0) !== Number(i.from_supplier_id || 0)) {
        changed.push(`${i.product_name || p.name}（已不是原供应商）`);
      }
    }
    if (dirty.length) {
      throw new BizException(Code.PARAM_ERROR,
        `有 ${dirty.length} 个商品库存不为 0，不能生效：${dirty.slice(0, 3).join('、')}。请先清库存`);
    }
    if (changed.length) {
      throw new BizException(Code.PARAM_ERROR,
        `有 ${changed.length} 个商品的供应商已被改过，这张单作废重做：${changed.slice(0, 3).join('、')}`);
    }
    const toId = Number(h.to_supplier_id || 0);
    const u = currentUser();
    const storeId = currentStoreId();
    await this.db.transaction(async (tx) => {
      // 注意：这里必须用 query（文本协议）不能用 execute（预处理语句），否则 IN (?) 展开的数组不支持
      await tx.query('UPDATE product SET supplier_id=?, updated_at=NOW() WHERE id IN (?)', [toId, ids]);
      // 门店实际供应商跟着走：原来指向老供应商的记录改成新供应商，手工指定标记保留
      await tx.query(
        'UPDATE product_store_supplier SET supplier_id=?, updated_at=NOW() WHERE product_id IN (?) AND supplier_id=?',
        [toId, ids, Number(h.from_supplier_id || 0)],
      );
      await tx.execute(
        `UPDATE product_supplier_transfer SET status=2, audited_by=?, audited_by_name=?, audited_at=NOW() WHERE id=?`,
        [u.userId ?? null, u.realName || u.username || '', tid],
      );
      // 状态推进必须同步一条流转轨迹：统一账务/单据流转页按单号能追到这一跳
      await logDocTransition(tx, {
        kind: 'product_supplier_transfer',
        docNo: String(h.transfer_no),
        docId: tid,
        action: 'approve',
        from: 'submitted',
        to: 'completed',
        reason: `审核生效：${ids.length} 个商品改到新供应商`,
        operatorId: u.userId ?? null,
        operatorName: u.realName || u.username || '',
        storeId,
        source: 'legacy',
      });
      await this.writeOpLog(tx, '审核生效', `${h.transfer_no}：${ids.length} 个商品改到新供应商`);
    });
    await this.refreshSummaries(storeId, ids);
    return this.detail(tid);
  }

  /** 商品供应商变了，按天快照的库存汇总里供应商维度要跟着刷新（失败不影响单据已生效） */
  private async refreshSummaries(storeId: number, productIds: number[]) {
    try {
      const d = new Date();
      const p = (n: number) => String(n).padStart(2, '0');
      const day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
      await this.db.query(
        `UPDATE inventory_summary s JOIN product p ON p.id=s.product_id
            SET s.supplier_id=p.supplier_id
          WHERE s.stat_date=? AND s.product_id IN (?)`, [day, productIds],
      );
    } catch { /* 汇总表结构差异时忽略，不影响主流程 */ }
  }

  private async writeOpLog(tx: DbLike, action: string, detail: string) {
    try {
      const u = currentUser();
      await tx.insert('sys_operation_log', {
        store_id: currentStoreId(), user_id: u.userId ?? null, module: '商品管理',
        operation: `商品转供应商单${action} ${detail || ''}`.slice(0, 190),
        method: 'POST', params: null, success: 1, cost_ms: 0, created_at: new Date(),
      });
    } catch { /* 日志失败不阻断业务 */ }
  }
}
