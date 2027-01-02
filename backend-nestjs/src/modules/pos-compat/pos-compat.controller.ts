import { Body, Controller, Get, Param, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { detectClientSource } from '../../common/client-source';
import { requestContext } from '../../common/context';
import { PosCompatService } from './pos-compat.service';

/**
 * Windows 收银台（.exe）兼容入口。
 * 路径与老 ERP 的 /api/pos/* 完全一致，客户端只要把后台地址指过来就能用，
 * 不用改一行 WPF 代码；权限、限价、库存、日志全部走本系统原有服务端校验。
 */
@ApiTags('收银台兼容层')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller()
export class PosCompatController {
  constructor(private service: PosCompatService) {}

  @Get('pos/products')
  @ApiOperation({ summary: '商品下发（分页，ERP 字段口径）' })
  products(@Query() q: any) {
    return this.service.products(q);
  }

  @Get('pos/categories')
  @ApiOperation({ summary: '全量商品分类' })
  categories() {
    return this.service.categories();
  }

  @Get('pos/config')
  @ApiOperation({ summary: '收银台显示配置' })
  config() {
    return this.service.config();
  }

  @Put('pos/config')
  @RequirePerm('pos:settings', 'pos:sell')
  @ApiOperation({ summary: '保存收银台显示配置' })
  saveConfig(@Body() body: any) {
    return this.service.saveConfig(body);
  }

  @Get('pos/perms')
  @ApiOperation({ summary: '收银员按钮权限（细分权限下发）' })
  perms() {
    return this.service.perms();
  }

  @Get('pay-method/list')
  @ApiOperation({ summary: '收银台可用支付方式' })
  payMethods() {
    return this.service.payMethods();
  }

  @Post('pos/checkout')
  @ApiOperation({ summary: '收银台收款上报（开单 + 支付）' })
  checkout(@Body() body: any, @Req() req: any) {
    // Windows 收银台默认来源；安卓收款机（Flutter/Dart UA 或 android 声明）自动识别为 ANDROID；
    // ★ 自助收款机和安卓收款机只差设备标识：令牌里的 cid 是 SELF_ 开头就判成 SELF（自助收款机）
    const clientId = requestContext.getStore()?.clientId;
    return this.service.checkout(body, detectClientSource(req, 'WINDOWS', clientId), req, clientId);
  }

  @Get('pos/orders/lookup')
  @ApiOperation({ summary: '按小票号/单号查订单' })
  lookup(@Query('no') no: string) {
    return this.service.lookup(no);
  }

  @Get('pos/orders/detail')
  @ApiOperation({ summary: '按小票号/单号看订单明细（单品退用，含每行可退数量）' })
  orderDetail(@Query('no') no: string) {
    return this.service.orderDetail(no);
  }

  @Post('pos/orders/:id/return')
  @ApiOperation({ summary: '退货（整单 / 单品：body.items=[{orderItemId,refundQty}]）' })
  returnOrder(@Param('id') id: string, @Body() body: any) {
    return this.service.returnOrder(Number(id), body);
  }

  @Get('pos/today')
  @ApiOperation({ summary: '今日汇总' })
  today() {
    return this.service.today();
  }

  @Get('pos/product/by-code')
  @ApiOperation({ summary: '按条码/自编码取单个商品' })
  byCode(@Query('code') code: string) {
    return this.service.byCode(code);
  }

  @Post('pos/goods/quick-create')
  @RequirePerm('pos:goods:create', 'pos:sell')
  @ApiOperation({ summary: '收银台扫码建档' })
  quickCreate(@Body() body: any) {
    return this.service.quickCreate(body);
  }

  @Get('pos/promotions')
  @ApiOperation({ summary: '当前生效的促销活动（收银台挂单页标促销角标用）' })
  promotions() { return this.service.promotions(); }

  @Post('pos/promotion/calc')
  @ApiOperation({ summary: '促销试算（收银台购物车预览，金额以服务端为准）' })
  promotionCalc(@Body() body: any) { return this.service.promotionCalc(body); }

  @Get('pos/point-rule')
  @ApiOperation({ summary: '积分规则（多少元积一分、抵扣比例、是否按会员日翻倍）' })
  pointRule() { return this.service.pointRule(); }

  @Get('pos/screen')
  @ApiOperation({ summary: '副屏/客显配置（欢迎语、二维码、推广位，未配置返回默认）' })
  screen() { return this.service.screen(); }

  @Get('pos/recommend')
  @ApiOperation({ summary: '结算页推荐商品（按历史销量与商品状态筛，空则返回空数组）' })
  recommend() { return this.service.recommend(); }

  @Get('pos/shift/current')
  @ApiOperation({ summary: '当前进行中的班次（没有返回 null）' })
  shiftCurrent() { return this.service.shiftCurrent(); }

  @Post('pos/shift/open')
  @ApiOperation({ summary: '开班（幂等：已有班次直接返回）' })
  shiftOpen(@Body() body: any) { return this.service.shiftOpen(body); }

  @Post('pos/shift/close')
  @ApiOperation({ summary: '交班（单数/营业额由服务端按班次区间重算）' })
  shiftClose(@Body() body: any) { return this.service.shiftClose(body); }

  @Get('pos/shift/prize-summary')
  @ApiOperation({ summary: '交班前预览：本班兑奖瓶数/加价金额/应交瓶盖' })
  shiftPrizePreview() { return this.service.shiftPrizePreview(); }

  @Get('member/usable-coupons/:id')
  @ApiOperation({ summary: '某会员当前可用的优惠券（收银台「用优惠券」弹窗右侧列表）' })
  coupons(@Param('id') id: string) { return this.service.coupons(); }

  /* ---------- 老 PHP 端点：日志上报 / 店名 ----------
     ⚠️ version.php / download.php 已挪到 pos-upgrade.controller.ts（免登录）：
     收银台在登录前就要查新版，令牌过期时不能因此查不到。 */

  @Post('log.php')
  @ApiOperation({ summary: '收银台设备日志上报 / 收银操作日志批量上报（action=batch）' })
  clientLog(@Body() body: any) {
    return this.service.clientLog(body);
  }

  /** 收银台「同步诊断」：GET log.php?action=ping → {ok:true, tables:true|false} */
  @Get('log.php')
  @ApiOperation({ summary: '收银日志接口连通性自检（表是否就绪）' })
  logPing(@Query('action') action: string) {
    if (String(action || '').toLowerCase() === 'ping') return this.service.cashierLogPing();
    return { ok: true };
  }

  @Post('syslog.php')
  @ApiOperation({ summary: '收银台系统日志上报 / 连通性探测' })
  clientSyslog(@Body() body: any) {
    return this.service.clientLog(body);
  }

  @Get('shop/support')
  @ApiOperation({ summary: '收银台登录后取门店名（老 PHP 口径）' })
  shopSupport() {
    return this.service.shopSupport();
  }
}
