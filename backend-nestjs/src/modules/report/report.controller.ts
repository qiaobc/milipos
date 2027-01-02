import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ReportService } from './report.service';

@ApiTags('报表分析')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('report')
export class ReportController {
  constructor(private service: ReportService) {}

  @Get('sales-summary')
  @RequirePerm('report:sales')
  @ApiOperation({ summary: '销售汇总（按日 + 支付方式 + 汇总指标）' })
  salesSummary(@Query() q: any) { return this.service.salesSummary(q); }

  @Get('sales-analysis')
  @RequirePerm('report:analysis')
  @ApiOperation({ summary: '销售分析（按商品 / 分类 / 时段排行）' })
  salesAnalysis(@Query() q: any) { return this.service.salesAnalysis(q); }

  @Get('member-analysis')
  @RequirePerm('report:member')
  @ApiOperation({ summary: '会员分析（消费占比 + 新增 + 储值）' })
  memberAnalysis(@Query() q: any) { return this.service.memberAnalysis(q); }

  @Get('inventory-monthly')
  @RequirePerm('report:monthly')
  @ApiOperation({ summary: '进销存月报（期初 / 入库 / 出库 / 期末）' })
  inventoryMonthly(@Query() q: any) { return this.service.inventoryMonthly(q); }
}
