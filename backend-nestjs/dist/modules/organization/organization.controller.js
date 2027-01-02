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
exports.OrganizationController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const organization_service_1 = require("./organization.service");
let OrganizationController = class OrganizationController {
    service;
    constructor(service) {
        this.service = service;
    }
    storeOptionsMeta() {
        return {
            types: this.service.storeTypes(),
            properties: this.service.storeProperties(),
            categories: this.service.storeCategories(),
        };
    }
    storeOptions() { return this.service.storeOptions(); }
    stores(q) { return this.service.listStores(q); }
    addStore(body) { return this.service.createStore(body); }
    editStore(id, body) { return this.service.updateStore(Number(id), body); }
    patchStoreStatus(id, body) {
        return this.service.setStoreStatus(Number(id), Number(body?.status));
    }
    removeStore(id) { return this.service.deleteStore(Number(id)); }
    warehouseCategories() { return this.service.warehouseCategories(); }
    warehouses(q) { return this.service.listWarehouses(q); }
    addWarehouse(body) { return this.service.createWarehouse(body); }
    editWarehouse(id, body) { return this.service.updateWarehouse(Number(id), body); }
    removeWarehouse(id) { return this.service.deleteWarehouse(Number(id)); }
    paymentMethods(q) { return this.service.listPaymentMethods(q); }
    addPaymentMethod(body) { return this.service.createPaymentMethod(body); }
    editPaymentMethod(id, body) {
        return this.service.updatePaymentMethod(Number(id), body);
    }
    removePaymentMethod(id) { return this.service.deletePaymentMethod(Number(id)); }
    paymentMethodStores(id) { return this.service.paymentStores(Number(id)); }
    savePaymentMethodStores(id, body) {
        return this.service.savePaymentStores(Number(id), body);
    }
    paymentMethodsForStore(storeId) {
        return this.service.paymentMethodsForStore(Number(storeId));
    }
    channelEnvPresets() { return this.service.channelEnvPresets(); }
    channelConfig(code, storeId) {
        return this.service.channelConfig(code, Number(storeId) || 0);
    }
    posLoginSummary() { return this.service.posLoginSummary(); }
    posLoginStats(q) { return this.service.posLoginStats(q); }
    posLoginLogs(q) { return this.service.posLoginLogs(q); }
};
exports.OrganizationController = OrganizationController;
__decorate([
    (0, common_1.Get)('store-types'),
    (0, require_perm_decorator_1.RequirePerm)('pos:cashier', 'store:list'),
    (0, swagger_1.ApiOperation)({ summary: '门店类型、机构属性、机构类别选项' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "storeOptionsMeta", null);
__decorate([
    (0, common_1.Get)('stores/options'),
    (0, require_perm_decorator_1.RequirePerm)('pos:cashier', 'store:list'),
    (0, swagger_1.ApiOperation)({ summary: '门店下拉选项' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "storeOptions", null);
__decorate([
    (0, common_1.Get)('stores'),
    (0, swagger_1.ApiOperation)({ summary: '门店档案分页查询' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "stores", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('store:list'),
    (0, common_1.Post)('stores'),
    (0, swagger_1.ApiOperation)({ summary: '新增门店' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "addStore", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('store:list'),
    (0, common_1.Put)('stores/:id'),
    (0, swagger_1.ApiOperation)({ summary: '修改门店' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "editStore", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('store:list'),
    (0, common_1.Patch)('stores/:id/status'),
    (0, swagger_1.ApiOperation)({ summary: '门店启用/停用' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "patchStoreStatus", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('store:list'),
    (0, common_1.Delete)('stores/:id'),
    (0, swagger_1.ApiOperation)({ summary: '删除门店' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "removeStore", null);
__decorate([
    (0, common_1.Get)('warehouse-categories'),
    (0, swagger_1.ApiOperation)({ summary: '仓库类型选项' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "warehouseCategories", null);
__decorate([
    (0, common_1.Get)('warehouses'),
    (0, swagger_1.ApiOperation)({ summary: '仓库信息分页查询' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "warehouses", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('warehouse:list'),
    (0, common_1.Post)('warehouses'),
    (0, swagger_1.ApiOperation)({ summary: '新增仓库' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "addWarehouse", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('warehouse:list'),
    (0, common_1.Put)('warehouses/:id'),
    (0, swagger_1.ApiOperation)({ summary: '修改仓库' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "editWarehouse", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('warehouse:list'),
    (0, common_1.Delete)('warehouses/:id'),
    (0, swagger_1.ApiOperation)({ summary: '删除仓库' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "removeWarehouse", null);
__decorate([
    (0, common_1.Get)('payment-methods'),
    (0, swagger_1.ApiOperation)({ summary: '付款方式分页查询' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "paymentMethods", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('payment:method'),
    (0, common_1.Post)('payment-methods'),
    (0, swagger_1.ApiOperation)({ summary: '新增付款方式' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "addPaymentMethod", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('payment:method'),
    (0, common_1.Put)('payment-methods/:id'),
    (0, swagger_1.ApiOperation)({ summary: '修改付款方式（系统默认仅允许配置开关）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "editPaymentMethod", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('payment:method'),
    (0, common_1.Delete)('payment-methods/:id'),
    (0, swagger_1.ApiOperation)({ summary: '删除付款方式（系统默认禁止）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "removePaymentMethod", null);
__decorate([
    (0, common_1.Get)('payment-methods/:id/stores'),
    (0, swagger_1.ApiOperation)({ summary: '付款方式的门店分配明细' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "paymentMethodStores", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('payment:method'),
    (0, common_1.Put)('payment-methods/:id/stores'),
    (0, swagger_1.ApiOperation)({ summary: '保存付款方式门店分配（可用性/门店别名/门店通道参数）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "savePaymentMethodStores", null);
__decorate([
    (0, common_1.Get)('payment-methods/for-store/:storeId'),
    (0, require_perm_decorator_1.RequirePerm)('pos:cashier'),
    (0, swagger_1.ApiOperation)({ summary: '某门店可用的付款方式（收银台口径，含门店别名）' }),
    __param(0, (0, common_1.Param)('storeId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "paymentMethodsForStore", null);
__decorate([
    (0, common_1.Get)('payment-methods/channel-env-presets'),
    (0, swagger_1.ApiOperation)({ summary: '支付通道测试/正式环境预设域名' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "channelEnvPresets", null);
__decorate([
    (0, common_1.Get)('payment-methods/channel-config/:code'),
    (0, require_perm_decorator_1.RequirePerm)('pos:cashier', 'payment:method'),
    (0, swagger_1.ApiOperation)({ summary: '读取支付通道配置（巨彩付/聪明付款）；带 storeId 读该门店生效配置' }),
    __param(0, (0, common_1.Param)('code')),
    __param(1, (0, common_1.Query)('storeId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "channelConfig", null);
__decorate([
    (0, common_1.Get)('pos-login/summary'),
    (0, swagger_1.ApiOperation)({ summary: '收银台登录概览统计' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "posLoginSummary", null);
__decorate([
    (0, common_1.Get)('pos-login/stores'),
    (0, swagger_1.ApiOperation)({ summary: '各门店收银台登录统计（分页）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "posLoginStats", null);
__decorate([
    (0, common_1.Get)('pos-login/logs'),
    (0, swagger_1.ApiOperation)({ summary: '收银台登录明细（分页）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OrganizationController.prototype, "posLoginLogs", null);
exports.OrganizationController = OrganizationController = __decorate([
    (0, swagger_1.ApiTags)('档案管理'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, require_perm_decorator_1.RequirePerm)('store:list', 'warehouse:list', 'payment:method', 'system:config'),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [organization_service_1.OrganizationService])
], OrganizationController);
//# sourceMappingURL=organization.controller.js.map