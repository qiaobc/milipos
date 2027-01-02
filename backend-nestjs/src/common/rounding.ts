import Decimal from 'decimal.js';

/**
 * 抹零（四舍五入）规则：后台「零售设置 → 收银与结算 → 结算与抹零」里配置，
 * 收银开单时按规则算出一笔「抹零额」抵扣应收（抹零额可能为负 = 进位多收，仅四舍五入会出现）。
 */
export interface RoundingRule {
  /** 是否启用自动抹零 */
  enabled: boolean;
  /** 0 不设置 / 1 舍去分 / 2 舍去角 / 3 四舍五入到角 / 4 四舍五入到元 / 5 零头不足阈值舍去 */
  mode: number;
  /** 零头阈值（mode=5）：元 / 角 / 分 三段由用户自己填 */
  freeYuan: number;
  freeJiao: number;
  freeFen: number;
  /**
   * 参与抹零的收款通道（小写通道码，如 cash / wechat / balance）。
   * 只有这些通道收款时才按规则取整；扫码、储值、券等非现金通道一律实收，不抹零。
   */
  applyMethods: string[];
}

/** 付款方式选项：值用收款通道码，和 sales_payment.channel 一致 */
export const ROUNDING_METHOD_OPTIONS = [
  { label: '现金', value: 'cash' },
  { label: '微信', value: 'wechat' },
  { label: '支付宝', value: 'alipay' },
  { label: '银行卡', value: 'card' },
  { label: '会员储值', value: 'balance' },
  { label: '巨彩付', value: 'jucai' },
  { label: '萤火虫', value: 'congmingpay' },
  { label: '太米积分', value: 'taimi' },
];

export const DEFAULT_ROUNDING_APPLY_METHODS = ['cash'];

export const ROUNDING_MODE_OPTIONS = [
  { label: '不设置（不抹零）', value: 0 },
  { label: '四舍五入（保留到角，5 分进位）', value: 3 },
  { label: '舍去分（保留到角）', value: 1 },
  { label: '舍去角（保留到元）', value: 2 },
  { label: '四舍五入（保留到元，5 角进位）', value: 4 },
  { label: '零头不足设定金额舍去', value: 5 },
];

export const DEFAULT_ROUNDING_RULE: RoundingRule = {
  enabled: false, mode: 0, freeYuan: 0, freeJiao: 5, freeFen: 0,
  applyMethods: DEFAULT_ROUNDING_APPLY_METHODS.slice(),
};

/** 该收款通道是否参与抹零（通道码不区分大小写；空=不参与） */
export function roundingAppliesTo(rule: RoundingRule | null | undefined, channel?: string | null): boolean {
  if (!rule || !rule.enabled || Number(rule.mode) <= 0) return false;
  const ch = String(channel || '').trim().toLowerCase();
  if (!ch) return false;
  return (rule.applyMethods || []).some((m) => String(m).trim().toLowerCase() === ch);
}

/** 零头阈值（元）：元 + 角/10 + 分/100 */
export function roundingThreshold(rule: RoundingRule): Decimal {
  const y = Number(rule.freeYuan) || 0;
  const j = Number(rule.freeJiao) || 0;
  const f = Number(rule.freeFen) || 0;
  return new Decimal(y).add(new Decimal(j).div(10)).add(new Decimal(f).div(100));
}

export function roundingModeText(rule: RoundingRule): string {
  if (!rule.enabled) return '不抹零';
  switch (Number(rule.mode)) {
    case 1: return '舍去分（保留到角）';
    case 2: return '舍去角（保留到元）';
    case 3: return '四舍五入到角';
    case 4: return '四舍五入到元';
    case 5: return `零头不足 ${roundingThreshold(rule).toFixed(2)} 元舍去`;
    default: return '不抹零';
  }
}

/**
 * 算抹零额：正数 = 少收（抹掉零头），负数 = 进位多收（四舍五入的「入」）。
 * 只处理分位以内的调整，不会把单据金额抹成负数。
 */
export function computeRounding(amount: Decimal | number | string, rule: RoundingRule | null | undefined): Decimal {
  const base = new Decimal(amount ?? 0);
  if (!rule || !rule.enabled || base.lte(0)) return new Decimal(0);
  const mode = Number(rule.mode) || 0;
  let target: Decimal;
  switch (mode) {
    case 1: target = base.toDecimalPlaces(1, Decimal.ROUND_DOWN); break;      // 舍去分
    case 2: target = base.toDecimalPlaces(0, Decimal.ROUND_DOWN); break;      // 舍去角
    case 3: target = base.toDecimalPlaces(1, Decimal.ROUND_HALF_UP); break;   // 四舍五入到角
    case 4: target = base.toDecimalPlaces(0, Decimal.ROUND_HALF_UP); break;   // 四舍五入到元
    case 5: {
      const th = roundingThreshold(rule);
      const yuan = base.toDecimalPlaces(0, Decimal.ROUND_DOWN);
      const frac = base.sub(yuan);
      target = frac.lt(th) ? yuan : base;                                     // 零头不足阈值才舍
      break;
    }
    default: return new Decimal(0);
  }
  const diff = base.sub(target).toDecimalPlaces(2);
  // 舍到 0 元以下没意义，兜住异常配置
  if (diff.gt(0) && base.sub(diff).lt(0)) return base.toDecimalPlaces(2);
  return diff;
}

/** 从 sys_config 读抹零规则（门店覆盖总店） */
export async function readRoundingRule(db: { query: <T = any>(sql: string, params?: any[]) => Promise<T> }, storeId?: number): Promise<RoundingRule> {
  const sid = Number(storeId) || 0;
  const rows = await db.query<any[]>(
    `SELECT store_id, config_key, config_value FROM sys_config
      WHERE store_id IN (0${sid ? ',?' : ''})
        AND config_key IN ('auto_rounding','rounding_mode','rounding_free_yuan','rounding_free_jiao','rounding_free_fen','rounding_apply_methods')
      ORDER BY store_id ASC`,
    sid ? [sid] : [],
  );
  const map: Record<string, string> = {};
  for (const r of rows || []) map[String(r.config_key)] = String(r.config_value ?? '');
  const num = (k: string, def: number) => {
    const n = Number(map[k]);
    return Number.isFinite(n) ? n : def;
  };
  const methods = map.rounding_apply_methods === undefined
    ? DEFAULT_ROUNDING_APPLY_METHODS.slice()
    : String(map.rounding_apply_methods || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return {
    enabled: map.auto_rounding === undefined ? true : (map.auto_rounding === 'true' || map.auto_rounding === '1'),
    mode: num('rounding_mode', 0),
    freeYuan: num('rounding_free_yuan', DEFAULT_ROUNDING_RULE.freeYuan),
    freeJiao: num('rounding_free_jiao', DEFAULT_ROUNDING_RULE.freeJiao),
    freeFen: num('rounding_free_fen', DEFAULT_ROUNDING_RULE.freeFen),
    applyMethods: methods,
  };
}
