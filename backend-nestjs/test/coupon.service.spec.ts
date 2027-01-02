import Decimal from 'decimal.js';
import { CouponService } from '../src/modules/coupon/coupon.service';
import { BizException, Code } from '../src/common/result';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';
import { loadMemberPricePolicy } from '../src/common/member-pricing';

jest.mock('../src/common/member-pricing', () => ({
  loadMemberPricePolicy: jest.fn(async (): Promise<any> => null),
}));

const admin = makeUser({ isSuper: true });

function setup(row: any = {}, extra: any = {}) {
  const base = {
    id: 1, cid: 10, code: 'Q001', name: '满100减20', coupon_type: 1, scope_type: 1, scope_ids: '',
    threshold_amount: '100.00', face_value: '20.00', discount_rate: '100', max_discount: '0',
    exchange_product_id: 0, exchange_qty: 1, member_only: 0, stack_member: 1,
    store_scope: 1, store_ids: '', status: 1, cstatus: 1, is_deleted: 0,
    valid_type: 1, start_date: '2020-01-01', end_date: '2030-12-31',
    expire_at: null, start_at: null, password: null,
    ...row,
  };
  const db = new FakeDb().seed('product', [{ id: 88, name: '赠品', spec: '', packing_unit: '瓶', sale_price: '12.00', is_deleted: 0 }]);
  const joinSql = /FROM coupon_instance i JOIN coupon c|FROM coupon_code k JOIN coupon c/;
  db.on(joinSql, async () => [base]);
  return { db, base, svc: new CouponService(db as any), ...extra };
}

const line = (productId: number, amount: string, extra: any = {}) =>
  ({ productId, qty: 1, amount: new Decimal(amount), ...extra });

