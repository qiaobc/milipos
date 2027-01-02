import { BatchService } from '../src/modules/supply/batch.service';

/** 批次桩：method/managed 固定成「移动加权、不按批」，allocBack/addBackAtCost 用真实现（纯计算，要断言分摊） */
function batchStub(): any {
  const b = new BatchService();
  b.method = async () => 'moving' as any;
  b.managed = async () => false;
  return b;
}
import { RefundService } from '../src/modules/refund/refund.service';
import { BizException, Code } from '../src/common/result';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

const admin = makeUser({ isSuper: true, permCodes: ['*'] });
const cashier = makeUser({ userId: 1003, username: 'cashier01', permCodes: ['pos:refund'], isSuper: false });

function mocks() {
  const locks = new Set<string>();
  return {
    cache: { tryLock: jest.fn((k: string) => !locks.has(k) && (locks.add(k), true)), unlock: jest.fn((k: string) => locks.delete(k)) },
    seq: { refundNo: jest.fn((): any => 'TF202612240001'), orderNo: (_s: number, p: string) => `${p}0001` },
    payment: { channelRefund: jest.fn(async (): Promise<any> => ({ status: 'SUCCESS', channelRefundNo: 'CH-REF-1' })) },
    opLog: { write: jest.fn(async (): Promise<any> => {}) },
  };
}

function setup(overrides: any = {}, m = mocks()) {
  const db = new FakeDb()
    .seed('sales_order', [{
      id: 100, order_no: 'XS202612240001', store_id: 1, status: 2,
      payable_amount: '100.00', paid_amount: '100.00', refunded_amount: '0.00',
      payment_method: 'cash', points_used: 0, member_id: 6, coupon_instance_id: 0, coupon_code_id: 0,
      ...overrides,
    }])
    .seed('sales_order_item', [{
      id: 200, order_id: 100, product_id: 10, product_name: '矿泉水', qty: 2,
      refund_qty: 0, unit_price: '50.00', subtotal: '100.00', cost_price: '20.00',
    }])
    .seed('sales_refund', [{
      id: 300, refund_no: 'TF0001', external_refund_no: 'EXT-1', order_id: 100,
      store_id: 1, amount: '0.00', refund_type: 1, status: 5, channel: 'cash',
      points_refund: 0, channel_refund_no: null, created_at: new Date(),
    }])
    .seed('sales_refund_item', [{
      id: 400, refund_id: 300, order_item_id: 200, product_id: 10,
      refund_qty: 2, amount: '100.00',
    }])
    .seed('sales_payment', [{
      id: 500, order_id: 100, channel: 'cash', amount: '100.00',
      refunded_amount: '0.00', status: 1, channel_trade_no: 'CASH-1',
    }])
    .seed('warehouse', [{ id: 1, store_id: 1 }]);
  // 复杂汇总/联表 SQL 交给定制处理器
  db.on(/SELECT \* FROM sales_refund WHERE external_refund_no=\? LIMIT 1/, async (_s, p) =>
    db.rows('sales_refund').filter((r) => r.external_refund_no === p[0]));
  db.on(/SUM\(ri\.amount\) amt/, async () => []);
  db.on(/COALESCE\(SUM\(amount\),0\) s FROM sales_refund/, async (_s, p) => [{
    s: db.rows('sales_refund').filter((r) => r.order_id === p[0] && [1, 2, 4].includes(Number(r.status)))
      .reduce((a, r) => a + Number(r.amount || 0), 0),
  }]);
  db.on(/SELECT co\.warehouse_id FROM stock_change_order/, async () => []);
  db.on(/SELECT rp\.payment_id, COALESCE\(SUM\(rp\.amount\),0\) s/, async () => []);
  db.on(/SELECT \* FROM sales_refund_payment WHERE refund_id=\? ORDER BY id FOR UPDATE/, async (_s, p) =>
    db.rows('sales_refund_payment').filter((r) => r.refund_id === p[0]).sort((a, b) => a.id - b.id));
  db.on(/SELECT \* FROM sales_payment WHERE order_id=\? AND status IN \(1,4\)/, async (_s, p) =>
    db.rows('sales_payment').filter((r) => r.order_id === p[0]));
  // 账务中心只是旁路记账，用例里给个空实现即可（不参与退款逻辑断言）
  const fin: any = { syncRefundOf: jest.fn(async (): Promise<any> => undefined) };
  const svc = new RefundService(db as any, m.cache as any, m.seq as any, m.payment as any, m.opLog as any, fin, batchStub() as any);
  return { db, svc, ...m };
}

