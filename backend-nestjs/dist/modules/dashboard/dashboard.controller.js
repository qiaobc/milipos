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
exports.DashboardController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const dashboard_service_1 = require("./dashboard.service");
let DashboardController = class DashboardController {
    service;
    constructor(service) {
        this.service = service;
    }
    overview(range, start, end) {
        const r = (['today', 'yesterday', 'week', 'month', 'custom'].includes(String(range)) ? range : 'today');
        return this.service.overview(r, start, end);
    }
    alerts() {
        return this.service.alerts();
    }
    pending() {
        return this.service.pending();
    }
    top(dim, days) {
        const d = ['product', 'category', 'store', 'channel'].includes(String(dim)) ? String(dim) : 'product';
        return this.service.top(d, days ? Number(days) : 7);
    }
    summary() { return this.service.summary(); }
    trend() { return this.service.trend7d(); }
    trendHours(range) {
        return this.service.trendHours(String(range) === 'yesterday' ? 'yesterday' : 'today');
    }
    paymentMix() { return this.service.paymentMix(); }
    reminders(days) { return this.service.reminders(days ? Number(days) : 30); }
};
exports.DashboardController = DashboardController;
__decorate([
    (0, common_1.Get)('overview'),
    (0, swagger_1.ApiOperation)({ summary: '首页经营概览（今日/昨日/本周/本月/自定义 + 环比）' }),
    __param(0, (0, common_1.Query)('range')),
    __param(1, (0, common_1.Query)('start')),
    __param(2, (0, common_1.Query)('end')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String]),
    __metadata("design:returntype", void 0)
], DashboardController.prototype, "overview", null);
__decorate([
    (0, common_1.Get)('alerts'),
    (0, swagger_1.ApiOperation)({ summary: '首页消息提醒：库存/效期/商品状态/促销/生日/退款' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], DashboardController.prototype, "alerts", null);
__decorate([
    (0, common_1.Get)('pending'),
    (0, swagger_1.ApiOperation)({ summary: '首页待审核单据' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], DashboardController.prototype, "pending", null);
__decorate([
    (0, common_1.Get)('top'),
    (0, swagger_1.ApiOperation)({ summary: '销售额 TOP10（类别/商品/门店/付款方式）' }),
    __param(0, (0, common_1.Query)('dim')),
    __param(1, (0, common_1.Query)('days')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], DashboardController.prototype, "top", null);
__decorate([
    (0, common_1.Get)('summary'),
    (0, swagger_1.ApiOperation)({ summary: '今日经营概览' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], DashboardController.prototype, "summary", null);
__decorate([
    (0, common_1.Get)('trend'),
    (0, swagger_1.ApiOperation)({ summary: '近7日营业额趋势' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], DashboardController.prototype, "trend", null);
__decorate([
    (0, common_1.Get)('trend-hours'),
    (0, swagger_1.ApiOperation)({ summary: '分时营业额（今日/昨日，手机端趋势分析）' }),
    __param(0, (0, common_1.Query)('range')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], DashboardController.prototype, "trendHours", null);
__decorate([
    (0, common_1.Get)('payment-mix'),
    (0, swagger_1.ApiOperation)({ summary: '支付方式占比' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], DashboardController.prototype, "paymentMix", null);
__decorate([
    (0, common_1.Get)('reminders'),
    (0, swagger_1.ApiOperation)({ summary: '首页提醒：临期商品 / 会员生日（默认未来30天）' }),
    __param(0, (0, common_1.Query)('days')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], DashboardController.prototype, "reminders", null);
exports.DashboardController = DashboardController = __decorate([
    (0, swagger_1.ApiTags)('仪表盘'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('dashboard'),
    __metadata("design:paramtypes", [dashboard_service_1.DashboardService])
], DashboardController);
//# sourceMappingURL=dashboard.controller.js.map