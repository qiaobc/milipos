/**
 * 账务记账（fin.service.post / recordFail）口径测试。
 *
 * 守的是 1.33.0 修的「三重静默丢账」：
 *   1) 入库/收款/退款任一环节记账异常，异常被上层 catch 吞掉，账少了没人知道；
 *   2) 期间已月结还硬塞流水，被挡了也只回一个 blocked 数组，调用方不看就丢了；
 *   3) 同一笔分录重复记账（支付预登记 + 补记并发）没有幂等。
 * 现在凡是没落成账的分录都必须进 fin_post_fail 留底，能被列出、补记、忽略。
 */
import { FinService } from '../src/modules/fin/fin.service';
import { FIN_BIZ, FIN_DIRECTION, entriesOfPayment, entriesOfRefund } from '../src/modules/fin/fin-rules';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

const admin = makeUser({ isSuper: true, storeId: 3 });

/** 收款分录（真实生产入口生成，避免测试里手搓字段） */
function payEntry(over: any = {}) {
  return entriesOfPayment({
    id: 9, payNo: 'P20261227001', orderNo: 'O20261227001', storeId: 3, memberId: 7,
    channel: 'wechat', amount: '25.50', paidAt: '2026-12-27 10:00:00', ...over,
  });
}

/**
 * 造 FinService + 桩。insert：ledger 插入行为，'ok' 记成功、'dup' 视为重复、'throw' 数据库报错。
 * closed：已月结的期间列表。
 */
function setup(opts: { closed?: string[]; insert?: 'ok' | 'dup' | 'throw' } = {}) {
  const db = new FakeDb();
  const fails: any[] = []; // fin_post_fail 留底（按 SQL 参数顺序还原）
  const ledger: any[] = [];
  const insertMode = opts.insert || 'ok';

  // 建表兜底（ensure / ensureFailTable）
  db.on(/^\s*CREATE TABLE/i, async () => ([]));
  // 月结判定
  db.on(/SELECT period FROM fin_period WHERE status=2/, async () => ((opts.closed || []).map((p) => ({ period: p }))));
  // 记账插入：INSERT IGNORE INTO fin_ledger
  db.on(/INSERT IGNORE INTO fin_ledger/, async (sql, params) => {
    if (insertMode === 'throw') throw new Error('Deadlock found when trying to get lock');
    if (insertMode === 'dup') return { affectedRows: 0 };
    ledger.push(params);
    return { affectedRows: 1 };
  });
  // 留底表：INSERT ... ON DUPLICATE KEY UPDATE
  db.on(/INSERT INTO fin_post_fail\s+\(store_id, biz_type/, async (_sql, params) => {
    fails.push(params);
    return { affectedRows: 1 };
  });
  // 补上之后把待补记录标成已补记
  db.on(/UPDATE fin_post_fail SET status=1/, async () => ({ affectedRows: 1 }));

  const svc: any = new FinService(db as any);
  return { db, svc, fails, ledger };
}

describe('FinService · post 记账', () => {
  test('空分录不记账也不留底', async () => {
    const { svc, fails } = setup();
    const r: any = await withUser(admin, () => svc.post([]));
    expect(r.created).toBe(0);
    expect(r.blocked).toEqual([]);
    expect(fails).toHaveLength(0);
  });

  test('正常收款分录落库，created 计数准确', async () => {
    const { svc, ledger } = setup();
    const r: any = await withUser(admin, () => svc.post(payEntry()));
    expect(r.created).toBe(1);
    expect(ledger).toHaveLength(1);
    // 落库参数顺序：storeId, bizType, bizNo, bizId, lineNo, account, direction, amount...
    expect(ledger[0][1]).toBe(FIN_BIZ.SALE_PAY);
    expect(ledger[0][5]).toBe('WECHAT');
    expect(ledger[0][7]).toBe('25.50');
  });

  test('同一笔分录重复记账只算 dup，不再插一行（幂等键 biz_type+biz_no+line_no）', async () => {
    const { svc } = setup({ insert: 'dup' });
    const r: any = await withUser(admin, () => svc.post(payEntry()));
    expect(r.created).toBe(0);
    expect(r.dup).toBe(1);
    expect(r.blocked).toEqual([]);
  });

  test('期间已月结：不插入、进 blocked、并留底 reason_type=period_closed', async () => {
    const { svc, ledger, fails } = setup({ closed: ['2026-12'] });
    const r: any = await withUser(admin, () => svc.post(payEntry()));
    expect(r.created).toBe(0);
    expect(r.blocked).toHaveLength(1);
    expect(r.blocked[0]).toContain('SALE_PAY');
    expect(ledger).toHaveLength(0); // 硬塞进已关账期间会把报表对歪
    expect(fails).toHaveLength(1);
    expect(fails[0]).toContain('period_closed');
  });

  test('数据库报错时默认不把主业务带崩，但必须留底 reason_type=error', async () => {
    const { svc, fails } = setup({ insert: 'throw' });
    const r: any = await withUser(admin, () => svc.post(payEntry()));
    expect(r.created).toBe(0);
    expect(fails).toHaveLength(1);
    expect(fails[0]).toContain('error');
    // 留底要带原因文字，后台才看得出是死锁还是别的
    expect(String(fails[0].join('|'))).toContain('Deadlock');
  });

  test('silent=false 时异常照常抛出（关键链路宁可让单据失败也不能静默丢账）', async () => {
    const { svc, fails } = setup({ insert: 'throw' });
    await expect(withUser(admin, () => svc.post(payEntry(), false))).rejects.toThrow(/Deadlock/);
    expect(fails).toHaveLength(0); // 抛出去由调用方决定，不再留底
  });

  test('混合批次：已月结的被拦、其余照常入账，两边都不丢', async () => {
    const { svc } = setup({ closed: ['2026-12'] });
    const list = [
      ...payEntry({ payNo: 'P_DEC', paidAt: '2026-12-27 10:00:00' }),
      ...payEntry({ payNo: 'P_NOV', paidAt: '2026-11-30 10:00:00' }),
    ];
    const r: any = await withUser(admin, () => svc.post(list));
    expect(r.created).toBe(1);
    expect(r.blocked).toHaveLength(1);
  });

  test('退款分录方向与销售相反，金额一致（冲减口径）', async () => {
    const { svc, ledger } = setup();
    const ref = entriesOfRefund({
      id: 3, refundNo: 'R20261227001', orderNo: 'O20261227001', storeId: 3, channel: 'cash',
      amount: '11.96', refundedAt: '2026-12-27 11:00:00',
    });
    await withUser(admin, () => svc.post(ref));
    const out = ledger[0];
    expect(out[1]).toBe(FIN_BIZ.SALE_REFUND);
    expect(out[6]).toBe(FIN_DIRECTION.OUT); // 1=流入 2=流出
    expect(out[7]).toBe('11.96');
  });
});
