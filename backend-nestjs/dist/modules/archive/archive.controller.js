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
exports.ArchiveController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const archive_service_1 = require("./archive.service");
let ArchiveController = class ArchiveController {
    service;
    constructor(service) {
        this.service = service;
    }
    categoryTree(keyword) { return this.service.categoryTree(keyword); }
    categoryOptions() { return this.service.categoryOptions(); }
    addCategory(body) { return this.service.createCategory(body); }
    editCategory(id, body) { return this.service.updateCategory(Number(id), body); }
    removeCategory(id) { return this.service.deleteCategory(Number(id)); }
    brands(keyword) { return this.service.listBrands(keyword); }
    addBrand(body) { return this.service.createBrand(body); }
    editBrand(id, body) { return this.service.updateBrand(Number(id), body); }
    removeBrand(id) { return this.service.deleteBrand(Number(id)); }
    units(keyword) { return this.service.listUnits(keyword); }
    addUnit(body) { return this.service.createUnit(body); }
    editUnit(id, body) { return this.service.updateUnit(Number(id), body); }
    removeUnit(id) { return this.service.deleteUnit(Number(id)); }
};
exports.ArchiveController = ArchiveController;
__decorate([
    (0, common_1.Get)('product-categories/tree'),
    (0, swagger_1.ApiOperation)({ summary: '商品类别三级树' }),
    __param(0, (0, common_1.Query)('keyword')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ArchiveController.prototype, "categoryTree", null);
__decorate([
    (0, common_1.Get)('product-categories/options'),
    (0, swagger_1.ApiOperation)({ summary: '商品类别扁平选项（带层级路径）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], ArchiveController.prototype, "categoryOptions", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('product:category'),
    (0, common_1.Post)('product-categories'),
    (0, swagger_1.ApiOperation)({ summary: '新增商品类别（最多三级）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ArchiveController.prototype, "addCategory", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('product:category'),
    (0, common_1.Put)('product-categories/:id'),
    (0, swagger_1.ApiOperation)({ summary: '修改商品类别' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], ArchiveController.prototype, "editCategory", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('product:category'),
    (0, common_1.Delete)('product-categories/:id'),
    (0, swagger_1.ApiOperation)({ summary: '删除商品类别' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ArchiveController.prototype, "removeCategory", null);
__decorate([
    (0, common_1.Get)('brands'),
    (0, swagger_1.ApiOperation)({ summary: '品牌查询' }),
    __param(0, (0, common_1.Query)('keyword')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ArchiveController.prototype, "brands", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('product:brand'),
    (0, common_1.Post)('brands'),
    (0, swagger_1.ApiOperation)({ summary: '新增品牌（编码自动生成）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ArchiveController.prototype, "addBrand", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('product:brand'),
    (0, common_1.Put)('brands/:id'),
    (0, swagger_1.ApiOperation)({ summary: '修改品牌' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], ArchiveController.prototype, "editBrand", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('product:brand'),
    (0, common_1.Delete)('brands/:id'),
    (0, swagger_1.ApiOperation)({ summary: '删除品牌' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ArchiveController.prototype, "removeBrand", null);
__decorate([
    (0, common_1.Get)('product-units'),
    (0, swagger_1.ApiOperation)({ summary: '单位查询' }),
    __param(0, (0, common_1.Query)('keyword')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ArchiveController.prototype, "units", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('product:unit'),
    (0, common_1.Post)('product-units'),
    (0, swagger_1.ApiOperation)({ summary: '新增单位' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ArchiveController.prototype, "addUnit", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('product:unit'),
    (0, common_1.Put)('product-units/:id'),
    (0, swagger_1.ApiOperation)({ summary: '修改单位' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], ArchiveController.prototype, "editUnit", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('product:unit'),
    (0, common_1.Delete)('product-units/:id'),
    (0, swagger_1.ApiOperation)({ summary: '删除单位' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ArchiveController.prototype, "removeUnit", null);
exports.ArchiveController = ArchiveController = __decorate([
    (0, swagger_1.ApiTags)('商品档案 · 基础资料'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, require_perm_decorator_1.RequirePerm)('product:category', 'product:brand', 'product:unit'),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [archive_service_1.ArchiveService])
], ArchiveController);
//# sourceMappingURL=archive.controller.js.map