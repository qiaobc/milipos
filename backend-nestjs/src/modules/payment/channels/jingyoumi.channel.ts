import { Injectable } from '@nestjs/common';
import { PaymentChannel, RefundResult } from '../channel.interface';
import { BizException, Code } from '../../../common/result';
import { TaimiService } from '../../taimi/taimi.service';

/**
 * 鲸有米积分通道（OEM 的太米，2026-12-24 接入）
 *  - 收款：结算流程按订单门店取「鲸有米」的会话，调 TaimiService.deduct(..., 'jingyoumi')
 *  - 退款：按原扣减业务号把积分退回鲸有米账户，台账仍落 taimi_point_log（payment_id 区分通道）
 * 与太米通道完全并行：两家的会话、台账、告警互不影响，只是共用一套协议代码。
 */
@Injectable()
export class JingyoumiChannel implements PaymentChannel {
  constructor(private taimi: TaimiService) {}

  channelCode() { return 'jingyoumi'; }

  async createPayment(): Promise<Record<string, any>> {
    throw new BizException(Code.PARAM_ERROR, '鲸有米积分不能直接向网关下单，请用订单收款（输入会员手机号）');
  }

  async query() { return { status: 'SUCCESS' as const }; }

  async refund(tradeNo: string, refundNo: string, amount: string): Promise<RefundResult> {
    if (!tradeNo) return { status: 'FAILED', message: '缺少鲸有米扣减业务号，无法退回积分' };
    const r = await this.taimi.refundPoints(tradeNo, refundNo, amount, 'jingyoumi');
    return r as RefundResult;
  }

  // 鲸有米同样没有退款结果查询接口，回 PROCESSING 交给人工核对
  async queryRefund(): Promise<RefundResult> {
    return { status: 'PROCESSING', message: '鲸有米未提供退款结果查询，请在鲸有米台账核对后人工确认' };
  }

  verifyNotify() { return false; }
}
