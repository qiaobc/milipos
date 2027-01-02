/**
 * 要货单审核（distribution.service.auditRequest）口径测试。
 *
 * 守的是 1.34.2 修的两处：
 *   1) 事务边界：审核数量原来在事务外先写进 distribution_request_item，
 *      之后「仓库没配 / 库存全为零 / 插入明细报错」任一处抛错，单据还停在待审核，
 *      approved_qty 却已被改掉——下次重审的默认值就成了上次被改过的数。
 *      现在审核数量一律在事务内落库，失败整体回滚，要货单一个字节都不动。
 *   2) N+1：原来逐条查 inventory 取可用量，插明细时又逐条查一遍 cost_price。
 *      100 行要货单就是 200 次查询。现在一次 IN 查询取回可用量与成本价。
 */
import { DistributionService } from '../src/modules/distribution/distribution.service';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

const admin = makeUser({ isSuper: true, storeId: 3, realName: '王芳' });

/**
 * 造一张待审核要货单：总部(store 3)仓 1 → 门店(store 1)仓 2。
 * inv 是总部仓的库存快照：[{productId, avail, cost}]
 */
function setup(opts: { inv?: Array<{ productId: number; avail: number; cost: string }>; failItemInsert?: boolean } = {}) {
  const db = new FakeDb();
  db.seed('store', [
    { id: 3, name: '总部', type: 1, is_deleted: 0 },
    { id: 1, name: '临沂罗庄店', type: 2, is_deleted: 0 },
  ]);
  db.seed('warehouse', [
    { id: 1, store_id: 3, name: '总部中心仓', is_deleted: 0, is_default: 1 },
    { id: 2, store_id: 1, name: '罗庄店门店仓', is_deleted: 0, is_default: 1 },
  ]);
  db.seed('distribution_request', [
    { id: 60, request_no: 'YH20261227001', store_id: 1, from_store_id: 3, status: 1 },
  ]);
  db.seed('distribution_request_item', [
    { id: 601, request_id: 60, product_id: 3, product_name: '黄心土豆 散装', sku: '01703', qty: '10.000', approved_qty: null },
    { id: 602, request_id: 60, product_id: 4, product_name: '紫甘蓝 散装', sku: '01704', qty: '5.000', approved_qty: null },
  ]);
  db.seed('distribution_order', []).seed('distribution_order_item', []);

  // 库存批量查询（IN (?) 由 db 层展开，FakeDb 解析不了，这里按 warehouse+商品过滤）
  const inv = opts.inv || [
    { productId: 3, avail: 3, cost: '1.20' },   // 申请 10 只够 3 → 截断
    { productId: 4, avail: 5, cost: '1.00' },   // 申请 5 全部可供
  ];
  db.on(/FROM inventory WHERE warehouse_id=\? AND product_id IN/, async () =>
    inv.map((x) => ({ product_id: x.productId, available_quantity: x.avail, cost_price: x.cost })));

  const seq = { orderNo: jest.fn((): any => 'PS20261227002') };
  const svc: any = new DistributionService(db as any, seq as any, { method: async () => 'moving', managed: async () => false } as any);

  if (opts.failItemInsert) {
    // 模拟插明细时数据库报错（真正要验的是「已经写进去的审核数量能不能回滚」）
    const realInsert = db.insert;
    db.insert = async (table: string, data: any): Promise<number> => {
      if (table === 'distribution_order_item') throw new Error('Data too long for column sku');
      return realInsert(table, data);
    };
  }
  return { db, svc };
}

