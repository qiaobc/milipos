import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { BizException, Code } from '../../common/result';
import { assertStoreAccess, currentStoreId } from '../../common/context';

const CAP_STATUS: Record<number, string> = { 1: '待上交', 2: '已交供应商', 3: '损耗' };
const DED_STATUS: Record<number, string> = { 1: '待扣', 2: '已扣', 3: '已免除' };
const RULE_LABEL: Record<string, string> = {
  bogo: '免费兑换', plusbuy: '加价兑换', amount: '满额兑换', halfbuy: '半价兑换', add: '加购兑换',
};

/**
 * 兑奖台账 / 员工扣款（P1）
 * 台账只读为主：数据由收银开单时写入，不允许后台手改，避免和瓶盖交班对不上。
 */
@Injectable()
export class PrizeService {
  constructor(private db: DbService) {}

  private range(q: any) {
    const storeId = Number(q?.storeId ?? q?.store_id ?? 0) || currentStoreId();
    const from = String(q?.from ?? '').slice(0, 10);
    const to = String(q?.to ?? '').slice(0, 10);
    const where: string[] = [];
    const params: any[] = [];
    if (storeId > 0) { assertStoreAccess(storeId); where.push('p.store_id=?'); params.push(storeId); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) { where.push('p.created_at>=?'); params.push(`${from} 00:00:00`); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push('p.created_at<=?'); params.push(`${to} 23:59:59`); }
    return { storeId, where, params };
  }

