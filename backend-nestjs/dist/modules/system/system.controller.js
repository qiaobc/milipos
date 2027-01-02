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
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SystemController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
const permission_service_1 = require("./permission.service");
const user_service_1 = require("./user.service");
const operation_log_service_1 = require("./operation-log.service");
const log_center_service_1 = require("./log-center.service");
const col_setting_service_1 = require("./col-setting.service");
const cashier_perms_1 = require("./cashier-perms");
const POS_ACTION_PERM = {
    change_price: 'pos:price',
    change_qty: 'pos:qty',
    delete_item: 'pos:item:delete',
    clear_cart: 'pos:cart:clear',
    discount: 'pos:discount',
    rounding: 'pos:rounding',
    hold: 'pos:hold',
    void: 'pos:void',
    refund: 'pos:refund',
    points: 'pos:points',
};
let SystemController = class SystemController {
    perms;
    users;
    logs;
    logCenter;
    cols;
    constructor(perms, users, logs, logCenter, cols) {
        this.perms = perms;
        this.users = users;
        this.logs = logs;
        this.logCenter = logCenter;
        this.cols = cols;
    }
    permTree() { return this.perms.tree(); }
    roles() { return this.perms.listRoles(); }
    saveRole(id, body) {
        return this.perms.saveRole(Number(id), body);
    }
    cashierPermCatalog() {
        return { groups: cashier_perms_1.CASHIER_PERM_GROUPS };
    }
    userList(keyword, page, size) {
        return this.users.list(keyword, page ? Number(page) : 1, size ? Number(size) : 20);
    }
    addUser(body) { return this.users.create(body); }
    editUser(id, body) { return this.users.update(Number(id), body); }
    copyUserPermissions(id, body) {
        return this.users.copyPermissions(Number(id), Number(body?.sourceUserId));
    }
    resetPwd(id, body) {
        return this.users.resetPassword(Number(id), body.password);
    }
    removeUser(id) { return this.users.remove(Number(id)); }
    securityScan() { return this.users.securityScan(); }
    securityUpgrade() { return this.users.securityUpgradePlain(); }
    colSettingGet(page) {
        return this.cols.get(page || 'products');
    }
    colSettingSave(body) {
        return this.cols.save(String(body?.page || 'products'), body?.config);
    }
    logList(q) { return this.logs.page(q); }
    logCenterMeta() { return this.logCenter.meta(); }
    logCenterList(q) { return this.logCenter.page(q); }
    async posLog(body) {
        const action = String(body.action || '');
        const perm = POS_ACTION_PERM[action];
        if (!perm)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '未知操作类型');
        const user = (0, context_1.currentUser)();
        const params = {
            action,
            productId: body.productId ?? null,
            productName: body.productName ?? null,
            before: body.before ?? null,
            after: body.after ?? null,
            amount: body.amount ?? null,
            cartTotal: body.cartTotal ?? null,
            roles: user.roles.map((r) => r.name),
        };
        try {
            (0, context_1.requirePerm)(perm, body.label || action);
        }
        catch (e) {
            await this.logs.write({
                module: 'POS', operation: body.label || action,
                params, result: e?.message || '无操作权限', success: false,
            });
            throw e;
        }
        await this.logs.write({ module: 'POS', operation: body.label || action, params, result: '记录成功' });
        return null;
    }
};
exports.SystemController = SystemController;
__decorate([
    (0, common_1.Get)('perm-tree'),
    (0, require_perm_decorator_1.RequirePerm)('system:role', 'system:user'),
    (0, swagger_1.ApiOperation)({ summary: '权限树（目录/菜单/按钮）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "permTree", null);
__decorate([
    (0, common_1.Get)('roles'),
    (0, require_perm_decorator_1.RequirePerm)('system:user', 'system:role'),
    (0, swagger_1.ApiOperation)({ summary: '角色列表（含权限勾选与收银限制）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "roles", null);
__decorate([
    (0, common_1.Put)('roles/:id'),
    (0, require_perm_decorator_1.RequirePerm)('system:role'),
    (0, swagger_1.ApiOperation)({ summary: '保存角色权限与收银限制' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "saveRole", null);
__decorate([
    (0, common_1.Get)('cashier-perms'),
    (0, require_perm_decorator_1.RequirePerm)('system:user'),
    (0, swagger_1.ApiOperation)({ summary: '收银员权限勾选清单（5 组 72 项，与收银端一一对应）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "cashierPermCatalog", null);
__decorate([
    (0, common_1.Get)('users'),
    (0, require_perm_decorator_1.RequirePerm)('system:user'),
    (0, swagger_1.ApiOperation)({ summary: '用户分页列表（含多角色）' }),
    __param(0, (0, common_1.Query)('keyword')),
    __param(1, (0, common_1.Query)('page')),
    __param(2, (0, common_1.Query)('size')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String]),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "userList", null);
__decorate([
    (0, common_1.Post)('users'),
    (0, require_perm_decorator_1.RequirePerm)('system:user'),
    (0, swagger_1.ApiOperation)({ summary: '新增用户（可同时绑定多个角色）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "addUser", null);
__decorate([
    (0, common_1.Put)('users/:id'),
    (0, require_perm_decorator_1.RequirePerm)('system:user'),
    (0, swagger_1.ApiOperation)({ summary: '修改用户资料 / 角色 / 状态' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "editUser", null);
__decorate([
    (0, common_1.Post)('users/:id/copy-permissions'),
    (0, require_perm_decorator_1.RequirePerm)('system:user'),
    (0, swagger_1.ApiOperation)({ summary: '权限复制：把来源用户的角色、数据权限、价格控制参数复制给该用户' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "copyUserPermissions", null);
__decorate([
    (0, common_1.Put)('users/:id/password'),
    (0, require_perm_decorator_1.RequirePerm)('system:user'),
    (0, swagger_1.ApiOperation)({ summary: '重置密码（旧令牌立即失效）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "resetPwd", null);
__decorate([
    (0, common_1.Delete)('users/:id'),
    (0, require_perm_decorator_1.RequirePerm)('system:user'),
    (0, swagger_1.ApiOperation)({ summary: '删除用户（软删除）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "removeUser", null);
__decorate([
    (0, common_1.Get)('users/security-scan'),
    (0, require_perm_decorator_1.RequirePerm)('system:user'),
    (0, swagger_1.ApiOperation)({ summary: '账号安全体检：列出密码仍为明文的账号' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "securityScan", null);
__decorate([
    (0, common_1.Post)('users/security-upgrade'),
    (0, require_perm_decorator_1.RequirePerm)('system:user'),
    (0, swagger_1.ApiOperation)({ summary: '账号安全体检：一键把明文密码升级为加密存储（密码本身不变）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "securityUpgrade", null);
__decorate([
    (0, common_1.Get)('col-setting'),
    (0, swagger_1.ApiOperation)({ summary: '读列表公共列设置（登录即可读）' }),
    __param(0, (0, common_1.Query)('page')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "colSettingGet", null);
__decorate([
    (0, common_1.Post)('col-setting'),
    (0, require_perm_decorator_1.RequirePerm)('system:user'),
    (0, swagger_1.ApiOperation)({ summary: '保存列表公共列设置（管理员统一定，全店共用）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "colSettingSave", null);
__decorate([
    (0, common_1.Get)('logs'),
    (0, require_perm_decorator_1.RequirePerm)('system:log'),
    (0, swagger_1.ApiOperation)({ summary: '操作日志查询' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "logList", null);
__decorate([
    (0, common_1.Get)('log-center/meta'),
    (0, require_perm_decorator_1.RequirePerm)('system:log'),
    (0, swagger_1.ApiOperation)({ summary: '日志中心：类型清单、门店、今日各类型条数' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "logCenterMeta", null);
__decorate([
    (0, common_1.Get)('log-center'),
    (0, require_perm_decorator_1.RequirePerm)('system:log'),
    (0, swagger_1.ApiOperation)({ summary: '日志中心：统一分页查询' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SystemController.prototype, "logCenterList", null);
__decorate([
    (0, common_1.Post)('pos-log'),
    (0, swagger_1.ApiOperation)({ summary: '收银台敏感操作留痕（改价/改量/删行/清空/打折/抹零）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], SystemController.prototype, "posLog", null);
exports.SystemController = SystemController = __decorate([
    (0, swagger_1.ApiTags)('系统管理 · 用户与权限'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('system'),
    __metadata("design:paramtypes", [permission_service_1.PermissionService,
        user_service_1.UserService,
        operation_log_service_1.OperationLogService,
        log_center_service_1.LogCenterService,
        col_setting_service_1.ColSettingService])
], SystemController);
//# sourceMappingURL=system.controller.js.map