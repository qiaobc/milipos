import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { PointsService } from './points.service';

@ApiTags('积分规则')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('points')
export class PointsController {
  constructor(private service: PointsService) {}

  // ---------- 获取规则 ----------
  @Get('rules')
  @RequirePerm('member:points')
  @ApiOperation({ summary: '积分获取规则列表' })
  listRules(@Query('keyword') keyword?: string) { return this.service.listRules(keyword); }

  @Post('rules')
  @RequirePerm('member:points')
  @ApiOperation({ summary: '新增积分获取规则' })
  createRule(@Body() body: any) { return this.service.saveRule(0, body); }

  @Put('rules/:id')
  @RequirePerm('member:points')
  @ApiOperation({ summary: '修改积分获取规则' })
  updateRule(@Param('id') id: string, @Body() body: any) { return this.service.saveRule(Number(id), body); }

  @Post('rules/:id/status')
  @RequirePerm('member:points')
  @ApiOperation({ summary: '启用/停用积分获取规则' })
  setRuleStatus(@Param('id') id: string, @Body() body: any) {
    return this.service.setRuleStatus(Number(id), Number(body?.status) === 1 ? 1 : 0);
  }

  @Delete('rules/:id')
  @RequirePerm('member:points')
  @ApiOperation({ summary: '删除积分获取规则' })
  removeRule(@Param('id') id: string) { return this.service.removeRule(Number(id)); }

  // ---------- 抵现规则 ----------
  @Get('deduct-rules')
  @RequirePerm('member:points')
  @ApiOperation({ summary: '积分抵现规则列表' })
  listDeduct() { return this.service.listDeduct(); }

  @Post('deduct-rules')
  @RequirePerm('member:points')
  @ApiOperation({ summary: '新增积分抵现规则' })
  createDeduct(@Body() body: any) { return this.service.saveDeduct(0, body); }

  @Put('deduct-rules/:id')
  @RequirePerm('member:points')
  @ApiOperation({ summary: '修改积分抵现规则' })
  updateDeduct(@Param('id') id: string, @Body() body: any) { return this.service.saveDeduct(Number(id), body); }

  @Post('deduct-rules/:id/status')
  @RequirePerm('member:points')
  @ApiOperation({ summary: '启用/停用积分抵现规则' })
  setDeductStatus(@Param('id') id: string, @Body() body: any) {
    return this.service.setDeductStatus(Number(id), Number(body?.status) === 1 ? 1 : 0);
  }

  @Delete('deduct-rules/:id')
  @RequirePerm('member:points')
  @ApiOperation({ summary: '删除积分抵现规则' })
  removeDeduct(@Param('id') id: string) { return this.service.removeDeduct(Number(id)); }

  // ---------- 公共 ----------
  @Get('scope-names')
  @RequirePerm('member:points')
  @ApiOperation({ summary: '范围名称回填' })
  scopeNames(@Query('scopeType') scopeType: string, @Query('ids') ids: string) {
    return this.service.scopeNames(Number(scopeType) || 0, ids ?? '');
  }

  @Get('pos-context')
  @RequirePerm('pos:points')
  @ApiOperation({ summary: '收银台积分上下文（可用积分 / 抵现规则 / 会员日）' })
  posContext(@Query('memberId') memberId: string) {
    return this.service.posContext(Number(memberId) || 0);
  }
}
