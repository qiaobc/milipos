import Decimal from 'decimal.js';
import { DbLike } from '../infra/db';

/**
 * 会员优惠解析：会员类别里配的「价格优惠（会员价一/二/三）」或「折扣优惠（如 85 折）」，
 * 收银（前台试算 + 后端开单）必须用同一套口径，避免前端显示 8.5 折、后端按原价记账。
 *
 * 约定：
 *  - mode=0：这类会员不参与优惠（allow_discount=0 或 discount_type=0）
 *  - mode=1：价格优惠，按 price_level 取商品 member_price1/2/3
 *  - mode=2：折扣优惠，按 discount_rate（85 = 8.5 折）整单打折
 *
 * 会员日（1.22.0 起）：会员类别上可以配「会员日」，命中当天时
 *  - 配了会员日折扣率 → 按会员日折扣率打折（日常要是更低的折扣，仍按低的走）
 *  - 配了会员日会员价档 → 按那一档取会员价（优先于日常档位）
 *  - 配了会员日积分倍数 → 结算积分再乘这个倍数（和积分规则的会员日倍数取较大值，不叠乘）
 */
export interface MemberDayState {
  /** 这套会员类别有没有配会员日 */
  enabled: boolean;
  /** 今天是否命中会员日 */
  active: boolean;
  /** 命中的说明，如「周三会员日」；未命中为空串 */
  label: string;
  /** 会员日折扣率（85 = 8.5 折），0 = 没单独配 */
  discountRate: number;
  /** 会员日会员价档位，0 = 沿用日常 */
  priceLevel: number;
  /** 会员日积分倍数，1 = 不额外加倍 */
  pointsMultiple: number;
}

export interface MemberPricePolicy {
  categoryId: number;
  categoryName: string;
  mode: 0 | 1 | 2;
  priceLevel: 1 | 2 | 3;
  discountRate: number;
  scopeType: number;
  scopeStoreIds: number[];
  /** 会员日状态（老数据 / 没配会员日时 enabled=false、active=false） */
  memberDay: MemberDayState;
}

const EMPTY_DAY: MemberDayState = {
  enabled: false, active: false, label: '', discountRate: 0, priceLevel: 0, pointsMultiple: 1,
};

/** 逗号分隔的整数列表（1~max），非法值丢掉 */
function pickDays(raw: any, max: number): number[] {
  return String(raw ?? '')
    .split(',')
    .map((x) => Number(String(x).trim()))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= max);
}

const WEEK_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];

/**
 * 判断「今天」是否命中这套会员类别的会员日。
 *  weekly 和 monthly 任一命中就算会员日（如「每周三 + 每月 18 日」两个日子都算）。
 */
export function memberDayOf(row: any, now = new Date()): MemberDayState {
  const enabled = Number(row?.member_day_enabled) === 1;
  if (!enabled) return { ...EMPTY_DAY };
  const weekdays = pickDays(row?.member_day_weekdays, 7);
  const monthdays = pickDays(row?.member_day_monthdays, 31);
  const weekday = now.getDay() === 0 ? 7 : now.getDay(); // JS 周日=0 → 这里 7=周日
  const mday = now.getDate();
  const hitWeek = weekdays.includes(weekday);
  const hitMonth = monthdays.includes(mday);
  let label = '';
  if (hitWeek) label = `${WEEK_NAMES[weekday]}会员日`;
  else if (hitMonth) label = `每月 ${mday} 日会员日`;
  // 同一天两个都命中时把两个都写上，收银员好对
  if (hitWeek && hitMonth) label = `${WEEK_NAMES[weekday]} · 每月 ${mday} 日会员日`;
  return {
    enabled: true,
    active: hitWeek || hitMonth,
    label,
    discountRate: Number(row?.member_day_discount) || 0,
    priceLevel: Number(row?.member_day_price_level) || 0,
    pointsMultiple: Number(row?.member_day_points_multiple) || 1,
  };
}

