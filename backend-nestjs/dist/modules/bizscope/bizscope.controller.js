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
exports.BizScopeController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const bizscope_service_1 = require("./bizscope.service");
let BizScopeController = class BizScopeController {
    service;
    constructor(service) {
        this.service = service;
    }
    list(q) { return this.service.list(q?.keyword); }
    options() { return this.service.options(); }
    detail(id) { return this.service.detail(Number(id)); }
    save(body) { return this.service.save(body || {}); }
    remove(id) { return this.service.remove(Number(id)); }
    rebuild(id) { return this.service.rebuild(Number(id)); }
    rebuildAll() { return this.service.rebuildAll(); }
    ofProduct(id) { return this.service.ofProduct(Number(id)); }
    setProduct(body) {
        return this.service.setProductScope(Number(body?.productId), Number(body?.scopeId), body?.action);
    }
};
exports.BizScopeController = BizScopeController;
__decorate([
    (0, common_1.Get)('list'),
    (0, swagger_1.ApiOperation)({ summary: '经营范围模板列表' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], BizScopeController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('options'),
    (0, swagger_1.ApiOperation)({ summary: '类别/品牌/供应商/门店 下拉数据' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], BizScopeController.prototype, "options", null);
__decorate([
    (0, common_1.Get)('detail/:id'),
    (0, swagger_1.ApiOperation)({ summary: '模板详情（含规则与门店）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], BizScopeController.prototype, "detail", null);
__decorate([
    (0, common_1.Post)('save'),
    (0, require_perm_decorator_1.RequirePerm)('product:setting'),
    (0, swagger_1.ApiOperation)({ summary: '新建/保存模板（保存后自动重算生效商品）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], BizScopeController.prototype, "save", null);
__decorate([
    (0, common_1.Post)('remove/:id'),
    (0, require_perm_decorator_1.RequirePerm)('product:setting'),
    (0, swagger_1.ApiOperation)({ summary: '删除模板' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], BizScopeController.prototype, "remove", null);
__decorate([
    (0, common_1.Post)('rebuild/:id'),
    (0, require_perm_decorator_1.RequirePerm)('product:setting'),
    (0, swagger_1.ApiOperation)({ summary: '重算单个模板的生效商品' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], BizScopeController.prototype, "rebuild", null);
__decorate([
    (0, common_1.Post)('rebuild-all'),
    (0, require_perm_decorator_1.RequirePerm)('product:setting'),
    (0, swagger_1.ApiOperation)({ summary: '全部模板一起重算（批量导入商品后用）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], BizScopeController.prototype, "rebuildAll", null);
__decorate([
    (0, common_1.Get)('product/:id'),
    (0, swagger_1.ApiOperation)({ summary: '某商品在各模板里的归属状态' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], BizScopeController.prototype, "ofProduct", null);
__decorate([
    (0, common_1.Post)('product-set'),
    (0, require_perm_decorator_1.RequirePerm)('product:setting'),
    (0, swagger_1.ApiOperation)({ summary: '商品加入/排除某模板（action: include / exclude / auto）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], BizScopeController.prototype, "setProduct", null);
exports.BizScopeController = BizScopeController = __decorate([
    (0, swagger_1.ApiTags)('商品档案 · 门店经营范围模板'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('biz-scope'),
    __metadata("design:paramtypes", [bizscope_service_1.BizScopeService])
], BizScopeController);
//# sourceMappingURL=bizscope.controller.js.map