/**
 * 门店现金侧单测（1.50.2 补）
 *
 * 管什么：把 1.50.0 改过的三条口径钉死，别再被后面的改动悄悄改回去：
 *  1. 单据级门店归属校验——拿着别店的单据 id 读 / 审 / 作废必须被拦住（单库连锁全靠它）；
 *  2. 记账日期取单据业务日期——补录历史单不能落到审核当天，否则月报和总收对账跨月差额消不掉；
 *  3. 收支单付款方式三档——「其他」不能记成现金，否则各店微信/代收全进现金账、应存永远对不平。
 */
import { StoreCashService } from '../src/modules/storecash/storecash.service';
import { Code } from '../src/common/result';
import { FIN_DIRECTION } from '../src/modules/fin/fin-rules';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

const hq = makeUser({ isSuper: true, isHeadquarters: true, permCodes: ['*'] });
// 门店 2 的店长：非总部、数据范围只到本店，权限只有财务台账（和实测用的 tester02 一致）
const store2 = makeUser({
  userId: 1005, username: 'tester02', storeId: 2, isSuper: false, isHeadquarters: false,
  permCodes: ['finance:ledger'], dataScope: 2, scopeStoreIds: [2],
});

function setup(tables: { deposits?: any[]; bills?: any[] } = {}) {
  const fin = { post: jest.fn(async (_e: any, _sync?: boolean) => ({})), reverse: jest.fn(async () => ({})) };
  const seq = { orderNo: (_s: number, p: string) => `${p}20270101001` };
  const db = new FakeDb()
    .seed('store_deposit', tables.deposits ?? [{
      id: 5, deposit_no: 'CK20261230001', store_id: 1, deposit_date: '2026-12-30',
      amount: '88.00', deposit_way: 1, status: 0, posted: 0, is_deleted: 0,
    }])
    .seed('store_cash_bill', tables.bills ?? [{
      id: 8, bill_no: 'SZ20261230001', store_id: 1, bill_date: '2026-12-30',
      bill_type: 2, item_name: '采购杂费', amount: '50.00', pay_way: 3, status: 0, posted: 0, is_deleted: 0,
    }]);
  // 详情/列表是联表 + DATE_FORMAT，交给定制处理器回投影后的行
  db.on(/FROM store_deposit t LEFT JOIN/, async (_sql, p) => {
    const r = db.rows('store_deposit').find((x) => Number(x.id) === Number(p[0]));
    return r ? [{ id: r.id, depositNo: r.deposit_no, storeId: r.store_id, depositDate: r.deposit_date, amount: r.amount, status: r.status, posted: r.posted }] : [];
  });
  db.on(/FROM store_cash_bill t LEFT JOIN/, async (_sql, p) => {
    const r = db.rows('store_cash_bill').find((x) => Number(x.id) === Number(p[0]));
    return r ? [{ id: r.id, billNo: r.bill_no, storeId: r.store_id, billDate: r.bill_date, amount: r.amount, payWay: r.pay_way, status: r.status, posted: r.posted }] : [];
  });
  const svc = new StoreCashService(db as any, seq as any, fin as any);
  return { db, svc, fin };
}

describe('StoreCashService · 门店归属（单库连锁）', () => {
  test('门店 2 账号读门店 1 的存款单被拦，读自己门店的行正常', async () => {
    const { svc, db } = setup();
    await expect(withUser(store2, () => svc.depositDetail(5)))
      .rejects.toMatchObject({ code: Code.FORBIDDEN });
    db.rows('store_deposit')[0].store_id = 2;
    await expect(withUser(store2, () => svc.depositDetail(5))).resolves.toMatchObject({ id: 5 });
  });

  test('门店 2 账号审 / 作废门店 1 的单据被拦，总部账号不受门店限制', async () => {
    const { svc } = setup();
    await expect(withUser(store2, () => svc.auditDeposit(5))).rejects.toMatchObject({ code: Code.FORBIDDEN });
    await expect(withUser(store2, () => svc.voidDeposit(5))).rejects.toMatchObject({ code: Code.FORBIDDEN });
    // 总部未选门店：按机构数据权限走，超管不限制
    await expect(withUser(hq, () => svc.auditDeposit(5))).resolves.toMatchObject({ posted: true });
  });

  test('门店 2 账号改门店 1 的收支单被拦', async () => {
    const { svc } = setup();
    await expect(withUser(store2, () => svc.auditBill(8))).rejects.toMatchObject({ code: Code.FORBIDDEN });
    await expect(withUser(store2, () => svc.billDetail(8))).rejects.toMatchObject({ code: Code.FORBIDDEN });
  });
});

describe('StoreCashService · 记账日期取单据业务日期', () => {
  test('12-30 的单据在 1-1 审核：期间落 2026-12，occurred_at 落 12-30', async () => {
    const { svc, fin } = setup();
    await withUser(hq, () => svc.auditDeposit(5));
    const entries = (fin.post as jest.Mock).mock.calls[0][0];
    expect(entries).toHaveLength(2);
    for (const e of entries) {
      expect(e.period).toBe('2026-12');
      expect(String(e.occurredAt.getFullYear())).toBe('2026');
      expect(e.occurredAt.getMonth() + 1).toBe(12);
      expect(e.occurredAt.getDate()).toBe(30);
    }
  });

  test('时分秒取审核时刻（不是 00:00:00 的假时间）', async () => {
    const { svc, fin } = setup();
    await withUser(hq, () => svc.auditDeposit(5));
    const at: Date = (fin.post as jest.Mock).mock.calls[0][0][0].occurredAt;
    const now = new Date();
    expect(at.getHours()).toBe(now.getHours());
    expect(at.getMinutes()).toBe(now.getMinutes());
  });
});

