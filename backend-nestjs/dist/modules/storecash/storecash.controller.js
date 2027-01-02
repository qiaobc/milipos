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
exports.StoreCashController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const storecash_service_1 = require("./storecash.service");
let StoreCashController = class StoreCashController {
    service;
    constructor(service) {
        this.service = service;
    }
    deposits(q) { return this.service.listDeposits(q ?? {}); }
    deposit(id) { return this.service.depositDetail(Number(id)); }
    saveDeposit(body) { return this.service.saveDeposit(body ?? {}); }
    auditDeposit(id) { return this.service.auditDeposit(Number(id)); }
    cancelDeposit(id) { return this.service.cancelDeposit(Number(id)); }
    voidDeposit(id) { return this.service.voidDeposit(Number(id)); }
    bills(q) { return this.service.listBills(q ?? {}); }
    bill(id) { return this.service.billDetail(Number(id)); }
    saveBill(body) { return this.service.saveBill(body ?? {}); }
    auditBill(id) { return this.service.auditBill(Number(id)); }
    cancelBill(id) { return this.service.cancelBill(Number(id)); }
    voidBill(id) { return this.service.voidBill(Number(id)); }
    reconcile(q) { return this.service.reconcile(q ?? {}); }
};
exports.StoreCashController = StoreCashController;
__decorate([
    (0, common_1.Get)('storecash/deposits'),
    (0, swagger_1.ApiOperation)({ summary: '存款单列表' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], StoreCashController.prototype, "deposits", null);
__decorate([
    (0, common_1.Get)('storecash/deposits/:id'),
    (0, swagger_1.ApiOperation)({ summary: '存款单详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], StoreCashController.prototype, "deposit", null);
__decorate([
    (0, common_1.Post)('storecash/deposits'),
    (0, swagger_1.ApiOperation)({ summary: '新建/修改存款单（confirm=1 直接审核过账）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], StoreCashController.prototype, "saveDeposit", null);
__decorate([
    (0, common_1.Post)('storecash/deposits/:id/audit'),
    (0, require_perm_decorator_1.RequirePerm)('finance:cash:audit'),
    (0, swagger_1.ApiOperation)({ summary: '审核存款单（现金出、银行进）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], StoreCashController.prototype, "auditDeposit", null);
__decorate([
    (0, common_1.Post)('storecash/deposits/:id/cancel'),
    (0, require_perm_decorator_1.RequirePerm)('finance:cash:audit'),
    (0, swagger_1.ApiOperation)({ summary: '反审核存款单（红冲账务流水）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], StoreCashController.prototype, "cancelDeposit", null);
__decorate([
    (0, common_1.Post)('storecash/deposits/:id/void'),
    (0, require_perm_decorator_1.RequirePerm)('finance:cash:void'),
    (0, swagger_1.ApiOperation)({ summary: '作废存款单（仅待审核）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], StoreCashController.prototype, "voidDeposit", null);
__decorate([
    (0, common_1.Get)('storecash/bills'),
    (0, swagger_1.ApiOperation)({ summary: '收支单列表（billType 1 收入 2 支出）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], StoreCashController.prototype, "bills", null);
__decorate([
    (0, common_1.Get)('storecash/bills/:id'),
    (0, swagger_1.ApiOperation)({ summary: '收支单详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], StoreCashController.prototype, "bill", null);
__decorate([
    (0, common_1.Post)('storecash/bills'),
    (0, swagger_1.ApiOperation)({ summary: '新建/修改收支单（confirm=1 直接审核过账）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], StoreCashController.prototype, "saveBill", null);
__decorate([
    (0, common_1.Post)('storecash/bills/:id/audit'),
    (0, require_perm_decorator_1.RequirePerm)('finance:cash:audit'),
    (0, swagger_1.ApiOperation)({ summary: '审核收支单' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], StoreCashController.prototype, "auditBill", null);
__decorate([
    (0, common_1.Post)('storecash/bills/:id/cancel'),
    (0, require_perm_decorator_1.RequirePerm)('finance:cash:audit'),
    (0, swagger_1.ApiOperation)({ summary: '反审核收支单（红冲账务流水）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], StoreCashController.prototype, "cancelBill", null);
__decorate([
    (0, common_1.Post)('storecash/bills/:id/void'),
    (0, require_perm_decorator_1.RequirePerm)('finance:cash:void'),
    (0, swagger_1.ApiOperation)({ summary: '作废收支单（仅待审核）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], StoreCashController.prototype, "voidBill", null);
__decorate([
    (0, common_1.Get)('storecash/reconcile'),
    (0, swagger_1.ApiOperation)({ summary: '总收对账（按日：应存现金 vs 已存现金）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], StoreCashController.prototype, "reconcile", null);
exports.StoreCashController = StoreCashController = __decorate([
    (0, swagger_1.ApiTags)('财务中心 · 门店现金（存款单 / 收支单 / 总收对账）'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, require_perm_decorator_1.RequirePerm)('finance:ledger'),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [storecash_service_1.StoreCashService])
], StoreCashController);
//# sourceMappingURL=storecash.controller.js.map