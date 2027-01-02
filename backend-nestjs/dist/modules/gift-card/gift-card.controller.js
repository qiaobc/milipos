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
exports.GiftCardController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const gift_card_service_1 = require("./gift-card.service");
let GiftCardController = class GiftCardController {
    service;
    constructor(service) {
        this.service = service;
    }
    list(q) {
        return this.service.list({ keyword: q.keyword, status: q.status, page: q.page, size: q.size });
    }
    issue(body) { return this.service.issue(body); }
    sale(id, body) { return this.service.sale(Number(id), body); }
    voidCard(id, body) {
        return this.service.voidCard(Number(id), body?.reason);
    }
};
exports.GiftCardController = GiftCardController;
__decorate([
    (0, common_1.Get)(),
    (0, require_perm_decorator_1.RequirePerm)('member:gift'),
    (0, swagger_1.ApiOperation)({ summary: '礼品卡列表（卡号 / 余额 / 状态）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], GiftCardController.prototype, "list", null);
__decorate([
    (0, common_1.Post)('issue'),
    (0, require_perm_decorator_1.RequirePerm)('member:gift:issue'),
    (0, swagger_1.ApiOperation)({ summary: '批量发卡（只建空卡，待售状态）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], GiftCardController.prototype, "issue", null);
__decorate([
    (0, common_1.Post)(':id/sale'),
    (0, require_perm_decorator_1.RequirePerm)('member:gift:issue'),
    (0, swagger_1.ApiOperation)({ summary: '售卡（收款走会员充值，钱进卡里）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], GiftCardController.prototype, "sale", null);
__decorate([
    (0, common_1.Post)(':id/void'),
    (0, require_perm_decorator_1.RequirePerm)('member:gift:void'),
    (0, swagger_1.ApiOperation)({ summary: '作废礼品卡（余额必须为 0）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], GiftCardController.prototype, "voidCard", null);
exports.GiftCardController = GiftCardController = __decorate([
    (0, swagger_1.ApiTags)('礼品卡'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('gift-cards'),
    __metadata("design:paramtypes", [gift_card_service_1.GiftCardService])
], GiftCardController);
//# sourceMappingURL=gift-card.controller.js.map