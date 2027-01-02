import { PromotionPricingService, PromoContext } from '../src/modules/promotion/promotion-pricing.service';
import { FakeDb } from './helpers/fake-db';

const NOW = new Date(2026, 11, 24, 12, 0, 0); // 周四，12:00

function setup(promos: any[] = [], items: any[] = []) {
  const db = new FakeDb().seed('promotion_item', items);
  db.on(/FROM promotion\s+WHERE status=1/, async () => promos);
  return { db, svc: new PromotionPricingService(db as any) };
}

describe('PromotionPricingService · 促销算价', () => {
  test('load：按星期/月日/时段过滤生效促销', async () => {
    const base = { id: 1, code: 'P1', store_id: 1, status: 1, scheme: 'item_special', day_type: 'weekly', weekdays: '4' };
    const { svc } = setup([
      base,
      { ...base, id: 2, weekdays: '1' },                     // 非周四
      { ...base, id: 3, time_start: '13:00', time_end: '14:00' }, // 未到时段
      { ...base, id: 4, day_type: 'monthly', monthdays: '24' }, // 当月 24 日生效
      { ...base, id: 5, day_type: 'monthly', monthdays: '25' }, // 不生效
    ]);
    const ctx = await svc.load(1, NOW);
    expect(ctx.promos.map((p) => p.id)).toEqual([1, 4]);
  });

  test('quote：非会员按特价，会员价不被促销抬高', async () => {
    const { svc } = setup([
      { id: 1, code: 'SPECIAL', mode: 'special', scheme: 'item_special', scope: 'product', member_stack: 0 },
    ], [{ promotion_id: 1, product_id: 10, promo_price: '8.00' }]);
    const line = { productId: 10, qty: 2, salePrice: '10.00', memberPrice: '9.00' };
    const nonMember = await svc.quote(1, false, [line], NOW);
    expect(nonMember.lines[0]).toMatchObject({ basePrice: 10, finalPrice: 8, amount: 16, saved: 4, promotionCode: 'SPECIAL' });
    expect(nonMember.payable).toBe(16);

    const member = await svc.quote(1, true, [line], NOW);
    expect(member.lines[0]).toMatchObject({ basePrice: 9, finalPrice: 9, amount: 18, saved: 0 });
  });

  test('quote：勾选折上折时会员价上再打折', async () => {
    const { svc } = setup([
      { id: 2, code: 'STACK', mode: 'discount', scheme: 'item_discount', scope: 'all', member_stack: 1, discount_rate: '80' },
    ]);
    const r = await svc.quote(1, true, [{ productId: 10, qty: 2, salePrice: '10.00', memberPrice: '9.00' }], NOW);
    expect(r.lines[0]).toMatchObject({ basePrice: 9, finalPrice: 7.2, amount: 14.4, saved: 3.6 });
  });

  test('priceOf：满件特价/折扣未达门槛不生效，达到门槛生效', async () => {
    const ctx = new PromoContext([
      { id: 3, code: 'QTY', mode: 'special', scheme: 'qty_special', scope: 'product', threshold_qty: 3 },
    ], new Map([[3, new Map([[10, { product_id: 10, promo_price: '5.00' }]])]]));
    expect(ctx.priceOf({ productId: 10 }, new (require('decimal.js'))(2), false, new (require('decimal.js'))(10), new (require('decimal.js'))(10))).toBeNull();
    const hit = ctx.priceOf({ productId: 10 }, new (require('decimal.js'))(3), false, new (require('decimal.js'))(10), new (require('decimal.js'))(10));
    expect(hit?.price.toNumber()).toBe(5);
  });

  test('priceOf：每满 N 件 1 件特价（multiple_special）', async () => {
    const ctx = new PromoContext([
      { id: 4, code: 'M2', mode: 'special', scheme: 'multiple_special', scope: 'product', multiple: 2 },
    ], new Map([[4, new Map([[10, { product_id: 10, promo_price: '1.00' }]])]]));
    const D = require('decimal.js');
    const hit = ctx.priceOf({ productId: 10 }, new D(4), false, new D(10), new D(10));
    expect(hit?.amount.toNumber()).toBe(22); // 每满 2 件 1 件特价：2 件原价 + 2 件 1 元
    expect(hit?.saving.toNumber()).toBe(18);
  });

  test('priceOf：多条促销同时命中时取成交价最低者', async () => {
    const D = require('decimal.js');
    const ctx = new PromoContext([
      { id: 5, code: 'P8', mode: 'special', scheme: 'item_special', scope: 'product' },
      { id: 6, code: 'P6', mode: 'special', scheme: 'item_special', scope: 'product' },
    ], new Map([
      [5, new Map([[10, { product_id: 10, promo_price: '8.00' }]])],
      [6, new Map([[10, { product_id: 10, promo_price: '6.00' }]])],
    ]));
    expect(ctx.priceOf({ productId: 10 }, new D(1), false, new D(10), new D(10))?.code).toBe('P6');
  });

  test('orderLevel：满额折扣与满件减现取最大优惠；门槛不足不命中', async () => {
    const ctx = new PromoContext([
      { id: 7, code: 'DISC', mode: 'discount', scheme: 'order_amount_discount', threshold_amount: '50', discount_rate: '90' },
      { id: 8, code: 'CUT', mode: 'cutoff', scheme: 'order_amount_cutoff', threshold_amount: '80', reduce_amount: '15' },
    ], new Map());
    const D = require('decimal.js');
    expect(ctx.orderLevel(new D(60), new D(3), false).code).toBe('DISC');
    const cut = ctx.orderLevel(new D(100), new D(5), false);
    expect(cut.code).toBe('CUT');
    expect(cut.discount.toNumber()).toBe(15);
    expect(ctx.orderLevel(new D(30), new D(1), false).discount.toNumber()).toBe(0);
  });

  test('orderLevel：赠品/换购/赠券只出提示，不改变应收', async () => {
    const ctx = new PromoContext([
      { id: 9, code: 'GIFT', mode: 'gift', scheme: 'order_amount_gift', threshold_amount: '50', gift_desc: '矿泉水', gift_qty: 2 },
      { id: 10, code: 'EX', mode: 'exchange', scheme: 'order_amount_exchange', exchange_desc: '纸巾', exchange_price: '1.00' },
      { id: 11, code: 'COUPON', mode: 'coupon', scheme: 'order_qty_coupon', threshold_qty: 2, coupon_desc: '5元券' },
    ], new Map());
    const D = require('decimal.js');
    const r = ctx.orderLevel(new D(100), new D(3), false);
    expect(r.discount.toNumber()).toBe(0);
    expect(r.gifts[0]).toContain('矿泉水 × 2');
    expect(r.notes).toEqual(expect.arrayContaining([expect.stringContaining('换购价 1.00 元'), expect.stringContaining('5元券')]));
  });
});
