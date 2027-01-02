import { normalizePackages, baseName, splitQty, toBaseQty } from '../src/infra/package.util';

const pkgs = [
  { name: '瓶', factor: 1, isBase: true },
  { name: '提', factor: 6, isBase: false },
  { name: '箱', factor: 24, isBase: false },
];

describe('一品多包装 normalizePackages', () => {
  test('undefined/null 表示不改包装', () => {
    expect(normalizePackages(undefined)).toBeUndefined();
    expect(normalizePackages(null)).toBeUndefined();
  });

  test('空数组表示清空包装', () => {
    expect(normalizePackages([])).toEqual([]);
  });

  test('合法包装列表归一化并保留顺序', () => {
    const out = normalizePackages([
      { name: '瓶', factor: 1, isBase: 1 },
      { name: '提', factor: 6, barcode: '6901234567890', salePrice: '12.50' },
      { name: '箱', factor: 24, salePrice: 48 },
    ]);
    expect(out).toHaveLength(3);
    expect(out![0]).toMatchObject({ name: '瓶', factor: 1, isBase: true, sort: 0 });
    expect(out![1]).toMatchObject({ name: '提', factor: 6, barcode: '6901234567890', salePrice: 12.5, sort: 1 });
    expect(out![2].salePrice).toBe(48);
  });

  test('参数校验：非数组 / 空名称 / 重名 / 超长名称', () => {
    expect(() => normalizePackages('bad' as any)).toThrow('包装信息格式不正确');
    expect(() => normalizePackages([{ name: ' ', factor: 1, isBase: 1 }])).toThrow('没有填名称');
    expect(() => normalizePackages([
      { name: '瓶', factor: 1, isBase: 1 },
      { name: '瓶', factor: 6 },
    ])).toThrow('重复');
    expect(() => normalizePackages([{ name: 'x'.repeat(51), factor: 1, isBase: 1 }])).toThrow('超过 50 个字');
  });

  test('换算系数与最小包装约束', () => {
    expect(() => normalizePackages([{ name: '瓶', factor: 0, isBase: 1 }])).toThrow('必须大于 0');
    expect(() => normalizePackages([{ name: '瓶', factor: 2, isBase: 1 }])).toThrow('换算系数必须等于 1');
    // 生鲜双单位（1.47.0）：分数因子必须放行 —— 1 盒 = 0.5kg 是生鲜的常态，
    // 以前这里强制「非最小包装必须大于 1」，等于把「按 kg 记库存、按盒卖」直接堵死
    expect(normalizePackages([
      { name: 'kg', factor: 1, isBase: 1 },
      { name: '盒', factor: 0.5 },
    ])?.[1].factor).toBe(0.5);
    expect(() => normalizePackages([{ name: '箱', factor: 24 }])).toThrow('必须且只能有一条包装标记为「最小包装」');
    expect(() => normalizePackages([
      { name: '瓶', factor: 1, isBase: 1 },
      { name: '听', factor: 1, isBase: 1 },
    ])).toThrow('必须且只能有一条包装标记为「最小包装」');
  });

  test('售价与条码校验', () => {
    expect(() => normalizePackages([{ name: '瓶', factor: 1, isBase: 1, salePrice: -1 }])).toThrow('售价不合法');
    expect(() => normalizePackages([{ name: '瓶', factor: 1, isBase: 1, salePrice: 'abc' }])).toThrow('售价不合法');
    expect(() => normalizePackages([{ name: '瓶', factor: 1, isBase: 1, barcode: '1'.repeat(65) }])).toThrow('条码太长');
  });
});

describe('包装展示与折算', () => {
  test('baseName 取最小包装名，缺省回退「个」', () => {
    expect(baseName(pkgs)).toBe('瓶');
    expect(baseName([])).toBe('个');
    expect(baseName(undefined)).toBe('个');
  });

  test('splitQty 从大包装往小拆', () => {
    expect(splitQty(26, pkgs)).toBe('1箱 2瓶');
    expect(splitQty(30, pkgs)).toBe('1箱 1提');
    expect(splitQty(24, pkgs)).toBe('1箱');
    expect(splitQty(5, pkgs)).toBe('5瓶');
    expect(splitQty(0, pkgs)).toBe('0瓶');
  });

  test('负数与小数（称重商品）不组拆', () => {
    expect(splitQty(-26, pkgs)).toBe('-1箱 2瓶');
    expect(splitQty(1.25, pkgs)).toBe('1.25瓶');
    expect(splitQty(3.5, [])).toBe('3.5');
  });

  test('toBaseQty 按系数折算到最小包装', () => {
    expect(toBaseQty(2, 24)).toBe(48);
    expect(toBaseQty(1.5, 6)).toBe(9);
    expect(toBaseQty(3, undefined)).toBe(3);
    expect(toBaseQty(0, 24)).toBe(0);
    expect(toBaseQty(-1, 24)).toBe(0);
    expect(toBaseQty('abc', 24)).toBe(0);
    expect(toBaseQty(2, -5)).toBe(2);
  });
});
