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
exports.ProductController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const product_service_1 = require("./product.service");
let ProductController = class ProductController {
    service;
    constructor(service) {
        this.service = service;
    }
    list(q) {
        return this.service.list({
            keyword: q.keyword, name: q.name, barcode: q.barcode, mnemonic: q.mnemonic, sku: q.sku,
            categoryId: q.categoryId ? Number(q.categoryId) : undefined,
            brandId: q.brandId ? Number(q.brandId) : undefined,
            supplierId: q.supplierId ? Number(q.supplierId) : undefined,
            status: q.status, statuses: q.statuses, businessType: q.businessType, priceType: q.priceType,
            displayFlag: q.displayFlag, pointsFlag: q.pointsFlag, freshFlag: q.freshFlag, attr: q.attr,
            dateFrom: q.dateFrom, dateTo: q.dateTo,
            storeId: q.storeId ? Number(q.storeId) : 0,
            ext: q.ext,
        }, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
    }
    scaleList() { return this.service.scaleList(); }
    syncAll(page, size) {
        return this.service.syncAll(page != null && page !== '' ? Number(page) : undefined, size != null && size !== '' ? Number(size) : undefined);
    }
    byBarcode(barcode) { return this.service.getByBarcode(barcode); }
    nextFreshBarcode() { return this.service.peekFreshBarcode(); }
    genBarcode(fresh) {
        return this.service.genBarcode(String(fresh ?? '') === '1');
    }
    detail(id) { return this.service.detail(Number(id)); }
    packages(id) { return this.service.packagesOf(Number(id)); }
    grades(id) { return this.service.gradesOf(Number(id)); }
    storePrices(id) { return this.service.storePricesOf(Number(id)); }
    storeSuppliers(id) { return this.service.storeSuppliersOf(Number(id)); }
    setStoreSupplier(id, storeId, body) {
        return this.service.setStoreSupplier(Number(id), Number(storeId), Number(body?.supplierId || 0));
    }
    saveGrades(id, body) {
        return this.service.saveGrades(Number(id), body?.grades ?? body ?? []);
    }
    add(body) { return this.service.createProduct(body); }
    edit(id, body) { return this.service.updateProduct(Number(id), body); }
    remove(id) { return this.service.deleteProduct(Number(id)); }
};
exports.ProductController = ProductController;
__decorate([
    (0, common_1.Get)(),
    (0, swagger_1.ApiOperation)({ summary: '商品档案浏览（多条件筛选 + 分页）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('scale-list'),
    (0, swagger_1.ApiOperation)({ summary: '生鲜商品清单（传秤/价签工具全量下发用）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "scaleList", null);
__decorate([
    (0, common_1.Get)('sync/all'),
    (0, swagger_1.ApiOperation)({ summary: '商品下发（默认全部；带 page/size 时分页返回）' }),
    __param(0, (0, common_1.Query)('page')),
    __param(1, (0, common_1.Query)('size')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "syncAll", null);
__decorate([
    (0, common_1.Get)('barcode/:barcode'),
    (0, swagger_1.ApiOperation)({ summary: '扫码查询商品' }),
    __param(0, (0, common_1.Param)('barcode')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "byBarcode", null);
__decorate([
    (0, common_1.Get)('next-fresh-barcode'),
    (0, swagger_1.ApiOperation)({ summary: '预览下一个生鲜商品5位条码（不占用序号，保存时才递增）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "nextFreshBarcode", null);
__decorate([
    (0, common_1.Get)('gen-barcode'),
    (0, swagger_1.ApiOperation)({ summary: '生成国际条码：fresh=1 返回生鲜5位码，否则随机 EAN-13' }),
    __param(0, (0, common_1.Query)('fresh')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "genBarcode", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, swagger_1.ApiOperation)({ summary: '商品详情（含多包装）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "detail", null);
__decorate([
    (0, common_1.Get)(':id/packages'),
    (0, swagger_1.ApiOperation)({ summary: '商品多包装列表（开单/入库弹窗按需取）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "packages", null);
__decorate([
    (0, common_1.Get)(':id/grades'),
    (0, swagger_1.ApiOperation)({ summary: '生鲜分级：等级列表' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "grades", null);
__decorate([
    (0, common_1.Get)(':id/store-prices'),
    (0, require_perm_decorator_1.RequirePerm)('product:list'),
    (0, swagger_1.ApiOperation)({ summary: '门店价格：调价单按门店生效后的价格（只读）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "storePrices", null);
__decorate([
    (0, common_1.Get)(':id/store-suppliers'),
    (0, require_perm_decorator_1.RequirePerm)('product:list'),
    (0, swagger_1.ApiOperation)({ summary: '门店供应商：各门店实际使用的供应商（总部默认 / 入库自动 / 手工指定）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "storeSuppliers", null);
__decorate([
    (0, common_1.Put)(':id/store-suppliers/:storeId'),
    (0, require_perm_decorator_1.RequirePerm)('product:edit'),
    (0, swagger_1.ApiOperation)({ summary: '门店供应商：手工指定某门店的供应商，supplierId=0 取消指定' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Param)('storeId')),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, Object]),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "setStoreSupplier", null);
__decorate([
    (0, common_1.Put)(':id/grades'),
    (0, require_perm_decorator_1.RequirePerm)('product:edit'),
    (0, swagger_1.ApiOperation)({ summary: '生鲜分级：保存等级（整体覆盖）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "saveGrades", null);
__decorate([
    (0, common_1.Post)(),
    (0, require_perm_decorator_1.RequirePerm)('product:edit'),
    (0, swagger_1.ApiOperation)({ summary: '新增商品档案' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "add", null);
__decorate([
    (0, common_1.Put)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('product:edit'),
    (0, swagger_1.ApiOperation)({ summary: '修改商品档案' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "edit", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('product:edit'),
    (0, swagger_1.ApiOperation)({ summary: '删除商品档案' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProductController.prototype, "remove", null);
exports.ProductController = ProductController = __decorate([
    (0, swagger_1.ApiTags)('商品'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('products'),
    __metadata("design:paramtypes", [product_service_1.ProductService])
], ProductController);
//# sourceMappingURL=product.controller.js.map