describe('StoreCashService · 收支单付款方式三档', () => {  const audited = async () => {
    const { svc, fin } = setup();
    await withUser(hq, () => svc.auditBill(8));
    return (fin.post as jest.Mock).mock.calls[0][0][0];
  };

  test('付款方式「其他」落 OTHER 通道，不记现金', async () => {
    const e = await audited();
    expect(e.account).toBe('OTHER');
    expect(Number(e.direction)).toBe(Number(FIN_DIRECTION.OUT)); // 支出
  });

  test('付款方式 2 落 BANK，1 落 CASH', async () => {
    const b = setup();
    b.db.rows('store_cash_bill')[0].pay_way = 2;
    await withUser(hq, () => b.svc.auditBill(8));
    expect((b.fin.post as jest.Mock).mock.calls[0][0][0].account).toBe('BANK');
    const c = setup();
    c.db.rows('store_cash_bill')[0].pay_way = 1;
    await withUser(hq, () => c.svc.auditBill(8));
    expect((c.fin.post as jest.Mock).mock.calls[0][0][0].account).toBe('CASH');
  });

  test('金额必须大于 0（0 或负数直接拒）', async () => {
    const { svc, db } = setup();
    db.rows('store_deposit')[0].amount = '0.00';
    await expect(withUser(hq, () => svc.auditDeposit(5))).rejects.toThrow(/必须大于 0/);
  });
});

/**
 * 1.51.0 拆权限码 + 报文门店不可信，两组都要钉死：
 *  - 录入码（finance:ledger）不能再当审核码用，审核要 finance:cash:audit、作废要 finance:cash:void；
 *  - 报文/查询串里的 storeId 是客户端给的，门店账号拿别家店 id 既不能建单也不能查对账。
 * 实测背景：拆码前门店2 账号能用 storeId=1 建出门店1 的存款单和收支单，也能读门店1 的总收对账。
 */
describe('StoreCashService · 现金单据权责分离（1.51.0）', () => {
  // 只有录入码的店员：能开单、不能审
  const clerk = makeUser({
    userId: 1008, username: 'clerk02', storeId: 2, isSuper: false, isHeadquarters: false,
    permCodes: ['finance:ledger'], dataScope: 2, scopeStoreIds: [2],
  });
  // 只有审核码的复核人：能审、不能作废
  const auditor = makeUser({
    userId: 1009, username: 'auditor02', storeId: 2, isSuper: false, isHeadquarters: false,
    permCodes: ['finance:ledger', 'finance:cash:audit'], dataScope: 2, scopeStoreIds: [2],
  });

  test('只有录入码：审本店单据也报无操作权限', async () => {
    const { svc, db } = setup();
    db.rows('store_deposit')[0].store_id = 2;
    await expect(withUser(clerk, () => svc.auditDeposit(5)))
      .rejects.toThrow(/无操作权限/);
  });

  test('有审核码能审本店单据，作废缺 finance:cash:void 仍被拦', async () => {
    const { svc, db } = setup();
    db.rows('store_deposit')[0].store_id = 2;
    await expect(withUser(auditor, () => svc.auditDeposit(5))).resolves.toMatchObject({ posted: true });
    db.rows('store_deposit')[0].status = 0;
    await expect(withUser(auditor, () => svc.voidDeposit(5))).rejects.toThrow(/无操作权限/);
  });

  test('「新建时勾同时审核」也走同一道审核码（不绕控制器）', async () => {
    const { svc } = setup();
    await expect(withUser(clerk, () => svc.saveDeposit({ storeId: 2, amount: 10, confirm: 1 })))
      .rejects.toThrow(/无操作权限/);
  });
});

describe('StoreCashService · 报文门店归属（单库连锁）', () => {
  test('门店 2 账号把存款单 / 收支单建到门店 1 被拦', async () => {
    const { svc } = setup();
    await expect(withUser(store2, () => svc.saveDeposit({ storeId: 1, amount: 10 })))
      .rejects.toMatchObject({ code: Code.FORBIDDEN });
    await expect(withUser(store2, () => svc.saveBill({ storeId: 1, billType: 1, itemName: '越权', amount: 10 })))
      .rejects.toMatchObject({ code: Code.FORBIDDEN });
  });

  test('总收对账传别家门店 id 被拦，本店正常', async () => {
    const { svc } = setup();
    await expect(withUser(store2, () => svc.reconcile({ storeId: 1, startDate: '2027-01-01' })))
      .rejects.toMatchObject({ code: Code.FORBIDDEN });
    await expect(withUser(store2, () => svc.reconcile({ storeId: 2, startDate: '2027-01-01' })))
      .resolves.toBeTruthy();
  });
});
