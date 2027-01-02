import Decimal from 'decimal.js';
import { PaymentService } from '../src/modules/payment/payment.service';
import { BizException, Code } from '../src/common/result';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

const admin = makeUser({ isSuper: true });
const otherStore = makeUser({ storeId: 2, isSuper: false, dataScope: 2, scopeStoreIds: [2] });

function setup(overrides: any = {}) {
  const db = new FakeDb().seed('sales_order', [{
    id: 100, order_no: 'XS001', store_id: 1, status: 1,
    payable_amount: '100.00', paid_amount: '30.00', refunded_amount: '0.00',
    ...overrides,
  }]);
  const channel = {
    createPayment: jest.fn(async (...a: any[]) => ({ orderNo: a[0], amount: a[1], storeId: a[2] })),
    createQr: jest.fn(async (...a: any[]) => ({ qr: true, amount: a[1], storeId: a[2] })),
    // 通道查询返回值按各用例需要塞 SUCCESS/PAYING/FAILED，这里放宽成 any
    query: jest.fn(async (t: string): Promise<any> => ({ tradeNo: t })),
    verifyNotify: jest.fn((): any => true),
    refund: jest.fn(async (): Promise<any> => ({ status: 'SUCCESS', channelRefundNo: 'CR-1' })),
  };
  const channels = { get: jest.fn((): any => channel) };
  const locks = new Set<string>();
  const cache = { tryLock: jest.fn((k: string) => !locks.has(k) && (locks.add(k), true)), unlock: jest.fn((k: string) => locks.delete(k)) };
  const org = { channelConfig: jest.fn(async (): Promise<any> => ({ config: { key: 'TESTKEY' } })) };
  const rules: any = { get: jest.fn(async (): Promise<any> => false) };
  const invCore: any = { deduct: jest.fn(async (): Promise<any> => []), writeSalesOutbound: jest.fn(async (): Promise<any> => []) };
  const points: any = { earnForOrder: jest.fn(async (): Promise<any> => ({})) };
  const taimi: any = { deduct: jest.fn(async (): Promise<any> => ({ bizNo: 'TM1', covered: '0', points: 0, phone: '' })) };
  // 账务中心只是旁路记账，用例里给个空实现即可（不参与收款逻辑断言）
  const fin: any = { syncPaymentOfOrder: jest.fn(async (): Promise<any> => undefined) };
  const svc = new PaymentService(db as any, cache as any, { orderNo: () => 'X001', payNo: () => 'PAY001' } as any, channels as any,
    org as any, rules, invCore, points, taimi, fin);
  return { db, svc, channel, channels, cache, org };
}

