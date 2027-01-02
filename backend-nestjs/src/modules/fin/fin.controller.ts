import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { FinService } from './fin.service';

/**
 * 账务中心（后台菜单「财务中心 → 账务中心」）。
 *
 * 读：台账 / 账户汇总 / 期间 / 对账 —— 只要能看到「往来账查询」就能看；
 * 写：回填、冲销、月结、反月结 —— 各自独立权限码，见 finance:*。
 */
@ApiTags('账务中心')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller()
export class FinController {
  constructor(private service: FinService) {}

  @Get('fin/ledger')
  @RequirePerm('finance:ledger')
  @ApiOperation({ summary: '账务台账（按期间/账户/来源类型筛选，含流入流出合计）' })
  list(@Query() q: any) {
    return this.service.list(q || {});
  }

  @Get('fin/summary')
  @RequirePerm('finance:ledger')
  @ApiOperation({ summary: '按账户与业务类型汇总' })
  summary(@Query() q: any) {
    return this.service.summary(q || {});
  }

  @Get('fin/periods')
  @RequirePerm('finance:ledger')
  @ApiOperation({ summary: '会计期间列表（打开 / 已月结）' })
  periods(@Query() q: any) {
    return this.service.periods(q || {});
  }

  @Get('fin/reconcile')
  @RequirePerm('finance:ledger')
  @ApiOperation({ summary: '对账：源表 vs 台账，逐账户比差额并给差异单号' })
  reconcile(@Query() q: any) {
    return this.service.reconcile(q || {});
  }

  @Get('fin/pending')
  @RequirePerm('finance:ledger')
  @ApiOperation({ summary: '待补记列表（记账异常 / 被月结挡住的分录留底）' })
  pending(@Query() q: any) {
    return this.service.pendingList(q || {});
  }

  @Post('fin/pending/retry')
  @RequirePerm('finance:ledger:post')
  @ApiOperation({ summary: '补记：把待补记录重新记进账务台账（不传 ids 则补全部待补）' })
  retryPending(@Body() body: any) {
    const b = body || {};
    const ids = Array.isArray(b.ids) ? b.ids.map((x: any) => Number(x)) : [];
    return this.service.pendingRetry(ids);
  }

  @Post('fin/pending/discard')
  @RequirePerm('finance:ledger:post')
  @ApiOperation({ summary: '忽略一笔待补记录（必须写原因）' })
  discardPending(@Body() body: any) {
    const b = body || {};
    return this.service.pendingDiscard(Number(b.id || 0), String(b.reason || ''));
  }

  @Post('fin/rebuild')  @RequirePerm('finance:ledger:post')
  @ApiOperation({ summary: '历史回填：把销售收款/退款/会员充值补成账务流水（幂等）' })
  rebuild(@Body() body: any) {
    return this.service.rebuild(body || {});
  }

  @Post('fin/reverse')
  @RequirePerm('finance:ledger:reverse')
  @ApiOperation({ summary: '冲销一张单的流水（红字，不删原账）' })
  reverse(@Body() body: any) {
    const b = body || {};
    return this.service.reverse(String(b.bizType || ''), String(b.bizNo || ''), String(b.reason || '手工冲销'));
  }

  @Post('fin/period/close')
  @RequirePerm('finance:period:close')
  @ApiOperation({ summary: '期间月结（对账不平默认拒绝，强结要填原因）' })
  close(@Body() body: any) {
    const b = body || {};
    return this.service.closePeriod(String(b.period || ''), !!b.force, String(b.note || ''));
  }

  @Post('fin/period/reopen')
  @RequirePerm('finance:period:close')
  @ApiOperation({ summary: '反月结（只能反最近一个已结期间，必须填原因）' })
  reopen(@Body() body: any) {
    const b = body || {};
    return this.service.reopenPeriod(String(b.period || ''), String(b.note || ''));
  }
}
