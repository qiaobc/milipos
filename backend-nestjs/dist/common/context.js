"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requestContext = void 0;
exports.currentUser = currentUser;
exports.currentStoreId = currentStoreId;
exports.setRequestStoreId = setRequestStoreId;
exports.scopeStoreId = scopeStoreId;
exports.hasPerm = hasPerm;
exports.requirePerm = requirePerm;
exports.storeScopeIds = storeScopeIds;
exports.assertStoreAccess = assertStoreAccess;
exports.assertStoresAccess = assertStoresAccess;
const async_hooks_1 = require("async_hooks");
const result_1 = require("./result");
const cashier_perms_1 = require("../modules/system/cashier-perms");
exports.requestContext = new async_hooks_1.AsyncLocalStorage();
function currentUser() {
    const user = exports.requestContext.getStore()?.user;
    if (!user)
        throw new Error('未登录');
    return user;
}
function currentStoreId() {
    const store = exports.requestContext.getStore();
    if (!store?.user)
        throw new Error('未登录');
    if (store.storeId != null && Number(store.storeId) > 0)
        return Number(store.storeId);
    return store.user.isHeadquarters ? 0 : (store.user.storeId ?? 0);
}
function setRequestStoreId(id) {
    const store = exports.requestContext.getStore();
    if (!store?.user?.isHeadquarters)
        return;
    const n = Number(id) || 0;
    if (n > 0)
        store.storeId = n;
}
function scopeStoreId() {
    const store = exports.requestContext.getStore();
    if (!store?.user)
        throw new Error('未登录');
    const scoped = store.user.isHeadquarters ? store.storeId : store.user.storeId;
    return scoped != null && Number(scoped) > 0 ? Number(scoped) : null;
}
function hasPerm(code) {
    const user = exports.requestContext.getStore()?.user;
    if (!user)
        return false;
    if (user.isSuper)
        return true;
    if (Array.isArray(user.cashierPerms) && cashier_perms_1.CASHIER_PERM_KEY_SET.has(code)) {
        return user.cashierPerms.includes(code);
    }
    return (user.permCodes || []).includes(code);
}
function requirePerm(code, label) {
    if (!hasPerm(code)) {
        throw new result_1.BizException(result_1.Code.FORBIDDEN, `无操作权限：${label || code}，请联系店长授权`);
    }
}
function storeScopeIds() {
    const user = exports.requestContext.getStore()?.user;
    if (!user)
        return null;
    if (user.isSuper)
        return null;
    const scope = Number(user.dataScope ?? 1);
    if (scope === 1)
        return null;
    if (scope === 2 && !user.storeId)
        return null;
    const ids = (user.scopeStoreIds ?? []).filter((n) => Number(n) > 0);
    if (ids.length)
        return ids;
    return [-1];
}
function assertStoreAccess(storeId) {
    const store = exports.requestContext.getStore();
    const user = store?.user;
    if (!user)
        throw new result_1.BizException(result_1.Code.UNAUTHORIZED, '未登录或令牌已过期');
    const scope = storeScopeIds();
    if (scope && Number(storeId ?? 0) > 0 && !scope.includes(Number(storeId))) {
        throw new result_1.BizException(result_1.Code.FORBIDDEN, '该数据不在你的机构数据权限范围内');
    }
    if (user.isHeadquarters) {
        const scoped = store?.storeId;
        if (scoped != null && Number(scoped) > 0 && Number(storeId ?? 0) !== Number(scoped)) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '该数据不属于当前所选门店');
        }
        return;
    }
    if (Number(storeId ?? 0) !== Number(store?.storeId ?? user.storeId ?? 0)) {
        throw new result_1.BizException(result_1.Code.FORBIDDEN, '该数据不属于本门店，拒绝访问');
    }
}
function assertStoresAccess(storeIds) {
    const list = (storeIds || []).map((n) => Number(n ?? 0)).filter((n) => n > 0);
    if (!list.length)
        return;
    const store = exports.requestContext.getStore();
    const user = store?.user;
    if (!user)
        throw new result_1.BizException(result_1.Code.UNAUTHORIZED, '未登录或令牌已过期');
    const scope = storeScopeIds();
    if (scope) {
        const bad = list.find((id) => !scope.includes(id));
        if (bad != null)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '该数据不在你的机构数据权限范围内');
    }
    if (user.isHeadquarters) {
        const scoped = store?.storeId;
        if (scoped != null && Number(scoped) > 0 && !list.includes(Number(scoped))) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '该数据不属于当前所选门店');
        }
        return;
    }
    const own = Number(store?.storeId ?? user.storeId ?? 0);
    const foreign = list.find((id) => id !== own);
    if (foreign != null)
        throw new result_1.BizException(result_1.Code.FORBIDDEN, '该单据涉及其他门店，门店账号不能改动');
}
//# sourceMappingURL=context.js.map