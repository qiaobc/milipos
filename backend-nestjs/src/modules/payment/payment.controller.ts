import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { PaymentService } from './payment.service';
import { PaymentReconcileService } from './payment-reconcile.service';
import { PaymentConfigCheckService } from './payment-config-check.service';
import { BizException, Code } from '../../common/result';
import { currentStoreId } from '../../common/context';

@ApiTags('支付')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('payments')
export class PaymentController {
  constructor(
    private service: PaymentService,
    private reconcile: PaymentReconcileService,
    private configCheck: PaymentConfigCheckService,
  ) {}

  @RequirePerm('pos:sell')
  @Post('create')
  @ApiOperation({ summary: '统一下单（B扫C扫码支付，巨彩付/聪明付款）' })
  create(@Body() body: { channel: string; orderNo: string; amount: string; storeId?: number; authCode?: string; subject?: string }) {
    return this.service.createPayment(body.channel, body.orderNo, body.amount, body.storeId ?? 0,
      { authCode: body.authCode, subject: body.subject });
  }

  @RequirePerm('pos:sell')
  @Post('qr')
  @ApiOperation({ summary: 'C扫B二维码支付（巨彩付/聪明付款）' })
  createQr(@Body() body: { channel: string; orderNo: string; amount: string; subject?: string; wayCode?: string }) {
    return this.service.createQr(body.channel, body.orderNo, body.amount, { subject: body.subject, wayCode: body.wayCode });
  }

  // P2-1：以前这个接口没有任何权限校验，任何登录用户拿一个通道交易号就能查交易详情。
  // 现在要求收款权限（能收款的人才需要查单核对）。
  @RequirePerm('pos:sell')
  @Get('query')
  @ApiOperation({ summary: '查询通道支付结果' })
  query(@Query('channel') channel: string, @Query('tradeNo') tradeNo: string) {
    return this.service.queryPayment(channel, tradeNo);
  }

  /**
   * P0-3 待核对支付：通道已扣款但本地记账失败（status=2）、或预登记后进程中断（status=0）。
   * 有了这张表，交易号不会随事务回滚一起消失，收银台二次扫码前能先查这里。
   */
  /**
   * 2026-12-27（1.34.8）收银台上报「等待超时、结果未确认」。
   * 顾客在手机上输密码常常超过收银台的等待上限，收银员不能一直干等；
   * 超时后由收银台调这里落一条待核对记录（status=3），后台「支付核对」能看到并跟进。
   * 同一笔通道流水重复上报只更新备注，不新增行。
   */
  @RequirePerm('pos:sell')
  @Post('waiting')
  @ApiOperation({ summary: '上报支付结果未确认（收银台等待超时）' })
  reportWaiting(@Body() body: { orderNo?: string; orderId?: number; channel: string; tradeNo: string; amount?: string | number; hint?: string; result?: string }) {
    return this.service.reportWaiting(body);
  }

  @RequirePerm('pos:sell')
  @Get('pending')
  @ApiOperation({ summary: '待核对支付（记账失败/中断的通道收款）' })
  listPending(@Query() q: any) {
    const status = q?.status != null && q.status !== '' ? Number(q.status) : undefined;
    const page = q?.page ? Number(q.page) : 1;
    const size = q?.size ? Math.min(100, Number(q.size)) : 20;
    return this.service.listPayPending(status, page, size);
  }

  /**
   * 2026-12-27（1.34.8）后台「支付核对」重新查通道并补记账。
   * 收银台超时上报的单，顾客其实付成功时点这个就能补记，不必回收银台重扫。
   */
  @RequirePerm('pos:sell')
  @Post('pending/reconfirm')
  @ApiOperation({ summary: '重新核对通道并补记账' })
  reconfirmPending(@Body() body: { id?: number }) {
    const id = Number(body?.id);
    if (!(id > 0)) throw new BizException(Code.PARAM_ERROR, '核对记录 id 不能为空');
    return this.service.reconfirmPending(id);
  }

  /**
   * 2026-12-27（1.36.1）后台定时自动核对的手动入口。
   * 定时器每 60 秒自己会跑；这里给排障和「马上补记」用，口径与定时器完全一致
   * （同一个 runOnce，门店范围按当前所选门店）。
   */
  @RequirePerm('pos:sell')
  @Post('pending/reconcile-all')
  @ApiOperation({ summary: '立即跑一轮自动核对（查通道→补记账/写明没收到钱）' })
  async reconcileAll(@Body() body: { limit?: number }) {
    const scoped = Number(currentStoreId()) || 0;
    return this.reconcile.runOnce({ storeId: scoped, limit: body?.limit });
  }

  /**
   * 2026-12-28（1.36.3）支付通道配置自检。
   * 后台「付款方式」页面上的配置到底能不能下单，用这个接口一眼看出来：
   * 缺商户号/应用ID/密钥会返回 error，缺回调地址/回调是本机地址返回 warn。
   * 只读，不写库；密钥类字段只报「有没有」，不回明文。
   * 权限沿用付款方式管理（payment:method），能配的人才能看。
   */
  @RequirePerm('payment:method')
  @Get('config-check')
  @ApiOperation({ summary: '支付通道配置自检（缺字段/回调异常清单）' })
  configCheckAll() {
    return this.configCheck.checkAll();
  }
}
