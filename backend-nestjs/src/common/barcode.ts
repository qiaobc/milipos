/**
 * 条码工具：电子秤「店内码」解析 + 生鲜 5 位 PLU 码判定。
 *
 * 背景：门店用电子秤给生鲜打价签，秤打出来的是「店内码」，收银台必须能拆回
 * 「商品码 + 重量/金额」才能按称重卖。电子秤店内码的通用规则：
 *
 *   13 位（EAN-13 店内码）
 *     22 + 00001 + 01234 + 5
 *     │    │       │       └ 校验位（部分秤固定 0，可不校验）
 *     │    │       └ 数值 5 位：金额码=分（01234 → 12.34 元）；重量码=克（01234 → 1.234kg）
 *     │    └ 5 位商品码（PLU），与本系统 product.barcode 一致
 *     └ 2 位前缀码，GB/T 18283 规定 20~29，默认 22
 *
 *   18 位（电子秤「条码类型 03/07 正、04/08 反」）
 *     22 + 00001 + 01234 + 05678 + 5
 *     │    │       │       │       └ 校验位
 *     │    │       │       └ 另一个数值（重量或金额，顺序分正/反）
 *     │    │       └ 金额或重量（看正反）
 *     │    └ 5 位商品码
 *     └ 2 位前缀码
 *   即 2F + 5W + 5E + 5N + C（正向，金额在前）或 2F + 5W + 5N + 5E + C（反向，重量在前）。
 */

/** 秤码规则，与商品设置里「生鲜/电子秤条码规则」一一对应 */
export type ScaleRule = '13_weight' | '13_amount' | '18_amount_weight' | '18_weight_amount';

/** 18 位规则：正=金额在前重量在后，反=重量在前金额在后 */
export type ScaleRule18 = '18_amount_weight' | '18_weight_amount';

/** 秤上重量数值的单位（不同秤设置不同，默认 kg） */
export type ScaleWeightUnit = 'kg' | '500g' | '100g' | '50g' | '10g' | 'g';

export interface ScaleConfig {
  /** 前缀码，默认 '22' */
  prefix: string;
  /** 13 位规则：13_weight / 13_amount（旧字段名保留，兼容下发） */
  rule: ScaleRule;
  /** 18 位规则：正 / 反 */
  rule18: ScaleRule18;
  /** 重量数值单位 */
  unit: ScaleWeightUnit;
  /** 是否校验末尾校验位 */
  check: boolean;
  /**
   * 计件商品（秤上按「计数」打码）时，数值段的件数对齐方式：
   *   tail = 右对齐，00005 就是 5 件（大多数秤）
   *   head = 左对齐，50000 就是 5 件（件数写最左、后面补 0，部分国产秤这样打）
   *   auto = 自动认：数值段末尾连续 3 个以上 0 当左对齐，否则一律按右对齐
   * 默认 auto，两种秤混着用也不需要逐台配。
   */
  countAlign?: 'auto' | 'tail' | 'head';
}

export interface ScaleBarcodeInfo {
  /** 秤上打的 5 位商品码（PLU） */
  plu: string;
  /** 重量（kg）；金额码时为空 */
  qty?: number;
  /** 金额（元）；重量码时为空 */
  amount?: number;
  /** 这条码里带了什么 */
  mode: 'weight' | 'amount' | 'both';
  rule: ScaleRule;
  /** 原始码 */
  rawCode: string;
  /** 第一段数值（13/18 位都有）原样整数，未按重量单位换算 */
  rawFirst: number;
  /** 第二段数值（仅 18 位），原样整数 */
  rawSecond?: number;
}

export const DEFAULT_SCALE_CONFIG: ScaleConfig = {
  prefix: '22', rule: '13_weight', rule18: '18_amount_weight', unit: 'kg', check: false, countAlign: 'auto',
};

/**
 * 秤上重量数值 → kg 的换算系数。
 * 秤打的是 5 位整数，单位是「秤设置里的重量单位」的最小刻度：
 *   kg   → 每单位 0.001kg（即克，01234 = 1.234kg）
 *   500g → 每单位 0.5g
 *   100g / 50g / 10g → 每单位 0.1g / 0.05g / 0.01g
 *   g    → 每单位 1g
 */
const UNIT_TO_KG: Record<ScaleWeightUnit, number> = {
  kg: 0.001, '500g': 0.0005, '100g': 0.0001, '50g': 0.00005, '10g': 0.00001, g: 0.001,
};

const ALL_DIGITS = /^\d+$/;
const PLU_LEN = 5;

/** EAN-13 校验位：前 12 位奇数位×1、偶数位×3 求和补足到 10 的倍数 */
function ean13Ok(code: string): boolean {
  const digits = code.split('').map(Number);
  const check = digits.pop()!;
  let sum = 0;
  digits.forEach((d, i) => { sum += i % 2 === 0 ? d : d * 3; });
  return (10 - (sum % 10)) % 10 === check;
}

function toKg(raw: number, unit: ScaleWeightUnit): number {
  return Math.round(raw * (UNIT_TO_KG[unit] ?? 1) * 1000) / 1000;
}

