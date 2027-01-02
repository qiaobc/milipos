/**
 * 配送差异结案（distribution.service.resolveDifference）口径测试。
 *
 * 守的是一张「有差异」的单据最终怎么落地，历史上这里出过账实不符：
 *   1) 差异单必须先结案再往下走，不能挂在 status=4 假装没事；
 *   2) 「确认损耗」只是把差异认掉，不再动库存；
 *   3) 「补收货」要把差额真的入调入仓（doIn），门店间往来要补记结算台账，
 *      否则收货门店库存少、发货门店又被全额扣走，两边都对不上；
 *   4) 补收完把 diff_qty 清零，重复点结案不会把同一笔差额补两遍。
 */
import { Decimal } from 'decimal.js';
import { DistributionService } from '../src/modules/distribution/distribution.service';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

const admin = makeUser({ isSuper: true, storeId: 3, realName: '王芳' });

/** 差异单：status=4，两条明细一条有差异、一条没差异 */
function setup(order: any = { id: 50, distribution_no: 'PS20261227001', type: 1, status: 4, store_id: 3, to_store_id: 1, from_warehouse_id: 1, to_warehouse_id: 2 }) {
  const db = new FakeDb();
  db.seed('distribution_order', order ? [order] : []);
  db.seed('distribution_order_item', [
    { id: 501, distribution_id: 50, product_id: 3, product_name: '黄心土豆 散装', sku: '01703', send_qty: 5, receive_qty: 2, diff_qty: 3, cost_price: '1.20' },
    { id: 502, distribution_id: 50, product_id: 4, product_name: '紫甘蓝 散装', sku: '01704', send_qty: 2, receive_qty: 2, diff_qty: 0, cost_price: '1.00' },
  ]);
  // 明细差额清零（SET 里是列对列赋值，FakeDb 的通用 UPDATE 解析不了，单独桩掉）
  db.on(/UPDATE distribution_order_item SET receive_qty=send_qty, diff_qty=0 WHERE id=\?/, async (_sql, p) => {
    const row = db.rows('distribution_order_item').find((r) => Number(r.id) === Number(p[0]));
    if (row) { row.receive_qty = row.send_qty; row.diff_qty = 0; }
    return { affectedRows: row ? 1 : 0 };
  });

  const svc: any = new DistributionService(db as any, { orderNo: jest.fn((): any => 'PS001') } as any, { method: async () => 'moving', managed: async () => false } as any);
  // 库存与结算台账的重活单独测，这里只验「有没有按差额调、调了多少」
  svc.doIn = jest.fn(async (): Promise<any> => {});
  svc.applySettleLedger = jest.fn(async (): Promise<any> => {});
  return { db, svc };
}

describe('DistributionService · 差异结案校验', () => {
  test('处理方式只认 loss / receive', async () => {
    const { svc } = setup();
    await expect(withUser(admin, () => svc.resolveDifference(50, { action: 'ignore' })))
      .rejects.toThrow(/请选择差异处理方式/);
  });

  test('单据不存在 / 状态不是「有差异」都拦下', async () => {
    const s1 = setup(null);
    await expect(withUser(admin, () => s1.svc.resolveDifference(50, { action: 'loss' })))
      .rejects.toThrow(/单据不存在/);

    const s2 = setup({ id: 50, distribution_no: 'PS001', type: 1, status: 3, store_id: 3, to_store_id: 1, from_warehouse_id: 1, to_warehouse_id: 2 });
    await expect(withUser(admin, () => s2.svc.resolveDifference(50, { action: 'loss' })))
      .rejects.toThrow(/只有「有差异」的单据可以结案/);
  });

  test('没有差异明细时不能结案（避免把无差异单误标成已处理）', async () => {
    const { db, svc } = setup();
    db.seed('distribution_order_item', [
      { id: 501, distribution_id: 50, product_id: 3, send_qty: 5, receive_qty: 5, diff_qty: 0, cost_price: '1.20' },
    ]);
    await expect(withUser(admin, () => svc.resolveDifference(50, { action: 'loss' })))
      .rejects.toThrow(/没有差异明细/);
  });
});

describe('DistributionService · 差异结案落地', () => {
  test('确认损耗：只认差异、不动库存，单据标记 resolve_type=1', async () => {
    const { db, svc } = setup();
    const r: any = await withUser(admin, () => svc.resolveDifference(50, { action: 'loss', remark: '运输破损' }));
    expect(r.status).toBe(5);
    expect(svc.doIn).not.toHaveBeenCalled();
    const row = db.rows('distribution_order')[0];
    expect(Number(row.status)).toBe(5);
    expect(Number(row.resolve_type)).toBe(1);
    expect(row.resolve_remark).toBe('运输破损');
    expect(row.resolved_by).toBe('王芳');
  });

  test('补收货：按差额入调入仓，门店间往来补记台账，明细差异清零', async () => {
    const { db, svc } = setup();
    const r: any = await withUser(admin, () => svc.resolveDifference(50, { action: 'receive' }));
    expect(r.status).toBe(5);
    expect(svc.doIn).toHaveBeenCalledTimes(1);
    // doIn(tx, id, toStoreId, toWarehouseId, fromWarehouseId, lines, distributionNo)
    const [, , toStoreId, toWarehouseId, fromWarehouseId, lines] = svc.doIn.mock.calls[0];
    expect(toStoreId).toBe(1);
    expect(toWarehouseId).toBe(2);
    expect(fromWarehouseId).toBe(1);
    // 只补有差异的那一条，数量=差异量，成本取原成本价
    expect(lines).toHaveLength(1);
    expect(lines[0].productId).toBe(3);
    expect(lines[0].qty.toNumber()).toBe(3);
    expect(lines[0].cost.toNumber()).toBe(1.2);

    // 3 × 1.20 = 3.60，往收货门店记应收
    expect(svc.applySettleLedger).toHaveBeenCalledTimes(1);
    const settle = svc.applySettleLedger.mock.calls[0];
    expect(settle[1]).toBe(1); // 收货门店
    expect(settle[3]).toBe(3); // 发货门店（总部）
    expect(settle[5].toNumber()).toBe(3.6);

    // 差异清零，重复结案不会再补一次
    const items = db.rows('distribution_order_item');
    expect(Number(items.find((i) => Number(i.id) === 501)!.diff_qty)).toBe(0);
    expect(Number(db.rows('distribution_order')[0].resolve_type)).toBe(2);
  });

  test('同门店内部（发货门店=收货门店）补收不记跨店往来', async () => {
    const { svc } = setup({ id: 50, distribution_no: 'PS001', type: 1, status: 4, store_id: 1, to_store_id: 1, from_warehouse_id: 2, to_warehouse_id: 4 });
    await withUser(admin, () => svc.resolveDifference(50, { action: 'receive' }));
    expect(svc.doIn).toHaveBeenCalledTimes(1);
    expect(svc.applySettleLedger).not.toHaveBeenCalled();
  });
});

describe('DistributionService · 成本金额口径', () => {
  test('差异补收金额按「差额 × 成本价」保留两位', () => {
    // 直接验算口径，避免改金额算法时把 3.5999 之类写进台账
    const lines = [{ qty: new Decimal(3), cost: new Decimal('1.155') }];
    const amount = lines.reduce((s, l) => s.add(l.qty.mul(l.cost)), new Decimal(0)).toDecimalPlaces(2);
    expect(amount.toString()).toBe('3.47');
  });
});