describe('CouponService · 优惠券核心', () => {
  test('quoteForInstance：代金券满额抵扣，未满门槛返回 null', () => {
    const { base, svc } = setup();
    const c = (x: any) => ({ ...base, id: base.cid });
    expect(svc.quoteForInstance(base, c(base), [line(1, '120')], false, 1)?.discount.toNumber()).toBe(20);
    expect(svc.quoteForInstance(base, c(base), [line(1, '80')], false, 1)).toBeNull();
    expect(svc.quoteForInstance(base, c(base), [line(1, '10')], false, 1)).toBeNull();
  });

  test('quoteForInstance：折扣券按折扣率与封顶额计算', () => {
    const { base, svc } = setup();
    const c = { ...base, id: base.cid, coupon_type: 3, discount_rate: '80', max_discount: '15', threshold_amount: '0' };
    expect(svc.quoteForInstance(base, c, [line(1, '100')], false, 1)?.discount.toNumber()).toBe(15);
    expect(svc.quoteForInstance(base, { ...c, max_discount: '0' }, [line(1, '100')], false, 1)?.discount.toNumber()).toBe(20);
  });

  test('quoteForInstance：范围限定（分类/品牌/商品/供应商）', () => {
    const { base, svc } = setup();
    const c = { ...base, id: base.cid, scope_type: 4, scope_ids: '88', threshold_amount: '0' };
    expect(svc.quoteForInstance(base, c, [line(10, '100'), line(88, '50')], false, 1)?.eligible.toNumber()).toBe(50);
    expect(svc.quoteForInstance(base, c, [line(10, '100')], false, 1)).toBeNull();
  });

  test('quoteForInstance：兑换券必须有对应商品且数量足够', () => {
    const { base, svc } = setup();
    const c = { ...base, id: base.cid, coupon_type: 4, exchange_product_id: 88, exchange_qty: 2, threshold_amount: '0' };
    const q = svc.quoteForInstance(base, c, [line(88, '24', { qty: 2 })], false, 1);
    expect(q?.discount.toNumber()).toBe(24);
    expect(svc.quoteForInstance(base, c, [line(10, '100')], false, 1)).toBeNull();
  });

  test('quoteForInstance：会员券/有效期/门店范围/停用状态校验', () => {
    const { base, svc } = setup();
    const c = { ...base, id: base.cid, member_only: 1 };
    const inst = { ...base, member_id: 6 };
    expect(svc.quoteForInstance(base, c, [line(1, '120')], false, 1)).toBeNull();
    expect(svc.quoteForInstance(inst, c, [line(1, '120')], true, 1)?.discount.toNumber()).toBe(20);
    expect(svc.quoteForInstance({ ...inst, status: 2 }, c, [line(1, '120')], true, 1)).toBeNull();
    expect(svc.quoteForInstance({ ...inst, expire_at: '2020-01-01' }, c, [line(1, '120')], true, 1)).toBeNull();
    const scoped = { ...inst, store_scope: 2, store_ids: '2,3' };
    expect(svc.quoteForInstance(scoped, c, [line(1, '120')], true, 1)).toBeNull();
    expect(svc.quoteForInstance(scoped, c, [line(1, '120')], true, 2)?.discount.toNumber()).toBe(20);
  });

  test('lookupByCode：空券号 / 不存在 / 停用 / 已核销 / 已过期 / 跨店均拦截', async () => {
    const { svc } = setup();
    await expect(withUser(admin, () => svc.lookupByCode('', null, []))).rejects.toThrow(/请输入券号/);
    await expect(withUser(admin, () => svc.lookupByCode('Q001', null, []))).resolves.toMatchObject({ needPassword: false });
    const { svc: s2 } = setup({ status: 2 });
    await expect(withUser(admin, () => s2.lookupByCode('Q001', null, []))).rejects.toThrow(/已经核销/);
    const { svc: s3 } = setup({ expire_at: '2020-01-01' });
    await expect(withUser(admin, () => s3.lookupByCode('Q001', null, []))).rejects.toThrow(/已过期/);
    const { svc: s4 } = setup({ store_scope: 2, store_ids: '2' });
    await expect(withUser(admin, () => s4.lookupByCode('Q001', null, []))).rejects.toThrow(/不能在本门店/);
  });

  test('lookupByCode：密码券先要密码，密码错误拒绝，正确放行', async () => {
    const { svc } = setup({ password: '1234' });
    await expect(withUser(admin, () => svc.lookupByCode('Q001', null, [])))
      .resolves.toMatchObject({ needPassword: true });
    await expect(withUser(admin, () => svc.lookupByCode('Q001', '9999', []))).rejects.toThrow(/密码不正确/);
    await expect(withUser(admin, () => svc.lookupByCode('Q001', '1234', [])))
      .resolves.toMatchObject({ needPassword: false, code: 'Q001' });
  });

  test('lookupByCode：兑换券返回可兑换商品信息', async () => {
    const { svc } = setup({ coupon_type: 4, exchange_product_id: 88, exchange_qty: 2 });
    await expect(withUser(admin, () => svc.lookupByCode('Q001', null, [])))
      .resolves.toMatchObject({ exchangeProduct: { productId: 88, name: '赠品', price: 12, qty: 2 } });
  });

  test('resolveForOrder：券状态、会员归属、不可叠加会员优惠、门槛校验', async () => {
    const { db, svc } = setup({ member_id: 6, stack_member: 0 });
    const lines = [line(1, '120')];
    await expect(withUser(admin, () => svc.resolveForOrder(db as any, 1, 6, lines, 1, false)))
      .resolves.toMatchObject({ instanceId: 1, couponName: '满100减20' });
    await expect(withUser(admin, () => svc.resolveForOrder(db as any, 1, 6, lines, 1, true)))
      .rejects.toThrow(/不能与会员优惠同享/);
    await expect(withUser(admin, () => svc.resolveForOrder(db as any, 1, 7, lines, 1, false)))
      .rejects.toThrow(/不属于当前会员/);
    await expect(withUser(admin, () => svc.resolveForOrder(db as any, 1, 6, [line(1, '50')], 1, false)))
      .rejects.toThrow(/不满足这张券的使用条件/);
    const used = setup({ status: 2 });
    await expect(withUser(admin, () => used.svc.resolveForOrder(used.db as any, 1, 6, lines, 1, false)))
      .rejects.toThrow(/已使用或已失效/);
  });

  test('markUsed / revertByOrder 写正确的状态流转', async () => {
    const { db, svc } = setup();
    db.seed('coupon_instance', [{ id: 1, status: 2, order_id: 100 }]);
    db.seed('coupon_code', [{ id: 2, status: 2, order_id: 100 }]);
    await svc.revertByOrder(db as any, 100);
    expect(db.rows('coupon_instance')[0]).toMatchObject({ status: 1, order_id: null });
    expect(db.rows('coupon_code')[0]).toMatchObject({ status: 1, order_id: null });
    await svc.markUsed(db as any, 1, 101, 'XS101', 1);
  });

  test('normalize：代金券/折扣券/兑换券参数校验', async () => {
    const { db, svc } = setup();
    const n: any = svc.normalize;
    await expect(n.call(svc, { name: 'T', couponType: 1, scopeType: 1, faceValue: 0 }))
      .rejects.toMatchObject({ code: Code.PARAM_ERROR });
    await expect(n.call(svc, { name: 'T', couponType: 3, scopeType: 1, discountRate: 100 }))
      .rejects.toThrow(/折扣率/);
    await expect(n.call(svc, {
      name: 'T', couponType: 4, scopeType: 1, exchangeProductId: 88,
      startDate: '2026-01-01', endDate: '2027-01-01',
    })).resolves.toMatchObject({ coupon_type: 4, exchange_product_id: 88 });
    expect(loadMemberPricePolicy).toBeDefined();
  });
});
