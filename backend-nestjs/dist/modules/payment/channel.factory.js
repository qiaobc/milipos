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
Object.defineProperty(exports, "__esModule", { value: true });
exports.ChannelFactory = void 0;
const common_1 = require("@nestjs/common");
const cash_channel_1 = require("./channels/cash.channel");
const jucai_channel_1 = require("./channels/jucai.channel");
const congming_channel_1 = require("./channels/congming.channel");
const offline_channel_1 = require("./channels/offline.channel");
const taimi_channel_1 = require("./channels/taimi.channel");
const jingyoumi_channel_1 = require("./channels/jingyoumi.channel");
const result_1 = require("../../common/result");
let ChannelFactory = class ChannelFactory {
    channels = new Map();
    constructor(cash, jucai, congming, taimi, jingyoumi) {
        this.register(cash);
        this.register(jucai);
        this.register(congming);
        this.register(taimi);
        this.register(jingyoumi);
        this.register(new offline_channel_1.OfflineChannel('wechat', '微信支付'));
        this.register(new offline_channel_1.OfflineChannel('alipay', '支付宝'));
        this.register(new offline_channel_1.OfflineChannel('card', '银行卡'));
        this.register(new offline_channel_1.OfflineChannel('balance', '会员储值'));
        this.register(new offline_channel_1.OfflineChannel('coupon', '优惠券'));
        this.register(new offline_channel_1.OfflineChannel('points', '积分'));
        this.register(new offline_channel_1.OfflineChannel('other', '其他'));
    }
    register(channel) {
        this.channels.set(channel.channelCode(), channel);
    }
    get(code) {
        const ch = this.channels.get(code);
        if (!ch)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `支付通道 ${code || '（空）'} 未接入`);
        return ch;
    }
};
exports.ChannelFactory = ChannelFactory;
exports.ChannelFactory = ChannelFactory = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [cash_channel_1.CashChannel, jucai_channel_1.JucaiChannel, congming_channel_1.CongmingChannel, taimi_channel_1.TaimiChannel, jingyoumi_channel_1.JingyoumiChannel])
], ChannelFactory);
//# sourceMappingURL=channel.factory.js.map