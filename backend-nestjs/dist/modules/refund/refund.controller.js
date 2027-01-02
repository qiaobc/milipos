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
exports.RefundController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const refund_service_1 = require("./refund.service");
let RefundController = class RefundController {
    service;
    constructor(service) {
        this.service = service;
    }
    refundable(orderId) { return this.service.refundable(Number(orderId)); }
    apply(body) { return this.service.apply(body); }
    audit(id, body) {
        return this.service.audit(Number(id), body.pass, body.reason);
    }
    execute(id) { return this.service.execute(Number(id)); }
    byExternal(extNo) { return this.service.byExternal(extNo); }
    detail(id) { return this.service.detail(Number(id)); }
    list(status, page, size) {
        return this.service.list(status ? Number(status) : undefined, page ? Number(page) : 1, size ? Number(size) : 20);
    }
};
exports.RefundController = RefundController;
__decorate([
    (0, common_1.Get)('refundable/:orderId'),
    (0, swagger_1.ApiOperation)({ summary: '查询订单可退金额' }),
    __param(0, (0, common_1.Param)('orderId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], RefundController.prototype, "refundable", null);
__decorate([
    (0, common_1.Post)('apply'),
    (0, require_perm_decorator_1.RequirePerm)('pos:refund', 'refund:list'),
    (0, swagger_1.ApiOperation)({ summary: '申请退款（幂等，默认自动审核执行）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], RefundController.prototype, "apply", null);
__decorate([
    (0, common_1.Post)(':id/audit'),
    (0, require_perm_decorator_1.RequirePerm)('pos:refund:audit', 'refund:list'),
    (0, swagger_1.ApiOperation)({ summary: '审核退款' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], RefundController.prototype, "audit", null);
__decorate([
    (0, common_1.Post)(':id/execute'),
    (0, require_perm_decorator_1.RequirePerm)('pos:refund:audit', 'refund:list'),
    (0, swagger_1.ApiOperation)({ summary: '执行退款（失败可重试）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], RefundController.prototype, "execute", null);
__decorate([
    (0, common_1.Get)('external/:extNo'),
    (0, swagger_1.ApiOperation)({ summary: '按 Win 端退款单号查询' }),
    __param(0, (0, common_1.Param)('extNo')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], RefundController.prototype, "byExternal", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, swagger_1.ApiOperation)({ summary: '退款详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], RefundController.prototype, "detail", null);
__decorate([
    (0, common_1.Get)(),
    (0, swagger_1.ApiOperation)({ summary: '退款单列表' }),
    __param(0, (0, common_1.Query)('status')),
    __param(1, (0, common_1.Query)('page')),
    __param(2, (0, common_1.Query)('size')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String]),
    __metadata("design:returntype", void 0)
], RefundController.prototype, "list", null);
exports.RefundController = RefundController = __decorate([
    (0, swagger_1.ApiTags)('退款'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('refunds'),
    __metadata("design:paramtypes", [refund_service_1.RefundService])
], RefundController);
//# sourceMappingURL=refund.controller.js.map