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
exports.FinController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const fin_service_1 = require("./fin.service");
let FinController = class FinController {
    service;
    constructor(service) {
        this.service = service;
    }
    list(q) {
        return this.service.list(q || {});
    }
    summary(q) {
        return this.service.summary(q || {});
    }
    periods(q) {
        return this.service.periods(q || {});
    }
    reconcile(q) {
        return this.service.reconcile(q || {});
    }
    pending(q) {
        return this.service.pendingList(q || {});
    }
    retryPending(body) {
        const b = body || {};
        const ids = Array.isArray(b.ids) ? b.ids.map((x) => Number(x)) : [];
        return this.service.pendingRetry(ids);
    }
    discardPending(body) {
        const b = body || {};
        return this.service.pendingDiscard(Number(b.id || 0), String(b.reason || ''));
    }
    rebuild(body) {
        return this.service.rebuild(body || {});
    }
    reverse(body) {
        const b = body || {};
        return this.service.reverse(String(b.bizType || ''), String(b.bizNo || ''), String(b.reason || '手工冲销'));
    }
    close(body) {
        const b = body || {};
        return this.service.closePeriod(String(b.period || ''), !!b.force, String(b.note || ''));
    }
    reopen(body) {
        const b = body || {};
        return this.service.reopenPeriod(String(b.period || ''), String(b.note || ''));
    }
};
exports.FinController = FinController;
__decorate([
    (0, common_1.Get)('fin/ledger'),
    (0, require_perm_decorator_1.RequirePerm)('finance:ledger'),
    (0, swagger_1.ApiOperation)({ summary: '账务台账（按期间/账户/来源类型筛选，含流入流出合计）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FinController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('fin/summary'),
    (0, require_perm_decorator_1.RequirePerm)('finance:ledger'),
    (0, swagger_1.ApiOperation)({ summary: '按账户与业务类型汇总' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FinController.prototype, "summary", null);
__decorate([
    (0, common_1.Get)('fin/periods'),
    (0, require_perm_decorator_1.RequirePerm)('finance:ledger'),
    (0, swagger_1.ApiOperation)({ summary: '会计期间列表（打开 / 已月结）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FinController.prototype, "periods", null);
__decorate([
    (0, common_1.Get)('fin/reconcile'),
    (0, require_perm_decorator_1.RequirePerm)('finance:ledger'),
    (0, swagger_1.ApiOperation)({ summary: '对账：源表 vs 台账，逐账户比差额并给差异单号' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FinController.prototype, "reconcile", null);
__decorate([
    (0, common_1.Get)('fin/pending'),
    (0, require_perm_decorator_1.RequirePerm)('finance:ledger'),
    (0, swagger_1.ApiOperation)({ summary: '待补记列表（记账异常 / 被月结挡住的分录留底）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FinController.prototype, "pending", null);
__decorate([
    (0, common_1.Post)('fin/pending/retry'),
    (0, require_perm_decorator_1.RequirePerm)('finance:ledger:post'),
    (0, swagger_1.ApiOperation)({ summary: '补记：把待补记录重新记进账务台账（不传 ids 则补全部待补）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FinController.prototype, "retryPending", null);
__decorate([
    (0, common_1.Post)('fin/pending/discard'),
    (0, require_perm_decorator_1.RequirePerm)('finance:ledger:post'),
    (0, swagger_1.ApiOperation)({ summary: '忽略一笔待补记录（必须写原因）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FinController.prototype, "discardPending", null);
__decorate([
    (0, common_1.Post)('fin/rebuild'),
    (0, require_perm_decorator_1.RequirePerm)('finance:ledger:post'),
    (0, swagger_1.ApiOperation)({ summary: '历史回填：把销售收款/退款/会员充值补成账务流水（幂等）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FinController.prototype, "rebuild", null);
__decorate([
    (0, common_1.Post)('fin/reverse'),
    (0, require_perm_decorator_1.RequirePerm)('finance:ledger:reverse'),
    (0, swagger_1.ApiOperation)({ summary: '冲销一张单的流水（红字，不删原账）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FinController.prototype, "reverse", null);
__decorate([
    (0, common_1.Post)('fin/period/close'),
    (0, require_perm_decorator_1.RequirePerm)('finance:period:close'),
    (0, swagger_1.ApiOperation)({ summary: '期间月结（对账不平默认拒绝，强结要填原因）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FinController.prototype, "close", null);
__decorate([
    (0, common_1.Post)('fin/period/reopen'),
    (0, require_perm_decorator_1.RequirePerm)('finance:period:close'),
    (0, swagger_1.ApiOperation)({ summary: '反月结（只能反最近一个已结期间，必须填原因）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FinController.prototype, "reopen", null);
exports.FinController = FinController = __decorate([
    (0, swagger_1.ApiTags)('账务中心'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [fin_service_1.FinService])
], FinController);
//# sourceMappingURL=fin.controller.js.map