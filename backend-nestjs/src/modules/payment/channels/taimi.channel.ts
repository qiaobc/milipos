import { Injectable } from '@nestjs/common';
import { PaymentChannel, RefundResult } from '../channel.interface';
import { BizException, Code } from '../../../common/result';
import { TaimiService } from '../../taimi/taimi.service';

/**
 * 太米积分通道：不是支付网关，而是「外部积分账户实时扣减」。
 *  - 收款：由结算流程调 TaimiService.deduct 扣积分，这里不提供网关下单；
 *  - 退款：按退款金额折算积分退回太米账户（幂等靠退款单号写台账）。
 */
@Injectable()
export class TaimiChannel implements PaymentChannel {
  constructor(private taimi: TaimiService) {}

  channelCode() { return 'taimi'; }

  async createPayment(): Promise<Record<string, any>> {
    throw new BizException(Code.PARAM_ERROR, '太米积分不能直接向网关下单，请用订单收款（输入会员手机号）');
  }

  async query() { return { status: 'SUCCESS' as const }; }

  async refund(tradeNo: string, refundNo: string, amount: string): Promise<RefundResult> {
    if (!tradeNo) return { status: 'FAILED', message: '缺少太米扣减业务号，无法退回积分' };
    const r = await this.taimi.refundPoints(tradeNo, refundNo, amount);
    return r as RefundResult;
  }

  // 太米没有退款结果查询接口，不能猜成功；回 PROCESSING 让人去台账/后台核对
  async queryRefund(): Promise<RefundResult> {
    return { status: 'PROCESSING', message: '太米未提供退款结果查询，请在太米台账核对后人工确认' };
  }

  verifyNotify() { return false; }
}
