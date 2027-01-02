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
exports.PaymentController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const payment_service_1 = require("./payment.service");
const payment_reconcile_service_1 = require("./payment-reconcile.service");
const payment_config_check_service_1 = require("./payment-config-check.service");
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
let PaymentController = class PaymentController {
    service;
    reconcile;
    configCheck;
    constructor(service, reconcile, configCheck) {
        this.service = service;
        this.reconcile = reconcile;
        this.configCheck = configCheck;
    }
    create(body) {
        return this.service.createPayment(body.channel, body.orderNo, body.amount, body.storeId ?? 0, { authCode: body.authCode, subject: body.subject });
    }
    createQr(body) {
        return this.service.createQr(body.channel, body.orderNo, body.amount, { subject: body.subject, wayCode: body.wayCode });
    }
    query(channel, tradeNo) {
        return this.service.queryPayment(channel, tradeNo);
    }
    reportWaiting(body) {
        return this.service.reportWaiting(body);
    }
    listPending(q) {
        const status = q?.status != null && q.status !== '' ? Number(q.status) : undefined;
        const page = q?.page ? Number(q.page) : 1;
        const size = q?.size ? Math.min(100, Number(q.size)) : 20;
        return this.service.listPayPending(status, page, size);
    }
    reconfirmPending(body) {
        const id = Number(body?.id);
        if (!(id > 0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '核对记录 id 不能为空');
        return this.service.reconfirmPending(id);
    }
    async reconcileAll(body) {
        const scoped = Number((0, context_1.currentStoreId)()) || 0;
        return this.reconcile.runOnce({ storeId: scoped, limit: body?.limit });
    }
    configCheckAll() {
        return this.configCheck.checkAll();
    }
};
exports.PaymentController = PaymentController;
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('pos:sell'),
    (0, common_1.Post)('create'),
    (0, swagger_1.ApiOperation)({ summary: '统一下单（B扫C扫码支付，巨彩付/聪明付款）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PaymentController.prototype, "create", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('pos:sell'),
    (0, common_1.Post)('qr'),
    (0, swagger_1.ApiOperation)({ summary: 'C扫B二维码支付（巨彩付/聪明付款）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PaymentController.prototype, "createQr", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('pos:sell'),
    (0, common_1.Get)('query'),
    (0, swagger_1.ApiOperation)({ summary: '查询通道支付结果' }),
    __param(0, (0, common_1.Query)('channel')),
    __param(1, (0, common_1.Query)('tradeNo')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], PaymentController.prototype, "query", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('pos:sell'),
    (0, common_1.Post)('waiting'),
    (0, swagger_1.ApiOperation)({ summary: '上报支付结果未确认（收银台等待超时）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PaymentController.prototype, "reportWaiting", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('pos:sell'),
    (0, common_1.Get)('pending'),
    (0, swagger_1.ApiOperation)({ summary: '待核对支付（记账失败/中断的通道收款）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PaymentController.prototype, "listPending", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('pos:sell'),
    (0, common_1.Post)('pending/reconfirm'),
    (0, swagger_1.ApiOperation)({ summary: '重新核对通道并补记账' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PaymentController.prototype, "reconfirmPending", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('pos:sell'),
    (0, common_1.Post)('pending/reconcile-all'),
    (0, swagger_1.ApiOperation)({ summary: '立即跑一轮自动核对（查通道→补记账/写明没收到钱）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], PaymentController.prototype, "reconcileAll", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('payment:method'),
    (0, common_1.Get)('config-check'),
    (0, swagger_1.ApiOperation)({ summary: '支付通道配置自检（缺字段/回调异常清单）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PaymentController.prototype, "configCheckAll", null);
exports.PaymentController = PaymentController = __decorate([
    (0, swagger_1.ApiTags)('支付'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('payments'),
    __metadata("design:paramtypes", [payment_service_1.PaymentService,
        payment_reconcile_service_1.PaymentReconcileService,
        payment_config_check_service_1.PaymentConfigCheckService])
], PaymentController);
//# sourceMappingURL=payment.controller.js.map