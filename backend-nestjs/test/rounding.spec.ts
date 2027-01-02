import Decimal from 'decimal.js';
import {
  computeRounding,
  roundingAppliesTo,
  roundingThreshold,
  roundingModeText,
  DEFAULT_ROUNDING_RULE,
  RoundingRule,
} from '../src/common/rounding';

const rule = (patch: Partial<RoundingRule> = {}): RoundingRule => ({
  ...DEFAULT_ROUNDING_RULE,
  enabled: true,
  ...patch,
});

describe('抹零规则 computeRounding', () => {
  test('未启用 / 空规则 / 零金额 / 负金额一律不抹零', () => {
    expect(computeRounding('12.36', DEFAULT_ROUNDING_RULE).toString()).toBe('0');
    expect(computeRounding('12.36', null).toString()).toBe('0');
    expect(computeRounding('12.36', undefined).toString()).toBe('0');
    expect(computeRounding(0, rule({ mode: 1 })).toString()).toBe('0');
    expect(computeRounding('-5.00', rule({ mode: 1 })).toString()).toBe('0');
  });

  test('mode=1 舍去分（保留到角）', () => {
    expect(computeRounding('12.39', rule({ mode: 1 })).toString()).toBe('0.09');
    expect(computeRounding('12.30', rule({ mode: 1 })).toString()).toBe('0');
    expect(computeRounding('12.99', rule({ mode: 1 })).toString()).toBe('0.09');
  });

  test('mode=2 舍去角（保留到元）', () => {
    expect(computeRounding('12.99', rule({ mode: 2 })).toString()).toBe('0.99');
    expect(computeRounding('12.00', rule({ mode: 2 })).toString()).toBe('0');
  });

  test('mode=3 四舍五入到角（5分进位，抹零额可为负 = 进位多收）', () => {
    expect(computeRounding('12.34', rule({ mode: 3 })).toString()).toBe('0.04');
    expect(computeRounding('12.36', rule({ mode: 3 })).toString()).toBe('-0.04');
    expect(computeRounding('12.35', rule({ mode: 3 })).toString()).toBe('-0.05');
  });

  test('mode=4 四舍五入到元（5角进位）', () => {
    expect(computeRounding('12.40', rule({ mode: 4 })).toFixed(2)).toBe('0.40');
    expect(computeRounding('12.50', rule({ mode: 4 })).toFixed(2)).toBe('-0.50');
    expect(computeRounding('12.49', rule({ mode: 4 })).toFixed(2)).toBe('0.49');
  });

  test('mode=5 零头不足阈值才舍去，等于/超过阈值不舍', () => {
    const r = rule({ mode: 5, freeYuan: 0, freeJiao: 5, freeFen: 0 });
    expect(roundingThreshold(r).toString()).toBe('0.5');
    expect(computeRounding('12.49', r).toString()).toBe('0.49');
    expect(computeRounding('12.50', r).toString()).toBe('0');
    expect(computeRounding('12.05', r).toString()).toBe('0.05');
  });

  test('mode=5 支持元/角/分三段阈值组合', () => {
    const r = rule({ mode: 5, freeYuan: 0, freeJiao: 2, freeFen: 3 });
    expect(roundingThreshold(r).toFixed(2)).toBe('0.23');
    expect(computeRounding('12.22', r).toFixed(2)).toBe('0.22');
    expect(computeRounding('12.23', r).toFixed(2)).toBe('0.00');
  });

  test('未知 mode 不抹零', () => {
    expect(computeRounding('12.36', rule({ mode: 99 })).toString()).toBe('0');
  });

  test('入参支持 Decimal / number / string 且抹零额精确到分', () => {
    const r = rule({ mode: 1 });
    expect(computeRounding(new Decimal('9.999'), r).toFixed(2)).toBe('0.10');
    expect(computeRounding(9.999, r).toFixed(2)).toBe('0.10');
    expect(computeRounding('9.99', r).toFixed(2)).toBe('0.09');
  });
});

describe('收款通道参与抹零判定 roundingAppliesTo', () => {
  const r = rule({ mode: 1, applyMethods: ['Cash', 'WECHAT'] });

  test('通道码不区分大小写、兼容首尾空格', () => {
    expect(roundingAppliesTo(r, 'cash')).toBe(true);
    expect(roundingAppliesTo(r, ' CASH ')).toBe(true);
    expect(roundingAppliesTo(r, 'wechat')).toBe(true);
  });

  test('非参与通道、空通道、未启用规则均不抹零', () => {
    expect(roundingAppliesTo(r, 'alipay')).toBe(false);
    expect(roundingAppliesTo(r, '')).toBe(false);
    expect(roundingAppliesTo(r, null)).toBe(false);
    expect(roundingAppliesTo({ ...r, enabled: false }, 'cash')).toBe(false);
    expect(roundingAppliesTo(rule({ mode: 0 }), 'cash')).toBe(false);
    expect(roundingAppliesTo(null, 'cash')).toBe(false);
  });
});

describe('抹零文案 roundingModeText', () => {
  test('各模式文案正确', () => {
    expect(roundingModeText(DEFAULT_ROUNDING_RULE)).toBe('不抹零');
    expect(roundingModeText(rule({ mode: 1 }))).toBe('舍去分（保留到角）');
    expect(roundingModeText(rule({ mode: 2 }))).toBe('舍去角（保留到元）');
    expect(roundingModeText(rule({ mode: 3 }))).toBe('四舍五入到角');
    expect(roundingModeText(rule({ mode: 4 }))).toBe('四舍五入到元');
    expect(roundingModeText(rule({ mode: 5, freeYuan: 0, freeJiao: 5, freeFen: 0 }))).toBe('零头不足 0.50 元舍去');
  });
});
