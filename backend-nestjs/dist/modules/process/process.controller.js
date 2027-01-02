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
exports.ProcessController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const process_service_1 = require("./process.service");
let ProcessController = class ProcessController {
    service;
    constructor(service) {
        this.service = service;
    }
    orders(q) { return this.service.listOrders(q); }
    summary(q) { return this.service.summary(q); }
    orderDetail(id) { return this.service.orderDetail(Number(id)); }
    createOrder(body) { return this.service.createOrder(body); }
    updateOrder(id, body) { return this.service.updateOrder(Number(id), body); }
    auditOrder(id, body) { return this.service.auditOrder(Number(id), body); }
    voidOrder(id) { return this.service.voidOrder(Number(id)); }
    previewOrder(body) { return this.service.previewOrder(body); }
    batchOrders(body) { return this.service.batchOrders(body); }
    boms(q) { return this.service.listBoms(q); }
    bomDetail(id) { return this.service.bomDetail(Number(id)); }
    bomByProduct(productId, bomType) {
        return this.service.findBom(0, Number(productId), bomType ? Number(bomType) : undefined);
    }
    createBom(body) { return this.service.saveBom(body); }
    updateBom(id, body) { return this.service.saveBom(body, Number(id)); }
    deleteBom(id) { return this.service.deleteBom(Number(id)); }
};
exports.ProcessController = ProcessController;
__decorate([
    (0, common_1.Get)('process/orders'),
    (0, swagger_1.ApiOperation)({ summary: '加工单分页' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProcessController.prototype, "orders", null);
__decorate([
    (0, common_1.Get)('process/summary'),
    (0, swagger_1.ApiOperation)({ summary: '加工单统计（按筛选条件汇总）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProcessController.prototype, "summary", null);
__decorate([
    (0, common_1.Get)('process/orders/:id'),
    (0, swagger_1.ApiOperation)({ summary: '加工单详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProcessController.prototype, "orderDetail", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('process:edit'),
    (0, common_1.Post)('process/orders'),
    (0, swagger_1.ApiOperation)({ summary: '新建加工单' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProcessController.prototype, "createOrder", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('process:edit'),
    (0, common_1.Put)('process/orders/:id'),
    (0, swagger_1.ApiOperation)({ summary: '修改加工单（仅待审核）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], ProcessController.prototype, "updateOrder", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('process:audit'),
    (0, common_1.Post)('process/orders/:id/audit'),
    (0, swagger_1.ApiOperation)({ summary: '审核加工单（写库存并结转成本）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], ProcessController.prototype, "auditOrder", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('process:audit'),
    (0, common_1.Post)('process/orders/:id/void'),
    (0, swagger_1.ApiOperation)({ summary: '作废加工单（回滚库存）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProcessController.prototype, "voidOrder", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('process:list', 'process:edit'),
    (0, common_1.Post)('process/orders/preview'),
    (0, swagger_1.ApiOperation)({ summary: '按配方试算明细' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProcessController.prototype, "previewOrder", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('process:edit'),
    (0, common_1.Post)('process/orders/batch'),
    (0, swagger_1.ApiOperation)({ summary: '按配方批量排产（生成多张待审核单）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProcessController.prototype, "batchOrders", null);
__decorate([
    (0, common_1.Get)('process/boms'),
    (0, swagger_1.ApiOperation)({ summary: 'BOM 配方列表' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProcessController.prototype, "boms", null);
__decorate([
    (0, common_1.Get)('process/boms/:id'),
    (0, swagger_1.ApiOperation)({ summary: 'BOM 配方详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProcessController.prototype, "bomDetail", null);
__decorate([
    (0, common_1.Get)('process/boms/by-product/:productId'),
    (0, swagger_1.ApiOperation)({ summary: '按成品取启用配方' }),
    __param(0, (0, common_1.Param)('productId')),
    __param(1, (0, common_1.Query)('bomType')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], ProcessController.prototype, "bomByProduct", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('process:bom'),
    (0, common_1.Post)('process/boms'),
    (0, swagger_1.ApiOperation)({ summary: '新建 BOM 配方' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProcessController.prototype, "createBom", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('process:bom'),
    (0, common_1.Put)('process/boms/:id'),
    (0, swagger_1.ApiOperation)({ summary: '修改 BOM 配方（版本号 +1）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], ProcessController.prototype, "updateBom", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('process:bom'),
    (0, common_1.Delete)('process/boms/:id'),
    (0, swagger_1.ApiOperation)({ summary: '删除/停用 BOM 配方' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ProcessController.prototype, "deleteBom", null);
exports.ProcessController = ProcessController = __decorate([
    (0, swagger_1.ApiTags)('商品管理 · 生产加工'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, require_perm_decorator_1.RequirePerm)('process:list'),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [process_service_1.ProcessService])
], ProcessController);
//# sourceMappingURL=process.controller.js.map