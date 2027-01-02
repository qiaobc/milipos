import { PaymentChannel, RefundResult } from '../channel.interface';
import { BizException, Code } from '../../../common/result';

/**
 * 线下 / 未接入平台的通道适配器（微信、支付宝、银行卡）。
 *
 * 系统目前只有现金、巨彩付、聪明付款三家真实通道：微信/支付宝/银行卡是「收银员用扫码枪或
 * 收款码自己收」，平台侧没有对接。以前这三家没有注册通道，导致「顾客退货」一走退款就抛
 * 「支付通道 wechat 未接入」变成系统繁忙。这里补一个离线实现：
 *  - 收款：不允许走网关下单，提示改用线下方式；
 *  - 退款：按线下原路退回处理（系统内正常冲账、回滚库存），并在备注提示留存凭证。
 */
export class OfflineChannel implements PaymentChannel {
  constructor(private readonly code: string, private readonly label: string) {}

  channelCode() { return this.code; }

  async createPayment(): Promise<Record<string, any>> {
    throw new BizException(Code.PARAM_ERROR,
      `${this.label}未接入支付平台，请用扫码枪/收款码线下收款后按「${this.label}」确认`);
  }

  async query() { return { status: 'SUCCESS' }; }

  async refund(): Promise<RefundResult> {
    return { status: 'SUCCESS', message: `${this.label}线下原路退回，请在支付平台保留退款凭证` };
  }

  /**
   * 线下通道没有可查的退款结果（钱是店员在收款码/银行端当面操作的）。
   * 这里必须回 PROCESSING：以前无条件 SUCCESS，会让「通道处理中」的退款一重试就被判成
   * 已退款成功、直接落账转「已退款」——钱没退却记已退，比不修更糟。
   */
  async queryRefund(): Promise<RefundResult> {
    return { status: 'PROCESSING', message: `${this.label}为线下收款，无通道可查退款结果，请核对收款码/银行流水后人工确认` };
  }

  verifyNotify() { return false; }
}
