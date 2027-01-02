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
exports.ShiftController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const shift_service_1 = require("./shift.service");
let ShiftController = class ShiftController {
    service;
    constructor(service) {
        this.service = service;
    }
    list(q) { return this.service.list(q); }
    byCashier(q) { return this.service.byCashier(q); }
    cashiers() { return this.service.cashiers(); }
    current() { return this.service.current(); }
    open(body) { return this.service.open(body); }
    close(id, body) {
        return this.service.close(Number(id), body);
    }
};
exports.ShiftController = ShiftController;
__decorate([
    (0, common_1.Get)('list'),
    (0, require_perm_decorator_1.RequirePerm)('shift:list'),
    (0, swagger_1.ApiOperation)({ summary: '交班记录（收银台关班写入，后台只读汇总）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ShiftController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('by-cashier'),
    (0, require_perm_decorator_1.RequirePerm)('shift:list'),
    (0, swagger_1.ApiOperation)({ summary: '按收银员汇总当日收款（含未归班次数）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ShiftController.prototype, "byCashier", null);
__decorate([
    (0, common_1.Get)('cashiers'),
    (0, require_perm_decorator_1.RequirePerm)('shift:list'),
    (0, swagger_1.ApiOperation)({ summary: '收银员下拉' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], ShiftController.prototype, "cashiers", null);
__decorate([
    (0, common_1.Get)('current'),
    (0, swagger_1.ApiOperation)({ summary: '当前收银员未关的班次' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], ShiftController.prototype, "current", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('pos:shift'),
    (0, common_1.Post)('open'),
    (0, swagger_1.ApiOperation)({ summary: '开班（收银台调，重复调用复用同一班次）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ShiftController.prototype, "open", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('pos:shift'),
    (0, common_1.Post)(':id/close'),
    (0, swagger_1.ApiOperation)({ summary: '关班结算（收银台调，当班销售单自动归班）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], ShiftController.prototype, "close", null);
exports.ShiftController = ShiftController = __decorate([
    (0, swagger_1.ApiTags)('交班管理'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('shift'),
    __metadata("design:paramtypes", [shift_service_1.ShiftService])
], ShiftController);
//# sourceMappingURL=shift.controller.js.map