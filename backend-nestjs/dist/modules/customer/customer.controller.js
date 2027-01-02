"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CustomerController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const QRCode = __importStar(require("qrcode"));
const bwipjs = require('bwip-js');
const customer_guard_1 = require("./customer.guard");
const customer_service_1 = require("./customer.service");
let CustomerController = class CustomerController {
    service;
    constructor(service) {
        this.service = service;
    }
    login(body) {
        return this.service.login(body?.account ?? '', body?.password ?? '');
    }
    changePassword(req, body) {
        return this.service.changePassword(Number(req.memberId), body?.oldPassword ?? '', body?.newPassword ?? '', body?.confirmPassword);
    }
    me(req) {
        return this.service.profile(Number(req.memberId));
    }
    signIn(req) {
        return this.service.signIn(Number(req.memberId));
    }
    orders(req, q) {
        return this.service.orders(Number(req.memberId), Number(q?.page ?? 1), Number(q?.size ?? 10));
    }
    pointsLog(req, q) {
        return this.service.pointsLog(Number(req.memberId), Number(q?.page ?? 1), Number(q?.size ?? 10));
    }
    coupons(req, status) {
        return this.service.coupons(Number(req.memberId), Number(status ?? 1));
    }
    couponMall(req) {
        return this.service.couponMall(Number(req.memberId));
    }
    exchange(req, body) {
        return this.service.exchange(Number(req.memberId), Number(body?.couponId));
    }
    saleMall(req) {
        return this.service.saleMall(Number(req.memberId));
    }
    saleBuy(req, body) {
        return this.service.buySaleCoupon(Number(req.memberId), Number(body?.couponId), String(body?.payMode || 'balance'));
    }
    saleOrder(req, orderNo) {
        return this.service.mallOrderStatus(Number(req.memberId), orderNo);
    }
    async entryQr(req, res, size) {
        const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
        const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
        const url = `${proto}://${host}/c/`;
        const px = Math.min(1024, Math.max(200, Number(size) || 640));
        const buf = await QRCode.toBuffer(url, { type: 'png', width: px, margin: 2, errorCorrectionLevel: 'M' });
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('X-Qr-Target', encodeURIComponent(url));
        res.end(buf);
    }
    async qr(text, size, res) {
        const s = String(text || '').trim();
        if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || s.length > 1024) {
            res.status(400).setHeader('Content-Type', 'text/plain; charset=utf-8');
            res.end('参数不合法：只接受 http(s) 链接');
            return;
        }
        const px = Math.min(1024, Math.max(200, Number(size) || 480));
        const buf = await QRCode.toBuffer(s, { type: 'png', width: px, margin: 2, errorCorrectionLevel: 'M' });
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=600');
        res.end(buf);
    }
    async couponBarcode(req, code, scale, res) {
        const c = String(code || '').trim().toUpperCase();
        const { code: okCode } = await this.service.assertMyCouponCode(Number(req.memberId), c);
        const sc = Math.min(6, Math.max(2, Number(scale) || 3));
        try {
            const buf = await bwipjs.toBuffer({
                bcid: 'code128',
                text: okCode,
                scale: sc,
                height: 18,
                includetext: false,
                backgroundcolor: 'FFFFFF',
                paddingwidth: 8,
                paddingheight: 6,
                barcolor: '000000',
            });
            res.setHeader('Content-Type', 'image/png');
            res.setHeader('Cache-Control', 'private, max-age=600');
            res.end(buf);
        }
        catch (e) {
            res.status(400).setHeader('Content-Type', 'text/plain; charset=utf-8');
            res.end('条形码生成失败：' + (e?.message || ''));
        }
    }
    async couponQr(req, code, size, res) {
        const c = String(code || '').trim().toUpperCase();
        const { code: okCode } = await this.service.assertMyCouponCode(Number(req.memberId), c);
        const px = Math.min(720, Math.max(180, Number(size) || 420));
        const buf = await QRCode.toBuffer(okCode, { type: 'png', width: px, margin: 1, errorCorrectionLevel: 'M' });
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'private, max-age=600');
        res.end(buf);
    }
};
exports.CustomerController = CustomerController;
__decorate([
    (0, common_1.Post)('login'),
    (0, swagger_1.ApiOperation)({ summary: '会员登录（会员号 / 手机号 / 卡号 + 密码）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CustomerController.prototype, "login", null);
__decorate([
    (0, common_1.Post)('change-password'),
    (0, common_1.UseGuards)(customer_guard_1.CustomerGuard),
    (0, swagger_1.ApiOperation)({ summary: '修改密码（首次登录强制）' }),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], CustomerController.prototype, "changePassword", null);
__decorate([
    (0, common_1.Get)('me'),
    (0, common_1.UseGuards)(customer_guard_1.CustomerGuard),
    (0, swagger_1.ApiOperation)({ summary: '会员中心：余额 / 积分 / 券数 / 签到状态' }),
    __param(0, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CustomerController.prototype, "me", null);
__decorate([
    (0, common_1.Post)('sign-in'),
    (0, common_1.UseGuards)(customer_guard_1.CustomerGuard),
    (0, swagger_1.ApiOperation)({ summary: '每日签到' }),
    __param(0, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CustomerController.prototype, "signIn", null);
__decorate([
    (0, common_1.Get)('orders'),
    (0, common_1.UseGuards)(customer_guard_1.CustomerGuard),
    (0, swagger_1.ApiOperation)({ summary: '消费记录' }),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], CustomerController.prototype, "orders", null);
__decorate([
    (0, common_1.Get)('points-log'),
    (0, common_1.UseGuards)(customer_guard_1.CustomerGuard),
    (0, swagger_1.ApiOperation)({ summary: '积分明细' }),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], CustomerController.prototype, "pointsLog", null);
__decorate([
    (0, common_1.Get)('coupons'),
    (0, common_1.UseGuards)(customer_guard_1.CustomerGuard),
    (0, swagger_1.ApiOperation)({ summary: '我的券包（1 未使用 / 2 已使用 / 3 已过期）' }),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Query)('status')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], CustomerController.prototype, "coupons", null);
__decorate([
    (0, common_1.Get)('coupon-mall'),
    (0, common_1.UseGuards)(customer_guard_1.CustomerGuard),
    (0, swagger_1.ApiOperation)({ summary: '积分兑券列表' }),
    __param(0, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CustomerController.prototype, "couponMall", null);
__decorate([
    (0, common_1.Post)('coupon-exchange'),
    (0, common_1.UseGuards)(customer_guard_1.CustomerGuard),
    (0, swagger_1.ApiOperation)({ summary: '积分兑券' }),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], CustomerController.prototype, "exchange", null);
__decorate([
    (0, common_1.Get)('sale-mall'),
    (0, common_1.UseGuards)(customer_guard_1.CustomerGuard),
    (0, swagger_1.ApiOperation)({ summary: '券集市：现金可买的券' }),
    __param(0, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CustomerController.prototype, "saleMall", null);
__decorate([
    (0, common_1.Post)('sale-buy'),
    (0, common_1.UseGuards)(customer_guard_1.CustomerGuard),
    (0, swagger_1.ApiOperation)({ summary: '券集市下单（balance 储值余额 / jucai 巨彩付）' }),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], CustomerController.prototype, "saleBuy", null);
__decorate([
    (0, common_1.Get)('sale-order/:orderNo'),
    (0, common_1.UseGuards)(customer_guard_1.CustomerGuard),
    (0, swagger_1.ApiOperation)({ summary: '券集市订单支付状态（前端轮询）' }),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Param)('orderNo')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], CustomerController.prototype, "saleOrder", null);
__decorate([
    (0, common_1.Get)('entry-qr.png'),
    (0, swagger_1.ApiOperation)({ summary: '会员端入口二维码 PNG' }),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Res)()),
    __param(2, (0, common_1.Query)('size')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object, String]),
    __metadata("design:returntype", Promise)
], CustomerController.prototype, "entryQr", null);
__decorate([
    (0, common_1.Get)('qr.png'),
    (0, swagger_1.ApiOperation)({ summary: '链接转二维码 PNG' }),
    __param(0, (0, common_1.Query)('t')),
    __param(1, (0, common_1.Query)('size')),
    __param(2, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, Object]),
    __metadata("design:returntype", Promise)
], CustomerController.prototype, "qr", null);
__decorate([
    (0, common_1.Get)('coupon-barcode.png'),
    (0, common_1.UseGuards)(customer_guard_1.CustomerGuard),
    (0, swagger_1.ApiOperation)({ summary: '券码条形码 PNG（Code128）' }),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Query)('code')),
    __param(2, (0, common_1.Query)('scale')),
    __param(3, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, Object]),
    __metadata("design:returntype", Promise)
], CustomerController.prototype, "couponBarcode", null);
__decorate([
    (0, common_1.Get)('coupon-qr.png'),
    (0, common_1.UseGuards)(customer_guard_1.CustomerGuard),
    (0, swagger_1.ApiOperation)({ summary: '券码二维码 PNG' }),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Query)('code')),
    __param(2, (0, common_1.Query)('size')),
    __param(3, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, Object]),
    __metadata("design:returntype", Promise)
], CustomerController.prototype, "couponQr", null);
exports.CustomerController = CustomerController = __decorate([
    (0, swagger_1.ApiTags)('顾客手机端'),
    (0, common_1.Controller)('customer'),
    __metadata("design:paramtypes", [customer_service_1.CustomerService])
], CustomerController);
//# sourceMappingURL=customer.controller.js.map