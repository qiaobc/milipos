import { loadMemberPricePolicy, memberPriceOf, memberPriceCap } from '../src/common/member-pricing';

function mockDb(row: any) {
  return { one: jest.fn().mockResolvedValue(row) } as any;
}

describe('会员优惠策略解析 loadMemberPricePolicy', () => {
  test('无 memberId 直接返回 null，不查库', async () => {
    const db = mockDb(null);
    expect(await loadMemberPricePolicy(db, null)).toBeNull();
    expect(await loadMemberPricePolicy(db, 0)).toBeNull();
    expect(db.one).not.toHaveBeenCalled();
  });

  test('查不到会员或类别返回 null', async () => {
    expect(await loadMemberPricePolicy(mockDb(null), 1)).toBeNull();
    expect(await loadMemberPricePolicy(mockDb({ id: 0 }), 1)).toBeNull();
  });

  test('mode=1 价格优惠，price_level 钳制在 1~3', async () => {
    const p = await loadMemberPricePolicy(mockDb({
      id: 2, name: '银卡', allow_discount: 1, discount_type: 1,
      price_level: 9, discount_rate: 85, scope_type: 1, scope_store_ids: '1,2',
    }), 10);
    expect(p).toMatchObject({ categoryId: 2, mode: 1, priceLevel: 3, scopeStoreIds: [1, 2] });

    const p2 = await loadMemberPricePolicy(mockDb({
      id: 2, name: '银卡', allow_discount: 1, discount_type: 1, price_level: -1,
    }), 10);
    expect(p2!.priceLevel).toBe(1);
  });

  test('mode=2 折扣优惠，85 = 8.5 折', async () => {
    const p = await loadMemberPricePolicy(mockDb({
      id: 3, name: '金卡', allow_discount: 1, discount_type: 2, discount_rate: 85,
    }), 10);
    expect(p).toMatchObject({ mode: 2, discountRate: 85 });
  });

  test('不参与优惠 / 非法折扣率 → mode=0 且 discountRate=100', async () => {
    const cases = [
      { allow_discount: 0, discount_type: 2, discount_rate: 85 },
      { allow_discount: 1, discount_type: 0, discount_rate: 85 },
      { allow_discount: 1, discount_type: 2, discount_rate: 0 },
      { allow_discount: 1, discount_type: 2, discount_rate: 100 },
      { allow_discount: 1, discount_type: 2, discount_rate: -5 },
    ];
    for (const c of cases) {
      const p = await loadMemberPricePolicy(mockDb({ id: 4, name: '普通', ...c }), 10);
      expect(p!.mode).toBe(0);
      expect(p!.discountRate).toBe(100);
    }
  });

  test('scope_store_ids 清洗非法项', async () => {
    const p = await loadMemberPricePolicy(mockDb({
      id: 5, allow_discount: 1, discount_type: 2, discount_rate: 90,
      scope_store_ids: ' 1 , abc, 0, -3, 8 ',
    }), 10);
    expect(p!.scopeStoreIds).toEqual([1, 8]);
  });
});

describe('会员价封顶：会员不能比散客贵（1.53.2）', () => {
  /** 造一行商品：零售价 + 三档会员价 */
  const row = (sale: any, m1: any, m2: any = null, m3: any = null) => ({
    sale_price: sale, member_price1: m1, member_price2: m2, member_price3: m3,
  });

  test('会员价低于零售价 → 按会员价卖', () => {
    expect(memberPriceOf(row(12.5, 11.5), 1)!.toNumber()).toBe(11.5);
  });

  test('会员价高于零售价 → 返回 null，由调用方按零售价卖（修倒挂）', () => {
    expect(memberPriceOf(row(50, 55), 1)).toBeNull();
  });

  test('会员价正好等于零售价 → 也返回 null，没有优惠就不显示会员价', () => {
    expect(memberPriceOf(row(50, 50), 1)).toBeNull();
  });

  test('档位没配回落到上一档，回落出来的值同样受封顶约束', () => {
    expect(memberPriceOf(row(50, 40, null, null), 3)!.toNumber()).toBe(40);
    expect(memberPriceOf(row(30, 40, null, null), 3)).toBeNull();
  });

  test('兜底函数 memberPriceCap：55/50 不生效，11.5/12.5 生效', () => {
    expect(memberPriceCap(55, 50)).toBeNull();
    expect(memberPriceCap(11.5, 12.5)!.toNumber()).toBe(11.5);
  });

  test('零售价为 0（赠品）或会员价空/0 → 不做封顶，交给调用方按原值处理', () => {
    expect(memberPriceCap(55, 0)!.toNumber()).toBe(55);
    expect(memberPriceCap(null, 50)).toBeNull();
    expect(memberPriceCap(0, 50)).toBeNull();
    expect(memberPriceCap('', 50)).toBeNull();
  });
});
