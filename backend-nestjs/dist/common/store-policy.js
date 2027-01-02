"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.storeTypeCanDeliver = storeTypeCanDeliver;
exports.loadStorePolicy = loadStorePolicy;
exports.allowNegativeForStore = allowNegativeForStore;
exports.assertStoreInout = assertStoreInout;
exports.assertStoreRequest = assertStoreRequest;
exports.assertStoreCanDeliver = assertStoreCanDeliver;
const result_1 = require("./result");
function storeTypeCanDeliver(type) {
    return Number(type) === 1 || Number(type) === 4;
}
async function loadStorePolicy(db, storeId) {
    const id = Number(storeId) || 0;
    if (!id)
        return null;
    const r = await db.one(`SELECT id, name, type, status, allow_retail, allow_inout, allow_delivery, negative_stock_mode,
            document_prefix, request_time_start, request_time_end
       FROM store WHERE id=? AND is_deleted=0 LIMIT 1`, [id]);
    if (!r)
        return null;
    return {
        id: Number(r.id),
        name: String(r.name ?? ''),
        type: Number(r.type ?? 2),
        status: Number(r.status ?? 1),
        allowRetail: Number(r.allow_retail) === 1,
        allowInout: Number(r.allow_inout) === 1,
        allowDelivery: Number(r.allow_delivery) === 1,
        negativeStockMode: String(r.negative_stock_mode ?? '同系统设置').trim() || '同系统设置',
        documentPrefix: String(r.document_prefix ?? '').trim(),
        requestTimeStart: String(r.request_time_start ?? '').trim(),
        requestTimeEnd: String(r.request_time_end ?? '').trim(),
    };
}
function storeLabel(p) {
    return p.name || `门店#${p.id}`;
}
async function allowNegativeForStore(db, storeId, rules) {
    const p = await loadStorePolicy(db, storeId);
    if (p) {
        const mode = p.negativeStockMode;
        if (mode.includes('不允许') || mode.includes('禁止') || mode.includes('拦截'))
            return false;
        if (mode.includes('允许'))
            return true;
    }
    return !!(await rules.get('productAllowNegativeStock'));
}
async function assertStoreInout(db, storeId) {
    const p = await loadStorePolicy(db, storeId);
    if (!p)
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '门店不存在');
    if (!p.allowInout) {
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, `门店「${storeLabel(p)}」未开启「允许出入库」，不能做入库/出库/盘点`);
    }
}
async function assertStoreRequest(db, storeId, now = new Date()) {
    const p = await loadStorePolicy(db, storeId);
    if (!p)
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '要货门店不存在');
    const { requestTimeStart: s, requestTimeEnd: e } = p;
    if (!s || !e)
        return;
    const toMin = (t) => {
        const m = /^(\d{1,2}):(\d{2})/.exec(t);
        if (!m)
            return null;
        const h = Number(m[1]);
        const mi = Number(m[2]);
        if (h > 23 || mi > 59)
            return null;
        return h * 60 + mi;
    };
    const a = toMin(s);
    const b = toMin(e);
    if (a === null || b === null)
        return;
    const cur = now.getHours() * 60 + now.getMinutes();
    const inWindow = a <= b ? cur >= a && cur <= b : cur >= a || cur <= b;
    if (!inWindow) {
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, `门店「${storeLabel(p)}」要货时段为 ${s}~${e}，当前不在时段内`);
    }
}
async function assertStoreCanDeliver(db, storeId) {
    const p = await loadStorePolicy(db, storeId);
    if (!p)
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '配出机构不存在');
    if (!storeTypeCanDeliver(p.type)) {
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${storeLabel(p)}」不是总部/配送中心，不能对其他门店配货`);
    }
    if (!p.allowDelivery) {
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${storeLabel(p)}」未开启「允许配送」，不能对其他门店配货`);
    }
}
//# sourceMappingURL=store-policy.js.map