/**
 * 解析电子秤条码。不是秤码（长度、前缀、非纯数字、校验不过）一律返回 null，
 * 由调用方继续按普通条码处理。
 */
export function parseScaleBarcode(code: string, cfg: Partial<ScaleConfig> = {}): ScaleBarcodeInfo | null {
  const conf: ScaleConfig = { ...DEFAULT_SCALE_CONFIG, ...cfg };
  const s = String(code ?? '').trim();
  if (!ALL_DIGITS.test(s)) return null;
  if (conf.prefix && !s.startsWith(conf.prefix)) return null;

  const bodyStart = conf.prefix.length;

  // 【关键】按条码实际长度自动选 13 / 18 位规则，不再由配置项决定 ——
  // 门店里 13 位秤和 18 位秤可以并存，谁打的码按谁的规则拆。
  // 兼容少一位校验位的 12 / 17 位。
  const is18 = s.length === 18 || s.length === 17;
  const is13 = s.length === 13 || s.length === 12;
  if (!is13 && !is18) return null;

  const expectLen = is18 ? 18 : 13;
  // 18 位各家校验算法不同，仍只对 13 位做 EAN-13 严格校验
  if (conf.check && !is18 && s.length === 13 && !ean13Ok(s)) return null;

  const hasCheck = s.length === expectLen;
  const dataEnd = hasCheck ? s.length - 1 : s.length;

  const plu = s.slice(bodyStart, bodyStart + PLU_LEN);
  if (!ALL_DIGITS.test(plu)) return null;

  const first = Number(s.slice(bodyStart + PLU_LEN, bodyStart + PLU_LEN * 2));
  const second = is18 ? Number(s.slice(bodyStart + PLU_LEN * 2, dataEnd)) : 0;
  if (!Number.isFinite(first) || first < 0) return null;

  const rule = is18 ? conf.rule18 : conf.rule;
  // rawFirst / rawSecond 保留秤上打的原始整数：计件商品不看重量单位，直接拿它当件数
  const info: ScaleBarcodeInfo = {
    plu, mode: 'weight', rule: rule as ScaleRule, rawCode: s,
    rawFirst: Math.round(first), rawSecond: is18 ? Math.round(second) : undefined,
  };

  if (rule === '13_amount') {
    info.mode = 'amount';
    info.amount = Math.round(first) / 100;
  } else if (rule === '13_weight') {
    info.mode = 'weight';
    info.qty = toKg(first, conf.unit);
  } else if (rule === '18_amount_weight') {
    info.mode = 'both';
    info.amount = Math.round(first) / 100;
    info.qty = toKg(second, conf.unit);
  } else { // 18_weight_amount
    info.mode = 'both';
    info.qty = toKg(first, conf.unit);
    info.amount = Math.round(second) / 100;
  }
  // 全是 0 的码没有意义
  if (!info.qty && !info.amount) return null;
  return info;
}

/** 生鲜 5 位条码：纯数字且正好 5 位 */
export function isPluBarcode(code: string): boolean {
  return /^\d{5}$/.test(String(code ?? '').trim());
}

/**
 * 计件商品：把秤码里那 5 位数值认成「件数」。
 *
 * 同一段数字，计重商品是重量、计件商品是件数 —— 同类竞品就是这么分的
 * （商品档案计价方式「计重 / 计数」，计数商品另有「计数精确度」默认 0 位）。
 * 两种秤打码习惯不一样：
 *   右对齐（多数秤）：5 件 → 00005
 *   左对齐（部分国产秤）：5 件 → 50000，12 件 → 12000
 * auto 的判法：末尾连着 3 个以上 0 才当左对齐，其余按右对齐，
 * 这样 00005 / 00012 / 00050 这些常用的右对齐码不会被误判。
 */
export function pieceCount(raw: number, align: 'auto' | 'tail' | 'head' = 'auto'): number {
  const n = Math.round(Number(raw) || 0);
  if (n <= 0) return 0;
  const s = String(n);
  let zeros = 0;
  for (let i = s.length - 1; i >= 0 && s[i] === '0'; i--) zeros++;
  const head = zeros > 0 && n % Math.pow(10, zeros) === 0 ? n / Math.pow(10, zeros) : n;
  if (align === 'tail') return n;
  if (align === 'head') return head;
  return zeros >= 3 ? head : n;
}

/**
 * 计件商品从秤码里取件数：取「重量位」那一段（13 位只有一段）。
 * 18 位正向（金额在前）件数在后段，反向（重量在前）件数在前段。
 */
export function scalePieceCount(
  info: ScaleBarcodeInfo,
  cfg: Partial<ScaleConfig> = {},
): number {
  const align = (cfg.countAlign || DEFAULT_SCALE_CONFIG.countAlign || 'auto') as 'auto' | 'tail' | 'head';
  const raw = info.rule === '18_amount_weight'
    ? Number(info.rawSecond ?? info.rawFirst ?? 0)
    : Number(info.rawFirst ?? 0);
  return pieceCount(raw, align);
}
