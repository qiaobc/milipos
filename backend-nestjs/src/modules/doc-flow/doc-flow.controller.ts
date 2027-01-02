import { Controller, Get, Post, Body, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { DocFlowService } from './doc-flow.service';

/**
 * 单据流转（后台菜单「财务中心 → 单据流转」）。
 *
 * 读接口给所有能看日志的人：meta / current / timeline / recent；
 * 写接口（统一流转）不挂固定权限码，权限在 doc-kinds.ts 里按动作声明，
 * 由服务内部逐动作校验 —— 因为「审核生效」和「作废」是两把不同的钥匙。
 */
@ApiTags('单据流转')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller()
export class DocFlowController {
  constructor(private service: DocFlowService) {}

  @Get('doc-flow/meta')
  @RequirePerm('system:log')
  @ApiOperation({ summary: '状态机字典：状态、动作、登记的单据类型' })
  meta() {
    return this.service.meta();
  }

  @Get('doc-flow/current')
  @RequirePerm('system:log')
  @ApiOperation({ summary: '按单号/主键查单据当前状态与可执行动作' })
  current(@Query('kind') kind: string, @Query('no') no: string) {
    return this.service.current(kind, no);
  }

  @Get('doc-flow/timeline')
  @RequirePerm('system:log')
  @ApiOperation({ summary: '单据流转轨迹（按单号）' })
  timeline(@Query('kind') kind: string, @Query('no') no: string) {
    return this.service.timeline(kind, no);
  }

  @Get('doc-flow/recent')
  @RequirePerm('system:log')
  @ApiOperation({ summary: '最近流转动态' })
  recent(@Query('limit') limit?: string) {
    return this.service.recent(Number(limit) || 20);
  }

  @Post('doc-flow/apply')
  @ApiOperation({ summary: '统一流转入口（受管单据：审核生效 / 作废）' })
  apply(@Body() body: any) {
    return this.service.apply(body || {});
  }

  @Post('doc-flow/backfill')
  @RequirePerm('system:log')
  @ApiOperation({ summary: '历史单轨迹补录（只补轨迹，不动业务数据和状态；幂等）' })
  backfill(@Body() body: any) {
    return this.service.backfill(body || {});
  }
}
