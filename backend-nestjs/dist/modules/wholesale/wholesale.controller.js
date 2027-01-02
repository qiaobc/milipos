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
exports.WholesaleController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const wholesale_service_1 = require("./wholesale.service");
let WholesaleController = class WholesaleController {
    service;
    constructor(service) {
        this.service = service;
    }
    levels() { return this.service.levels(); }
    saveLevel(body) { return this.service.saveLevel(body); }
    delLevel(id) { return this.service.deleteLevel(Number(id)); }
    customers(q) { return this.service.customersPaged(q); }
    saveCustomer(body) { return this.service.saveCustomer(body); }
    updateCustomer(id, body) {
        return this.service.saveCustomer({ ...body, id: Number(id) });
    }
    delCustomer(id) { return this.service.deleteCustomer(Number(id)); }
    products(q) { return this.service.productsFor(q); }
    orders(q) { return this.service.ordersPaged(q); }
    orderDetail(id) { return this.service.orderDetail(Number(id)); }
    createOrder(body) { return this.service.createOrder(body); }
    ship(id) { return this.service.shipOrder(Number(id)); }
    cancel(id) { return this.service.cancelOrder(Number(id)); }
    custPrices(id, q) { return this.service.customerPrices(Number(id), q); }
    saveCustPrice(body) { return this.service.saveCustomerPrice(body); }
    delCustPrice(id, pid) {
        return this.service.deleteCustomerPrice(Number(id), Number(pid));
    }
    creditOverview(q) { return this.service.creditOverview(q); }
    creditLedger(q) { return this.service.creditLedger(q); }
    createRepay(body) { return this.service.createRepay(body); }
    repays(q) { return this.service.repays(q); }
    returns(q) { return this.service.returnsPaged(q); }
    returnDetail(id) { return this.service.returnDetail(Number(id)); }
    returnable(id) { return this.service.returnable(Number(id)); }
    createReturn(body) { return this.service.createReturn(body); }
    confirmReturn(id) { return this.service.confirmReturn(Number(id)); }
    cancelReturn(id) { return this.service.cancelReturn(Number(id)); }
};
exports.WholesaleController = WholesaleController;
__decorate([
    (0, common_1.Get)('levels'),
    (0, swagger_1.ApiOperation)({ summary: '批发客户等级（含折扣率）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "levels", null);
__decorate([
    (0, common_1.Post)('levels'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:customer'),
    (0, swagger_1.ApiOperation)({ summary: '新增 / 修改客户等级' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "saveLevel", null);
__decorate([
    (0, common_1.Delete)('levels/:id'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:customer'),
    (0, swagger_1.ApiOperation)({ summary: '删除客户等级（有客户在用时拒绝）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "delLevel", null);
__decorate([
    (0, common_1.Get)('customers'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:customer'),
    (0, swagger_1.ApiOperation)({ summary: '批发客户分页查询' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "customers", null);
__decorate([
    (0, common_1.Post)('customers'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:customer'),
    (0, swagger_1.ApiOperation)({ summary: '新增批发客户' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "saveCustomer", null);
__decorate([
    (0, common_1.Put)('customers/:id'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:customer'),
    (0, swagger_1.ApiOperation)({ summary: '修改批发客户' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "updateCustomer", null);
__decorate([
    (0, common_1.Delete)('customers/:id'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:customer'),
    (0, swagger_1.ApiOperation)({ summary: '删除批发客户（有单据时拒绝）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "delCustomer", null);
__decorate([
    (0, common_1.Get)('products'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:order'),
    (0, swagger_1.ApiOperation)({ summary: '开单选货：按客户等级给出批发价' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "products", null);
__decorate([
    (0, common_1.Get)('orders'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:order'),
    (0, swagger_1.ApiOperation)({ summary: '批发单分页查询' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "orders", null);
__decorate([
    (0, common_1.Get)('orders/:id'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:order'),
    (0, swagger_1.ApiOperation)({ summary: '批发单详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "orderDetail", null);
__decorate([
    (0, common_1.Post)('orders'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:order'),
    (0, swagger_1.ApiOperation)({ summary: '开批发单（待出库，不动库存）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "createOrder", null);
__decorate([
    (0, common_1.Post)('orders/:id/ship'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:ship'),
    (0, swagger_1.ApiOperation)({ summary: '发货出库：扣库存 + 写销售出库流水' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "ship", null);
__decorate([
    (0, common_1.Post)('orders/:id/cancel'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:order'),
    (0, swagger_1.ApiOperation)({ summary: '作废待出库的批发单' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "cancel", null);
__decorate([
    (0, common_1.Get)('customers/:id/prices'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:customer'),
    (0, swagger_1.ApiOperation)({ summary: '某客户的专属价列表（含等级价对照）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "custPrices", null);
__decorate([
    (0, common_1.Post)('customers/prices'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:customer'),
    (0, swagger_1.ApiOperation)({ summary: '手工维护一条客户专属价' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "saveCustPrice", null);
__decorate([
    (0, common_1.Delete)('customers/:id/prices/:productId'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:customer'),
    (0, swagger_1.ApiOperation)({ summary: '删除客户专属价（回落到等级价）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Param)('productId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "delCustPrice", null);
__decorate([
    (0, common_1.Get)('credit/overview'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:order'),
    (0, swagger_1.ApiOperation)({ summary: '赊账总览：按客户列额度/应收/可用' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "creditOverview", null);
__decorate([
    (0, common_1.Get)('credit/ledger'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:order'),
    (0, swagger_1.ApiOperation)({ summary: '客户应收台账（对账单）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "creditLedger", null);
__decorate([
    (0, common_1.Post)('credit/repay'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:order'),
    (0, swagger_1.ApiOperation)({ summary: '登记客户还款（冲减应收）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "createRepay", null);
__decorate([
    (0, common_1.Get)('credit/repays'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:order'),
    (0, swagger_1.ApiOperation)({ summary: '还款记录列表' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "repays", null);
__decorate([
    (0, common_1.Get)('returns'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:return'),
    (0, swagger_1.ApiOperation)({ summary: '批发退货单分页查询' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "returns", null);
__decorate([
    (0, common_1.Get)('returns/:id'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:return'),
    (0, swagger_1.ApiOperation)({ summary: '批发退货单详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "returnDetail", null);
__decorate([
    (0, common_1.Get)('orders/:id/returnable'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:return'),
    (0, swagger_1.ApiOperation)({ summary: '引用原单可退明细' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "returnable", null);
__decorate([
    (0, common_1.Post)('returns'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:return'),
    (0, swagger_1.ApiOperation)({ summary: '新建退货单（引用原批发单号）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "createReturn", null);
__decorate([
    (0, common_1.Post)('returns/:id/confirm'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:return'),
    (0, swagger_1.ApiOperation)({ summary: '确认退货：回补库存' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "confirmReturn", null);
__decorate([
    (0, common_1.Post)('returns/:id/cancel'),
    (0, require_perm_decorator_1.RequirePerm)('wholesale:return'),
    (0, swagger_1.ApiOperation)({ summary: '作废待确认的退货单' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], WholesaleController.prototype, "cancelReturn", null);
exports.WholesaleController = WholesaleController = __decorate([
    (0, swagger_1.ApiTags)('批发管理'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('wholesale'),
    __metadata("design:paramtypes", [wholesale_service_1.WholesaleService])
], WholesaleController);
//# sourceMappingURL=wholesale.controller.js.map