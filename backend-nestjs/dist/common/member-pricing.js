"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.memberDayOf = memberDayOf;
exports.loadMemberPricePolicy = loadMemberPricePolicy;
exports.policyAppliesToStore = policyAppliesToStore;
exports.memberPriceCap = memberPriceCap;
exports.memberPriceOf = memberPriceOf;
const decimal_js_1 = __importDefault(require("decimal.js"));
const EMPTY_DAY = {
    enabled: false, active: false, label: '', discountRate: 0, priceLevel: 0, pointsMultiple: 1,
};
function pickDays(raw, max) {
    return String(raw ?? '')
        .split(',')
        .map((x) => Number(String(x).trim()))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= max);
}
const WEEK_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
function memberDayOf(row, now = new Date()) {
    const enabled = Number(row?.member_day_enabled) === 1;
    if (!enabled)
        return { ...EMPTY_DAY };
    const weekdays = pickDays(row?.member_day_weekdays, 7);
    const monthdays = pickDays(row?.member_day_monthdays, 31);
    const weekday = now.getDay() === 0 ? 7 : now.getDay();
    const mday = now.getDate();
    const hitWeek = weekdays.includes(weekday);
    const hitMonth = monthdays.includes(mday);
    let label = '';
    if (hitWeek)
        label = `${WEEK_NAMES[weekday]}会员日`;
    else if (hitMonth)
        label = `每月 ${mday} 日会员日`;
    if (hitWeek && hitMonth)
        label = `${WEEK_NAMES[weekday]} · 每月 ${mday} 日会员日`;
    return {
        enabled: true,
        active: hitWeek || hitMonth,
        label,
        discountRate: Number(row?.member_day_discount) || 0,
        priceLevel: Number(row?.member_day_price_level) || 0,
        pointsMultiple: Number(row?.member_day_points_multiple) || 1,
    };
}
async function loadMemberPricePolicy(db, memberId, now = new Date()) {
    if (!memberId)
        return null;
    const row = await db.one(`SELECT c.id, c.name, c.allow_discount, c.discount_type, c.price_level, c.discount_rate,
            c.scope_type, c.scope_store_ids,
            c.member_day_enabled, c.member_day_weekdays, c.member_day_monthdays,
            c.member_day_discount, c.member_day_price_level, c.member_day_points_multiple
       FROM member m LEFT JOIN member_category c ON c.id = m.member_category_id AND c.is_deleted = 0
      WHERE m.id = ? AND m.is_deleted = 0`, [memberId]);
    if (!row || !row.id)
        return null;
    const day = memberDayOf(row, now);
    const type = Number(row.discount_type);
    const rate = Number(row.discount_rate);
    let level = Math.min(3, Math.max(1, Number(row.price_level) || 1));
    const scopeStoreIds = String(row.scope_store_ids || '')
        .split(',').map((x) => Number(x.trim())).filter((n) => n > 0);
    let noBenefit = Number(row.allow_discount) !== 1
        || (type !== 1 && type !== 2)
        || (type === 2 && !(rate > 0 && rate < 100));
    let mode = noBenefit ? 0 : (type === 1 ? 1 : 2);
    let discountRate = noBenefit ? 100 : rate;
    if (day.active) {
        const dayRate = Number(day.discountRate);
        const dayLevel = Number(day.priceLevel);
        if (dayRate > 0 && dayRate < 100 && (mode !== 2 || dayRate < discountRate)) {
            mode = 2;
            discountRate = dayRate;
            noBenefit = false;
        }
        if (mode === 1 && dayLevel >= 1 && dayLevel <= 3)
            level = dayLevel;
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
function policyAppliesToStore(policy, storeId) {
    if (!policy)
        return false;
    if (policy.scopeType !== 2)
        return true;
    if (!policy.scopeStoreIds.length)
        return true;
    return policy.scopeStoreIds.includes(Number(storeId));
}
function memberPriceCap(memberPrice, salePrice) {
    if (memberPrice == null || memberPrice === '')
        return null;
    const m = new decimal_js_1.default(memberPrice);
    if (!m.gt(0))
        return null;
    const sale = new decimal_js_1.default(salePrice ?? 0);
    if (sale.gt(0) && m.gte(sale))
        return null;
    return m;
}
function memberPriceOf(p, level) {
    const pick = (v) => (v != null && v !== '' && Number(v) > 0 ? new decimal_js_1.default(v) : null);
    const l1 = pick(p.member_price1) ?? pick(p.member_price);
    const byLevel = [l1, pick(p.member_price2), pick(p.member_price3)];
    const hit = byLevel[Math.min(3, Math.max(1, level)) - 1] ?? l1;
    if (!hit)
        return null;
    const sale = new decimal_js_1.default(p.sale_price ?? 0);
    if (sale.gt(0) && hit.gte(sale))
        return null;
    return hit;
}
//# sourceMappingURL=member-pricing.js.map