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
exports.ReportController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const report_service_1 = require("./report.service");
let ReportController = class ReportController {
    service;
    constructor(service) {
        this.service = service;
    }
    salesSummary(q) { return this.service.salesSummary(q); }
    salesAnalysis(q) { return this.service.salesAnalysis(q); }
    memberAnalysis(q) { return this.service.memberAnalysis(q); }
    inventoryMonthly(q) { return this.service.inventoryMonthly(q); }
};
exports.ReportController = ReportController;
__decorate([
    (0, common_1.Get)('sales-summary'),
    (0, require_perm_decorator_1.RequirePerm)('report:sales'),
    (0, swagger_1.ApiOperation)({ summary: '销售汇总（按日 + 支付方式 + 汇总指标）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ReportController.prototype, "salesSummary", null);
__decorate([
    (0, common_1.Get)('sales-analysis'),
    (0, require_perm_decorator_1.RequirePerm)('report:analysis'),
    (0, swagger_1.ApiOperation)({ summary: '销售分析（按商品 / 分类 / 时段排行）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ReportController.prototype, "salesAnalysis", null);
__decorate([
    (0, common_1.Get)('member-analysis'),
    (0, require_perm_decorator_1.RequirePerm)('report:member'),
    (0, swagger_1.ApiOperation)({ summary: '会员分析（消费占比 + 新增 + 储值）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ReportController.prototype, "memberAnalysis", null);
__decorate([
    (0, common_1.Get)('inventory-monthly'),
    (0, require_perm_decorator_1.RequirePerm)('report:monthly'),
    (0, swagger_1.ApiOperation)({ summary: '进销存月报（期初 / 入库 / 出库 / 期末）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ReportController.prototype, "inventoryMonthly", null);
exports.ReportController = ReportController = __decorate([
    (0, swagger_1.ApiTags)('报表分析'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('report'),
    __metadata("design:paramtypes", [report_service_1.ReportService])
], ReportController);
//# sourceMappingURL=report.controller.js.map