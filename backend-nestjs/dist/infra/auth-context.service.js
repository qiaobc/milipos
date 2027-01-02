"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthContextService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("./db");
const cache_1 = require("./cache");
function splitCsv(v) {
    return String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
}
let AuthContextService = class AuthContextService {
    db;
    cache;
    constructor(db, cache) {
        this.db = db;
        this.cache = cache;
    }
    key(uid) { return `auth:ctx:${uid}`; }
    async load(uid, useCache = true) {
        if (!uid)
            return null;
        if (useCache) {
            const hit = this.cache.get(this.key(uid));
            if (hit)
                return hit;
        }
        const user = await this.db.one(`SELECT id, username, real_name, store_id, user_type, status, is_deleted, token_version,
              user_code, person_types, hide_prices, data_scope, scope_store_ids, salesman_scope,
              scope_salesman_ids, scope_supplier_ids, scope_category_ids, cashier_perms,
              purchase_price_up_limit, fresh_price_up_limit, wholesale_price_down_limit
       FROM sys_user WHERE id=? LIMIT 1`, [uid]);
        if (!user || user.is_deleted === 1)
            return null;
        const roles = await this.db.query(`SELECT r.id, r.code, r.name, r.is_super, r.max_discount_rate, r.max_price_change_rate, r.allow_below_cost
       FROM sys_role r
       JOIN sys_user_role ur ON ur.role_id = r.id
       WHERE ur.user_id=? AND r.status=1 AND r.is_deleted=0
       ORDER BY r.id`, [uid]);
        const permRows = await this.db.query(`SELECT DISTINCT p.code
       FROM sys_permission p
       JOIN sys_role_permission rp ON rp.permission_id = p.id
       JOIN sys_user_role ur ON ur.role_id = rp.role_id
       JOIN sys_role r ON r.id = ur.role_id
       WHERE ur.user_id=? AND r.status=1 AND r.is_deleted=0 AND p.code IS NOT NULL AND p.status=1`, [uid]);
        const roleList = roles.map((r) => ({
            id: Number(r.id), code: r.code, name: r.name, isSuper: Number(r.is_super) === 1,
            maxDiscountRate: Number(r.max_discount_rate), maxPriceChangeRate: Number(r.max_price_change_rate),
            allowBelowCost: Number(r.allow_below_cost) === 1,
        }));
        const isSuper = roleList.some((r) => r.isSuper);
        const dataScope = Number(user.data_scope ?? 2);
        const storeId = user.store_id == null ? null : Number(user.store_id);
        let scopeStoreIds = splitCsv(user.scope_store_ids).map(Number).filter((n) => n > 0);
        if (!isSuper && dataScope === 2 && storeId) {
            const allStores = await this.db.query('SELECT id, parent_id FROM store WHERE is_deleted=0', []).catch(() => []);
            const childrenOf = new Map();
            for (const s of allStores) {
                const pid = Number(s.parent_id ?? 0);
                if (!childrenOf.has(pid))
                    childrenOf.set(pid, []);
                childrenOf.get(pid).push(Number(s.id));
            }
            const picked = [];
            const walk = (id) => {
                if (picked.includes(id))
                    return;
                picked.push(id);
                (childrenOf.get(id) ?? []).forEach(walk);
            };
            walk(storeId);
            scopeStoreIds = picked;
        }
        const discountRates = roleList.map((r) => r.maxDiscountRate);
        const maxDiscountRate = isSuper || !roleList.length ? 0
            : (discountRates.some((v) => v === 0) ? 0 : Math.min(...discountRates));
        const auth = {
            userId: Number(user.id),
            username: user.username,
            realName: user.real_name,
            storeId: user.store_id == null ? null : Number(user.store_id),
            userType: Number(user.user_type),
            status: Number(user.status),
            tokenVersion: Number(user.token_version || 0),
            roles: roleList,
            permCodes: isSuper ? [] : permRows.map((p) => p.code),
            isSuper,
            limits: {
                maxDiscountRate,
                maxPriceChangeRate: isSuper ? 100 : Math.max(0, ...roleList.map((r) => r.maxPriceChangeRate)),
                allowBelowCost: isSuper || roleList.some((r) => r.allowBelowCost),
            },
            userCode: user.user_code ?? '',
            personTypes: splitCsv(user.person_types),
            hidePrices: splitCsv(user.hide_prices),
            dataScope,
            scopeStoreIds,
            salesmanScope: Number(user.salesman_scope ?? 1),
            scopeSalesmanIds: splitCsv(user.scope_salesman_ids).map(Number).filter((n) => n > 0),
            scopeSupplierIds: splitCsv(user.scope_supplier_ids).map(Number).filter((n) => n > 0),
            scopeCategoryIds: splitCsv(user.scope_category_ids).map(Number).filter((n) => n > 0),
            purchasePriceUpLimit: Number(user.purchase_price_up_limit ?? 0),
            freshPriceUpLimit: Number(user.fresh_price_up_limit ?? 0),
            wholesalePriceDownLimit: Number(user.wholesale_price_down_limit ?? 0),
            cashierPerms: user.cashier_perms == null ? null : splitCsv(user.cashier_perms),
        };
        this.cache.set(this.key(uid), auth, 60 * 1000);
        return auth;
    }
    invalidate(uid) { this.cache.delete(this.key(uid)); }
    async invalidateRoleUsers(roleId) {
        const rows = await this.db.query('SELECT user_id FROM sys_user_role WHERE role_id=?', [roleId]);
        rows.forEach((r) => this.invalidate(Number(r.user_id)));
    }
};
exports.AuthContextService = AuthContextService;
exports.AuthContextService = AuthContextService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService, cache_1.CacheService])
], AuthContextService);
//# sourceMappingURL=auth-context.service.js.map