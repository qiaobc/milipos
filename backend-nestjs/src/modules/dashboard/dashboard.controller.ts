import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { DashboardService } from './dashboard.service';

@ApiTags('仪表盘')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('dashboard')
export class DashboardController {
  constructor(private service: DashboardService) {}

  @Get('overview')
  @ApiOperation({ summary: '首页经营概览（今日/昨日/本周/本月/自定义 + 环比）' })
  overview(
    @Query('range') range?: string,
    @Query('start') start?: string,
    @Query('end') end?: string,
  ) {
    const r = (['today', 'yesterday', 'week', 'month', 'custom'].includes(String(range)) ? range : 'today') as any;
    return this.service.overview(r, start, end);
  }

  @Get('alerts')
  @ApiOperation({ summary: '首页消息提醒：库存/效期/商品状态/促销/生日/退款' })
  alerts() {
    return this.service.alerts();
  }

  @Get('pending')
  @ApiOperation({ summary: '首页待审核单据' })
  pending() {
    return this.service.pending();
  }

  @Get('top')
  @ApiOperation({ summary: '销售额 TOP10（类别/商品/门店/付款方式）' })
  top(@Query('dim') dim?: string, @Query('days') days?: string) {
    const d = ['product', 'category', 'store', 'channel'].includes(String(dim)) ? String(dim) : 'product';
    return this.service.top(d, days ? Number(days) : 7);
  }

  @Get('summary')
  @ApiOperation({ summary: '今日经营概览' })
  summary() { return this.service.summary(); }

  @Get('trend')
  @ApiOperation({ summary: '近7日营业额趋势' })
  trend() { return this.service.trend7d(); }

  @Get('trend-hours')
  @ApiOperation({ summary: '分时营业额（今日/昨日，手机端趋势分析）' })
  trendHours(@Query('range') range?: string) {
    return this.service.trendHours(String(range) === 'yesterday' ? 'yesterday' : 'today');
  }

  @Get('payment-mix')
  @ApiOperation({ summary: '支付方式占比' })
  paymentMix() { return this.service.paymentMix(); }

  @Get('reminders')
  @ApiOperation({ summary: '首页提醒：临期商品 / 会员生日（默认未来30天）' })
  reminders(@Query('days') days?: string) { return this.service.reminders(days ? Number(days) : 30); }
}
