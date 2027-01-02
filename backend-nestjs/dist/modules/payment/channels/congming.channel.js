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
Object.defineProperty(exports, "__esModule", { value: true });
exports.CongmingChannel = void 0;
const common_1 = require("@nestjs/common");
const crypto = __importStar(require("crypto"));
const http_client_1 = require("../http.client");
const organization_service_1 = require("../../organization/organization.service");
const channel_1 = require("../../../common/channel");
let CongmingChannel = class CongmingChannel {
    org;
    http = new http_client_1.HttpJsonClient();
    logger = new common_1.Logger('CongmingChannel');
    warnedNoNotify = false;
    constructor(org) {
        this.org = org;
    }
    channelCode() { return 'congmingpay'; }
    notifyUrlOf(cfg) {
        const url = String(cfg?.notify_url || '').trim();
        if (!url && !this.warnedNoNotify) {
            this.warnedNoNotify = true;
            this.logger.warn('萤火虫没有配置回调地址（付款方式 萤火虫 → 回调地址），到账只能靠主动查单补记；建议在付款方式里补齐公网可达地址');
        }
        return url;
    }
    async config(storeId = 0) {
        const { config } = await this.org.channelConfig('CONGMINGPAY', storeId);
        return config;
    }
    sign(fields, params, secret) {
        const pairs = fields
            .filter((k) => params[k] !== '' && params[k] != null && params[k] !== undefined)
            .sort((a, b) => a.localeCompare(b))
            .map((k) => `${k}=${params[k]}`);
        return crypto.createHash('md5').update(pairs.join('&') + `&key=${secret}`).digest('hex').toUpperCase();
    }
    isDemo(cfg) {
        return cfg.mode === 'demo' || (cfg.env === 'sandbox' && !cfg.shop_id);
    }
    async createPayment(orderNo, amount, storeId, opts = {}) {
        const cfg = await this.config(storeId);
        if (this.isDemo(cfg)) {
            return {
                channel: 'congmingpay', mode: 'demo', orderNo, amount, status: 'SUCCESS',
                tradeNo: 'DEMO-CM-' + orderNo, message: '演示模式：聪明付扫码支付成功',
            };
        }
        const money = Number(amount).toFixed(2);
        const base = {
            authCode: opts.authCode || '', money, orderId: orderNo, shopId: cfg.shop_id,
            orderType: opts.orderType || '', goodsMsg: opts.subject || ('订单' + orderNo),
            cashier: opts.cashier || 'cashier', device: cfg.device || '100101',
        };
        base['sign'] = this.sign(['authCode', 'money', 'orderId', 'shopId'], base, cfg.key || cfg.secret || '');
        const res = await this.http.postForm(`${cfg.api_url}/pay/micropay.do`, base);
        if (String(res.return_code).toUpperCase() === 'SUCCESS' && String(res.pay_status).toUpperCase() === 'SUCCESS') {
            return { channel: 'congmingpay', status: 'SUCCESS', tradeNo: res.transaction_id || res.orderId || orderNo, raw: res };
        }
        if (String(res.pay_status).toUpperCase() === 'PAYING') {
            return { channel: 'congmingpay', status: 'PAYING', tradeNo: orderNo, raw: res, message: this.msg(res) };
        }
        return { channel: 'congmingpay', status: 'FAILED', tradeNo: orderNo, raw: res, message: this.msg(res) };
    }
    async createQr(orderNo, amount, storeId = 0, opts = {}) {
        const cfg = await this.config(storeId);
        if (this.isDemo(cfg)) {
            return { channel: 'congmingpay', mode: 'demo', status: 'SUCCESS', qrCode: `demo://congmingpay/${orderNo}`, tradeNo: 'DEMO-CM-' + orderNo };
        }
        const base = {
            money: Number(amount).toFixed(2), orderId: orderNo, shopId: cfg.shop_id,
            type: opts.type || 'weixin', ver: opts.ver || '2.1', redirectUrl: this.notifyUrlOf(cfg),
            device: cfg.device || '100101',
        };
        base['sign'] = this.sign(['money', 'orderId', 'shopId'], base, cfg.key || cfg.secret || '');
        const res = await this.http.get(`${cfg.api_url}/pay/prepay.do`, base);
        const ok = String(res.result_code).toUpperCase() === 'SUCCESS' && !!res.code_url;
        return {
            channel: 'congmingpay', status: ok ? 'SUCCESS' : 'FAILED',
            qrCode: res.code_url || '', tradeNo: orderNo, raw: res, message: ok ? '' : this.msg(res),
        };
    }
    async query(tradeNo) {
        const cfg = await this.config();
        if (this.isDemo(cfg))
            return { status: 'SUCCESS', tradeNo };
        const base = { shopId: cfg.shop_id, orderId: tradeNo };
        base['sign'] = this.sign(['shopId'], base, cfg.key || cfg.secret || '');
        const res = await this.http.get(`${cfg.api_url}/pay/query.do`, base);
        if (String(res.result_code).toUpperCase() === 'SUCCESS' && Number(res.status) === 1)
            return { status: 'SUCCESS', amount: res.money };
        if (Number(res.status) === 2)
            return { status: 'PAYING', message: '支付中' };
        const semantic = (0, channel_1.classifyChannelState)({ status: res.status, returnMsg: this.msg(res) });
        if (semantic === 'CANCELLED')
            return { status: 'CANCELLED', message: this.msg(res) };
        if (semantic === 'NOTFOUND')
            return { status: 'NOTFOUND', message: this.msg(res) };
        return { status: 'FAILED', message: this.msg(res) };
    }
    async refund(tradeNo, refundNo, amount, storeId = 0) {
        const cfg = await this.config(storeId);
        if (this.isDemo(cfg))
            return { status: 'SUCCESS', channelRefundNo: 'DEMO-CM-R-' + refundNo, message: '演示模式退款成功' };
        const base = {
            shopId: cfg.shop_id, orderid: tradeNo, refund_order_id: refundNo,
        };
        if (amount)
            base.money = Number(amount).toFixed(2);
        base['sign'] = this.sign(['money', 'orderid', 'shopId'], base, cfg.key || cfg.secret || '');
        const res = await this.http.get(`${cfg.api_url}/pay/refund.do`, base);
        const st = String(res.status || '').toLowerCase();
        if (st === 'success')
            return { status: 'SUCCESS', channelRefundNo: refundNo };
        if (st === 'processing')
            return { status: 'PROCESSING', message: '退款处理中' };
        return { status: 'FAILED', message: this.msg(res) };
    }
    async queryRefund(refundNo, storeId = 0) {
        const cfg = await this.config(storeId);
        if (this.isDemo(cfg))
            return { status: 'SUCCESS', channelRefundNo: refundNo };
        const base = { shopId: cfg.shop_id, refund_order_id: refundNo };
        base['sign'] = this.sign(Object.keys(base), base, cfg.key || cfg.secret || '');
        const res = await this.http.get(`${cfg.api_url}/pay/queryrefundorder.do`, base);
        const st = String(res.status || '').toLowerCase();
        if (st === 'success')
            return { status: 'SUCCESS', channelRefundNo: refundNo };
        if (st === 'processing')
            return { status: 'PROCESSING', message: '退款处理中' };
        return { status: 'FAILED', message: this.msg(res) };
    }
    verifyNotify(params, sign) {
        const secret = params.__secret || '';
        const s = sign || params.sign;
        if (!s)
            return false;
        return this.sign(['money', 'orderId', 'result_code', 'shopId'], params, secret) === String(s).toUpperCase();
    }
    msg(res) {
        return String(res?.pay_msg || res?.error_msg || res?.result_msg || res?.return_msg || res?.msg || '支付失败');
    }
};
exports.CongmingChannel = CongmingChannel;
exports.CongmingChannel = CongmingChannel = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [organization_service_1.OrganizationService])
], CongmingChannel);
//# sourceMappingURL=congming.channel.js.map