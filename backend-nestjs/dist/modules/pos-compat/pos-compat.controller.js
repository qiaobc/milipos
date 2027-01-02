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
exports.PosCompatController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const client_source_1 = require("../../common/client-source");
const context_1 = require("../../common/context");
const pos_compat_service_1 = require("./pos-compat.service");
let PosCompatController = class PosCompatController {
    service;
    constructor(service) {
        this.service = service;
    }
    products(q) {
        return this.service.products(q);
    }
    categories() {
        return this.service.categories();
    }
    config() {
        return this.service.config();
    }
    saveConfig(body) {
        return this.service.saveConfig(body);
    }
    perms() {
        return this.service.perms();
    }
    payMethods() {
        return this.service.payMethods();
    }
    checkout(body, req) {
        const clientId = context_1.requestContext.getStore()?.clientId;
        return this.service.checkout(body, (0, client_source_1.detectClientSource)(req, 'WINDOWS', clientId), req, clientId);
    }
    lookup(no) {
        return this.service.lookup(no);
    }
    orderDetail(no) {
        return this.service.orderDetail(no);
    }
    returnOrder(id, body) {
        return this.service.returnOrder(Number(id), body);
    }
    today() {
        return this.service.today();
    }
    byCode(code) {
        return this.service.byCode(code);
    }
    quickCreate(body) {
        return this.service.quickCreate(body);
    }
    promotions() { return this.service.promotions(); }
    promotionCalc(body) { return this.service.promotionCalc(body); }
    pointRule() { return this.service.pointRule(); }
    screen() { return this.service.screen(); }
    recommend() { return this.service.recommend(); }
    shiftCurrent() { return this.service.shiftCurrent(); }
    shiftOpen(body) { return this.service.shiftOpen(body); }
    shiftClose(body) { return this.service.shiftClose(body); }
    shiftPrizePreview() { return this.service.shiftPrizePreview(); }
    coupons(id) { return this.service.coupons(); }
    clientLog(body) {
        return this.service.clientLog(body);
    }
    logPing(action) {
        if (String(action || '').toLowerCase() === 'ping')
            return this.service.cashierLogPing();
        return { ok: true };
    }
    clientSyslog(body) {
        return this.service.clientLog(body);
    }
    shopSupport() {
        return this.service.shopSupport();
    }
};
exports.PosCompatController = PosCompatController;
__decorate([
    (0, common_1.Get)('pos/products'),
    (0, swagger_1.ApiOperation)({ summary: '商品下发（分页，ERP 字段口径）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "products", null);
__decorate([
    (0, common_1.Get)('pos/categories'),
    (0, swagger_1.ApiOperation)({ summary: '全量商品分类' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "categories", null);
__decorate([
    (0, common_1.Get)('pos/config'),
    (0, swagger_1.ApiOperation)({ summary: '收银台显示配置' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "config", null);
__decorate([
    (0, common_1.Put)('pos/config'),
    (0, require_perm_decorator_1.RequirePerm)('pos:settings', 'pos:sell'),
    (0, swagger_1.ApiOperation)({ summary: '保存收银台显示配置' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "saveConfig", null);
__decorate([
    (0, common_1.Get)('pos/perms'),
    (0, swagger_1.ApiOperation)({ summary: '收银员按钮权限（细分权限下发）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "perms", null);
__decorate([
    (0, common_1.Get)('pay-method/list'),
    (0, swagger_1.ApiOperation)({ summary: '收银台可用支付方式' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "payMethods", null);
__decorate([
    (0, common_1.Post)('pos/checkout'),
    (0, swagger_1.ApiOperation)({ summary: '收银台收款上报（开单 + 支付）' }),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "checkout", null);
__decorate([
    (0, common_1.Get)('pos/orders/lookup'),
    (0, swagger_1.ApiOperation)({ summary: '按小票号/单号查订单' }),
    __param(0, (0, common_1.Query)('no')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "lookup", null);
__decorate([
    (0, common_1.Get)('pos/orders/detail'),
    (0, swagger_1.ApiOperation)({ summary: '按小票号/单号看订单明细（单品退用，含每行可退数量）' }),
    __param(0, (0, common_1.Query)('no')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "orderDetail", null);
__decorate([
    (0, common_1.Post)('pos/orders/:id/return'),
    (0, swagger_1.ApiOperation)({ summary: '退货（整单 / 单品：body.items=[{orderItemId,refundQty}]）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "returnOrder", null);
__decorate([
    (0, common_1.Get)('pos/today'),
    (0, swagger_1.ApiOperation)({ summary: '今日汇总' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "today", null);
__decorate([
    (0, common_1.Get)('pos/product/by-code'),
    (0, swagger_1.ApiOperation)({ summary: '按条码/自编码取单个商品' }),
    __param(0, (0, common_1.Query)('code')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "byCode", null);
__decorate([
    (0, common_1.Post)('pos/goods/quick-create'),
    (0, require_perm_decorator_1.RequirePerm)('pos:goods:create', 'pos:sell'),
    (0, swagger_1.ApiOperation)({ summary: '收银台扫码建档' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "quickCreate", null);
__decorate([
    (0, common_1.Get)('pos/promotions'),
    (0, swagger_1.ApiOperation)({ summary: '当前生效的促销活动（收银台挂单页标促销角标用）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "promotions", null);
__decorate([
    (0, common_1.Post)('pos/promotion/calc'),
    (0, swagger_1.ApiOperation)({ summary: '促销试算（收银台购物车预览，金额以服务端为准）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "promotionCalc", null);
__decorate([
    (0, common_1.Get)('pos/point-rule'),
    (0, swagger_1.ApiOperation)({ summary: '积分规则（多少元积一分、抵扣比例、是否按会员日翻倍）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "pointRule", null);
__decorate([
    (0, common_1.Get)('pos/screen'),
    (0, swagger_1.ApiOperation)({ summary: '副屏/客显配置（欢迎语、二维码、推广位，未配置返回默认）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "screen", null);
__decorate([
    (0, common_1.Get)('pos/recommend'),
    (0, swagger_1.ApiOperation)({ summary: '结算页推荐商品（按历史销量与商品状态筛，空则返回空数组）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "recommend", null);
__decorate([
    (0, common_1.Get)('pos/shift/current'),
    (0, swagger_1.ApiOperation)({ summary: '当前进行中的班次（没有返回 null）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "shiftCurrent", null);
__decorate([
    (0, common_1.Post)('pos/shift/open'),
    (0, swagger_1.ApiOperation)({ summary: '开班（幂等：已有班次直接返回）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "shiftOpen", null);
__decorate([
    (0, common_1.Post)('pos/shift/close'),
    (0, swagger_1.ApiOperation)({ summary: '交班（单数/营业额由服务端按班次区间重算）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "shiftClose", null);
__decorate([
    (0, common_1.Get)('pos/shift/prize-summary'),
    (0, swagger_1.ApiOperation)({ summary: '交班前预览：本班兑奖瓶数/加价金额/应交瓶盖' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "shiftPrizePreview", null);
__decorate([
    (0, common_1.Get)('member/usable-coupons/:id'),
    (0, swagger_1.ApiOperation)({ summary: '某会员当前可用的优惠券（收银台「用优惠券」弹窗右侧列表）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "coupons", null);
__decorate([
    (0, common_1.Post)('log.php'),
    (0, swagger_1.ApiOperation)({ summary: '收银台设备日志上报 / 收银操作日志批量上报（action=batch）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "clientLog", null);
__decorate([
    (0, common_1.Get)('log.php'),
    (0, swagger_1.ApiOperation)({ summary: '收银日志接口连通性自检（表是否就绪）' }),
    __param(0, (0, common_1.Query)('action')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "logPing", null);
__decorate([
    (0, common_1.Post)('syslog.php'),
    (0, swagger_1.ApiOperation)({ summary: '收银台系统日志上报 / 连通性探测' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "clientSyslog", null);
__decorate([
    (0, common_1.Get)('shop/support'),
    (0, swagger_1.ApiOperation)({ summary: '收银台登录后取门店名（老 PHP 口径）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PosCompatController.prototype, "shopSupport", null);
exports.PosCompatController = PosCompatController = __decorate([
    (0, swagger_1.ApiTags)('收银台兼容层'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [pos_compat_service_1.PosCompatService])
], PosCompatController);
//# sourceMappingURL=pos-compat.controller.js.map