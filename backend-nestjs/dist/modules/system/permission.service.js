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
exports.PermissionService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const auth_context_service_1 = require("../../infra/auth-context.service");
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
const operation_log_service_1 = require("./operation-log.service");
let PermissionService = class PermissionService {
    db;
    authCtx;
    logs;
    constructor(db, authCtx, logs) {
        this.db = db;
        this.authCtx = authCtx;
        this.logs = logs;
    }
    async tree() {
        const rows = await this.db.query(`SELECT id, parent_id, name, code, type, sort FROM sys_permission
       WHERE status=1 ORDER BY sort, id`);
        const nodes = rows.map((r) => ({
            id: Number(r.id), parentId: Number(r.parent_id), name: r.name, code: r.code ?? null,
            type: Number(r.type), sort: Number(r.sort),
        }));
        const map = new Map();
        nodes.forEach((n) => map.set(n.id, { ...n, children: [] }));
        const roots = [];
        map.forEach((n) => {
            if (n.parentId && map.has(n.parentId))
                map.get(n.parentId).children.push(n);
            else
                roots.push(n);
        });
        return roots;
    }
    async listRoles() {
        const roles = await this.db.query(`SELECT id, code, name, scope, remark, is_super, builtin, status,
              max_discount_rate, max_price_change_rate, allow_below_cost
       FROM sys_role WHERE is_deleted=0 ORDER BY id`);
        const perms = await this.db.query('SELECT role_id, permission_id FROM sys_role_permission');
        const users = await this.db.query('SELECT role_id, COUNT(*) c FROM sys_user_role GROUP BY role_id');
        const permMap = new Map();
        perms.forEach((p) => {
            const k = Number(p.role_id);
            if (!permMap.has(k))
                permMap.set(k, []);
            permMap.get(k).push(Number(p.permission_id));
        });
        const userMap = new Map();
        users.forEach((u) => userMap.set(Number(u.role_id), Number(u.c)));
        return roles.map((r) => ({
            id: Number(r.id),
            code: r.code,
            name: r.name,
            scope: Number(r.scope),
            remark: r.remark ?? '',
            isSuper: Number(r.is_super) === 1,
            builtin: Number(r.builtin) === 1,
            status: Number(r.status),
            maxDiscountRate: Number(r.max_discount_rate),
            maxPriceChangeRate: Number(r.max_price_change_rate),
            allowBelowCost: Number(r.allow_below_cost) === 1,
            permissionIds: permMap.get(Number(r.id)) || [],
            userCount: userMap.get(Number(r.id)) || 0,
        }));
    }
    async saveRole(roleId, body) {
        const role = await this.db.one('SELECT * FROM sys_role WHERE id=? AND is_deleted=0', [roleId]);
        if (!role)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '角色不存在');
        if (Number(role.is_super) === 1 && !(0, context_1.currentUser)().isSuper) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '只有超级管理员可以修改超级管理员角色');
        }
        const patch = {};
        if (body.name != null && !role.builtin)
            patch.name = String(body.name).slice(0, 50);
        if (body.remark != null)
            patch.remark = String(body.remark).slice(0, 200);
        if (body.maxDiscountRate != null) {
            const v = Number(body.maxDiscountRate);
            if (!Number.isFinite(v) || v < 0 || v > 100)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '折扣率需在 0~100 之间');
            patch.max_discount_rate = v;
        }
        if (body.maxPriceChangeRate != null) {
            const v = Number(body.maxPriceChangeRate);
            if (!Number.isFinite(v) || v < 0 || v > 100)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '改价幅度需在 0~100 之间');
            patch.max_price_change_rate = v;
        }
        if (body.allowBelowCost != null)
            patch.allow_below_cost = body.allowBelowCost ? 1 : 0;
        await this.db.transaction(async (tx) => {
            if (Object.keys(patch).length)
                await tx.update('sys_role', roleId, patch);
            if (Array.isArray(body.permissionIds) && !role.is_super) {
                await tx.execute('DELETE FROM sys_role_permission WHERE role_id=?', [roleId]);
                const ids = Array.from(new Set(body.permissionIds.map((v) => Number(v)).filter((v) => v > 0)));
                if (ids.length) {
                    const values = ids.map(() => '(?,?)').join(',');
                    const params = [];
                    ids.forEach((id) => params.push(roleId, id));
                    await tx.execute(`INSERT INTO sys_role_permission (role_id, permission_id) VALUES ${values}`, params);
                }
            }
        });
        await this.authCtx.invalidateRoleUsers(roleId);
        const roles = await this.listRoles();
        const saved = roles.find((r) => r.id === roleId) ?? null;
        await this.logs.write({
            module: 'SYSTEM', operation: '修改角色权限',
            params: {
                roleId, roleName: role.name,
                fields: Object.keys(patch),
                permissionCount: saved ? saved.permissionIds.length : undefined,
                maxDiscountRate: saved?.maxDiscountRate,
                maxPriceChangeRate: saved?.maxPriceChangeRate,
                allowBelowCost: saved?.allowBelowCost,
            },
        });
        return saved;
    }
};
exports.PermissionService = PermissionService;
exports.PermissionService = PermissionService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService, auth_context_service_1.AuthContextService, operation_log_service_1.OperationLogService])
], PermissionService);
//# sourceMappingURL=permission.service.js.map