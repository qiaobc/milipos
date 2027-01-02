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
exports.PromotionController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const promotion_service_1 = require("./promotion.service");
let PromotionController = class PromotionController {
    service;
    constructor(service) {
        this.service = service;
    }
    modes() { return this.service.modes(); }
    list(q) { return this.service.list(q); }
    conflicts(ids, excludeId) {
        return this.service.conflicts(ids, excludeId ? Number(excludeId) : undefined);
    }
    detail(id) { return this.service.detail(Number(id)); }
    create(body) { return this.service.create(body); }
    quote(body) { return this.service.quote(body); }
    update(id, body) { return this.service.update(Number(id), body); }
    audit(id, body) {
        return this.service.audit(Number(id), body?.action === 'cancel' ? 'cancel' : 'audit');
    }
    remove(id) { return this.service.remove(Number(id)); }
};
exports.PromotionController = PromotionController;
__decorate([
    (0, common_1.Get)('modes'),
    (0, swagger_1.ApiOperation)({ summary: '促销模式 / 促销方式定义' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PromotionController.prototype, "modes", null);
__decorate([
    (0, common_1.Get)('list'),
    (0, require_perm_decorator_1.RequirePerm)('promotion:list'),
    (0, swagger_1.ApiOperation)({ summary: '促销单列表（浏览态）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PromotionController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('conflicts'),
    (0, require_perm_decorator_1.RequirePerm)('promotion:list'),
    (0, swagger_1.ApiOperation)({ summary: '明细商品是否已有生效中的促销' }),
    __param(0, (0, common_1.Query)('ids')),
    __param(1, (0, common_1.Query)('excludeId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], PromotionController.prototype, "conflicts", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('promotion:list'),
    (0, swagger_1.ApiOperation)({ summary: '促销单详情（含商品明细）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PromotionController.prototype, "detail", null);
__decorate([
    (0, common_1.Post)(),
    (0, require_perm_decorator_1.RequirePerm)('promotion:add'),
    (0, swagger_1.ApiOperation)({ summary: '新增促销单' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PromotionController.prototype, "create", null);
__decorate([
    (0, common_1.Post)('quote'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sell'),
    (0, swagger_1.ApiOperation)({ summary: '按促销规则试算购物车（会员价优先，member_stack 决定是否叠加）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PromotionController.prototype, "quote", null);
__decorate([
    (0, common_1.Put)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('promotion:edit'),
    (0, swagger_1.ApiOperation)({ summary: '修改促销单' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], PromotionController.prototype, "update", null);
__decorate([
    (0, common_1.Post)(':id/audit'),
    (0, require_perm_decorator_1.RequirePerm)('promotion:audit'),
    (0, swagger_1.ApiOperation)({ summary: '促销单审核 / 反审核' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], PromotionController.prototype, "audit", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('promotion:del'),
    (0, swagger_1.ApiOperation)({ summary: '删除促销单（未审核）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PromotionController.prototype, "remove", null);
exports.PromotionController = PromotionController = __decorate([
    (0, swagger_1.ApiTags)('促销方案'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('promotion'),
    __metadata("design:paramtypes", [promotion_service_1.PromotionService])
], PromotionController);
//# sourceMappingURL=promotion.controller.js.map