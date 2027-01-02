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
exports.OpenAdminController = exports.OPEN_SCOPES = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const open_service_1 = require("./open.service");
const takeaway_service_1 = require("./takeaway.service");
exports.OPEN_SCOPES = [
    { code: 'product.read', name: '商品档案查询', bucket: 'read' },
    { code: 'stock.read', name: '库存查询', bucket: 'read' },
    { code: 'order.read', name: '销售订单查询', bucket: 'read' },
    { code: 'member.read', name: '会员档案查询（含余额）', bucket: 'read' },
    { code: 'store.read', name: '门店档案查询', bucket: 'read' },
    { code: 'order.write', name: '外卖收单（会真的开单收款）', bucket: 'write' },
];
let OpenAdminController = class OpenAdminController {
    service;
    takeaway;
    constructor(service, takeaway) {
        this.service = service;
        this.takeaway = takeaway;
    }
    scopes() {
        return {
            records: exports.OPEN_SCOPES,
            defaults: { ratePerMin: 120, ratePerSec: open_service_1.OPEN_RATE_PER_SEC_DEFAULT, rowsPerHour: open_service_1.OPEN_ROWS_PER_HOUR_DEFAULT },
        };
    }
    apps(q) {
        return this.service.listApps(q);
    }
    app(id) {
        return this.service.getApp(Number(id));
    }
    create(body) {
        return this.service.createApp(body);
    }
    update(id, body) {
        return this.service.updateApp(Number(id), body);
    }
    status(id, body) {
        return this.service.setStatus(Number(id), Number(body?.status));
    }
    resetSecret(id) {
        return this.service.resetSecret(Number(id));
    }
    remove(id) {
        return this.service.removeApp(Number(id));
    }
    logs(q) {
        return this.service.listLogs(q);
    }
    takeawayOrders(q) {
        return this.takeaway.listRecords(q, Math.max(1, Number(q?.page) || 1), Math.min(200, Math.max(1, Number(q?.size) || 20)));
    }
    takeawayMaps(q) {
        return this.takeaway.listItemMaps(q, Math.max(1, Number(q?.page) || 1), Math.min(200, Math.max(1, Number(q?.size) || 20)));
    }
    saveTakeawayMap(body) {
        return this.takeaway.saveItemMap(body);
    }
    removeTakeawayMap(id) {
        return this.takeaway.removeItemMap(Number(id));
    }
    retryTakeawayOrder(id, body) {
        return this.takeaway.retryRecord(Number(id), String(body?.appId || ''));
    }
};
exports.OpenAdminController = OpenAdminController;
__decorate([
    (0, common_1.Get)('scopes'),
    (0, swagger_1.ApiOperation)({ summary: '可选能力清单（页面勾选用）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], OpenAdminController.prototype, "scopes", null);
__decorate([
    (0, common_1.Get)('apps'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '应用列表' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OpenAdminController.prototype, "apps", null);
__decorate([
    (0, common_1.Get)('apps/:id'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '应用详情（编辑回显，不含密钥）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], OpenAdminController.prototype, "app", null);
__decorate([
    (0, common_1.Post)('apps'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '新增应用（密钥明文只返回这一次）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OpenAdminController.prototype, "create", null);
__decorate([
    (0, common_1.Put)('apps/:id'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '编辑应用（不能改 app_id）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], OpenAdminController.prototype, "update", null);
__decorate([
    (0, common_1.Post)('apps/:id/status'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '启用 / 停用' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], OpenAdminController.prototype, "status", null);
__decorate([
    (0, common_1.Post)('apps/:id/secret'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '重置密钥（新密钥明文只返回这一次）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], OpenAdminController.prototype, "resetSecret", null);
__decorate([
    (0, common_1.Post)('apps/:id/remove'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '删除应用（必须已停用）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], OpenAdminController.prototype, "remove", null);
__decorate([
    (0, common_1.Get)('logs'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '调用日志分页' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OpenAdminController.prototype, "logs", null);
__decorate([
    (0, common_1.Get)('takeaway/orders'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '外卖接单记录（可按平台/状态/单号/日期筛）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OpenAdminController.prototype, "takeawayOrders", null);
__decorate([
    (0, common_1.Get)('takeaway/maps'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '外卖菜品映射列表' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OpenAdminController.prototype, "takeawayMaps", null);
__decorate([
    (0, common_1.Post)('takeaway/maps'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '新增/修改菜品映射（平台菜品码 → 本地商品）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OpenAdminController.prototype, "saveTakeawayMap", null);
__decorate([
    (0, common_1.Post)('takeaway/maps/:id/remove'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '删除菜品映射' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], OpenAdminController.prototype, "removeTakeawayMap", null);
__decorate([
    (0, common_1.Post)('takeaway/orders/:id/retry'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '待处理单重试（映射配好后用，按留档的原始报文重推）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], OpenAdminController.prototype, "retryTakeawayOrder", null);
exports.OpenAdminController = OpenAdminController = __decorate([
    (0, swagger_1.ApiTags)('开放接口管理'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('open-admin'),
    __metadata("design:paramtypes", [open_service_1.OpenService, takeaway_service_1.TakeawayService])
], OpenAdminController);
//# sourceMappingURL=open-admin.controller.js.map