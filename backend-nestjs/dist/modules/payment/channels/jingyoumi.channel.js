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
exports.JingyoumiChannel = void 0;
const common_1 = require("@nestjs/common");
const result_1 = require("../../../common/result");
const taimi_service_1 = require("../../taimi/taimi.service");
let JingyoumiChannel = class JingyoumiChannel {
    taimi;
    constructor(taimi) {
        this.taimi = taimi;
    }
    channelCode() { return 'jingyoumi'; }
    async createPayment() {
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '鲸有米积分不能直接向网关下单，请用订单收款（输入会员手机号）');
    }
    async query() { return { status: 'SUCCESS' }; }
    async refund(tradeNo, refundNo, amount) {
        if (!tradeNo)
            return { status: 'FAILED', message: '缺少鲸有米扣减业务号，无法退回积分' };
        const r = await this.taimi.refundPoints(tradeNo, refundNo, amount, 'jingyoumi');
        return r;
    }
    async queryRefund() {
        return { status: 'PROCESSING', message: '鲸有米未提供退款结果查询，请在鲸有米台账核对后人工确认' };
    }
    verifyNotify() { return false; }
};
exports.JingyoumiChannel = JingyoumiChannel;
exports.JingyoumiChannel = JingyoumiChannel = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [taimi_service_1.TaimiService])
], JingyoumiChannel);
//# sourceMappingURL=jingyoumi.channel.js.map