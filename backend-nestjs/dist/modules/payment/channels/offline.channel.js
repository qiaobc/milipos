"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OfflineChannel = void 0;
const result_1 = require("../../../common/result");
class OfflineChannel {
    code;
    label;
    constructor(code, label) {
        this.code = code;
        this.label = label;
    }
    channelCode() { return this.code; }
    async createPayment() {
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${this.label}未接入支付平台，请用扫码枪/收款码线下收款后按「${this.label}」确认`);
    }
    async query() { return { status: 'SUCCESS' }; }
    async refund() {
        return { status: 'SUCCESS', message: `${this.label}线下原路退回，请在支付平台保留退款凭证` };
    }
    async queryRefund() {
        return { status: 'PROCESSING', message: `${this.label}为线下收款，无通道可查退款结果，请核对收款码/银行流水后人工确认` };
    }
    verifyNotify() { return false; }
}
exports.OfflineChannel = OfflineChannel;
//# sourceMappingURL=offline.channel.js.map