  async records(q: any) {
    const { where, params } = this.range(q);
    const page = Math.max(1, Number(q?.page) || 1);
    const size = Math.min(200, Math.max(10, Number(q?.pageSize) || 20));
    const kw = String(q?.keyword ?? '').trim();
    if (kw) {
      where.push('(p.product_name LIKE ? OR p.barcode LIKE ? OR p.order_no LIKE ?)');
      params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`);
    }
    const capStatus = Number(q?.capStatus ?? 0);
    if (capStatus > 0) { where.push('p.cap_status=?'); params.push(capStatus); }
    if (String(q?.onlyCap ?? '') === '1') where.push('p.cap_qty>0');
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = await this.db.one<any>(
      `SELECT COUNT(*) cnt, IFNULL(SUM(p.qty),0)+0e0 qty, IFNULL(SUM(p.amount),0)+0e0 amount,
              IFNULL(SUM(p.cap_qty),0)+0e0 caps
         FROM prize_record p ${w}`, params,
    );
    const rows = await this.db.query<any[]>(
      `SELECT p.*, s.name store_name, u.real_name cashier_name, sp.name supplier_name,
              o.status order_status
         FROM prize_record p
         LEFT JOIN store s ON s.id=p.store_id
         LEFT JOIN sys_user u ON u.id=p.cashier_id
         LEFT JOIN supplier sp ON sp.id=p.supplier_id
         LEFT JOIN sales_order o ON o.id=p.order_id
         ${w}
         ORDER BY p.id DESC LIMIT ${(page - 1) * size}, ${size}`, params,
    );
    return {
      total: Number(total?.cnt || 0),
      sumQty: Number(total?.qty || 0),
      sumAmount: Number(total?.amount || 0),
      sumCap: Number(total?.caps || 0),
      page, pageSize: size,
      rows: rows.map((r) => ({
        id: Number(r.id), storeId: Number(r.store_id), storeName: r.store_name,
        shiftId: r.shift_id ? Number(r.shift_id) : null,
        orderId: Number(r.order_id), orderNo: r.order_no, orderStatus: Number(r.order_status || 0),
        cashierId: Number(r.cashier_id || 0), cashierName: r.cashier_name || '',
        productId: Number(r.product_id), productName: r.product_name, barcode: r.barcode,
        rule: r.prize_rule, ruleLabel: RULE_LABEL[r.prize_rule] || r.prize_rule || '',
        qty: Number(r.qty), unitPrice: Number(r.unit_price), amount: Number(r.amount),
        keepCap: Number(r.keep_cap) === 1, capQty: Number(r.cap_qty),
        capStatus: Number(r.cap_status), capStatusLabel: CAP_STATUS[Number(r.cap_status)] || '',
        supplierId: r.supplier_id ? Number(r.supplier_id) : null, supplierName: r.supplier_name || '',
        createdAt: r.created_at,
      })),
    };
  }

  /** 汇总卡：本期间兑奖瓶数/加价收入/瓶盖待交，按商品与供应商分组 */
  async summary(q: any) {
    const { where, params } = this.range(q);
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = await this.db.one<any>(
      `SELECT IFNULL(SUM(p.qty),0)+0e0 qty, IFNULL(SUM(p.amount),0)+0e0 amount,
              IFNULL(SUM(CASE WHEN p.cap_status=1 THEN p.cap_qty ELSE 0 END),0)+0e0 capPending,
              IFNULL(SUM(CASE WHEN p.cap_status=2 THEN p.cap_qty ELSE 0 END),0)+0e0 capSettled,
              COUNT(*) cnt
         FROM prize_record p ${w}`, params,
    );
    const byProduct = await this.db.query<any[]>(
      `SELECT p.product_id, p.product_name, p.barcode, IFNULL(SUM(p.qty),0)+0e0 qty,
              IFNULL(SUM(p.amount),0)+0e0 amount, IFNULL(SUM(p.cap_qty),0)+0e0 caps
         FROM prize_record p ${w}
        GROUP BY p.product_id, p.product_name, p.barcode ORDER BY qty DESC LIMIT 50`, params,
    );
    const bySupplier = await this.db.query<any[]>(
      `SELECT p.supplier_id, sp.name supplier_name,
              IFNULL(SUM(CASE WHEN p.cap_status=1 THEN p.cap_qty ELSE 0 END),0)+0e0 capPending
         FROM prize_record p LEFT JOIN supplier sp ON sp.id=p.supplier_id ${w}
        GROUP BY p.supplier_id, sp.name ORDER BY capPending DESC`, params,
    );
    return {
      cnt: Number(total?.cnt || 0),
      qty: Number(total?.qty || 0),
      amount: Number(total?.amount || 0),
      capPending: Number(total?.capPending || 0),
      capSettled: Number(total?.capSettled || 0),
      byProduct: (byProduct || []).map((r) => ({
        productId: Number(r.product_id), productName: r.product_name, barcode: r.barcode,
        qty: Number(r.qty), amount: Number(r.amount), caps: Number(r.caps),
      })),
      bySupplier: (bySupplier || []).map((r) => ({
        supplierId: r.supplier_id ? Number(r.supplier_id) : null,
        supplierName: r.supplier_name || '未设置供应商',
        capPending: Number(r.capPending),
      })),
    };
  }

  async deductions(q: any) {
    const storeId = Number(q?.storeId ?? 0) || currentStoreId();
    const where: string[] = [];
    const params: any[] = [];
    if (storeId > 0) { assertStoreAccess(storeId); where.push('d.store_id=?'); params.push(storeId); }
    const status = Number(q?.status ?? 0);
    if (status > 0) { where.push('d.status=?'); params.push(status); }
    const staffId = Number(q?.staffId ?? 0);
    if (staffId > 0) { where.push('d.staff_id=?'); params.push(staffId); }
    const from = String(q?.from ?? '').slice(0, 10);
    const to = String(q?.to ?? '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) { where.push('d.created_at>=?'); params.push(`${from} 00:00:00`); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push('d.created_at<=?'); params.push(`${to} 23:59:59`); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const page = Math.max(1, Number(q?.page) || 1);
    const size = Math.min(200, Math.max(10, Number(q?.pageSize) || 20));
    const total = await this.db.one<any>(
      `SELECT COUNT(*) cnt, IFNULL(SUM(CASE WHEN d.status=1 THEN d.amount ELSE 0 END),0)+0e0 pending,
              IFNULL(SUM(CASE WHEN d.status=2 THEN d.amount ELSE 0 END),0)+0e0 settled
         FROM staff_deduction d ${w}`, params,
    );
    const rows = await this.db.query<any[]>(
      `SELECT d.*, s.name store_name, u.real_name staff_name, cs.shift_no
         FROM staff_deduction d
         LEFT JOIN store s ON s.id=d.store_id
         LEFT JOIN sys_user u ON u.id=d.staff_id
         LEFT JOIN cashier_shift cs ON cs.id=d.shift_id
         ${w} ORDER BY d.status ASC, d.id DESC LIMIT ${(page - 1) * size}, ${size}`, params,
    );
    return {
      total: Number(total?.cnt || 0),
      pendingAmount: Number(total?.pending || 0),
      settledAmount: Number(total?.settled || 0),
      page, pageSize: size,
      rows: rows.map((r) => ({
        id: Number(r.id), storeId: Number(r.store_id), storeName: r.store_name || '',
        staffId: Number(r.staff_id), staffName: r.staff_name || '',
        shiftId: r.shift_id ? Number(r.shift_id) : null, shiftNo: r.shift_no || '',
        source: Number(r.source), sourceLabel: Number(r.source) === 1 ? '瓶盖差异' : '其他',
        refQty: Number(r.ref_qty), unitPrice: Number(r.unit_price), amount: Number(r.amount),
        reason: r.reason, note: r.note,
        status: Number(r.status), statusLabel: DED_STATUS[Number(r.status)] || '',
        settledAt: r.settled_at, createdAt: r.created_at,
      })),
    };
  }

  /** 扣款结案：2=已扣（钱到账，确认收入） 3=已免除（店长核销） */
  async settleDeduction(id: number, status: number, note: string) {
    if (![2, 3].includes(Number(status))) throw new BizException(Code.PARAM_ERROR, '状态只能是已扣或已免除');
    const row = await this.db.one<any>('SELECT * FROM staff_deduction WHERE id=?', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '扣款记录不存在');
    assertStoreAccess(row.store_id);
    if (Number(row.status) !== 1) throw new BizException(Code.PARAM_ERROR, '该记录已处理');
    const extra = String(note ?? '').trim().slice(0, 190);
    await this.db.execute(
      'UPDATE staff_deduction SET status=?, settled_at=NOW(), note=? WHERE id=? AND status=1',
      [Number(status), extra || row.note || '', id],
    );
    return { id, status: Number(status), statusLabel: DED_STATUS[Number(status)] };
  }
}
