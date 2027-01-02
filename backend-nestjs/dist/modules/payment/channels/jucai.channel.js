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
exports.JucaiChannel = void 0;
const common_1 = require("@nestjs/common");
const crypto = __importStar(require("crypto"));
const http_client_1 = require("../http.client");
const organization_service_1 = require("../../organization/organization.service");
const channel_1 = require("../../../common/channel");
let JucaiChannel = class JucaiChannel {
    org;
    http = new http_client_1.HttpJsonClient();
    logger = new common_1.Logger('JucaiChannel');
    warnedNoNotify = false;
    constructor(org) {
        this.org = org;
    }
    channelCode() { return 'jucai'; }
    notifyUrlOf(cfg) {
        const url = String(cfg?.notify_url || '').trim();
        if (!url && !this.warnedNoNotify) {
            this.warnedNoNotify = true;
            this.logger.warn('巨彩付没有配置回调地址（付款方式 巨彩付 → 回调地址），到账只能靠主动查单补记；建议在付款方式里补齐公网可达地址');
        }
        return url;
    }
    async config(storeId = 0) {
        const { config } = await this.org.channelConfig('JUCAI', storeId);
        return config;
    }
    sign(params, secret) {
        const pairs = Object.keys(params)
            .filter((k) => k !== 'sign' && params[k] !== '' && params[k] != null && params[k] !== undefined)
            .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
            .map((k) => `${k}=${params[k]}`);
        return crypto.createHash('md5').update(pairs.join('&') + `&key=${secret}`).digest('hex').toLowerCase();
    }
    signed(body, cfg) {
        const payload = { ...body };
        payload.sign = this.sign(payload, cfg.secret || '');
        return payload;
    }
    isDemo(cfg) { return cfg.mode !== 'production'; }
    async createPayment(orderNo, amount, storeId, opts = {}) {
        const cfg = await this.config(storeId);
        if (this.isDemo(cfg)) {
            return {
                channel: 'jucai', mode: 'demo', orderNo, amount,
                status: 'SUCCESS', tradeNo: 'DEMO-JC-' + orderNo,
                message: '演示模式：巨彩付扫码支付成功',
            };
        }
        const fen = Math.round(Number(amount) * 100);
        const subject = opts.subject || ('订单' + orderNo);
        const body = this.signed({
            version: '1.0',
            mchNo: cfg.mch_no, appId: cfg.app_id, termId: cfg.term_id || '88888888',
            businessSource: cfg.business_source || 'A007',
            mchOrderNo: orderNo, amount: fen, authCode: opts.authCode || '',
            subject, body: subject, scene: '1',
            wayCode: opts.wayCode || '', clientIp: opts.clientIp || '127.0.0.1',
        }, cfg);
        const url = `${cfg.api_url}/pay/api/1.0/b2cUnifiedOrder`;
        const res = await this.http.postJson(url, body);
        if (Number(res.code) === 200 && res.data?.returnCode === '000000') {
            return {
                channel: 'jucai', status: 'SUCCESS', tradeNo: res.data.tradeNo || res.data.mchOrderNo || orderNo,
                wayCode: String(res.data?.wayCode || ''), raw: res,
            };
        }
        if (this.isPaying(res)) {
            return {
                channel: 'jucai', status: 'PAYING', tradeNo: res.data?.tradeNo || orderNo,
                wayCode: String(res.data?.wayCode || ''), raw: res, message: this.msg(res),
            };
        }
        return { channel: 'jucai', status: 'FAILED', tradeNo: orderNo, raw: res, message: this.msg(res) };
    }
    async createQr(orderNo, amount, storeId = 0, opts = {}) {
        const cfg = await this.config(storeId);
        if (this.isDemo(cfg)) {
            return { channel: 'jucai', mode: 'demo', status: 'SUCCESS', qrCode: `demo://jucai/${orderNo}`, tradeNo: 'DEMO-JC-' + orderNo };
        }
        const fen = Math.round(Number(amount) * 100);
        const subject = opts.subject || ('订单' + orderNo);
        const body = this.signed({
            version: '1.0',
            mchNo: cfg.mch_no, appId: cfg.app_id, termId: cfg.term_id || '88888888',
            businessSource: cfg.business_source || 'A007', mchOrderNo: orderNo,
            amount: fen, subject, body: subject,
            wayCode: opts.wayCode || 'WECHAT',
            clientIp: opts.clientIp || '127.0.0.1',
            notifyUrl: this.notifyUrlOf(cfg),
        }, cfg);
        const res = await this.http.postJson(`${cfg.api_url}/pay/api/1.0/c2bUnifiedOrder`, body);
        const ok = Number(res.code) === 200 && res.data?.returnCode === '000000';
        return {
            channel: 'jucai', status: ok ? 'SUCCESS' : 'FAILED',
            qrCode: res.data?.qrCode || res.data?.codeUrl || '',
            tradeNo: res.data?.mchOrderNo || orderNo, raw: res,
            message: ok ? '' : this.msg(res),
        };
    }
    async query(tradeNo) {
        const cfg = await this.config();
        if (this.isDemo(cfg))
            return { status: 'SUCCESS', amount: undefined, tradeNo };
        const body = this.signed({
            mchNo: cfg.mch_no, appId: cfg.app_id, termId: cfg.term_id || '88888888',
            businessSource: cfg.business_source || 'A007', mchOrderNo: tradeNo,
        }, cfg);
        const res = await this.http.postJson(`${cfg.api_url}/pay/api/1.0/queryOrder`, body);
        const d = res.data || {};
        if (Number(res.code) === 200 && d.returnCode === '000000' && d.transStat === 'SUCCESS') {
            return {
                status: 'SUCCESS', amount: d.amount ? String(Number(d.amount) / 100) : undefined,
                wayCode: String(d.wayCode || ''),
            };
        }
        if (d.transStat === 'REFUND')
            return { status: 'REFUNDED', message: '订单已退款', wayCode: String(d.wayCode || '') };
        if (this.isPaying(res))
            return { status: 'PAYING', message: this.msg(res), wayCode: String(d.wayCode || '') };
        const semantic = (0, channel_1.classifyChannelState)({
            transStat: d.transStat, returnCode: d.returnCode ?? res.code,
            returnMsg: d.returnMsg || this.msg(res),
        });
        const channelStatus = String(d.transStat || d.returnCode || '');
        if (semantic === 'CANCELLED') {
            return { status: 'CANCELLED', channelStatus, message: this.msg(res) || '订单已关闭' };
        }
        if (semantic === 'NOTFOUND') {
            return { status: 'NOTFOUND', channelStatus, message: this.msg(res) || '通道查不到这笔支付记录' };
        }
        return { status: 'FAILED', channelStatus, message: this.msg(res) };
    }
    async refund(tradeNo, refundNo, amount, storeId = 0) {
        const cfg = await this.config(storeId);
        if (this.isDemo(cfg))
            return { status: 'SUCCESS', channelRefundNo: 'DEMO-JC-R-' + refundNo, message: '演示模式退款成功' };
        let wayCode = '';
        let origCents = Math.round(Number(amount) * 100);
        try {
            const qs = this.signed({
                mchNo: cfg.mch_no, appId: cfg.app_id, termId: cfg.term_id || '88888888',
                businessSource: cfg.business_source || 'A007', mchOrderNo: tradeNo,
            }, cfg);
            const q = await this.http.postJson(`${cfg.api_url}/pay/api/1.0/queryOrder`, qs);
            const d = q?.data || {};
            if (d.wayCode)
                wayCode = String(d.wayCode);
            if (d.amount)
                origCents = Number(d.amount);
        }
        catch { }
        const body = this.signed({
            version: '1.0',
            mchNo: cfg.mch_no, appId: cfg.app_id, termId: cfg.term_id || '88888888',
            mchOrderNo: refundNo, refundOrderNo: tradeNo,
            amount: origCents, refundAmt: Math.round(Number(amount) * 100),
            businessSource: cfg.business_source || 'A007',
            ...(wayCode ? { wayCode } : {}),
        }, cfg);
        const res = await this.http.postJson(`${cfg.api_url}/pay/api/1.0/refund`, body);
        if (Number(res.code) === 200 && res.data?.returnCode === '000000') {
            return { status: 'SUCCESS', channelRefundNo: refundNo };
        }
        return { status: 'FAILED', message: this.msg(res) };
    }
    async queryRefund(refundNo, storeId = 0) {
        const cfg = await this.config(storeId);
        if (this.isDemo(cfg))
            return { status: 'SUCCESS', channelRefundNo: refundNo };
        const body = this.signed({
            mchNo: cfg.mch_no, appId: cfg.app_id, termId: cfg.term_id || '88888888',
            businessSource: cfg.business_source || 'A007', mchOrderNo: refundNo,
        }, cfg);
        const res = await this.http.postJson(`${cfg.api_url}/pay/api/1.0/refundQuery`, body);
        const d = res.data || {};
        if (Number(res.code) === 200 && d.returnCode === '000000'
            && (d.transStat === 'SUCCESS' || d.transStat === 'REFUND')) {
            return { status: 'SUCCESS', channelRefundNo: refundNo };
        }
        if (/处理中|不存在|未找到|稍后再试/.test(this.msg(res))) {
            return { status: 'PROCESSING', message: this.msg(res) };
        }
        return { status: 'FAILED', message: this.msg(res) };
    }
    verifyNotify(params, sign) {
        const cfgRaw = params.__config;
        const secret = cfgRaw?.secret || '';
        const s = sign || params.sign;
        if (!s)
            return false;
        const clean = {};
        Object.keys(params).forEach((k) => { if (!k.startsWith('__'))
            clean[k] = params[k]; });
        return this.sign(clean, secret) === String(s).toLowerCase();
    }
    isPaying(res) {
        const code = String(res?.data?.returnCode ?? res?.returnCode ?? '');
        if (['USERPAYING', '10000', 'PAYING', '030010'].includes(code))
            return true;
        const text = String(res?.data?.returnMsg ?? res?.returnMsg ?? res?.message ?? '');
        return /等待用户支付|用户支付中|支付中|输入密码|确认中|处理中/.test(text);
    }
    msg(res) {
        return String(res?.data?.returnMsg || res?.returnMsg || res?.message || res?.msg || '支付失败');
    }
    today() {
        const d = new Date();
        return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    }
};
exports.JucaiChannel = JucaiChannel;
exports.JucaiChannel = JucaiChannel = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [organization_service_1.OrganizationService])
], JucaiChannel);
//# sourceMappingURL=jucai.channel.js.map