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
exports.OrderController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const client_source_1 = require("../../common/client-source");
const context_1 = require("../../common/context");
const order_service_1 = require("./order.service");
let OrderController = class OrderController {
    service;
    constructor(service) {
        this.service = service;
    }
    create(body, req) {
        const deviceNo = String(req?.headers?.['x-device-no'] || '').trim() || undefined;
        return this.service.create({
            ...body,
            source: body?.source || (0, client_source_1.detectClientSource)(req, 'WEB', context_1.requestContext.getStore()?.clientId),
            sourcePlatform: body?.sourcePlatform || (0, client_source_1.detectClientPlatform)(req),
            deviceNo: body?.deviceNo || deviceNo,
        });
    }
    pay(body) {
        return this.service.pay(Number(body.orderId), body.channel, body.channelTradeNo, Number(body.paidAmount), { taimiPhone: body.taimiPhone, fxAmount: body.fxAmount, fxCurrency: body.fxCurrency, wallet: body.wallet });
    }
    byNo(orderNo) { return this.service.getByOrderNo(orderNo); }
    cancel(id, body) {
        return this.service.cancelOrder(Number(id), body?.reason);
    }
    paymentOptions() { return this.service.paymentOptions(); }
    detail(id) { return this.service.detail(Number(id)); }
    list(q) {
        return this.service.list({
            storeId: q.storeId != null && Number(q.storeId) > 0 ? Number(q.storeId) : undefined,
            cashierId: q.cashierId != null && Number(q.cashierId) > 0 ? Number(q.cashierId) : undefined,
            status: q.status != null && q.status !== '' ? Number(q.status) : undefined,
            paymentMethod: q.paymentMethod || undefined,
            source: q.source || undefined,
            sourcePlatform: q.sourcePlatform || undefined,
            product: q.product || undefined,
            member: q.member || undefined,
            keyword: q.keyword || undefined,
            amountMin: q.amountMin != null && q.amountMin !== '' ? Number(q.amountMin) : undefined,
            amountMax: q.amountMax != null && q.amountMax !== '' ? Number(q.amountMax) : undefined,
            dateFrom: q.dateFrom || undefined,
            dateTo: q.dateTo || undefined,
        }, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
    }
};
exports.OrderController = OrderController;
__decorate([
    (0, common_1.Post)(),
    (0, require_perm_decorator_1.RequirePerm)('pos:sell', 'order:list'),
    (0, swagger_1.ApiOperation)({ summary: '开单（externalNo 幂等）' }),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], OrderController.prototype, "create", null);
__decorate([
    (0, common_1.Post)('pay'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sell', 'order:list'),
    (0, swagger_1.ApiOperation)({ summary: '支付确认（幂等）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OrderController.prototype, "pay", null);
__decorate([
    (0, common_1.Get)('no/:orderNo'),
    (0, swagger_1.ApiOperation)({ summary: '按订单号查询' }),
    __param(0, (0, common_1.Param)('orderNo')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], OrderController.prototype, "byNo", null);
__decorate([
    (0, common_1.Post)(':id/cancel'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sell', 'order:list'),
    (0, swagger_1.ApiOperation)({ summary: '取消未收款订单（退券，已收款订单需走退货退款）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], OrderController.prototype, "cancel", null);
__decorate([
    (0, common_1.Get)('payment-options'),
    (0, swagger_1.ApiOperation)({ summary: '流水里出现过的付款方式（下拉用）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], OrderController.prototype, "paymentOptions", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, swagger_1.ApiOperation)({ summary: '订单详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], OrderController.prototype, "detail", null);
__decorate([
    (0, common_1.Get)(),
    (0, swagger_1.ApiOperation)({ summary: '订单分页列表（支持门店/收银员/状态/付款方式/商品/会员/金额/日期筛选）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], OrderController.prototype, "list", null);
exports.OrderController = OrderController = __decorate([
    (0, swagger_1.ApiTags)('订单'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('orders'),
    __metadata("design:paramtypes", [order_service_1.OrderService])
], OrderController);
//# sourceMappingURL=order.controller.js.map