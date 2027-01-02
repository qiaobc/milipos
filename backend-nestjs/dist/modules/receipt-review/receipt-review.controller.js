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
exports.ReceiptReviewController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const receipt_review_service_1 = require("./receipt-review.service");
let ReceiptReviewController = class ReceiptReviewController {
    service;
    constructor(service) {
        this.service = service;
    }
    list(q) { return this.service.list(q); }
    stats(q) { return this.service.stats(q); }
    reply(id, body) {
        return this.service.reply(Number(id), body?.reply);
    }
    setStatus(id, body) {
        return this.service.setStatus(Number(id), body?.status);
    }
    posUrl(no, req) {
        return this.service.posUrl(no, req.headers['host'], req.protocol || 'http');
    }
};
exports.ReceiptReviewController = ReceiptReviewController;
__decorate([
    (0, common_1.Get)('receipt-reviews'),
    (0, require_perm_decorator_1.RequirePerm)('receipt:review'),
    (0, swagger_1.ApiOperation)({ summary: '顾客评价列表 + 评分统计' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ReceiptReviewController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('receipt-reviews/stats'),
    (0, require_perm_decorator_1.RequirePerm)('receipt:review'),
    (0, swagger_1.ApiOperation)({ summary: '顾客评价统计' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ReceiptReviewController.prototype, "stats", null);
__decorate([
    (0, common_1.Put)('receipt-reviews/:id/reply'),
    (0, require_perm_decorator_1.RequirePerm)('receipt:review:edit'),
    (0, swagger_1.ApiOperation)({ summary: '回复评价' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], ReceiptReviewController.prototype, "reply", null);
__decorate([
    (0, common_1.Put)('receipt-reviews/:id/status'),
    (0, require_perm_decorator_1.RequirePerm)('receipt:review:edit'),
    (0, swagger_1.ApiOperation)({ summary: '隐藏 / 恢复评价' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], ReceiptReviewController.prototype, "setStatus", null);
__decorate([
    (0, common_1.Get)('pos/review-url'),
    (0, swagger_1.ApiOperation)({ summary: '收银台：本单评价二维码地址' }),
    __param(0, (0, common_1.Query)('no')),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], ReceiptReviewController.prototype, "posUrl", null);
exports.ReceiptReviewController = ReceiptReviewController = __decorate([
    (0, swagger_1.ApiTags)('顾客评价'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [receipt_review_service_1.ReceiptReviewService])
], ReceiptReviewController);
//# sourceMappingURL=receipt-review.controller.js.map