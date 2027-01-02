import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { detectClientSource, detectClientPlatform } from '../../common/client-source';
import { requestContext } from '../../common/context';
import { OrderService, CreateOrderRequest } from './order.service';

@ApiTags('订单')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('orders')
export class OrderController {
  constructor(private service: OrderService) {}

  @Post()
  @RequirePerm('pos:sell', 'order:list')
  @ApiOperation({ summary: '开单（externalNo 幂等）' })
  create(@Body() body: CreateOrderRequest, @Req() req: any) {
    // 来源（Web 收银台 / 安卓收款机 / Windows 收银台）：客户端显式声明优先，
    // 否则按 UA 判断，再不行落到本接口的默认来源 Web 收银台。
    // 设备号（3 位）由客户端头 X-Device-No 带上，用于拼纯数字单号。
    const deviceNo = String(req?.headers?.['x-device-no'] || '').trim() || undefined;
    // 设备标识（令牌里的 cid）用来把安卓收款机与自助收款机分开
    // 细分平台（安卓 Chrome / iOS Safari…）：网页收银专用的展示字段，真机与 Windows 收银台为空
    return this.service.create({
      ...body,
      source: body?.source || detectClientSource(req, 'WEB', requestContext.getStore()?.clientId),
      sourcePlatform: body?.sourcePlatform || detectClientPlatform(req),
      deviceNo: body?.deviceNo || deviceNo,
    });
  }

  @Post('pay')
  @RequirePerm('pos:sell', 'order:list')
  @ApiOperation({ summary: '支付确认（幂等）' })
  pay(@Body() body: {
    orderId: number; channel: string; paidAmount: number; channelTradeNo?: string;
    /** 太米积分：顾客手机号（服务端按手机号实时复核积分并扣减） */
    taimiPhone?: string;
    /** 外币收款：顾客实付外币金额（人民币金额由服务端按库中汇率重算，不信前端算的汇率） */
    fxAmount?: number;
    fxCurrency?: string;
    /**
     * 钱包类型（1.35.0）：扫码收款时顾客用的微信/支付宝/云闪付。
     * 收银台优先用通道返回的 wayCode，通道没给就按付款码前缀预判；
     * 服务端会再过白名单，脏值写 null（统计页按它分项）。
     */
    wallet?: string;
  }) {
    return this.service.pay(Number(body.orderId), body.channel, body.channelTradeNo, Number(body.paidAmount),
      { taimiPhone: body.taimiPhone, fxAmount: body.fxAmount, fxCurrency: body.fxCurrency, wallet: body.wallet });
  }

  @Get('no/:orderNo')
  @ApiOperation({ summary: '按订单号查询' })
  byNo(@Param('orderNo') orderNo: string) { return this.service.getByOrderNo(orderNo); }

  @Post(':id/cancel')
  @RequirePerm('pos:sell', 'order:list')
  @ApiOperation({ summary: '取消未收款订单（退券，已收款订单需走退货退款）' })
  cancel(@Param('id') id: string, @Body() body: { reason?: string }) {
    return this.service.cancelOrder(Number(id), body?.reason);
  }

  @Get('payment-options')
  @ApiOperation({ summary: '流水里出现过的付款方式（下拉用）' })
  paymentOptions() { return this.service.paymentOptions(); }

  @Get(':id')
  @ApiOperation({ summary: '订单详情' })
  detail(@Param('id') id: string) { return this.service.detail(Number(id)); }

  @Get()
  @ApiOperation({ summary: '订单分页列表（支持门店/收银员/状态/付款方式/商品/会员/金额/日期筛选）' })
  list(@Query() q: any) {
    return this.service.list({
      storeId: q.storeId != null && Number(q.storeId) > 0 ? Number(q.storeId) : undefined,
      cashierId: q.cashierId != null && Number(q.cashierId) > 0 ? Number(q.cashierId) : undefined,
      status: q.status != null && q.status !== '' ? Number(q.status) : undefined,
      paymentMethod: q.paymentMethod || undefined,
      source: q.source || undefined,
      // 网页收银的细分平台（安卓 Chrome / iOS Safari / Windows Edge / 安卓 微信内置），1.52.0 起可单独筛
      sourcePlatform: q.sourcePlatform || undefined,
      product: q.product || undefined,
      member: q.member || undefined,
      keyword: q.keyword || undefined,
      amountMin: q.amountMin != null && q.amountMin !== '' ? Number(q.amountMin) : undefined,
      amountMax: q.amountMax != null && q.amountMax !== '' ? Number(q.amountMax) : undefined,
      dateFrom: q.dateFrom || undefined,
      dateTo: q.dateTo || undefined,
    }, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
  }
}
