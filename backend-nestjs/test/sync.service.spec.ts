/**
 * 离线单（sync_offline_order）口径测试。
 *
 * 守的是 1.33.0 修的四条断点里能用单测覆盖的三条：
 *   1) 原始交易时间：离线单落账必须用顾客实际付款时间，不能用「同步回来的时间」，
 *      否则跨日、跨月的单会记到错误期间；同时要挡住未来时间与史前脏值；
 *   2) 失败可见：材料化失败要写 sync_status=3 + 失败原因 + 重试次数，不能悄悄丢掉；
 *   3) 不自动死循环：普通 processQueue 只捞 status=0，失败单要人工「强制同步」才重试。
 */
import { SyncService } from '../src/modules/sync/sync.service';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

const cashier = makeUser({ isSuper: true, storeId: 1 });

function setup() {
  const db = new FakeDb();
  db.seed('sync_offline_order', []);
  // SELECT * FROM sync_offline_order WHERE store_id=? AND sync_status... LIMIT ?
  db.on(/FROM sync_offline_order WHERE store_id=\? AND sync_status/, async (sql, p) => {
    const force = /sync_status IN \(0,3\)/.test(sql);
    return db.rows('sync_offline_order')
      .filter((r) => Number(r.store_id) === Number(p[0]) && (force ? [0, 3].includes(Number(r.sync_status)) : Number(r.sync_status) === 0))
      .slice(0, Number(p[1]));
  });
  db.on(/SELECT id FROM sync_offline_order WHERE store_id=\? AND external_no=\?/, async (_sql, p) =>
    db.rows('sync_offline_order').filter((r) => Number(r.store_id) === Number(p[0]) && r.external_no === p[1]).slice(0, 1));
  const svc: any = new SyncService(db as any, {} as any, {} as any, {} as any, {} as any, {} as any);
  return { db, svc };
}

describe('SyncService · 收单入口 pushOfflineOrders', () => {
  test('新单入库待同步，重复单号只算 duplicated，不再插一行', async () => {
    const { db, svc } = setup();
    const r1: any = await withUser(cashier, () => svc.pushOfflineOrders([{ externalNo: 'OFF-1', items: [] }]));
    expect(r1.accepted).toBe(1);
    const r2: any = await withUser(cashier, () => svc.pushOfflineOrders([{ externalNo: 'OFF-1', items: [] }]));
    expect(r2.duplicated).toBe(1);
    expect(db.rows('sync_offline_order')).toHaveLength(1);
    expect(Number(db.rows('sync_offline_order')[0].sync_status)).toBe(0);
  });

  test('缺离线单号直接算失败，不落库（避免产生查不到的僵尸单）', async () => {
    const { db, svc } = setup();
    const r: any = await withUser(cashier, () => svc.pushOfflineOrders([{ items: [] }]));
    expect(r.failed).toBe(1);
    expect(r.details[0].status).toBe('failed');
    expect(db.rows('sync_offline_order')).toHaveLength(0);
  });
});

describe('SyncService · 队列处理 processQueue', () => {
  test('成功的单标为已同步，并清掉失败原因', async () => {
    const { db, svc } = setup();
    db.seed('sync_offline_order', [
      { id: 1, store_id: 1, external_no: 'OFF-1', payload: '{"externalNo":"OFF-1"}', sync_status: 0, fail_reason: '库存不足' },
    ]);
    svc.materializeOrder = jest.fn(async (): Promise<any> => {});
    const r: any = await withUser(cashier, () => svc.processQueue(50));
    expect(r.succeeded).toBe(1);
    const row = db.rows('sync_offline_order')[0];
    expect(Number(row.sync_status)).toBe(1);
    expect(row.fail_reason).toBeNull();
  });

  test('失败的单标为 3、写原因、累加重试次数（后台才看得见卡在哪）', async () => {
    const { db, svc } = setup();
    db.seed('sync_offline_order', [
      { id: 2, store_id: 1, external_no: 'OFF-2', payload: '{"externalNo":"OFF-2"}', sync_status: 0, retry_count: 2 },
    ]);
    svc.materializeOrder = jest.fn(async (): Promise<any> => {
      throw new Error('商品已停售');
    });
    const r: any = await withUser(cashier, () => svc.processQueue(50));
    expect(r.failed).toBe(1);
    const row = db.rows('sync_offline_order')[0];
    expect(Number(row.sync_status)).toBe(3);
    expect(String(row.fail_reason)).toContain('商品已停售');
    expect(Number(row.retry_count)).toBe(3);
  });

  test('普通处理不捞失败单（不会每秒重试把日志刷爆），force 才重试', async () => {
    const { db, svc } = setup();
    db.seed('sync_offline_order', [
      { id: 3, store_id: 1, external_no: 'OFF-3', payload: '{}', sync_status: 3, retry_count: 5 },
    ]);
    svc.materializeOrder = jest.fn(async (): Promise<any> => {});
    const normal: any = await withUser(cashier, () => svc.processQueue(50));
    expect(normal.total).toBe(0);
    expect(svc.materializeOrder).not.toHaveBeenCalled();

    const forced: any = await withUser(cashier, () => svc.processQueue(50, { force: true }));
    expect(forced.total).toBe(1);
    expect(svc.materializeOrder).toHaveBeenCalledTimes(1);
    expect(Number(db.rows('sync_offline_order')[0].sync_status)).toBe(1);
  });
});

describe('SyncService · 原始交易时间 pickBizTime', () => {
  /** 反射调用私有方法：口径就在这里，必须锁住 */
  const pick = (payload: any) => {
    const { svc } = setup();
    return svc.pickBizTime(payload) as Date;
  };

  test('优先用顾客实际付款时间，而不是同步回来的时间', () => {
    const d = pick({ bizTime: '2026-12-26 21:30:00' });
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(11); // 12 月
    expect(d.getDate()).toBe(26);
    expect(d.getHours()).toBe(21);
  });

  test('没有 bizTime 时退到 createdAt / paidAt / paid_at', () => {
    expect(pick({ paidAt: '2026-12-26 09:00:00' }).getDate()).toBe(26);
    expect(pick({ paid_at: '2026-12-26 09:00:00' }).getDate()).toBe(26);
    expect(pick({ createdAt: '2026-12-26 09:00:00' }).getDate()).toBe(26);
  });

  test('脏值兜底成当前时间（解析不了别把账记到 1970）', () => {
    const now = Date.now();
    expect(Math.abs(pick({ bizTime: 'not-a-date' }).getTime() - now)).toBeLessThan(5000);
    expect(Math.abs(pick({}).getTime() - now)).toBeLessThan(5000);
  });

  test('未来时间不认（客户端时钟漂移），留 5 分钟容差', () => {
    const now = Date.now();
    const future = new Date(now + 2 * 3600 * 1000);
    const d = pick({ bizTime: future.toISOString() });
    expect(Math.abs(d.getTime() - now)).toBeLessThan(5000);

    const nearFuture = new Date(now + 60 * 1000); // 1 分钟内，容忍
    expect(pick({ bizTime: nearFuture.toISOString() }).getTime()).toBeGreaterThan(now - 5000);
  });

  test('太老的单夹到 30 天前，不写进史前期间', () => {
    const d = pick({ bizTime: '2020-01-01 00:00:00' });
    const min = Date.now() - 30 * 24 * 3600 * 1000;
    expect(Math.abs(d.getTime() - min)).toBeLessThan(5000);
  });
});
