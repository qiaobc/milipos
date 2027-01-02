import { OrderService } from '../src/modules/order/order.service';
import { Code } from '../src/common/result';
import { FakeDb, makeUser, withUser } from './helpers/fake-db';

jest.mock('../src/common/member-pricing', () => ({
  loadMemberPricePolicy: jest.fn(async (): Promise<any> => null),
  memberPriceOf: jest.fn(),
  policyAppliesToStore: jest.fn((): any => true),
}));

const admin = makeUser({ isSuper: true });
const cashier = makeUser({ permCodes: [], isSuper: false });

// 门店档案现在带「允许零售 / 软删除」两道校验，种子数据必须给全，
// 否则一律命中「收银门店不存在」，后面的断言全跑偏。
function setup(store: any = { id: 1, name: '总店', status: 1, allow_retail: 1, is_deleted: 0 }) {
  const db = new FakeDb().seed('store', store ? [store] : []);
  db.on(/FROM sales_order\s+WHERE store_id=\? AND external_no=\?/, async (_s, p) =>
    db.rows('sales_order').filter((r) => r.store_id === p[0] && r.external_no === p[1]));
  db.on(/FROM sales_order o\b/, async (_s, p) =>
    db.rows('sales_order').filter((r) => Number(r.id) === Number(p[0])));
  db.on(/FROM sales_order_item i\b/, async () => []);
  db.on(/FROM member WHERE id=\? AND is_deleted=0/, async (_s, p) =>
    db.rows('member').filter((r) => Number(r.id) === Number(p[0]) &&
      (Number(r.store_id) === Number(p[1]) || Number(r.store_id) === 0)));
  const pricing = { load: jest.fn(async (): Promise<any> => ({ priceOf: (): any => null, orderLevel: (): any => ({ discount: 0, gifts: [], notes: [] }) })) };
  const svc: any = new OrderService(
    db as any, {} as any, { orderNo: () => 'XS001' } as any, {} as any,
    { write: jest.fn(async (): Promise<any> => {}) } as any, pricing as any,
    { revertByOrder: jest.fn(async (): Promise<any> => {}) } as any, {} as any,
  );
  svc.sweepStaleOrders = jest.fn(async (): Promise<any> => {});
  return { db, svc, pricing };
}

const baseReq = { externalNo: 'EXT-001', items: [{ productId: 10, qty: 1 }] };

describe('OrderService · 开单核心守卫', () => {
  test('无 pos:sell 权限被拒', async () => {
    const { svc } = setup();
    await expect(withUser(cashier, () => svc.create(baseReq)))
      .rejects.toMatchObject({ code: Code.FORBIDDEN });
  });

  test('总部账号未选择门店 / 门店不存在 / 门店停用均拦截', async () => {
    const hq = makeUser({ storeId: null, isHeadquarters: true, isSuper: true });
    const s1 = setup();
    await expect(withUser(hq, () => s1.svc.create(baseReq)))
      .rejects.toThrow(/未指定开单门店/);
    const s2 = setup(null);
    await expect(withUser(admin, () => s2.svc.create(baseReq)))
      .rejects.toThrow(/收银门店不存在/);
    const s3 = setup({ id: 1, name: '总店', status: 0, allow_retail: 1, is_deleted: 0 });
    await expect(withUser(admin, () => s3.svc.create(baseReq)))
      .rejects.toThrow(/已停用/);
  });

  test('购物车为空返回 4001', async () => {
    const { svc } = setup();
    await expect(withUser(admin, () => svc.create({ ...baseReq, items: [] })))
      .rejects.toMatchObject({ code: Code.CART_EMPTY });
  });

  test('同门店同 externalNo 幂等：已存在订单直接返回详情', async () => {
    const { db, svc } = setup();
    db.seed('sales_order', [{ id: 900, store_id: 1, external_no: 'EXT-001', order_no: 'XS900', status: 1 }]);
    const r: any = await withUser(admin, () => svc.create(baseReq));
    expect(r.id).toBe(900);
    expect(db.rows('sales_order')).toHaveLength(1);
  });

  test('积分抵扣需 pos:points 权限、需识别会员、积分不足拦截', async () => {
    const { db, svc } = setup();
    await expect(withUser(admin, () => svc.create({ ...baseReq, pointsUsed: 10 })))
      .rejects.toThrow(/需先识别会员/);
    db.seed('member', [{ id: 6, points: 5, member_category_id: 1, is_deleted: 0, store_id: 0 }]);
    await expect(withUser(admin, () => svc.create({ ...baseReq, memberId: 6, pointsUsed: 10 })))
      .rejects.toMatchObject({ code: Code.POINTS_NOT_ENOUGH });
    const noPerm = makeUser({ permCodes: ['pos:sell'], isSuper: false });
    await expect(withUser(noPerm, () => svc.create({ ...baseReq, memberId: 6, pointsUsed: 3 })))
      .rejects.toMatchObject({ code: Code.FORBIDDEN });
  });

  test('paymentOptions 返回常用渠道并去重，按店铺数据权限过滤', async () => {
    const { db, svc } = setup();
    db.seed('sales_order', [
      { id: 1, store_id: 1, payment_method: 'wechat' },
      { id: 2, store_id: 1, payment_method: 'wechat' },
      { id: 3, store_id: 1, payment_method: 'custom' },
    ]);
    const opts: string[] = await withUser(admin, () => svc.paymentOptions());
    expect(opts).toContain('cash');
    expect(opts).toContain('wechat');
    expect(opts).toContain('custom');
    expect(opts.filter((x) => x === 'wechat')).toHaveLength(1);
  });
});
