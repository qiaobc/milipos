import { Body, Controller, Post, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { FusionPosService } from './fusion-pos.service';

/**
 * 新萤火虫 FusionPOS「对接方实现」的四个接口 —— 平台调用我们，不挂 JwtGuard，
 * 用应用密钥 sign 验签；返回体也带 sign。地址由客户经理在平台侧配置。
 *
 * 与旧的 /payments/*（聪明付 micropay/prepay/query）是两套，互不影响。
 */
@ApiTags('融合POS · 平台回调（免登录）')
@Controller('fusion')
export class FusionPosOpenController {
  constructor(private svc: FusionPosService) {}

  @Post('order')
  @ApiOperation({ summary: '2-9 条码支付下单（平台调用）' })
  async order(@Body() body: any, @Res() res: Response) {
    res.json(await this.svc.order(body || {}));
  }

  @Post('query')
  @ApiOperation({ summary: '2-10 订单查询（平台调用）' })
  async query(@Body() body: any, @Res() res: Response) {
    res.json(await this.svc.query(body || {}));
  }

  @Post('refund')
  @ApiOperation({ summary: '2-11 退款（平台调用）' })
  async refund(@Body() body: any, @Res() res: Response) {
    res.json(await this.svc.refund(body || {}));
  }

  @Post('refundquery')
  @ApiOperation({ summary: '2-12 退款查询（平台调用）' })
  async refundQuery(@Body() body: any, @Res() res: Response) {
    res.json(await this.svc.refundQuery(body || {}));
  }

  @Post('auth-callback')
  @ApiOperation({ summary: '2-13 授权结果回调（平台调用，须返回 {"result_code":"success"}）' })
  async authCallback(@Body() body: any, @Res() res: Response) {
    res.json(await this.svc.authCallback(body || {}));
  }
}
