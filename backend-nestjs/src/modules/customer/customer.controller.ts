import { Body, Controller, Get, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import * as QRCode from 'qrcode';
// bwip-js 只做一维条码（Code128），纯 JS 无原生依赖；放在服务端出图，H5 不用背 1MB 的条码库
// eslint-disable-next-line @typescript-eslint/no-var-requires
const bwipjs = require('bwip-js');
import type { Response } from 'express';
import { CustomerGuard } from './customer.guard';
import { CustomerService } from './customer.service';

/**
 * 顾客手机端（C 端 H5 /c）接口。
 * 全部免员工登录，登录态是「会员令牌」（payload 里 typ='m'），
 * 所以这里不挂 JwtGuard、不挂 RequirePerm——挂错一个就是顾客看后台数据。
 */
@ApiTags('顾客手机端')
@Controller('customer')
export class CustomerController {
  constructor(private service: CustomerService) {}

  @Post('login')
  @ApiOperation({ summary: '会员登录（会员号 / 手机号 / 卡号 + 密码）' })
  login(@Body() body: { account?: string; password?: string }) {
    return this.service.login(body?.account ?? '', body?.password ?? '');
  }

  @Post('change-password')
  @UseGuards(CustomerGuard)
  @ApiOperation({ summary: '修改密码（首次登录强制）' })
  changePassword(@Req() req: any, @Body() body: any) {
    return this.service.changePassword(
      Number(req.memberId), body?.oldPassword ?? '', body?.newPassword ?? '', body?.confirmPassword,
    );
  }

  @Get('me')
  @UseGuards(CustomerGuard)
  @ApiOperation({ summary: '会员中心：余额 / 积分 / 券数 / 签到状态' })
  me(@Req() req: any) {
    return this.service.profile(Number(req.memberId));
  }

  @Post('sign-in')
  @UseGuards(CustomerGuard)
  @ApiOperation({ summary: '每日签到' })
  signIn(@Req() req: any) {
    return this.service.signIn(Number(req.memberId));
  }

  @Get('orders')
  @UseGuards(CustomerGuard)
  @ApiOperation({ summary: '消费记录' })
  orders(@Req() req: any, @Query() q: any) {
    return this.service.orders(Number(req.memberId), Number(q?.page ?? 1), Number(q?.size ?? 10));
  }

  @Get('points-log')
  @UseGuards(CustomerGuard)
  @ApiOperation({ summary: '积分明细' })
  pointsLog(@Req() req: any, @Query() q: any) {
    return this.service.pointsLog(Number(req.memberId), Number(q?.page ?? 1), Number(q?.size ?? 10));
  }

  @Get('coupons')
  @UseGuards(CustomerGuard)
  @ApiOperation({ summary: '我的券包（1 未使用 / 2 已使用 / 3 已过期）' })
  coupons(@Req() req: any, @Query('status') status?: string) {
    return this.service.coupons(Number(req.memberId), Number(status ?? 1));
  }

  @Get('coupon-mall')
  @UseGuards(CustomerGuard)
  @ApiOperation({ summary: '积分兑券列表' })
  couponMall(@Req() req: any) {
    return this.service.couponMall(Number(req.memberId));
  }

  @Post('coupon-exchange')
  @UseGuards(CustomerGuard)
  @ApiOperation({ summary: '积分兑券' })
  exchange(@Req() req: any, @Body() body: any) {
    return this.service.exchange(Number(req.memberId), Number(body?.couponId));
  }

  @Get('sale-mall')
  @UseGuards(CustomerGuard)
  @ApiOperation({ summary: '券集市：现金可买的券' })
  saleMall(@Req() req: any) {
    return this.service.saleMall(Number(req.memberId));
  }

  @Post('sale-buy')
  @UseGuards(CustomerGuard)
  @ApiOperation({ summary: '券集市下单（balance 储值余额 / jucai 巨彩付）' })
  saleBuy(@Req() req: any, @Body() body: any) {
    return this.service.buySaleCoupon(
      Number(req.memberId), Number(body?.couponId), String(body?.payMode || 'balance'),
    );
  }

  @Get('sale-order/:orderNo')
  @UseGuards(CustomerGuard)
  @ApiOperation({ summary: '券集市订单支付状态（前端轮询）' })
  saleOrder(@Req() req: any, @Param('orderNo') orderNo: string) {
    return this.service.mallOrderStatus(Number(req.memberId), orderNo);
  }

  /**
   * 会员端入口二维码（门店打印贴台/印小票）。
   * 免登录：扫出来就是 /c/ 落地页，谁都能扫，不涉及任何会员数据。
   */
  @Get('entry-qr.png')
  @ApiOperation({ summary: '会员端入口二维码 PNG' })
  async entryQr(@Req() req: any, @Res() res: Response, @Query('size') size?: string) {
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const url = `${proto}://${host}/c/`;
    const px = Math.min(1024, Math.max(200, Number(size) || 640));
    const buf = await QRCode.toBuffer(url, { type: 'png', width: px, margin: 2, errorCorrectionLevel: 'M' });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Qr-Target', encodeURIComponent(url));
    res.end(buf);
  }

  /** 把一段 http(s) 链接渲染成二维码 PNG（券集市的聚合支付码走这里） */
  @Get('qr.png')
  @ApiOperation({ summary: '链接转二维码 PNG' })
  async qr(@Query('t') text: string, @Query('size') size: string, @Res() res: Response) {
    const s = String(text || '').trim();
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || s.length > 1024) {
      res.status(400).setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('参数不合法：只接受 http(s) 链接');
      return;
    }
    const px = Math.min(1024, Math.max(200, Number(size) || 480));
    const buf = await QRCode.toBuffer(s, { type: 'png', width: px, margin: 2, errorCorrectionLevel: 'M' });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=600');
    res.end(buf);
  }

  /**
   * 券码条形码 PNG（Code128）。顾客把手机屏幕递给收银员，用 1D 扫码枪直接读，
   * 不用手抄 16 位券号。只允许生成自己券包里的券，避免拿别人券号刷图。
   */
  @Get('coupon-barcode.png')
  @UseGuards(CustomerGuard)
  @ApiOperation({ summary: '券码条形码 PNG（Code128）' })
  async couponBarcode(@Req() req: any, @Query('code') code: string, @Query('scale') scale: string, @Res() res: Response) {
    const c = String(code || '').trim().toUpperCase();
    const { code: okCode } = await this.service.assertMyCouponCode(Number(req.memberId), c);
    const sc = Math.min(6, Math.max(2, Number(scale) || 3));
    try {
      const buf: Buffer = await bwipjs.toBuffer({
        bcid: 'code128',
        text: okCode,
        scale: sc,
        height: 18,
        // 不把号码印在条码里：号码由 H5 用分组大字单独显示，条码区保持纯黑条，
        // 1D 扫码枪扫屏幕时不会被文字干扰
        includetext: false,
        backgroundcolor: 'FFFFFF',
        paddingwidth: 8,
        paddingheight: 6,
        // 条码下方留一点白，避免贴边裁切
        barcolor: '000000',
      });
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'private, max-age=600');
      res.end(buf);
    } catch (e: any) {
      res.status(400).setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('条形码生成失败：' + (e?.message || ''));
    }
  }

  /** 券码二维码 PNG（2D 扫码枪/影像式扫码器读手机屏幕用） */
  @Get('coupon-qr.png')
  @UseGuards(CustomerGuard)
  @ApiOperation({ summary: '券码二维码 PNG' })
  async couponQr(@Req() req: any, @Query('code') code: string, @Query('size') size: string, @Res() res: Response) {
    const c = String(code || '').trim().toUpperCase();
    const { code: okCode } = await this.service.assertMyCouponCode(Number(req.memberId), c);
    const px = Math.min(720, Math.max(180, Number(size) || 420));
    const buf = await QRCode.toBuffer(okCode, { type: 'png', width: px, margin: 1, errorCorrectionLevel: 'M' });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.end(buf);
  }
}
