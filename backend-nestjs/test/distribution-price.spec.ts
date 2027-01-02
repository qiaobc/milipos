/**
 * 配送价（1.34.5）口径测试。
 *
 * 老板定的口径：直营内部配送的配送价默认就是成本价，不默认加价，但允许人工调整。
 * 所以这里守四件事：
 *   1. 建单（要货审核生成 / 手工建单）时配送价默认落成本价，单据金额不再是写死的 0.00；
 *   2. 未发货可改配送价：改完后端按明细重算单据金额，并在备注里留一行谁改的；
 *   3. 发货后（在途/已收货）不许改价，负数不许改；改价不动 cost_price（成本口径不能被污染）；
 *   4. 收货时门店往来按「配送价 × 实收数量」挂账，而不是成本价。
 */
import { DistributionService } from '../src/modules/distribution/distribution.service';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

const admin = makeUser({ isSuper: true, storeId: 3, realName: '王芳' });

/** 要货审核用：总部(3)仓 1 → 门店(1)仓 2 */
function auditSetup() {
  const db = new FakeDb();
  db.seed('store', [
    { id: 3, name: '总部', type: 1, is_deleted: 0 },
    { id: 1, name: '临沂罗庄店', type: 2, is_deleted: 0 },
  ]);
  db.seed('warehouse', [
    { id: 1, store_id: 3, name: '总部中心仓', is_deleted: 0, is_default: 1 },
    { id: 2, store_id: 1, name: '罗庄店门店仓', is_deleted: 0, is_default: 1 },
  ]);
  db.seed('distribution_request', [{ id: 60, request_no: 'YH20261227001', store_id: 1, from_store_id: 3, status: 1 }]);
  db.seed('distribution_request_item', [
    { id: 601, request_id: 60, product_id: 3, product_name: '黄心土豆 散装', sku: '01703', qty: '10.000', approved_qty: null },
    { id: 602, request_id: 60, product_id: 4, product_name: '紫甘蓝 散装', sku: '01704', qty: '5.000', approved_qty: null },
  ]);
  db.seed('distribution_order', []).seed('distribution_order_item', []);
  db.on(/FROM inventory WHERE warehouse_id=\? AND product_id IN/, async () => ([
    { product_id: 3, available_quantity: 3, cost_price: '1.20' },   // 申请 10 只够 3
    { product_id: 4, available_quantity: 5, cost_price: '1.00' },
  ]));
  const seq = { orderNo: jest.fn((): any => 'PS20261227002') };
  const svc: any = new DistributionService(db as any, seq as any, { method: async () => 'moving', managed: async () => false } as any);
  return { db, svc };
}

/** 改价/收货用：一张已建的配送单（status 可指定） */
function orderSetup(status: number, price = '2.00', cost = '1.20') {
  const db = new FakeDb();
  db.seed('store', [
    { id: 3, name: '总部', type: 1, is_deleted: 0 },
    { id: 1, name: '临沂罗庄店', type: 2, is_deleted: 0 },
  ]);
  db.seed('distribution_order', [{
    id: 88, distribution_no: 'PS20261227009', store_id: 3, to_store_id: 1,
    from_warehouse_id: 1, to_warehouse_id: 2, type: 1, status,
    total_qty: '10.000', total_amount: '20.00', remark: '总部配送', related_request_no: null,
  }]);
  db.seed('distribution_order_item', [{
    id: 881, distribution_id: 88, product_id: 3, product_name: '黄心土豆 散装',
    sku: '01703', send_qty: '10.000', receive_qty: '0.000', diff_qty: '0.000',
    cost_price: cost, price,
  }]);
  db.seed('inventory', []);
  db.seed('stock_change_order', []).seed('stock_change_item', []);
  db.seed('settle_account', []).seed('settle_ledger', []);
  db.seed('product', [{ id: 3, name: '黄心土豆 散装', sku: '01703' }]);
  const seq = { orderNo: jest.fn((): any => 'DR20261227001') };
  const svc: any = new DistributionService(db as any, seq as any, { method: async () => 'moving', managed: async () => false } as any);
  return { db, svc };
}

describe('DistributionService · 配送价默认取成本价', () => {
  test('要货审核生成的配送单有金额了（按截断后的实发量 × 成本价）', async () => {
    const { db, svc } = auditSetup();
    await withUser(admin, () => svc.auditRequest(60, {}));

    const order = db.rows('distribution_order')[0];
    // 土豆实发 3×1.20 = 3.60，甘蓝 5×1.00 = 5.00，合计 8.60（以前这里写死 0.00）
    expect(Number(order.total_amount)).toBe(8.6);

    const items = db.rows('distribution_order_item');
    expect(items).toHaveLength(2);
    const potato = items.find((i) => Number(i.product_id) === 3)!;
    expect(Number(potato.price)).toBe(1.2);       // 配送价默认 = 成本价
    expect(Number(potato.cost_price)).toBe(1.2);
  });
});

