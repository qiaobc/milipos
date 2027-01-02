import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { RefundService } from './refund.service';

@ApiTags('退款')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('refunds')
export class RefundController {
  constructor(private service: RefundService) {}

  @Get('refundable/:orderId')
  @ApiOperation({ summary: '查询订单可退金额' })
  refundable(@Param('orderId') orderId: string) { return this.service.refundable(Number(orderId)); }

  @Post('apply')
  @RequirePerm('pos:refund', 'refund:list')
  @ApiOperation({ summary: '申请退款（幂等，默认自动审核执行）' })
  apply(@Body() body: any) { return this.service.apply(body); }

  @Post(':id/audit')
  @RequirePerm('pos:refund:audit', 'refund:list')
  @ApiOperation({ summary: '审核退款' })
  audit(@Param('id') id: string, @Body() body: { pass: boolean; reason?: string }) {
    return this.service.audit(Number(id), body.pass, body.reason);
  }

  @Post(':id/execute')
  @RequirePerm('pos:refund:audit', 'refund:list')
  @ApiOperation({ summary: '执行退款（失败可重试）' })
  execute(@Param('id') id: string) { return this.service.execute(Number(id)); }

  @Get('external/:extNo')
  @ApiOperation({ summary: '按 Win 端退款单号查询' })
  byExternal(@Param('extNo') extNo: string) { return this.service.byExternal(extNo); }

  @Get(':id')
  @ApiOperation({ summary: '退款详情' })
  detail(@Param('id') id: string) { return this.service.detail(Number(id)); }

  @Get()
  @ApiOperation({ summary: '退款单列表' })
  list(@Query('status') status?: string, @Query('page') page?: string, @Query('size') size?: string) {
    return this.service.list(status ? Number(status) : undefined, page ? Number(page) : 1, size ? Number(size) : 20);
  }
}
