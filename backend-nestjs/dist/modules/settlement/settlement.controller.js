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
exports.SettlementController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const settlement_service_1 = require("./settlement.service");
let SettlementController = class SettlementController {
    service;
    constructor(service) {
        this.service = service;
    }
    ledger(partyType, partyId, keyword, startDate, endDate, page, size, allStores) {
        return this.service.listLedger({
            partyType: partyType ? Number(partyType) : undefined,
            partyId: partyId ? Number(partyId) : undefined,
            keyword, startDate, endDate,
            page: page ? Number(page) : 1, size: size ? Number(size) : 20,
            allStores: allStores === 'true' || allStores === '1',
        });
    }
    balances(partyType, allStores) {
        return this.service.listBalances(partyType ? Number(partyType) : undefined, allStores === 'true' || allStores === '1');
    }
    statements(partyType, status, keyword, page, size, allStores) {
        return this.service.listStatements({
            partyType: partyType ? Number(partyType) : undefined,
            status: status ? Number(status) : undefined,
            keyword, page: page ? Number(page) : 1, size: size ? Number(size) : 20,
            allStores: allStores === 'true' || allStores === '1',
        });
    }
    statementDetail(id) { return this.service.statementDetail(Number(id)); }
    createStatement(body) { return this.service.createStatement(body ?? {}); }
    settleStatement(id, body) {
        return this.service.settleStatement(Number(id), body ?? {});
    }
};
exports.SettlementController = SettlementController;
__decorate([
    (0, common_1.Get)('settle/ledger'),
    (0, swagger_1.ApiOperation)({ summary: '往来账明细' }),
    __param(0, (0, common_1.Query)('partyType')),
    __param(1, (0, common_1.Query)('partyId')),
    __param(2, (0, common_1.Query)('keyword')),
    __param(3, (0, common_1.Query)('startDate')),
    __param(4, (0, common_1.Query)('endDate')),
    __param(5, (0, common_1.Query)('page')),
    __param(6, (0, common_1.Query)('size')),
    __param(7, (0, common_1.Query)('allStores')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String, String, String, String, String, String]),
    __metadata("design:returntype", void 0)
], SettlementController.prototype, "ledger", null);
__decorate([
    (0, common_1.Get)('settle/balances'),
    (0, swagger_1.ApiOperation)({ summary: '往来单位余额汇总' }),
    __param(0, (0, common_1.Query)('partyType')),
    __param(1, (0, common_1.Query)('allStores')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], SettlementController.prototype, "balances", null);
__decorate([
    (0, common_1.Get)('settle/statements'),
    (0, swagger_1.ApiOperation)({ summary: '结算单列表（partyType 1供应商 2门店）' }),
    __param(0, (0, common_1.Query)('partyType')),
    __param(1, (0, common_1.Query)('status')),
    __param(2, (0, common_1.Query)('keyword')),
    __param(3, (0, common_1.Query)('page')),
    __param(4, (0, common_1.Query)('size')),
    __param(5, (0, common_1.Query)('allStores')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String, String, String, String]),
    __metadata("design:returntype", void 0)
], SettlementController.prototype, "statements", null);
__decorate([
    (0, common_1.Get)('settle/statements/:id'),
    (0, swagger_1.ApiOperation)({ summary: '结算单详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SettlementController.prototype, "statementDetail", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('settlement:supplier', 'settlement:store'),
    (0, common_1.Post)('settle/statements'),
    (0, swagger_1.ApiOperation)({ summary: '生成结算单（confirm=false 仅预览）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SettlementController.prototype, "createStatement", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('settlement:supplier', 'settlement:store'),
    (0, common_1.Post)('settle/statements/:id/settle'),
    (0, swagger_1.ApiOperation)({ summary: '确认结算（写付款流水，余额归零）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], SettlementController.prototype, "settleStatement", null);
exports.SettlementController = SettlementController = __decorate([
    (0, swagger_1.ApiTags)('结算管理 · 往来账与结算单'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, require_perm_decorator_1.RequirePerm)('settlement:ledger', 'settlement:supplier', 'settlement:store'),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [settlement_service_1.SettlementService])
], SettlementController);
//# sourceMappingURL=settlement.controller.js.map