describe('DistributionService · 改配送价', () => {
  test('待发货可改：重算单据金额、写备注留痕、成本价不动', async () => {
    const { db, svc } = orderSetup(1);
    const r: any = await withUser(admin, () => svc.updateItemPrices(88, {
      items: [{ itemId: 881, price: 2.5 }],
    }));

    expect(Number(r.totalAmount)).toBe(25);       // 10 × 2.50
    expect(Number(r.changed)).toBe(1);

    const item = db.rows('distribution_order_item')[0];
    expect(Number(item.price)).toBe(2.5);
    expect(Number(item.cost_price)).toBe(1.2);    // 成本价不许被改价带走

    const order = db.rows('distribution_order')[0];
    expect(Number(order.total_amount)).toBe(25);
    expect(String(order.remark)).toContain('配送价调整');
    expect(String(order.remark)).toContain('王芳');
    expect(String(order.remark)).toContain('总部配送');   // 原备注保留，不覆盖
  });

  test('在途/已收货的单据不许改价（发货已扣库、门店已按实收挂账）', async () => {
    for (const st of [2, 3, 4, 5]) {
      const { db, svc } = orderSetup(st);
      await expect(withUser(admin, () => svc.updateItemPrices(88, { items: [{ itemId: 881, price: 9 }] })))
        .rejects.toThrow(/只有待发货/);
      expect(Number(db.rows('distribution_order_item')[0].price)).toBe(2);
    }
  });

  test('负数与不属于本单的明细一律拒绝，且整批不落库', async () => {
    const { db, svc } = orderSetup(1);
    await expect(withUser(admin, () => svc.updateItemPrices(88, { items: [{ itemId: 881, price: -1 }] })))
      .rejects.toThrow(/不能为负数/);
    expect(Number(db.rows('distribution_order_item')[0].price)).toBe(2);

    await expect(withUser(admin, () => svc.updateItemPrices(88, { items: [{ itemId: 999, price: 3 }] })))
      .rejects.toThrow(/不属于这张单据/);
    await expect(withUser(admin, () => svc.updateItemPrices(88, { items: [] })))
      .rejects.toThrow(/没有要修改的明细/);
  });
});

describe('DistributionService · 详情返回配送价与金额', () => {
  test('未收货时行金额按应收数量算（不能被 DECIMAL 返回的字符串 "0.000" 吃掉）', async () => {
    const { db, svc } = orderSetup(1, '2.50', '1.20');
    // 详情是两张表的联表查询，FakeDb 的列解析认不出 d.* 别名，这里直接接管两条 SQL。
    db.on(/FROM distribution_order d/, async () => ([{
      id: 88, distribution_no: 'PS20261227009', type: 1, status: 1,
      store_id: 3, to_store_id: 1, from_warehouse_id: 1, to_warehouse_id: 2,
      from_store_name2: '总部', to_store_name2: '临沂罗庄店',
      from_wh_name: '总部中心仓', to_wh_name: '罗庄店门店仓',
      total_qty: '10.000', total_amount: '25.00', remark: null,
      created_at: '2026-12-27 10:00:00', out_change_no: null, in_change_no: null,
    }]));
    db.on(/FROM distribution_order_item i/, async () => ([{
      id: 881, distribution_id: 88, product_id: 3, product_name: '黄心土豆 散装', sku: '01703',
      // 关键：mysql 把 DECIMAL 返回成字符串，未收货时是 '0.000' 而非数字 0
      send_qty: '10.000', receive_qty: '0.000', diff_qty: '0.000',
      cost_price: '1.20', price: '2.50',
      product_name2: '黄心土豆 散装', sku2: '01703', barcode2: '01703',
    }]));

    const d: any = await withUser(admin, () => svc.distributionDetail(88));
    expect(d.items).toHaveLength(1);
    expect(d.items[0].price).toBe(2.5);
    expect(d.items[0].costPrice).toBe(1.2);
    expect(d.items[0].amount).toBe(25);       // 10 × 2.50，不是 0
  });
});

describe('DistributionService · 收货按配送价挂账', () => {  test('门店往来金额 = 配送价 × 实收数量，入库成本仍按成本价', async () => {
    // 配送价 2.50、成本价 1.20，实收 8（发货 10，缺 2）
    const { db, svc } = orderSetup(2, '2.50', '1.20');
    await withUser(admin, () => svc.receive(88, { items: [{ itemId: 881, receiveQty: 8 }] }));

    // 往来：门店 1 应付总部 8×2.50 = 20.00（不是成本价 8×1.20=9.60）
    // 台账口径：store_id=收货门店(1)、party_type=2 门店、party_id=调出方/总部(3)
    const ledger = db.rows('settle_ledger');
    expect(ledger).toHaveLength(1);
    expect(Number(ledger[0].store_id)).toBe(1);
    expect(Number(ledger[0].party_id)).toBe(3);
    expect(Number(ledger[0].party_type)).toBe(2);
    expect(Number(ledger[0].amount)).toBe(20);

    // 入库成本仍按成本价 1.20，不被配送价污染
    const inChange = db.rows('stock_change_item').find((i) => Number(i.product_id) === 3)!;
    expect(Number(inChange.cost_price)).toBe(1.2);
    expect(Number(db.rows('distribution_order')[0].status)).toBe(4);   // 有差异
  });
});
