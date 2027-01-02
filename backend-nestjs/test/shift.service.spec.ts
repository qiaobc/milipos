/**
 * 交班（cashier_shift）口径测试。
 *
 * 守的是历史上真出过事的三处：
 *   1) 开班重试堆出两个并行班次（open 必须复用未关的班）；
 *   2) 交班后「单数/营业额」显示 0 —— 因为统计按「刚归班了几行」算，
 *      而收银台开单时就已挂班的单归班 UPDATE 影响 0 行（1.33.2 修）；
 *   3) 当班现金快照被次日退款追溯改写 —— 关班时必须落快照，
 *      且同班卖出又同班退的不能扣两遍（1.33.0 / 1.33.2 修）。
 *
 * 这里用 FakeDb 的 on() 注册聚合 SQL，只验口径，不连库。
 */
import { ShiftService } from '../src/modules/shift/shift.service';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

const cashier = makeUser({ userId: 2001, username: '2001', realName: '刘娜', storeId: 1, isSuper: false });

/** 造一个带聚合桩的 ShiftService；聚合数值由参数控制，模拟当班实际发生额 */
function setup(opts: { salesCash?: number; rechargeCash?: number; refundCash?: number; orderCount?: number; netAmount?: number } = {}) {
  const db = new FakeDb();
  db.seed('cashier_shift', []).seed('sales_order', []).seed('sales_payment', []).seed('member_recharge', []).seed('sales_refund', []);

  // 当班销售净额/单数（SELECT COUNT(*) c, COALESCE(SUM(...),0) v FROM sales_order WHERE shift_id=?）
  db.on(/SELECT COUNT\(\*\) c,\s*COALESCE\(SUM\(paid_amount/, async () => ([{
    c: opts.orderCount ?? 0, v: opts.netAmount ?? 0,
  }]));
  // 当班销售现金净额
  db.on(/FROM sales_payment p JOIN sales_order o ON o\.id=p\.order_id/, async () => ([{ v: opts.salesCash ?? 0 }]));
  // 当班现金充值
  db.on(/SELECT COALESCE\(SUM\(amount\),0\) v FROM member_recharge\s+WHERE shift_id=\?/, async () => ([{ v: opts.rechargeCash ?? 0 }]));
  // 当班现金退款（只算非本班订单的）
  db.on(/FROM sales_refund f JOIN sales_order fo/, async () => ([{ v: opts.refundCash ?? 0 }]));

  const seq = { orderNo: jest.fn((): any => 'JB20261227001') };
  const svc: any = new ShiftService(db as any, seq as any);
  return { db, svc, seq };
}

describe('ShiftService · 开班', () => {
  test('没有在班记录时新建班次，备用金保留两位小数', async () => {
    const { db, svc } = setup();
    const r: any = await withUser(cashier, () => svc.open({ openAmount: 300.5 }));
    expect(r.reused).toBe(false);
    expect(r.shiftNo).toBe('JB20261227001');
    const rows = db.rows('cashier_shift');
    expect(rows).toHaveLength(1);
    expect(rows[0].open_amount).toBe('300.50'); // 落库是字符串两位，避免 300.5 变 300.4999
    expect(Number(rows[0].status)).toBe(1);
  });

  test('同一收银员已有未关班次时复用，不再新增（网络重试不会堆两个并行班）', async () => {
    const { db, svc } = setup();
    db.seed('cashier_shift', [{ id: 77, store_id: 1, shift_no: 'JB_A', cashier_id: 2001, status: 1, open_amount: '100.00', open_time: '2026-12-27 08:00:00' }]);
    const r: any = await withUser(cashier, () => svc.open({ openAmount: 999 }));
    expect(r.reused).toBe(true);
    expect(r.id).toBe(77);
    expect(db.rows('cashier_shift')).toHaveLength(1);
  });
});

describe('ShiftService · 关班', () => {
  test('班次不存在 / 已交过班都拦下', async () => {
    const s1 = setup();
    await expect(withUser(cashier, () => s1.svc.close(404, {}))).rejects.toThrow(/班次不存在/);

    const s2 = setup();
    s2.db.seed('cashier_shift', [{ id: 5, store_id: 1, cashier_id: 2001, status: 2, open_time: '2026-12-27 08:00:00' }]);
    await expect(withUser(cashier, () => s2.svc.close(5, {}))).rejects.toThrow(/已经交过/);
  });

  test('统计按「挂在本班上的单」汇总，不按这次归班了几行', async () => {
    // 开单时就已挂班的单，归班 UPDATE 影响 0 行；旧实现会把单数/营业额记成 0
    const { db, svc } = setup({ orderCount: 6, netAmount: 480.25 });
    db.seed('cashier_shift', [{ id: 9, store_id: 1, cashier_id: 2001, status: 1, open_time: '2026-12-27 08:00:00' }]);
    const r: any = await withUser(cashier, () => svc.close(9, { closeAmount: 1000 }));
    expect(r.orderCount).toBe(6);
    expect(r.totalAmount).toBe(480.25);
    const row = db.rows('cashier_shift')[0];
    expect(Number(row.status)).toBe(2);
    expect(row.total_amount).toBe('480.25');
  });

  test('当班现金快照 = 销售现金净额 + 现金充值 − 外班现金退款', async () => {
    const { db, svc } = setup({ salesCash: 800, rechargeCash: 200, refundCash: 50 });
    db.seed('cashier_shift', [{ id: 10, store_id: 1, cashier_id: 2001, status: 1, open_time: '2026-12-27 08:00:00' }]);
    const r: any = await withUser(cashier, () => svc.close(10, { closeAmount: 1250 }));
    // 800 + 200 - 50 = 950
    expect(r.cashAmount).toBe(950);
    expect(r.salesCash).toBe(800);
    expect(r.refundCash).toBe(50);
    expect(r.rechargeCash).toBe(200);
    expect(db.rows('cashier_shift')[0].cash_amount).toBe('950.00');
    expect(db.rows('cashier_shift')[0].recharge_cash).toBe('200.00');
  });

  test('不点数也能交班：close_amount 留空，差异交给后台算', async () => {
    const { db, svc } = setup({ salesCash: 120 });
    db.seed('cashier_shift', [{ id: 11, store_id: 1, cashier_id: 2001, status: 1, open_time: '2026-12-27 08:00:00' }]);
    await withUser(cashier, () => svc.close(11, {}));
    expect(db.rows('cashier_shift')[0].close_amount).toBeNull();
  });

  test('已交班的班次不能通过并发再交一次（UPDATE ... WHERE status=1 影响 0 行就报错）', async () => {
    const { db, svc } = setup({ salesCash: 10 });
    // 第一次读取时还是 status=1，事务里被别的请求先改成了 2
    db.seed('cashier_shift', [{ id: 12, store_id: 1, cashier_id: 2001, status: 1, open_time: '2026-12-27 08:00:00' }]);
    const realExecute = db.execute;
    let first = true;
    db.execute = async (sql: string, params: any[] = []) => {
      if (first && /UPDATE cashier_shift/.test(sql)) {
        first = false;
        // 模拟被并发抢先把班交了
        db.rows('cashier_shift')[0].status = 2;
        return { affectedRows: 0 };
      }
      return realExecute(sql, params);
    };
    await expect(withUser(cashier, () => svc.close(12, {}))).rejects.toThrow(/已经交过/);
  });
});
