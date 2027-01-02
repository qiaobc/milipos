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
exports.CashierLogController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const cashier_log_service_1 = require("./cashier-log.service");
let CashierLogController = class CashierLogController {
    service;
    constructor(service) {
        this.service = service;
    }
    list(q) {
        return this.service.list(q);
    }
    summary(q) {
        return this.service.summary(q);
    }
};
exports.CashierLogController = CashierLogController;
__decorate([
    (0, common_1.Get)('cashier-logs'),
    (0, require_perm_decorator_1.RequirePerm)('system:log'),
    (0, swagger_1.ApiOperation)({ summary: '收银操作日志列表（挂单/取单/删行/改价/折扣等）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CashierLogController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('cashier-logs/summary'),
    (0, require_perm_decorator_1.RequirePerm)('system:log'),
    (0, swagger_1.ApiOperation)({ summary: '收银操作日志顶部统计' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CashierLogController.prototype, "summary", null);
exports.CashierLogController = CashierLogController = __decorate([
    (0, swagger_1.ApiTags)('收银操作日志'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [cashier_log_service_1.CashierLogService])
], CashierLogController);
//# sourceMappingURL=cashier-log.controller.js.map