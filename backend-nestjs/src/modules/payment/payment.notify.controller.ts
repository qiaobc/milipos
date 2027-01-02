import { Body, Controller, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PaymentService } from './payment.service';

/**
 * 支付平台异步回调入口。
 *
 * 关键：这里**不能挂 JwtGuard**。巨彩/聪明付发起回调时只带自己的签名参数，
 * 不可能带本系统 token；挂了守卫会被 401 掉，导致「顾客付款成功、后台订单还是待支付」。
 * 安全性由通道验签（sign + 密钥）保证，验不过直接拒绝。
 */
@ApiTags('支付')
@Controller('payments')
export class PaymentNotifyController {
  constructor(private service: PaymentService) {}

  @Post('notify/:channel')
  @ApiOperation({ summary: '支付回调（验签 + 幂等落单，免登录）' })
  async notify(@Param('channel') channel: string, @Body() body: Record<string, string>) {
    await this.service.handleNotify(channel, body);
    // 巨彩要求回调应答纯文本 success，否则会重试 5 次（间隔 30 秒）
    return 'success';
  }
}