describe('DistributionService · 审核要货单', () => {
  test('审核通过生成待发货配送单，库存不足的按可用量截断并回写缺口', async () => {
    const { db, svc } = setup();
    const r: any = await withUser(admin, () => svc.auditRequest(60, {}));
    expect(r.distributionNo).toBe('PS20261227002');
    expect(r.shortage).toHaveLength(1);
    expect(r.shortage[0]).toContain('黄心土豆');

    const items = db.rows('distribution_request_item');
    const potato = items.find((i) => Number(i.id) === 601)!;
    expect(String(potato.approved_qty)).toBe('3'); // 截断后的实发量，不是申请量 10
    expect(String(potato.short_qty)).toBe('7');
    expect(String(potato.audit_note)).toContain('总部库存不足');

    const cabbage = items.find((i) => Number(i.id) === 602)!;
    expect(String(cabbage.approved_qty)).toBe('5');
    expect(cabbage.short_qty ?? null).toBeNull();

    const order = db.rows('distribution_order')[0];
    expect(Number(order.status)).toBe(1);
    expect(String(order.related_request_no)).toBe('YH20261227001');
    expect(Number(db.rows('distribution_request')[0].status)).toBe(2);
  });

  test('明细成本价取自同一次批量查询，不再逐条回查', async () => {
    const { db, svc } = setup();
    await withUser(admin, () => svc.auditRequest(60, {}));
    const invQueries = db.sqlLog.filter((s) => /FROM inventory/.test(s));
    // 一次批量查询就够；旧实现是「逐条查可用量 + 逐条查成本价」= 4 次
    expect(invQueries).toHaveLength(1);
    const lines = db.rows('distribution_order_item');
    expect(lines.map((l) => String(l.cost_price)).sort()).toEqual(['1.00', '1.20']);
  });

  test('审核数量填 0 表示总部不供货：明细标记 0 并写说明，不进配送单', async () => {
    const { db, svc } = setup();
    await withUser(admin, () => svc.auditRequest(60, {
      items: [{ itemId: 601, approvedQty: 2 }, { itemId: 602, approvedQty: 0 }],
    }));
    const cabbage = db.rows('distribution_request_item').find((i) => Number(i.id) === 602)!;
    expect(String(cabbage.approved_qty)).toBe('0');
    expect(String(cabbage.audit_note)).toContain('总部不供货');
    const lines = db.rows('distribution_order_item');
    expect(lines).toHaveLength(1);
    expect(Number(lines[0].product_id)).toBe(3);
    expect(String(lines[0].send_qty)).toBe('2');
  });

  test('事务中途报错：审核数量与单据状态全部回滚，不留半截数据', async () => {
    const { db, svc } = setup({ failItemInsert: true });
    await expect(withUser(admin, () => svc.auditRequest(60, {}))).rejects.toThrow(/Data too long/);

    // 这是本轮修的核心：以前 approved_qty 在事务外已写死，这里会是 '3'
    expect(db.rows('distribution_request_item').every((i) => i.approved_qty == null)).toBe(true);
    expect(db.rows('distribution_order')).toHaveLength(0); // 配送单也回滚了
    expect(Number(db.rows('distribution_request')[0].status)).toBe(1); // 仍可重审
  });

  test('审核数量全为 0 / 总部仓全无库存都拦下，且不改单据', async () => {
    const s1 = setup();
    await expect(withUser(admin, () => s1.svc.auditRequest(60, {
      items: [{ itemId: 601, approvedQty: 0 }, { itemId: 602, approvedQty: 0 }],
    }))).rejects.toThrow(/无法生成配送单/);
    expect(s1.db.rows('distribution_request_item').every((i) => i.approved_qty == null)).toBe(true);

    const s2 = setup({ inv: [{ productId: 3, avail: 0, cost: '1.20' }, { productId: 4, avail: 0, cost: '1.00' }] });
    await expect(withUser(admin, () => s2.svc.auditRequest(60, {}))).rejects.toThrow(/无可供商品/);
    expect(s2.db.rows('distribution_request_item').every((i) => i.approved_qty == null)).toBe(true);
  });

  test('草稿 / 已处理过的要货单不能审核', async () => {
    const { db, svc } = setup();
    db.rows('distribution_request')[0].status = 0;
    await expect(withUser(admin, () => svc.auditRequest(60, {}))).rejects.toThrow(/还是草稿/);
    db.rows('distribution_request')[0].status = 2;
    await expect(withUser(admin, () => svc.auditRequest(60, {}))).rejects.toThrow(/已处理/);
  });
});
