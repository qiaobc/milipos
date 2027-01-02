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
exports.PriceChangeController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const price_change_service_1 = require("./price-change.service");
let PriceChangeController = class PriceChangeController {
    service;
    constructor(service) {
        this.service = service;
    }
    priceTypes() {
        return price_change_service_1.PRICE_KINDS.map((t) => ({ key: t.key, name: t.name, col: t.col }));
    }
    list(q) { return this.service.list(q); }
    pricePreview(body) { return this.service.pricePreview(body); }
    scaleItemsByNo(no) { return this.service.scaleItemsByNo(no); }
    scaleItems(id) { return this.service.scaleItems(Number(id)); }
    detail(id) { return this.service.detail(Number(id)); }
    create(body) { return this.service.create(body); }
    update(id, body) { return this.service.update(Number(id), body); }
    audit(id) { return this.service.audit(Number(id)); }
    void(id) { return this.service.void(Number(id)); }
    remove(id) { return this.service.remove(Number(id)); }
};
exports.PriceChangeController = PriceChangeController;
__decorate([
    (0, common_1.Get)('price-types'),
    (0, swagger_1.ApiOperation)({ summary: '改价标识字典（零售价/会员价/进价/最低售价）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PriceChangeController.prototype, "priceTypes", null);
__decorate([
    (0, common_1.Get)(),
    (0, require_perm_decorator_1.RequirePerm)('retail:price'),
    (0, swagger_1.ApiOperation)({ summary: '调价单列表' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PriceChangeController.prototype, "list", null);
__decorate([
    (0, common_1.Post)('price-preview'),
    (0, require_perm_decorator_1.RequirePerm)('retail:price'),
    (0, swagger_1.ApiOperation)({ summary: '按门店取当前生效价（换门店/换标识后刷原价）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PriceChangeController.prototype, "pricePreview", null);
__decorate([
    (0, common_1.Get)('scale-items/by-no/:no'),
    (0, swagger_1.ApiOperation)({ summary: '按调价单号取传秤/价签商品（工具手输单号用）' }),
    __param(0, (0, common_1.Param)('no')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PriceChangeController.prototype, "scaleItemsByNo", null);
__decorate([
    (0, common_1.Get)(':id/scale-items'),
    (0, swagger_1.ApiOperation)({ summary: '按单号取传秤/价签商品（桌面工具用，中文 key 直接吃）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PriceChangeController.prototype, "scaleItems", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('retail:price'),
    (0, swagger_1.ApiOperation)({ summary: '调价单详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PriceChangeController.prototype, "detail", null);
__decorate([
    (0, common_1.Post)(),
    (0, require_perm_decorator_1.RequirePerm)('retail:price'),
    (0, swagger_1.ApiOperation)({ summary: '新建调价单' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PriceChangeController.prototype, "create", null);
__decorate([
    (0, common_1.Put)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('retail:price'),
    (0, swagger_1.ApiOperation)({ summary: '修改调价单（待审核）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], PriceChangeController.prototype, "update", null);
__decorate([
    (0, common_1.Post)(':id/audit'),
    (0, require_perm_decorator_1.RequirePerm)('retail:price'),
    (0, swagger_1.ApiOperation)({ summary: '审核调价单（写回商品价格）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PriceChangeController.prototype, "audit", null);
__decorate([
    (0, common_1.Post)(':id/void'),
    (0, require_perm_decorator_1.RequirePerm)('retail:price'),
    (0, swagger_1.ApiOperation)({ summary: '作废调价单' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PriceChangeController.prototype, "void", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('retail:price'),
    (0, swagger_1.ApiOperation)({ summary: '删除调价单（未审核）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PriceChangeController.prototype, "remove", null);
exports.PriceChangeController = PriceChangeController = __decorate([
    (0, swagger_1.ApiTags)('零售 · 调价单'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('price-changes'),
    __metadata("design:paramtypes", [price_change_service_1.PriceChangeService])
], PriceChangeController);
//# sourceMappingURL=price-change.controller.js.map