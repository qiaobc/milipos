"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizePackages = normalizePackages;
exports.baseName = baseName;
exports.splitQty = splitQty;
exports.toBaseQty = toBaseQty;
const result_1 = require("../common/result");
function normalizePackages(input) {
    if (input === undefined || input === null)
        return undefined;
    if (!Array.isArray(input))
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '包装信息格式不正确');
    const out = [];
    const names = new Set();
    for (let i = 0; i < input.length; i++) {
        const it = input[i] ?? {};
        const name = String(it.name ?? '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `第 ${i + 1} 行包装没有填名称`);
        if (name.length > 50)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `包装名称「${name}」超过 50 个字`);
        if (names.has(name))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `包装名称「${name}」重复`);
        names.add(name);
        const factor = Number(it.factor ?? 1);
        if (!Number.isFinite(factor) || factor <= 0) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `包装「${name}」的换算系数必须大于 0`);
        }
        const isBase = it.isBase === true || Number(it.isBase) === 1;
        if (isBase && factor !== 1) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${name}」是最小包装，换算系数必须等于 1`);
        }
        const barcode = String(it.barcode ?? '').trim() || null;
        if (barcode && barcode.length > 64)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `包装「${name}」的条码太长`);
        const rawPrice = it.salePrice;
        const salePrice = rawPrice === '' || rawPrice == null ? null : Number(rawPrice);
        if (salePrice != null && (!Number.isFinite(salePrice) || salePrice < 0)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `包装「${name}」的售价不合法`);
        }
        out.push({ name, factor, barcode, salePrice, isBase, sort: i });
    }
    if (out.length) {
        const bases = out.filter((p) => p.isBase);
        if (bases.length !== 1) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '必须且只能有一条包装标记为「最小包装」');
        }
    }
    return out;
}
function baseName(pkgs = []) {
    const base = pkgs.find((p) => p.isBase === true || Number(p.isBase) === 1);
    return base?.name || '个';
}
function fmtQty(n) {
    if (Number.isInteger(n))
        return String(n);
    return String(Number(n.toFixed(3)));
}
function splitQty(qty, pkgs = []) {
    const n = Number(qty);
    const base = baseName(pkgs);
    if (!Number.isFinite(n) || n === 0)
        return `0${base}`;
    if (!pkgs.length)
        return fmtQty(n);
    if (!Number.isInteger(Math.abs(n)))
        return `${fmtQty(n)}${base}`;
    const sign = n < 0 ? '-' : '';
    let rest = Math.abs(n);
    const ups = pkgs
        .filter((p) => !(p.isBase === true || Number(p.isBase) === 1) && Number(p.factor) > 1)
        .sort((a, b) => Number(b.factor) - Number(a.factor));
    const parts = [];
    for (const p of ups) {
        const f = Number(p.factor);
        const c = Math.floor(rest / f);
        if (c > 0) {
            parts.push(`${c}${p.name}`);
            rest -= c * f;
        }
    }
    if (rest > 0 || !parts.length)
        parts.push(`${fmtQty(rest)}${base}`);
    return sign + parts.join(' ');
}
function toBaseQty(qty, factor) {
    const q = Number(qty);
    const f = Number(factor ?? 1);
    if (!Number.isFinite(q) || q <= 0)
        return 0;
    const safeF = Number.isFinite(f) && f > 0 ? f : 1;
    return Number((q * safeF).toFixed(3));
}
//# sourceMappingURL=package.util.js.map