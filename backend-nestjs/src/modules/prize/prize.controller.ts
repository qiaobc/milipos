import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { PrizeService } from './prize.service';

@ApiTags('零售管理 · 兑奖台账与员工扣款')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('prize')
export class PrizeController {
  constructor(private service: PrizeService) {}

  @Get('records')
  @RequirePerm('prize:record')
  @ApiOperation({ summary: '兑奖台账（按门店/日期/商品/瓶盖状态筛选）' })
  records(@Query() q: any) { return this.service.records(q); }

  @Get('summary')
  @RequirePerm('prize:record')
  @ApiOperation({ summary: '兑奖汇总：瓶数、加价收入、待交瓶盖、按商品/供应商分组' })
  summary(@Query() q: any) { return this.service.summary(q); }

  @Get('deductions')
  @RequirePerm('prize:deduction')
  @ApiOperation({ summary: '员工扣款台账（瓶盖差额挂账）' })
  deductions(@Query() q: any) { return this.service.deductions(q); }

  @Post('deductions/:id/settle')
  @RequirePerm('prize:deduction:edit')
  @ApiOperation({ summary: '扣款结案：已扣款 / 已免除' })
  settle(@Param('id') id: string, @Body() body: any) {
    return this.service.settleDeduction(Number(id), Number(body?.status), String(body?.note ?? ''));
  }
}
