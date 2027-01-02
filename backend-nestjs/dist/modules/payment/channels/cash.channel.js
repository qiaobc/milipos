"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CashChannel = void 0;
const common_1 = require("@nestjs/common");
let CashChannel = class CashChannel {
    channelCode() { return 'cash'; }
    async createPayment(orderNo, amount) {
        return { channel: 'cash', orderNo, amount, payable: true, tip: '现金收款，请调用 /orders/pay 确认' };
    }
    async query() { return { status: 'SUCCESS' }; }
    async refund() { return { status: 'SUCCESS', message: '现金退款直接完成' }; }
    async queryRefund() { return { status: 'SUCCESS' }; }
    verifyNotify() { return true; }
};
exports.CashChannel = CashChannel;
exports.CashChannel = CashChannel = __decorate([
    (0, common_1.Injectable)()
], CashChannel);
//# sourceMappingURL=cash.channel.js.map