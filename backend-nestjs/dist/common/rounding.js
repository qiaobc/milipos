"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_ROUNDING_RULE = exports.ROUNDING_MODE_OPTIONS = exports.DEFAULT_ROUNDING_APPLY_METHODS = exports.ROUNDING_METHOD_OPTIONS = void 0;
exports.roundingAppliesTo = roundingAppliesTo;
exports.roundingThreshold = roundingThreshold;
exports.roundingModeText = roundingModeText;
exports.computeRounding = computeRounding;
exports.readRoundingRule = readRoundingRule;
const decimal_js_1 = __importDefault(require("decimal.js"));
exports.ROUNDING_METHOD_OPTIONS = [
    { label: '现金', value: 'cash' },
    { label: '微信', value: 'wechat' },
    { label: '支付宝', value: 'alipay' },
    { label: '银行卡', value: 'card' },
    { label: '会员储值', value: 'balance' },
    { label: '巨彩付', value: 'jucai' },
    { label: '萤火虫', value: 'congmingpay' },
    { label: '太米积分', value: 'taimi' },
];
exports.DEFAULT_ROUNDING_APPLY_METHODS = ['cash'];
exports.ROUNDING_MODE_OPTIONS = [
    { label: '不设置（不抹零）', value: 0 },
    { label: '四舍五入（保留到角，5 分进位）', value: 3 },
    { label: '舍去分（保留到角）', value: 1 },
    { label: '舍去角（保留到元）', value: 2 },
    { label: '四舍五入（保留到元，5 角进位）', value: 4 },
    { label: '零头不足设定金额舍去', value: 5 },
];
exports.DEFAULT_ROUNDING_RULE = {
    enabled: false, mode: 0, freeYuan: 0, freeJiao: 5, freeFen: 0,
    applyMethods: exports.DEFAULT_ROUNDING_APPLY_METHODS.slice(),
};
function roundingAppliesTo(rule, channel) {
    if (!rule || !rule.enabled || Number(rule.mode) <= 0)
        return false;
    const ch = String(channel || '').trim().toLowerCase();
    if (!ch)
        return false;
    return (rule.applyMethods || []).some((m) => String(m).trim().toLowerCase() === ch);
}
function roundingThreshold(rule) {
    const y = Number(rule.freeYuan) || 0;
    const j = Number(rule.freeJiao) || 0;
    const f = Number(rule.freeFen) || 0;
    return new decimal_js_1.default(y).add(new decimal_js_1.default(j).div(10)).add(new decimal_js_1.default(f).div(100));
}
function roundingModeText(rule) {
    if (!rule.enabled)
        return '不抹零';
    switch (Number(rule.mode)) {
        case 1: return '舍去分（保留到角）';
        case 2: return '舍去角（保留到元）';
        case 3: return '四舍五入到角';
        case 4: return '四舍五入到元';
        case 5: return `零头不足 ${roundingThreshold(rule).toFixed(2)} 元舍去`;
        default: return '不抹零';
    }
}
function computeRounding(amount, rule) {
    const base = new decimal_js_1.default(amount ?? 0);
    if (!rule || !rule.enabled || base.lte(0))
        return new decimal_js_1.default(0);
    const mode = Number(rule.mode) || 0;
    let target;
    switch (mode) {
        case 1:
            target = base.toDecimalPlaces(1, decimal_js_1.default.ROUND_DOWN);
            break;
        case 2:
            target = base.toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN);
            break;
        case 3:
            target = base.toDecimalPlaces(1, decimal_js_1.default.ROUND_HALF_UP);
            break;
        case 4:
            target = base.toDecimalPlaces(0, decimal_js_1.default.ROUND_HALF_UP);
            break;
        case 5: {
            const th = roundingThreshold(rule);
            const yuan = base.toDecimalPlaces(0, decimal_js_1.default.ROUND_DOWN);
            const frac = base.sub(yuan);
            target = frac.lt(th) ? yuan : base;
            break;
        }
        default: return new decimal_js_1.default(0);
    }
    const diff = base.sub(target).toDecimalPlaces(2);
    if (diff.gt(0) && base.sub(diff).lt(0))
        return base.toDecimalPlaces(2);
    return diff;
}
async function readRoundingRule(db, storeId) {
    const sid = Number(storeId) || 0;
    const rows = await db.query(`SELECT store_id, config_key, config_value FROM sys_config
      WHERE store_id IN (0${sid ? ',?' : ''})
        AND config_key IN ('auto_rounding','rounding_mode','rounding_free_yuan','rounding_free_jiao','rounding_free_fen','rounding_apply_methods')
      ORDER BY store_id ASC`, sid ? [sid] : []);
    const map = {};
    for (const r of rows || [])
        map[String(r.config_key)] = String(r.config_value ?? '');
    const num = (k, def) => {
        const n = Number(map[k]);
        return Number.isFinite(n) ? n : def;
    };
    const methods = map.rounding_apply_methods === undefined
        ? exports.DEFAULT_ROUNDING_APPLY_METHODS.slice()
        : String(map.rounding_apply_methods || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    return {
        enabled: map.auto_rounding === undefined ? true : (map.auto_rounding === 'true' || map.auto_rounding === '1'),
        mode: num('rounding_mode', 0),
        freeYuan: num('rounding_free_yuan', exports.DEFAULT_ROUNDING_RULE.freeYuan),
        freeJiao: num('rounding_free_jiao', exports.DEFAULT_ROUNDING_RULE.freeJiao),
        freeFen: num('rounding_free_fen', exports.DEFAULT_ROUNDING_RULE.freeFen),
        applyMethods: methods,
    };
}
//# sourceMappingURL=rounding.js.map