describe('RefundService · 退款核心', () => {
  test('refundable：不存在/跨店/正常可退金额', async () => {
    const { svc } = setup();
    await expect(withUser(admin, () => svc.refundable(999))).rejects.toMatchObject({ code: Code.ORDER_NOT_FOUND });
    const other = makeUser({ storeId: 2, isSuper: false, dataScope: 2, scopeStoreIds: [2] });
    await expect(withUser(other, () => svc.refundable(100))).rejects.toMatchObject({ code: Code.FORBIDDEN });
    await expect(withUser(admin, () => svc.refundable(100))).resolves.toBe(100);
    const { svc: s2 } = setup({ refunded_amount: '30.00' });
    await expect(withUser(admin, () => s2.refundable(100))).resolves.toBe(70);
  });

  test('apply：无权限、缺退款单号、订单状态非已付、跨店均被拦截', async () => {
    const { svc } = setup();
    await expect(withUser(makeUser({ permCodes: [], isSuper: false }), () => svc.apply({ externalRefundNo: 'R1' })))
      .rejects.toMatchObject({ code: Code.FORBIDDEN });
    await expect(withUser(admin, () => svc.apply({ orderId: 100 }))).rejects.toThrow(/退款单号不能为空/);
    const { svc: s2 } = setup({ status: 1 });
    await expect(withUser(admin, () => s2.apply({ orderId: 100, externalRefundNo: 'R2', refundType: 1 })))
      .rejects.toMatchObject({ code: Code.ORDER_STATUS_ERROR });
    await expect(withUser(cashier, () => svc.apply({ orderId: 100, externalRefundNo: 'R3', refundType: 1 })))
      .resolves.toMatchObject({ status: 1, statusText: '申请中' }); // 收银员只能申请、不能自审
  });

  test('apply：同 externalRefundNo 幂等，返回已有退款单', async () => {
    const { db, svc, seq } = setup();
    const r = await withUser(admin, () => svc.apply({ orderId: 100, externalRefundNo: 'EXT-1', refundType: 1 }));
    expect(r.refundNo).toBe('TF0001');
    expect(db.rows('sales_refund')).toHaveLength(1);
    expect(seq.refundNo).not.toHaveBeenCalled();
  });

  test('apply：收银员申请进入待审核(status=1)，店长申请自动审核并执行', async () => {
    const a = setup();
    const wait = await withUser(cashier, () => a.svc.apply({ orderId: 100, externalRefundNo: 'R-CASHIER', refundType: 1 }));
    expect(wait.status).toBe(1);
    expect(a.db.rows('sales_refund').find((r) => r.external_refund_no === 'R-CASHIER')?.status).toBe(1);

    const b = setup();
    const auto = await withUser(admin, () => b.svc.apply({ orderId: 100, externalRefundNo: 'R-ADMIN', refundType: 1 }));
    expect(auto.status).toBe(5); // 自动审核后直接执行完成
  });

  test('apply：部分退数量超可退范围 / 金额超可退金额拦截', async () => {
    const { svc } = setup();
    await expect(withUser(admin, () => svc.apply({
      orderId: 100, externalRefundNo: 'R-OVERQTY', refundType: 2, items: [{ orderItemId: 200, refundQty: 3 }],
    }))).rejects.toMatchObject({ code: Code.REFUND_AMOUNT_EXCEED });
    await expect(withUser(admin, () => svc.apply({
      orderId: 100, externalRefundNo: 'R-PART', refundType: 1, amount: 200,
    }))).resolves.toMatchObject({ amount: 100 }); // 整单退按订单可退额，无视客户端伪造金额
  });

  test('audit：必须单独授权；仅 status=1 可审；拒绝置 3', async () => {
    const { db, svc } = setup();
    await expect(withUser(cashier, () => svc.audit(300, true))).rejects.toMatchObject({ code: Code.FORBIDDEN });
    await expect(withUser(admin, () => svc.audit(300, true))).rejects.toMatchObject({ code: Code.REFUND_STATUS_ERROR });
    db.rows('sales_refund')[0].status = 1;
    await expect(withUser(admin, () => svc.audit(300, false, '商品已拆封')))
      .resolves.toMatchObject({ status: 3 });
    expect(db.rows('sales_refund')[0].fail_reason).toBe('商品已拆封');
  });

  test('execute：并发锁冲突返回 IDEMPOTENT_CONFLICT；已完成(status=5)幂等返回', async () => {
    const { svc, cache } = setup();
    cache.tryLock.mockReturnValue(false);
    await expect(withUser(admin, () => svc.execute(300))).rejects.toMatchObject({ code: Code.IDEMPOTENT_CONFLICT });
    cache.tryLock.mockReturnValue(true);
    await expect(withUser(admin, () => svc.execute(300))).resolves.toMatchObject({ status: 5 });
  });

  test('execute：通道退款失败置状态 6 并抛 REFUND_CHANNEL_FAILED', async () => {
    const { db, svc, payment } = setup();
    db.rows('sales_refund')[0].status = 2;
    db.rows('sales_refund')[0].amount = '100.00';
    payment.channelRefund.mockResolvedValue({ status: 'FAILED', message: '通道超时' } as any);
    await expect(withUser(admin, () => svc.execute(300))).rejects.toMatchObject({ code: Code.REFUND_CHANNEL_FAILED });
    expect(db.rows('sales_refund')[0].status).toBe(6);
  });

  test('execute：成功退款回滚库存、写退单入库流水、订单转已退款(status=3)', async () => {
    const { db, svc, payment } = setup();
    db.rows('sales_refund')[0].status = 2;
    db.rows('sales_refund')[0].amount = '100.00';
    await expect(withUser(admin, () => svc.execute(300))).resolves.toMatchObject({ status: 5 });
    expect(payment.channelRefund).toHaveBeenCalledWith('cash', 'CASH-1', 'TF0001-1001', '100', 1);
    expect(Number(db.rows('inventory')[0].available_quantity)).toBe(2);
    expect(db.rows('stock_change_order')[0]).toMatchObject({ type: 4, total_qty: 2 });
    expect(db.rows('sales_order')[0]).toMatchObject({ refunded_amount: '100', status: 3 });
  });
});
