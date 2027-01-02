import { Injectable } from '@nestjs/common';
import { PaymentChannel } from './channel.interface';
import { CashChannel } from './channels/cash.channel';
import { JucaiChannel } from './channels/jucai.channel';
import { CongmingChannel } from './channels/congming.channel';
import { OfflineChannel } from './channels/offline.channel';
import { TaimiChannel } from './channels/taimi.channel';
import { JingyoumiChannel } from './channels/jingyoumi.channel';
import { BizException, Code } from '../../common/result';

@Injectable()
export class ChannelFactory {
  private channels = new Map<string, PaymentChannel>();

  constructor(cash: CashChannel, jucai: JucaiChannel, congming: CongmingChannel, taimi: TaimiChannel, jingyoumi: JingyoumiChannel) {
    this.register(cash);
    this.register(jucai);
    this.register(congming);
    // 太米积分：外部积分账户实时扣减，退货按金额折算退回积分
    this.register(taimi);
    // 鲸有米（OEM 太米）：同一套协议，独立站点/账号/台账
    this.register(jingyoumi);
    // 微信/支付宝/银行卡/储值：没有对接平台，走线下收付；注册后顾客退货才不会「系统繁忙」。
    // 其中储值(channel=balance)的收付本身在支付/退款服务里按会员余额流水记账。
    this.register(new OfflineChannel('wechat', '微信支付'));
    this.register(new OfflineChannel('alipay', '支付宝'));
    this.register(new OfflineChannel('card', '银行卡'));
    this.register(new OfflineChannel('balance', '会员储值'));
    // 券/积分：金额在订单里已折抵，通道侧只需「收付成功」，否则退货会抛未接入。
    this.register(new OfflineChannel('coupon', '优惠券'));
    this.register(new OfflineChannel('points', '积分'));
    // 其他：收银台/后台兜底通道（客户用没配置过的付款方式时落这一栏），
    // 没有这一条会在结算时报「支付通道 other 未接入」，整单收不了钱。
    this.register(new OfflineChannel('other', '其他'));
    // 扩展新通道：在此注册，或实现 PaymentChannel 后注入并 register
  }

  register(channel: PaymentChannel) {
    this.channels.set(channel.channelCode(), channel);
  }

  get(code: string): PaymentChannel {
    const ch = this.channels.get(code);
    if (!ch) throw new BizException(Code.PARAM_ERROR, `支付通道 ${code || '（空）'} 未接入`);
    return ch;
  }
}
