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
exports.ProductStatusController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const product_status_service_1 = require("./product-status.service");
let ProductStatusController = class ProductStatusController {
    service;
    constructor(service) {
        this.service = service;
    }
    rules() { return this.service.describe(); }
    saveRules(body) { return this.service.saveRules(body); }
    scan() { return this.service.scan(); }
    pending(q) {
        return this.service.pendingList(q, Number(q.page) || 1, Number(q.size) || 20);
    }
    confirm(id) { return this.service.confirm(Number(id)); }
    ignore(id) { return this.service.ignore(Number(id)); }
    confirmAll(body) { return this.service.confirmAll(body || {}); }
    setStatus(body) {
        return this.service.setStatus(body?.productIds || [], Number(body?.status));
    }
};
exports.ProductStatusController = ProductStatusController;
__decorate([
    (0, common_1.Get)('rules'),
    (0, swagger_1.ApiOperation)({ summary: '商品状态流转规则 + 各阶段数量 + 待确认数量' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], ProductStatusController.prototype, "rules", null);
__decorate([
    (0, common_1.Put)('rules'),
    (0, require_perm_decorator_1.RequirePerm)('product:setting'),
    (0, swagger_1.ApiOperation)({ summary: '保存商品状态流转规则' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProductStatusController.prototype, "saveRules", null);
__decorate([
    (0, common_1.Post)('scan'),
    (0, require_perm_decorator_1.RequirePerm)('product:setting'),
    (0, swagger_1.ApiOperation)({ summary: '按规则扫描，生成待确认数据（自动模式直接流转）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], ProductStatusController.prototype, "scan", null);
__decorate([
    (0, common_1.Get)('pending'),
    (0, swagger_1.ApiOperation)({ summary: '待确认数据（分页）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProductStatusController.prototype, "pending", null);
__decorate([
    (0, common_1.Post)('pending/:id/confirm'),
    (0, require_perm_decorator_1.RequirePerm)('product:setting'),
    (0, swagger_1.ApiOperation)({ summary: '确认转换' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProductStatusController.prototype, "confirm", null);
__decorate([
    (0, common_1.Post)('pending/:id/ignore'),
    (0, require_perm_decorator_1.RequirePerm)('product:setting'),
    (0, swagger_1.ApiOperation)({ summary: '忽略该条待确认' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProductStatusController.prototype, "ignore", null);
__decorate([
    (0, common_1.Post)('pending/confirm-all'),
    (0, require_perm_decorator_1.RequirePerm)('product:setting'),
    (0, swagger_1.ApiOperation)({ summary: '全部确认' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProductStatusController.prototype, "confirmAll", null);
__decorate([
    (0, common_1.Post)('set'),
    (0, require_perm_decorator_1.RequirePerm)('product:setting'),
    (0, swagger_1.ApiOperation)({ summary: '批量设置商品状态（1新品 2正常 3停购 4停售 5淘汰）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProductStatusController.prototype, "setStatus", null);
exports.ProductStatusController = ProductStatusController = __decorate([
    (0, swagger_1.ApiTags)('商品档案 · 商品状态设置'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('product-status'),
    __metadata("design:paramtypes", [product_status_service_1.ProductStatusService])
], ProductStatusController);
//# sourceMappingURL=product-status.controller.js.map