export async function loadMemberPricePolicy(
  db: DbLike,
  memberId?: number | null,
  now = new Date(),
): Promise<MemberPricePolicy | null> {
  if (!memberId) return null;
  const row = await db.one<any>(
    `SELECT c.id, c.name, c.allow_discount, c.discount_type, c.price_level, c.discount_rate,
            c.scope_type, c.scope_store_ids,
            c.member_day_enabled, c.member_day_weekdays, c.member_day_monthdays,
            c.member_day_discount, c.member_day_price_level, c.member_day_points_multiple
       FROM member m LEFT JOIN member_category c ON c.id = m.member_category_id AND c.is_deleted = 0
      WHERE m.id = ? AND m.is_deleted = 0`,
    [memberId],
  );
  if (!row || !row.id) return null;
  const day = memberDayOf(row, now);
  const type = Number(row.discount_type);
  const rate = Number(row.discount_rate);
  let level = Math.min(3, Math.max(1, Number(row.price_level) || 1)) as 1 | 2 | 3;
  const scopeStoreIds = String(row.scope_store_ids || '')
    .split(',').map((x) => Number(x.trim())).filter((n) => n > 0);
  // 类别存在但不参与优惠（或折扣率填得不合法）时给 mode=0：收银按零售价卖，
  // 不再套 product.member_price 这个老字段，避免「明明配了不优惠却还是按会员价卖」
  let noBenefit = Number(row.allow_discount) !== 1
    || (type !== 1 && type !== 2)
    || (type === 2 && !(rate > 0 && rate < 100));

  let mode: 0 | 1 | 2 = noBenefit ? 0 : (type === 1 ? 1 : 2);
  let discountRate = noBenefit ? 100 : rate;

  // 会员日：只覆盖「今天」这一单的折扣/档位，不动类别本身的日常配置
  if (day.active) {
    const dayRate = Number(day.discountRate);
    const dayLevel = Number(day.priceLevel);
    // 会员日折扣：日常不是折扣、或会员日折扣更低时，切到会员日折扣
    if (dayRate > 0 && dayRate < 100 && (mode !== 2 || dayRate < discountRate)) {
      mode = 2;
      discountRate = dayRate;
      noBenefit = false;
    }
    // 会员日会员价档：仍走价格优惠时换成会员日指定的档位
    if (mode === 1 && dayLevel >= 1 && dayLevel <= 3) level = dayLevel as 1 | 2 | 3;
  }

  return {
    categoryId: Number(row.id),
    categoryName: row.name,
    mode,
    priceLevel: level,
    discountRate,
    scopeType: Number(row.scope_type) || 1,
    scopeStoreIds,
    memberDay: day,
  };
}

/** 适用范围：指定机构时只在这些门店享受会员优惠 */
export function policyAppliesToStore(policy: MemberPricePolicy | null, storeId: number): boolean {
  if (!policy) return false;
  if (policy.scopeType !== 2) return true;
  if (!policy.scopeStoreIds.length) return true;
  return policy.scopeStoreIds.includes(Number(storeId));
}

/**
 * 会员价兜底口径（没配会员类别、只有商品档案 member_price 时用）：
 * 同样只在「比零售价更低」时才算会员价，否则返回 null 让调用方按零售价卖。
 */
export function memberPriceCap(memberPrice: any, salePrice: any): Decimal | null {
  if (memberPrice == null || memberPrice === '') return null;
  const m = new Decimal(memberPrice);
  if (!m.gt(0)) return null;
  const sale = new Decimal(salePrice ?? 0);
  if (sale.gt(0) && m.gte(sale)) return null;
  return m;
}

/**
 * 价格优惠：按档位取商品会员价，取不到就回落到上一档 / 零售价。
 *
 * ★ 1.53.2 修「会员比散客还贵」：调价单可以只调零售价（会员价留在档案/门店价里），
 *   零售价一降到会员价以下，直接取会员价就会出现会员实付 55、散客 50 的倒挂。
 *   会员价不低于零售价时一律返回 null，调用方按零售价卖（取两者较低的）。
 */
export function memberPriceOf(p: any, level: number): Decimal | null {
  const pick = (v: any) => (v != null && v !== '' && Number(v) > 0 ? new Decimal(v) : null);
  const l1 = pick(p.member_price1) ?? pick(p.member_price);
  const byLevel: Array<Decimal | null> = [l1, pick(p.member_price2), pick(p.member_price3)];
  const hit = byLevel[Math.min(3, Math.max(1, level)) - 1] ?? l1;
  if (!hit) return null;
  const sale = new Decimal(p.sale_price ?? 0);
  if (sale.gt(0) && hit.gte(sale)) return null;
  return hit;
}
