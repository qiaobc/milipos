import { Injectable } from '@nestjs/common';
import { PaymentChannel, RefundResult } from '../channel.interface';

/** 现金通道示例（其他通道按同接口扩展：微信/支付宝/银联等 11 家） */
@Injectable()
export class CashChannel implements PaymentChannel {
  channelCode() { return 'cash'; }
  async createPayment(orderNo: string, amount: string) {
    return { channel: 'cash', orderNo, amount, payable: true, tip: '现金收款，请调用 /orders/pay 确认' };
  }
  async query() { return { status: 'SUCCESS' }; }
  async refund(): Promise<RefundResult> { return { status: 'SUCCESS', message: '现金退款直接完成' }; }
  async queryRefund(): Promise<RefundResult> { return { status: 'SUCCESS' }; }
  verifyNotify() { return true; }
}
