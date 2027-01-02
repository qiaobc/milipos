"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_SCALE_CONFIG = void 0;
exports.parseScaleBarcode = parseScaleBarcode;
exports.isPluBarcode = isPluBarcode;
exports.pieceCount = pieceCount;
exports.scalePieceCount = scalePieceCount;
exports.DEFAULT_SCALE_CONFIG = {
    prefix: '22', rule: '13_weight', rule18: '18_amount_weight', unit: 'kg', check: false, countAlign: 'auto',
};
const UNIT_TO_KG = {
    kg: 0.001, '500g': 0.0005, '100g': 0.0001, '50g': 0.00005, '10g': 0.00001, g: 0.001,
};
const ALL_DIGITS = /^\d+$/;
const PLU_LEN = 5;
function ean13Ok(code) {
    const digits = code.split('').map(Number);
    const check = digits.pop();
    let sum = 0;
    digits.forEach((d, i) => { sum += i % 2 === 0 ? d : d * 3; });
    return (10 - (sum % 10)) % 10 === check;
}
function toKg(raw, unit) {
    return Math.round(raw * (UNIT_TO_KG[unit] ?? 1) * 1000) / 1000;
}
function parseScaleBarcode(code, cfg = {}) {
    const conf = { ...exports.DEFAULT_SCALE_CONFIG, ...cfg };
    const s = String(code ?? '').trim();
    if (!ALL_DIGITS.test(s))
        return null;
    if (conf.prefix && !s.startsWith(conf.prefix))
        return null;
    const bodyStart = conf.prefix.length;
    const is18 = s.length === 18 || s.length === 17;
    const is13 = s.length === 13 || s.length === 12;
    if (!is13 && !is18)
        return null;
    const expectLen = is18 ? 18 : 13;
    if (conf.check && !is18 && s.length === 13 && !ean13Ok(s))
        return null;
    const hasCheck = s.length === expectLen;
    const dataEnd = hasCheck ? s.length - 1 : s.length;
    const plu = s.slice(bodyStart, bodyStart + PLU_LEN);
    if (!ALL_DIGITS.test(plu))
        return null;
    const first = Number(s.slice(bodyStart + PLU_LEN, bodyStart + PLU_LEN * 2));
    const second = is18 ? Number(s.slice(bodyStart + PLU_LEN * 2, dataEnd)) : 0;
    if (!Number.isFinite(first) || first < 0)
        return null;
    const rule = is18 ? conf.rule18 : conf.rule;
    const info = {
        plu, mode: 'weight', rule: rule, rawCode: s,
        rawFirst: Math.round(first), rawSecond: is18 ? Math.round(second) : undefined,
    };
    if (rule === '13_amount') {
        info.mode = 'amount';
        info.amount = Math.round(first) / 100;
    }
    else if (rule === '13_weight') {
        info.mode = 'weight';
        info.qty = toKg(first, conf.unit);
    }
    else if (rule === '18_amount_weight') {
        info.mode = 'both';
        info.amount = Math.round(first) / 100;
        info.qty = toKg(second, conf.unit);
    }
    else {
        info.mode = 'both';
        info.qty = toKg(first, conf.unit);
        info.amount = Math.round(second) / 100;
    }
    if (!info.qty && !info.amount)
        return null;
    return info;
}
function isPluBarcode(code) {
    return /^\d{5}$/.test(String(code ?? '').trim());
}
function pieceCount(raw, align = 'auto') {
    const n = Math.round(Number(raw) || 0);
    if (n <= 0)
        return 0;
    const s = String(n);
    let zeros = 0;
    for (let i = s.length - 1; i >= 0 && s[i] === '0'; i--)
        zeros++;
    const head = zeros > 0 && n % Math.pow(10, zeros) === 0 ? n / Math.pow(10, zeros) : n;
    if (align === 'tail')
        return n;
    if (align === 'head')
        return head;
    return zeros >= 3 ? head : n;
}
function scalePieceCount(info, cfg = {}) {
    const align = (cfg.countAlign || exports.DEFAULT_SCALE_CONFIG.countAlign || 'auto');
    const raw = info.rule === '18_amount_weight'
        ? Number(info.rawSecond ?? info.rawFirst ?? 0)
        : Number(info.rawFirst ?? 0);
    return pieceCount(raw, align);
}
//# sourceMappingURL=barcode.js.map