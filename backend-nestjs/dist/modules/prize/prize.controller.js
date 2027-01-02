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
exports.PrizeController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const prize_service_1 = require("./prize.service");
let PrizeController = class PrizeController {
    service;
    constructor(service) {
        this.service = service;
    }
    records(q) { return this.service.records(q); }
    summary(q) { return this.service.summary(q); }
    deductions(q) { return this.service.deductions(q); }
    settle(id, body) {
        return this.service.settleDeduction(Number(id), Number(body?.status), String(body?.note ?? ''));
    }
};
exports.PrizeController = PrizeController;
__decorate([
    (0, common_1.Get)('records'),
    (0, require_perm_decorator_1.RequirePerm)('prize:record'),
    (0, swagger_1.ApiOperation)({ summary: '兑奖台账（按门店/日期/商品/瓶盖状态筛选）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PrizeController.prototype, "records", null);
__decorate([
    (0, common_1.Get)('summary'),
    (0, require_perm_decorator_1.RequirePerm)('prize:record'),
    (0, swagger_1.ApiOperation)({ summary: '兑奖汇总：瓶数、加价收入、待交瓶盖、按商品/供应商分组' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PrizeController.prototype, "summary", null);
__decorate([
    (0, common_1.Get)('deductions'),
    (0, require_perm_decorator_1.RequirePerm)('prize:deduction'),
    (0, swagger_1.ApiOperation)({ summary: '员工扣款台账（瓶盖差额挂账）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PrizeController.prototype, "deductions", null);
__decorate([
    (0, common_1.Post)('deductions/:id/settle'),
    (0, require_perm_decorator_1.RequirePerm)('prize:deduction:edit'),
    (0, swagger_1.ApiOperation)({ summary: '扣款结案：已扣款 / 已免除' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], PrizeController.prototype, "settle", null);
exports.PrizeController = PrizeController = __decorate([
    (0, swagger_1.ApiTags)('零售管理 · 兑奖台账与员工扣款'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('prize'),
    __metadata("design:paramtypes", [prize_service_1.PrizeService])
], PrizeController);
//# sourceMappingURL=prize.controller.js.map