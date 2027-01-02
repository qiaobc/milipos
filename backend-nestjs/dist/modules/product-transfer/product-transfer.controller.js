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
exports.ProductTransferController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const product_transfer_service_1 = require("./product-transfer.service");
let ProductTransferController = class ProductTransferController {
    service;
    constructor(service) {
        this.service = service;
    }
    list(q) {
        return this.service.list(q, q.page ? Number(q.page) : 1, q.size ? Math.min(Number(q.size), 200) : 20);
    }
    productOptions(q) {
        return this.service.productOptions(q, q.page ? Number(q.page) : 1, q.size ? Math.min(Number(q.size), 200) : 50);
    }
    detail(id) { return this.service.detail(Number(id)); }
    create(body) { return this.service.save(body); }
    update(id, body) {
        return this.service.save({ ...(body || {}), id: Number(id) });
    }
    remove(id) { return this.service.remove(Number(id)); }
    audit(id) { return this.service.audit(Number(id)); }
};
exports.ProductTransferController = ProductTransferController;
__decorate([
    (0, common_1.Get)(),
    (0, require_perm_decorator_1.RequirePerm)('product:transfer'),
    (0, swagger_1.ApiOperation)({ summary: '转供应商单列表（分页）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProductTransferController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('product-options'),
    (0, require_perm_decorator_1.RequirePerm)('product:transfer'),
    (0, swagger_1.ApiOperation)({ summary: '可选商品（带库存，供多选）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProductTransferController.prototype, "productOptions", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('product:transfer'),
    (0, swagger_1.ApiOperation)({ summary: '转供应商单详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProductTransferController.prototype, "detail", null);
__decorate([
    (0, common_1.Post)(),
    (0, require_perm_decorator_1.RequirePerm)('product:transfer:edit'),
    (0, swagger_1.ApiOperation)({ summary: '新增转供应商单（草稿，不动商品）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProductTransferController.prototype, "create", null);
__decorate([
    (0, common_1.Put)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('product:transfer:edit'),
    (0, swagger_1.ApiOperation)({ summary: '修改转供应商单（仅待审核）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], ProductTransferController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('product:transfer:edit'),
    (0, swagger_1.ApiOperation)({ summary: '删除转供应商单（已生效不能删）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProductTransferController.prototype, "remove", null);
__decorate([
    (0, common_1.Post)(':id/audit'),
    (0, require_perm_decorator_1.RequirePerm)('product:transfer:audit'),
    (0, swagger_1.ApiOperation)({ summary: '审核生效：把商品档案的供应商换成新供应商' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProductTransferController.prototype, "audit", null);
exports.ProductTransferController = ProductTransferController = __decorate([
    (0, swagger_1.ApiTags)('商品管理 · 商品转供应商单'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('product-supplier-transfers'),
    __metadata("design:paramtypes", [product_transfer_service_1.ProductTransferService])
], ProductTransferController);
//# sourceMappingURL=product-transfer.controller.js.map