describe('PaymentService · 支付核心', () => {
  test('createPayment：按剩余应收下发（混付场景不按整单应收），并校验归属门店', async () => {
    const { svc, channel } = setup();
    const r = await withUser(admin, () => svc.createPayment('wechat', 'XS001', '100.00', 1));
    expect(r).toMatchObject({ amount: '70', storeId: 1 });
    expect(channel.createPayment).toHaveBeenCalledWith('XS001', '70', 1, undefined);
    await expect(withUser(otherStore, () => svc.createPayment('wechat', 'XS001', '50', 2)))
      .rejects.toMatchObject({ code: Code.FORBIDDEN });
  });

  test('createPayment：订单不存在 / 金额非法 / 超出应收 / 已收满均拦截', async () => {
    const { svc } = setup();
    await expect(withUser(admin, () => svc.createPayment('wechat', '', '10', 1)))
      .rejects.toMatchObject({ code: Code.PARAM_ERROR });
    await expect(withUser(admin, () => svc.createPayment('wechat', 'NOPE', '10', 1)))
      .rejects.toMatchObject({ code: Code.ORDER_NOT_FOUND });
    await expect(withUser(admin, () => svc.createPayment('wechat', 'XS001', '-1', 1)))
      .rejects.toMatchObject({ code: Code.PAY_AMOUNT_ERROR });
    await expect(withUser(admin, () => svc.createPayment('wechat', 'XS001', '101', 1)))
      .rejects.toMatchObject({ code: Code.PAY_AMOUNT_ERROR });
    const { svc: s2 } = setup({ paid_amount: '100.00' });
    await expect(withUser(admin, () => s2.createPayment('wechat', 'XS001', '100', 1)))
      .rejects.toMatchObject({ code: Code.PAY_AMOUNT_ERROR });
  });

  test('createQr：不支持二维码的通道直接拒绝；支持则按剩余应收下发', async () => {
    const { svc, channel } = setup();
    delete (channel as any).createQr;
    await expect(withUser(admin, () => svc.createQr('cash', 'XS001', '70')))
      .rejects.toThrow(/不支持二维码支付/);
    (channel as any).createQr = jest.fn(async (...a: any[]) => ({ qr: true, amount: a[1], storeId: a[2] }));
    await expect(withUser(admin, () => svc.createQr('wechat', 'XS001', '70')))
      .resolves.toMatchObject({ qr: true, amount: '70' });
  });

  test('handleNotify：现金等本地通道禁止伪造异步回调', async () => {
    const { svc, channels } = setup();
    await expect(svc.handleNotify('cash', { amount: '70' }))
      .rejects.toThrow(/不支持异步回调/);
    expect(channels.get).not.toHaveBeenCalled();
  });

  test('handleNotify：验签失败 / 订单不存在均拦截', async () => {
    const { svc, channel } = setup();
    await expect(svc.handleNotify('wechat', { out_trade_no: 'NOPE', sign: 'bad' }))
      .rejects.toMatchObject({ code: Code.ORDER_NOT_FOUND });
    channel.verifyNotify.mockReturnValue(false);
    await expect(svc.handleNotify('wechat', { out_trade_no: 'XS001', sign: 'bad' }))
      .rejects.toMatchObject({ code: Code.SIGN_ERROR });
  });

  test('handleNotify：巨彩金额单位为分，且 returnCode 非成功时拒绝', async () => {
    const { svc, org } = setup();
    await expect(svc.handleNotify('jucai', {
      mchOrderNo: 'XS001', returnCode: '999999', amount: '7000', sign: 'OK',
    })).rejects.toMatchObject({ code: Code.PAY_AMOUNT_ERROR });
    expect(org.channelConfig).toHaveBeenCalledWith('JUCAI', 1);
  });

  test('handleNotify：回调金额超出剩余应收 ±0.01 元容差即拦截', async () => {
    const { svc } = setup();
    await expect(svc.handleNotify('wechat', { out_trade_no: 'XS001', amount: '69.00', sign: 'OK' }))
      .rejects.toMatchObject({ code: Code.PAY_AMOUNT_ERROR });
    await expect(svc.handleNotify('wechat', { out_trade_no: 'XS001', amount: '72.00', sign: 'OK' }))
      .rejects.toMatchObject({ code: Code.PAY_AMOUNT_ERROR });
    await expect(svc.handleNotify('wechat', { out_trade_no: 'XS001', amount: '0', sign: 'OK' }))
      .rejects.toMatchObject({ code: Code.PAY_AMOUNT_ERROR });
  });

  test('handleNotify：已支付订单重复回调幂等返回，不重复入账', async () => {
    const { svc } = setup({ status: 2, paid_amount: '100.00' });
    await expect(svc.handleNotify('wechat', { out_trade_no: 'XS001', amount: '0.01', sign: 'OK' }))
      .resolves.toEqual({ ok: true, idempotent: true });
  });

  test('confirmPay：已支付订单幂等返回、非本店订单拒绝、混付允许先收一部分', async () => {
    const { svc } = setup({ status: 2 });
    await withUser(admin, () => svc.confirmPay(100, 'cash', undefined, new Decimal(100)));
    const { svc: s2, db: db2 } = setup();
    await expect(withUser(otherStore, () => s2.confirmPay(100, 'cash', undefined, new Decimal(70))))
      .rejects.toMatchObject({ code: Code.FORBIDDEN });
    // 混付口径：应收 100、已收 30，这一笔再收 60 只到 90，不再整单回滚
    // （以前这里必须一次收齐，收银台把混付拆两笔就会让整单失败）。
    // 订单继续挂「待支付」等后面那笔补齐，已收金额先落库，否则顾客的钱对不上单。
    await expect(withUser(admin, () => s2.confirmPay(100, 'cash', undefined, new Decimal(60))))
      .resolves.toBeUndefined();
    const o = db2.rows('sales_order')[0];
    expect(Number(o.paid_amount)).toBe(90);
    expect(Number(o.status)).toBe(1);
  });

  test('confirmPay：本地锁冲突返回 IDEMPOTENT_CONFLICT，结束后释放锁', async () => {
    const { svc, cache } = setup({ status: 2 });
    cache.tryLock.mockReturnValue(false);
    await expect(withUser(admin, () => svc.confirmPay(100, 'cash', undefined, new Decimal(70))))
      .rejects.toMatchObject({ code: Code.IDEMPOTENT_CONFLICT });
    cache.tryLock.mockReturnValue(true);
    await withUser(admin, () => svc.confirmPay(100, 'cash', undefined, new Decimal(70)));
    expect(cache.unlock).toHaveBeenCalledWith('pos:pay:lock:100');
  });

  /**
   * 1.34.8：收银台扫码等待超时会落一条 status=3 的待核对记录，
   * 后台「支付核对」点「核对通道」走这里：查到通道成功就补记账，仍在支付中就等，明确失败就标记。
   */
  describe('reconfirmPending · 后台核对通道并补记', () => {
    function withPending(status = 3) {
      const env = setup();
      env.db.seed('payment_pending', [{
        id: 501, store_id: 1, order_id: 100, order_no: 'XS001',
        channel: 'jucai', channel_trade_no: 'PAY-SUCCESS-1',
        amount: '70.00', status, fail_reason: '等待超时结果未确认',
      }]);
      return env;
    }

    test('通道成功：补记账并把核对记录置为已记账', async () => {
      const { db, svc, channel } = withPending();
      channel.query.mockResolvedValue({ status: 'SUCCESS', tradeNo: 'PAY-SUCCESS-1' });
      const r = await withUser(admin, () => svc.reconfirmPending(501));
      expect(r.status).toBe('PAID');
      expect(channel.query).toHaveBeenCalledWith('PAY-SUCCESS-1');
      // 订单被补收 70（应收 100、已收 30），核对记录转「已记账」
      expect(Number(db.rows('sales_order')[0].paid_amount)).toBe(100);
      expect(Number(db.rows('payment_pending').find((x) => Number(x.id) === 501)!.status)).toBe(1);
    });

    test('通道仍在支付中：不改状态，只把原因写回去让后台看得见', async () => {
      const { db, svc, channel } = withPending();
      channel.query.mockResolvedValue({ status: 'PAYING', message: '等待用户支付' });
      const r = await withUser(admin, () => svc.reconfirmPending(501));
      expect(r.status).toBe('PAYING');
      const row = db.rows('payment_pending').find((x) => Number(x.id) === 501)!;
      expect(Number(row.status)).toBe(3);
      expect(String(row.fail_reason)).toMatch(/仍在支付中/);
    });

    test('通道明确失败：标成「记账失败待核对」，提示需要重新收款', async () => {
      const { db, svc, channel } = withPending();
      channel.query.mockResolvedValue({ status: 'FAILED', message: '订单不存在' });
      const r = await withUser(admin, () => svc.reconfirmPending(501));
      expect(r.status).toBe('FAILED');
      const row = db.rows('payment_pending').find((x) => Number(x.id) === 501)!;
      expect(Number(row.status)).toBe(2);
      expect(String(row.fail_reason)).toMatch(/需要重新收款/);
    });

    test('已记账的记录不再重复补记；别店记录拒绝访问', async () => {
      const { svc, channel } = withPending(1);
      await expect(withUser(admin, () => svc.reconfirmPending(501)))
        .resolves.toMatchObject({ status: 'PAID' });
      expect(channel.query).not.toHaveBeenCalled();
      const { svc: s2 } = withPending();
      await expect(withUser(otherStore, () => s2.reconfirmPending(501)))
        .rejects.toMatchObject({ code: Code.FORBIDDEN });
    });
  });

  test('channelRefund 透传到通道工厂', async () => {
    const { svc, channel } = setup();
    await expect(svc.channelRefund('wechat', 'T1', 'R1', '10.00', 1))
      .resolves.toEqual({ status: 'SUCCESS', channelRefundNo: 'CR-1' });
    expect(channel.refund).toHaveBeenCalledWith('T1', 'R1', '10.00', 1);
  });
});
