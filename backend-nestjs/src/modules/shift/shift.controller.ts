import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ShiftService } from './shift.service';

@ApiTags('交班管理')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('shift')
export class ShiftController {
  constructor(private service: ShiftService) {}

  @Get('list')
  @RequirePerm('shift:list')
  @ApiOperation({ summary: '交班记录（收银台关班写入，后台只读汇总）' })
  list(@Query() q: any) { return this.service.list(q); }

  @Get('by-cashier')
  @RequirePerm('shift:list')
  @ApiOperation({ summary: '按收银员汇总当日收款（含未归班次数）' })
  byCashier(@Query() q: any) { return this.service.byCashier(q); }

  @Get('cashiers')
  @RequirePerm('shift:list')
  @ApiOperation({ summary: '收银员下拉' })
  cashiers() { return this.service.cashiers(); }

  /* 下面三个给收银台（.exe）用：后台页面不提供交班按钮 */

  @Get('current')
  @ApiOperation({ summary: '当前收银员未关的班次' })
  current() { return this.service.current(); }

  @RequirePerm('pos:shift')
  @Post('open')
  @ApiOperation({ summary: '开班（收银台调，重复调用复用同一班次）' })
  open(@Body() body: any) { return this.service.open(body); }

  @RequirePerm('pos:shift')
  @Post(':id/close')
  @ApiOperation({ summary: '关班结算（收银台调，当班销售单自动归班）' })
  close(@Param('id') id: string, @Body() body: any) {
    return this.service.close(Number(id), body);
  }
}
