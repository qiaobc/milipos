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
exports.SyncController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const sync_service_1 = require("./sync.service");
let SyncController = class SyncController {
    service;
    constructor(service) {
        this.service = service;
    }
    push(body) { return this.service.pushOfflineOrders(Array.isArray(body) ? body : [body]); }
    status(externalNo) { return this.service.status(externalNo); }
    list(q) { return this.service.listQueue(q || {}); }
    force(body) {
        const nos = Array.isArray(body?.externalNos) ? body.externalNos.map((x) => String(x)) : [];
        return this.service.forceSync(nos);
    }
    process(body) { return this.service.processQueue(Number(body?.limit ?? 50)); }
    retry(body) {
        const nos = Array.isArray(body?.externalNos) ? body.externalNos.map((x) => String(x)) : undefined;
        return this.service.retryFailed(nos);
    }
};
exports.SyncController = SyncController;
__decorate([
    (0, common_1.Post)('offline-orders'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sync', 'pos:sell'),
    (0, swagger_1.ApiOperation)({ summary: '批量上报离线订单' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Array]),
    __metadata("design:returntype", void 0)
], SyncController.prototype, "push", null);
__decorate([
    (0, common_1.Post)('offline-orders/status'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sync', 'pos:sell'),
    (0, swagger_1.ApiOperation)({ summary: '同步状态查询' }),
    __param(0, (0, common_1.Query)('externalNo')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SyncController.prototype, "status", null);
__decorate([
    (0, common_1.Get)('offline-orders/list'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sync', 'pos:sell'),
    (0, swagger_1.ApiOperation)({ summary: '离线单队列列表（按状态/关键词/日期分页，带失败原因）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SyncController.prototype, "list", null);
__decorate([
    (0, common_1.Post)('offline-orders/force'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sync'),
    (0, swagger_1.ApiOperation)({ summary: '强制同步：对停售/库存不足/积分不足等硬失败做降级入账（人工确认后使用）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SyncController.prototype, "force", null);
__decorate([
    (0, common_1.Post)('offline-orders/process'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sync'),
    (0, swagger_1.ApiOperation)({ summary: '处理离线订单队列（落正式单并扣减库存）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SyncController.prototype, "process", null);
__decorate([
    (0, common_1.Post)('offline-orders/retry'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sync'),
    (0, swagger_1.ApiOperation)({ summary: '重投失败的离线订单（不传单号=重投全部失败单）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SyncController.prototype, "retry", null);
exports.SyncController = SyncController = __decorate([
    (0, swagger_1.ApiTags)('离线同步'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('sync'),
    __metadata("design:paramtypes", [sync_service_1.SyncService])
], SyncController);
//# sourceMappingURL=sync.controller.js.map