import { Body, Controller, Get, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ReceiptReviewService } from './receipt-review.service';

/**
 * 顾客端公开接口（手机扫码后访问，不需要登录）：
 *   1. 评价 H5 打开时取本单信息（凭小票二维码里的 no + t 令牌）
 *   2. 提交评价
 *   3. 二维码 PNG（收银台/后台把真二维码贴进小票和预览）
 */
@ApiTags('顾客评价（公开）')
@Controller('public')
export class ReceiptReviewPublicController {
  constructor(private service: ReceiptReviewService) {}

  @Get('review/info')
  @ApiOperation({ summary: '评价页：本单信息（凭 no + t）' })
  info(@Query('no') no: string, @Query('t') t: string) {
    return this.service.info(no, t);
  }

  @Post('review/submit')
  @ApiOperation({ summary: '评价页：提交评价' })
  submit(@Body() body: any) {
    return this.service.submit(body);
  }

  /** 直接吐 PNG 二进制，绕过统一 JSON 包装 */
  @Get('qr.png')
  @ApiOperation({ summary: '二维码图片（?d=内容&s=像素宽）' })
  async qr(@Query('d') d: string, @Query('s') s: string, @Res() res: any) {
    const buf = await this.service.qrPng(d, Number(s));
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.end(buf);
  }
}
