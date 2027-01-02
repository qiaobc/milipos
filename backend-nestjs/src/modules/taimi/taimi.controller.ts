import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { TaimiService } from './taimi.service';

/**
 * 积分通道（太米族）：太米积分 / 鲸有米 共用一套接口。
 * 2026-12-24 起所有接口都带 ch 参数（付款方式编码 TAIMI / JINGYOUMI），不传按太米处理，
 * 这样 Windows 收银台、安卓、老页面不改也能继续用。
 */
@ApiTags('支付 · 积分通道（太米 / 鲸有米）')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('taimi')
export class TaimiController {
  constructor(private service: TaimiService) {}

  /** 通道清单：后台/收银台按这个决定显示哪几家（含 Logo、是否启用、是否已配置） */
  @Get('channels')
  @RequirePerm('pos:sell')
  @ApiOperation({ summary: '积分通道清单（太米 / 鲸有米）' })
  channels() { return this.service.channels(); }

  @Get('status')
  @RequirePerm('system:payment')
  @ApiOperation({ summary: '积分通道配置与登录状态（ch=TAIMI/JINGYOUMI）' })
  status(@Query('ch') ch?: string) { return this.service.status(undefined, ch || 'TAIMI'); }

  @Post('captcha')
  @RequirePerm('system:payment')
  @ApiOperation({ summary: '取登录图形验证码（base64）' })
  captcha(@Body() body: { ch?: string; shopNo?: string; username?: string; password?: string }) {
    return this.service.captcha(
      { shopNo: body?.shopNo, username: body?.username, password: body?.password },
      undefined, body?.ch || 'TAIMI',
    );
  }

  @Post('login')
  @RequirePerm('system:payment')
  @ApiOperation({ summary: '人工输入验证码登录通道后台' })
  login(@Body() body: { verifyCode: string; ch?: string; shopNo?: string; username?: string; password?: string }) {
    return this.service.login(
      body?.verifyCode,
      { shopNo: body?.shopNo, username: body?.username, password: body?.password },
      undefined, body?.ch || 'TAIMI',
    );
  }

  @Get('member')
  @RequirePerm('pos:sell')
  @ApiOperation({ summary: '按手机号查积分会员与可抵金额（收银台用）' })
  member(@Query('phone') phone: string, @Query('ch') ch?: string) {
    return this.service.queryMember(phone, undefined, ch || 'TAIMI');
  }

  @Get('logs')
  @RequirePerm('system:payment', 'taimi:audit')
  @ApiOperation({ summary: '积分台账（扣减/退回，按通道隔离）' })
  logs(@Query() q: any) { return this.service.logs(q); }

  @Get('alerts')
  @RequirePerm('system:payment', 'taimi:audit')
  @ApiOperation({ summary: '积分告警汇总（待核对/失败/卡单/已扣未收满/金额不符/无归属）' })
  alerts(@Query('ch') ch?: string) { return this.service.alerts(ch || 'TAIMI'); }

  @Post('shopname')
  @RequirePerm('system:payment')
  @ApiOperation({ summary: '用已保存的登录重新读取店铺名（不需要验证码）' })
  async refreshShopName(@Body() body: { ch?: string }) {
    const name = await this.service.refreshShopName(undefined, true, body?.ch || 'TAIMI');
    return { shopName: name, ok: !!name };
  }

  @Post('logs/:id/verify')
  @RequirePerm('taimi:audit')
  @ApiOperation({ summary: '核对一条未知态台账（按已使用积分增量判断到底扣没扣）' })
  verify(@Param('id') id: string) { return this.service.verifyUnknown(Number(id)); }

  @Post('logs/:id/dispose')
  @RequirePerm('taimi:audit')
  @ApiOperation({ summary: '人工处置（确认已生效/确认未生效/作废），必须填原因并记录处置人' })
  dispose(@Param('id') id: string, @Body() body: any) { return this.service.dispose(Number(id), body || {}); }

  @Post('logs/:id/link-member')
  @RequirePerm('taimi:audit', 'member:list')
  @ApiOperation({ summary: '给无归属的台账补建/关联本地会员卡，并回填同手机号的历史行' })
  linkMember(@Param('id') id: string) { return this.service.linkMember(Number(id)); }

  @Get('reconcile')
  @RequirePerm('taimi:audit')
  @ApiOperation({ summary: '今日核对：收款/退回合计 + 失败/未知/卡单/已扣未收满/金额不符' })
  reconcile(@Query('date') date: string, @Query('ch') ch?: string) {
    return this.service.reconcile(date, ch || 'TAIMI');
  }

  // ---------- 收银台专用（收银员 pos:sell 即可，用于会话过期后现场重新登录） ----------
  @Get('pos/status')
  @RequirePerm('pos:sell')
  @ApiOperation({ summary: '收银台查积分通道登录状态' })
  posStatus(@Query('ch') ch?: string) { return this.service.posStatus(undefined, ch || 'TAIMI'); }

  @Get('pos/precheck')
  @RequirePerm('pos:sell')
  @ApiOperation({ summary: '收款前预检：通道是否启用、已登录、网络可达（结果缓存 15 秒）' })
  posPrecheck(@Query('ch') ch?: string) { return this.service.precheck(undefined, ch || 'TAIMI'); }

  @Post('pos/captcha')
  @RequirePerm('pos:sell')
  @ApiOperation({ summary: '收银台取图形验证码（可现场填账号密码并保存）' })
  posCaptcha(@Body() body: any) {
    return this.service.posCaptcha(body || {}, undefined, body?.ch || 'TAIMI');
  }

  @Post('pos/login')
  @RequirePerm('pos:sell')
  @ApiOperation({ summary: '收银台人工填验证码登录通道后台' })
  posLogin(@Body() body: any) {
    return this.service.posLogin(body || {}, undefined, body?.ch || 'TAIMI');
  }

  @Post('pos/keepalive')
  @RequirePerm('pos:sell')
  @ApiOperation({ summary: '收银台保活：定时访问通道后台，防止会话闲置过期' })
  posKeepalive(@Body() body: any) {
    return this.service.posKeepalive(undefined, body?.ch || 'TAIMI');
  }
}
