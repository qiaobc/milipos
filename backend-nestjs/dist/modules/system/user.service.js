"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.UserService = void 0;
const common_1 = require("@nestjs/common");
const bcrypt = __importStar(require("bcryptjs"));
const db_1 = require("../../infra/db");
const auth_context_service_1 = require("../../infra/auth-context.service");
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
const operation_log_service_1 = require("./operation-log.service");
const cashier_perms_1 = require("./cashier-perms");
const PERSON_TYPES = ['operator', 'salesman', 'cashier', 'supervisor', 'picker', 'delivery', 'buyer'];
const HIDE_PRICES = ['cost', 'wholesale', 'delivery'];
let UserService = class UserService {
    db;
    authCtx;
    logs;
    constructor(db, authCtx, logs) {
        this.db = db;
        this.authCtx = authCtx;
        this.logs = logs;
    }
    async list(keyword, page = 1, size = 20) {
        const where = ['u.is_deleted=0'];
        const params = [];
        if (keyword) {
            where.push('(u.username LIKE ? OR u.real_name LIKE ? OR u.phone LIKE ?)');
            params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
        }
        const w = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM sys_user u WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT u.id, u.username, u.user_code, u.real_name, u.phone, u.contact_phone, u.department,
              u.duty, u.address, u.person_types, u.hide_prices, u.col_public,
              u.data_scope, u.scope_store_ids, u.salesman_scope, u.scope_salesman_ids,
              u.scope_supplier_ids, u.scope_category_ids, u.cashier_perms, u.delivery_store_ids,
              u.purchase_price_up_limit, u.fresh_price_up_limit, u.wholesale_price_down_limit,
              u.store_id, u.user_type, u.status,
              u.last_login_at, u.created_at, s.name AS store_name
       FROM sys_user u LEFT JOIN store s ON s.id = u.store_id
       WHERE ${w} ORDER BY u.id LIMIT ? OFFSET ?`, [...params, Number(size), (Number(page) - 1) * Number(size)]);
        const uidList = rows.map((r) => Number(r.id));
        let roleRows = [];
        if (uidList.length) {
            roleRows = await this.db.query(`SELECT ur.user_id, r.id, r.code, r.name
         FROM sys_user_role ur JOIN sys_role r ON r.id = ur.role_id
         WHERE ur.user_id IN (${uidList.map(() => '?').join(',')})
         ORDER BY r.id`, uidList);
        }
        const roleMap = new Map();
        roleRows.forEach((r) => {
            const k = Number(r.user_id);
            if (!roleMap.has(k))
                roleMap.set(k, []);
            roleMap.get(k).push({ id: Number(r.id), code: r.code, name: r.name });
        });
        return {
            records: rows.map((r) => ({
                id: Number(r.id),
                username: r.username,
                userCode: r.user_code ?? '',
                realName: r.real_name,
                phone: r.phone ?? '',
                contactPhone: r.contact_phone ?? '',
                department: r.department ?? '',
                duty: r.duty ?? '',
                address: r.address ?? '',
                personTypes: this.splitCodes(r.person_types),
                hidePrices: this.splitCodes(r.hide_prices),
                colPublic: Number(r.col_public) === 1,
                dataScope: Number(r.data_scope ?? 2),
                scopeStoreIds: this.splitIds(r.scope_store_ids),
                salesmanScope: Number(r.salesman_scope ?? 1),
                scopeSalesmanIds: this.splitIds(r.scope_salesman_ids),
                scopeSupplierIds: this.splitIds(r.scope_supplier_ids),
                scopeCategoryIds: this.splitIds(r.scope_category_ids),
                purchasePriceUpLimit: Number(r.purchase_price_up_limit ?? 0),
                freshPriceUpLimit: Number(r.fresh_price_up_limit ?? 0),
                wholesalePriceDownLimit: Number(r.wholesale_price_down_limit ?? 0),
                cashierPerms: r.cashier_perms == null ? null : this.splitCodes(r.cashier_perms),
                deliveryStoreIds: r.delivery_store_ids == null ? null : this.splitIds(r.delivery_store_ids),
                storeId: r.store_id == null ? null : Number(r.store_id),
                storeName: r.store_name ?? (r.store_id == null ? '总部' : `门店${r.store_id}`),
                userType: Number(r.user_type),
                status: Number(r.status),
                lastLoginAt: r.last_login_at,
                createdAt: r.created_at,
                roles: roleMap.get(Number(r.id)) || [],
            })),
            total, page, size,
        };
    }
    async create(body) {
        const username = String(body.username || '').trim();
        const password = String(body.password || '').trim();
        const realName = String(body.realName || '').trim();
        if (!/^[a-zA-Z0-9_]{3,30}$/.test(username))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '账号需为 3~30 位字母、数字或下划线');
        if (password.length < 6)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '密码至少 6 位');
        if (!realName)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写姓名');
        const dup = await this.db.one('SELECT id FROM sys_user WHERE username=? LIMIT 1', [username]);
        if (dup)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '账号已存在');
        const roleInput = await this.readRoleInput(body);
        const { ids: roleIds, codes } = roleInput || (await this.normalizeRoleIds([]));
        this.assertCanGrantRoles(codes, '创建超级管理员');
        const me = (0, context_1.currentUser)();
        let storeId = body.storeId ? Number(body.storeId) : null;
        if (!me.isHeadquarters)
            storeId = me.storeId ?? null;
        const userType = this.deriveUserType(codes);
        const profile = this.buildProfilePatch(body, true);
        if (!profile.person_types)
            profile.person_types = userType === 2 ? 'cashier' : 'operator';
        if (profile.user_code && await this.db.one('SELECT id FROM sys_user WHERE user_code=? LIMIT 1', [profile.user_code])) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '用户编码已存在');
        }
        const userCode = profile.user_code || await this.nextUserCode();
        const id = await this.db.transaction(async (tx) => {
            const uid = await tx.insert('sys_user', {
                username,
                password: bcrypt.hashSync(password, 10),
                real_name: realName,
                phone: body.phone ? String(body.phone).slice(0, 20) : null,
                store_id: storeId,
                user_type: userType,
                status: body.status === 0 ? 0 : 1,
                token_version: 0,
                ...profile,
                user_code: userCode,
            });
            await this.replaceRoles(tx, uid, roleIds);
            return uid;
        });
        await this.logs.write({
            module: 'SYSTEM', operation: '新增用户',
            params: { userId: id, username, realName, roleIds },
        });
        return { id };
    }
    async update(id, body) {
        const user = await this.db.one('SELECT * FROM sys_user WHERE id=? AND is_deleted=0', [id]);
        if (!user)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '用户不存在');
        await this.assertCanManageUser(user, '修改该账号');
        const me = (0, context_1.currentUser)();
        const patch = {};
        if (body.realName != null)
            patch.real_name = String(body.realName).trim().slice(0, 50) || user.real_name;
        if (body.phone !== undefined)
            patch.phone = body.phone ? String(body.phone).slice(0, 20) : null;
        if (body.storeId !== undefined)
            patch.store_id = me.isHeadquarters && body.storeId ? Number(body.storeId) : user.store_id;
        if (body.status !== undefined)
            patch.status = body.status ? 1 : 0;
        const profile = this.buildProfilePatch(body, false);
        if (profile.user_code && profile.user_code !== user.user_code) {
            const dup = await this.db.one('SELECT id FROM sys_user WHERE user_code=? AND id<>? LIMIT 1', [profile.user_code, id]);
            if (dup)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '用户编码已存在');
        }
        Object.assign(patch, profile);
        const roleChange = await this.readRoleInput(body);
        const roleIds = roleChange ? roleChange.ids : null;
        if (roleChange) {
            if (user.username === 'admin' && !roleIds.length) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, 'admin 至少保留一个角色');
            }
            this.assertCanGrantRoles(roleChange.codes, '授予超级管理员');
            patch.user_type = this.deriveUserType(roleChange.codes);
        }
        if (body.password) {
            const pwd = String(body.password).trim();
            if (pwd.length < 6)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '密码至少 6 位');
            patch.password = bcrypt.hashSync(pwd, 10);
        }
        let rolesChanged = false;
        if (roleIds) {
            const cur = await this.db.query('SELECT role_id FROM sys_user_role WHERE user_id=?', [id]);
            const before = cur.map((r) => Number(r.role_id)).sort((a, b) => a - b);
            const after = [...roleIds].map((v) => Number(v)).sort((a, b) => a - b);
            rolesChanged = before.length !== after.length || before.some((v, i) => v !== after[i]);
        }
        if (patch.password || rolesChanged)
            patch.token_version = Number(user.token_version || 0) + 1;
        await this.db.transaction(async (tx) => {
            if (Object.keys(patch).length)
                await tx.update('sys_user', id, patch);
            if (roleIds)
                await this.replaceRoles(tx, id, roleIds);
        });
        this.authCtx.invalidate(id);
        await this.logs.write({
            module: 'SYSTEM', operation: roleIds ? '修改用户及角色' : '修改用户资料',
            params: {
                userId: id, username: user.username,
                fields: Object.keys(patch).filter((k) => k !== 'password'),
                roleIds: roleIds || undefined,
                passwordReset: !!patch.password || undefined,
            },
        });
        return { id };
    }
    async resetPassword(id, password) {
        if (!password || String(password).trim().length < 6)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '密码至少 6 位');
        const user = await this.db.one('SELECT * FROM sys_user WHERE id=? AND is_deleted=0', [id]);
        if (!user)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '用户不存在');
        await this.assertCanManageUser(user, '重置该账号密码');
        await this.db.update('sys_user', id, {
            password: bcrypt.hashSync(String(password).trim(), 10),
            token_version: Number(user.token_version || 0) + 1,
        });
        this.authCtx.invalidate(id);
        await this.logs.write({
            module: 'SYSTEM', operation: '重置用户密码',
            params: { userId: id, username: user.username },
        });
        return null;
    }
    async securityScan() {
        const rows = await this.db.query(`SELECT u.id, u.username, u.user_code, u.real_name, u.phone, u.status,
              u.last_login_at, u.created_at, s.name AS store_name
         FROM sys_user u
         LEFT JOIN store s ON s.id = u.store_id
        WHERE u.is_deleted = 0
          AND u.password IS NOT NULL AND u.password <> ''
          AND u.password NOT LIKE '$2%'
        ORDER BY u.status DESC, u.id ASC`);
        const totalRow = await this.db.one('SELECT COUNT(*) c FROM sys_user WHERE is_deleted=0');
        return {
            total: Number(totalRow?.c || 0),
            plainCount: rows.length,
            list: rows.map((r) => ({
                id: Number(r.id),
                username: r.username,
                userCode: r.user_code || '',
                realName: r.real_name || '',
                phone: r.phone || '',
                status: Number(r.status || 0),
                storeName: r.store_name || '',
                lastLoginAt: r.last_login_at || null,
                createdAt: r.created_at || null,
            })),
        };
    }
    async securityUpgradePlain() {
        const rows = await this.db.query(`SELECT id, username, password FROM sys_user
        WHERE is_deleted = 0 AND password IS NOT NULL AND password <> '' AND password NOT LIKE '$2%'`);
        const failed = [];
        let upgraded = 0;
        for (const r of rows) {
            const plain = String(r.password);
            if (plain.length < 6) {
                failed.push({ id: Number(r.id), username: r.username, reason: '明文不足 6 位，不能当作有效密码，请人工重置' });
                continue;
            }
            try {
                const hash = bcrypt.hashSync(plain, 10);
                const res = await this.db.execute('UPDATE sys_user SET password=? WHERE id=? AND password=?', [hash, r.id, plain]);
                if (Number(res?.affectedRows || 0) > 0)
                    upgraded += 1;
                else
                    failed.push({ id: Number(r.id), username: r.username, reason: '升级过程中密码被修改，已跳过' });
            }
            catch (e) {
                failed.push({ id: Number(r.id), username: r.username, reason: String(e?.message || e).slice(0, 120) });
            }
        }
        await this.logs.write({
            module: 'SYSTEM',
            operation: '账号安全体检：明文密码升级为加密存储',
            params: {
                scanned: rows.length,
                upgraded,
                failed: failed.length,
                failedUsers: failed.map((f) => f.username).slice(0, 50),
            },
        });
        return { scanned: rows.length, upgraded, failed };
    }
    async remove(id) {
        const me = (0, context_1.currentUser)();
        if (Number(id) === me.userId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '不能删除当前登录账号');
        const user = await this.db.one('SELECT * FROM sys_user WHERE id=? AND is_deleted=0', [id]);
        if (!user)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '用户不存在');
        if (user.username === 'admin')
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '系统管理员账号不可删除');
        await this.assertCanManageUser(user, '删除该账号');
        await this.db.update('sys_user', id, { is_deleted: 1, status: 0, token_version: Number(user.token_version || 0) + 1 });
        this.authCtx.invalidate(id);
        await this.logs.write({
            module: 'SYSTEM', operation: '删除用户',
            params: { userId: id, username: user.username, realName: user.real_name },
        });
        return null;
    }
    async copyPermissions(id, sourceId) {
        if (!sourceId || Number(sourceId) === Number(id))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择要复制的来源用户');
        const target = await this.db.one('SELECT * FROM sys_user WHERE id=? AND is_deleted=0', [id]);
        if (!target)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '目标用户不存在');
        await this.assertCanManageUser(target, '修改该账号权限');
        const source = await this.db.one('SELECT * FROM sys_user WHERE id=? AND is_deleted=0', [sourceId]);
        if (!source)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '来源用户不存在');
        const srcRoles = await this.db.query('SELECT role_id FROM sys_user_role WHERE user_id=?', [sourceId]);
        const roleIds = srcRoles.map((r) => Number(r.role_id));
        const roleCodes = roleIds.length
            ? (await this.db.query(`SELECT code FROM sys_role WHERE id IN (${roleIds.map(() => '?').join(',')})`, roleIds)).map((r) => r.code)
            : [];
        this.assertCanGrantRoles(roleCodes, '复制超级管理员权限');
        const patch = {
            person_types: source.person_types,
            hide_prices: source.hide_prices,
            col_public: source.col_public,
            data_scope: source.data_scope,
            scope_store_ids: source.scope_store_ids,
            salesman_scope: source.salesman_scope,
            scope_salesman_ids: source.scope_salesman_ids,
            scope_supplier_ids: source.scope_supplier_ids,
            scope_category_ids: source.scope_category_ids,
            purchase_price_up_limit: source.purchase_price_up_limit,
            fresh_price_up_limit: source.fresh_price_up_limit,
            wholesale_price_down_limit: source.wholesale_price_down_limit,
            cashier_perms: source.cashier_perms,
            delivery_store_ids: source.delivery_store_ids,
            user_type: roleCodes.includes('ADMIN') ? 3 : (roleCodes.includes('STORE_MANAGER') ? 1 : 2),
            token_version: Number(target.token_version || 0) + 1,
        };
        await this.db.transaction(async (tx) => {
            await tx.update('sys_user', id, patch);
            await this.replaceRoles(tx, id, roleIds);
        });
        this.authCtx.invalidate(id);
        await this.logs.write({
            module: 'SYSTEM', operation: '复制用户权限',
            params: { userId: id, username: target.username, sourceUserId: Number(sourceId), sourceUser: source.username },
        });
        return { id };
    }
    async nextUserCode() {
        const row = await this.db.one('SELECT MAX(CAST(user_code AS UNSIGNED)) m FROM sys_user');
        const next = Math.max(Number(row?.m || 0) + 1, 1001);
        return String(next).padStart(5, '0');
    }
    splitCodes(v) {
        return String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
    }
    splitIds(v) {
        return this.splitCodes(v).map((s) => Number(s)).filter((n) => Number.isFinite(n) && n > 0);
    }
    joinCodes(input, allowed) {
        const arr = Array.isArray(input) ? input.map((v) => String(v)) : this.splitCodes(input);
        const out = [...new Set(arr.filter((v) => allowed.includes(v)))];
        return out.length ? out.join(',') : null;
    }
    joinIds(input) {
        const arr = Array.isArray(input) ? input.map((v) => Number(v)) : this.splitIds(input);
        const out = [...new Set(arr.filter((n) => Number.isFinite(n) && n > 0))];
        return out.length ? out.join(',') : null;
    }
    intIn(v, min, max, label) {
        const n = Number(v);
        if (!Number.isFinite(n) || n < min || n > max) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${label}需在 ${min}-${max} 之间`);
        }
        return Math.round(n);
    }
    buildProfilePatch(body, forCreate) {
        const patch = {};
        const has = (k) => forCreate || body[k] !== undefined;
        const txt = (v, max) => (v == null ? null : (String(v).trim().slice(0, max) || null));
        if (has('userCode')) {
            const code = String(body.userCode ?? '').trim();
            if (code) {
                if (!/^\d{4,10}$/.test(code))
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '用户编码需为 4~10 位数字');
                patch.user_code = code;
            }
        }
        if (has('department'))
            patch.department = txt(body.department, 50);
        if (has('duty'))
            patch.duty = txt(body.duty, 50);
        if (has('contactPhone'))
            patch.contact_phone = txt(body.contactPhone, 20);
        if (has('address'))
            patch.address = txt(body.address, 120);
        if (has('personTypes'))
            patch.person_types = this.joinCodes(body.personTypes, PERSON_TYPES);
        if (has('hidePrices'))
            patch.hide_prices = this.joinCodes(body.hidePrices, HIDE_PRICES);
        if (has('colPublic'))
            patch.col_public = body.colPublic ? 1 : 0;
        if (has('dataScope')) {
            const scope = Number(body.dataScope ?? 2);
            if (![1, 2, 3].includes(scope))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '机构数据范围取值为 1/2/3');
            patch.data_scope = scope;
        }
        if (has('scopeStoreIds')) {
            patch.scope_store_ids = this.joinIds(body.scopeStoreIds);
            if (Number(body.dataScope ?? patch.data_scope) === 3 && !patch.scope_store_ids) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '选择「查看指定机构数据」时，请至少选择一个机构');
            }
        }
        if (has('salesmanScope')) {
            const s = Number(body.salesmanScope ?? 1);
            if (![1, 2].includes(s))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '业务员数据范围取值为 1/2');
            patch.salesman_scope = s;
        }
        if (has('scopeSalesmanIds'))
            patch.scope_salesman_ids = this.joinIds(body.scopeSalesmanIds);
        if (has('scopeSupplierIds'))
            patch.scope_supplier_ids = this.joinIds(body.scopeSupplierIds);
        if (has('scopeCategoryIds'))
            patch.scope_category_ids = this.joinIds(body.scopeCategoryIds);
        if (body.purchasePriceUpLimit !== undefined || forCreate) {
            patch.purchase_price_up_limit = this.intIn(body.purchasePriceUpLimit ?? 0, 0, 999, '标品采购进价调高比例');
        }
        if (body.freshPriceUpLimit !== undefined || forCreate) {
            patch.fresh_price_up_limit = this.intIn(body.freshPriceUpLimit ?? 0, 0, 999, '生鲜采购进价调高比例');
        }
        if (body.wholesalePriceDownLimit !== undefined || forCreate) {
            patch.wholesale_price_down_limit = this.intIn(body.wholesalePriceDownLimit ?? 0, 0, 99, '批发单价调低比例');
        }
        if (has('cashierPerms')) {
            patch.cashier_perms = body.cashierPerms == null ? null : (this.joinCodes(body.cashierPerms, cashier_perms_1.CASHIER_PERM_KEYS) ?? '');
        }
        if (has('deliveryAllStores') || has('deliveryStoreIds')) {
            patch.delivery_store_ids = body.deliveryAllStores ? null : this.joinIds(body.deliveryStoreIds);
        }
        return patch;
    }
    async targetIsSuper(userId) {
        const row = await this.db.one(`SELECT 1 x FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id
       WHERE ur.user_id=? AND r.is_super=1 AND r.is_deleted=0 LIMIT 1`, [userId]);
        return !!row;
    }
    async assertCanManageUser(user, label) {
        const me = (0, context_1.currentUser)();
        if (!me.isSuper && await this.targetIsSuper(Number(user.id))) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, `只有超级管理员可以${label}`);
        }
        if (!me.isHeadquarters && Number(user.store_id ?? 0) !== Number(me.storeId ?? 0)) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '只能维护本门店的账号');
        }
    }
    assertCanGrantRoles(roleCodes, label) {
        if (roleCodes.includes('ADMIN') && !(0, context_1.currentUser)().isSuper) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, `只有超级管理员可以${label}`);
        }
    }
    async readRoleInput(body) {
        if (body?.roleIds !== undefined)
            return this.normalizeRoleIds(body.roleIds);
        if (body?.roles !== undefined) {
            const codes = Array.isArray(body.roles) ? body.roles.map((v) => String(v)) : [];
            if (!codes.length)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请至少选择一个角色');
            const rows = await this.db.query(`SELECT id, code FROM sys_role WHERE is_deleted=0 AND code IN (${codes.map(() => '?').join(',')})`, codes);
            if (rows.length !== new Set(codes).size)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '角色不存在或已停用');
            return { ids: rows.map((r) => Number(r.id)), codes: rows.map((r) => r.code) };
        }
        return null;
    }
    async normalizeRoleIds(input) {
        const ids = Array.isArray(input)
            ? [...new Set(input.map((v) => Number(v)).filter((v) => v > 0))] : [];
        if (!ids.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请至少选择一个角色');
        const rows = await this.db.query(`SELECT id, code FROM sys_role WHERE is_deleted=0 AND id IN (${ids.map(() => '?').join(',')})`, ids);
        if (rows.length !== ids.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '角色不存在或已停用');
        return { ids, codes: rows.map((r) => r.code) };
    }
    deriveUserType(roleCodes) {
        if (roleCodes.includes('ADMIN'))
            return 3;
        if (roleCodes.includes('STORE_MANAGER'))
            return 1;
        return 2;
    }
    async replaceRoles(tx, userId, roleIds) {
        await tx.execute('DELETE FROM sys_user_role WHERE user_id=?', [userId]);
        if (roleIds.length) {
            const values = roleIds.map(() => '(?,?)').join(',');
            const params = [];
            roleIds.forEach((rid) => params.push(userId, rid));
            await tx.execute(`INSERT INTO sys_user_role (user_id, role_id) VALUES ${values}`, params);
        }
    }
};
exports.UserService = UserService;
exports.UserService = UserService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService, auth_context_service_1.AuthContextService, operation_log_service_1.OperationLogService])
], UserService);
//# sourceMappingURL=user.service.js.map