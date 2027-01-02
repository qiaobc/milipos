import { Body, Controller, Get, Param, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ReceiptReviewService } from './receipt-review.service';

@ApiTags('顾客评价')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller()
export class ReceiptReviewController {
  constructor(private service: ReceiptReviewService) {}

  @Get('receipt-reviews')
  @RequirePerm('receipt:review')
  @ApiOperation({ summary: '顾客评价列表 + 评分统计' })
  list(@Query() q: any) { return this.service.list(q); }

  @Get('receipt-reviews/stats')
  @RequirePerm('receipt:review')
  @ApiOperation({ summary: '顾客评价统计' })
  stats(@Query() q: any) { return this.service.stats(q); }

  @Put('receipt-reviews/:id/reply')
  @RequirePerm('receipt:review:edit')
  @ApiOperation({ summary: '回复评价' })
  reply(@Param('id') id: string, @Body() body: any) {
    return this.service.reply(Number(id), body?.reply);
  }

  @Put('receipt-reviews/:id/status')
  @RequirePerm('receipt:review:edit')
  @ApiOperation({ summary: '隐藏 / 恢复评价' })
  setStatus(@Param('id') id: string, @Body() body: any) {
    return this.service.setStatus(Number(id), body?.status);
  }

  /** 收银台打印小票前要一条本单评价链接（带令牌） */
  @Get('pos/review-url')
  @ApiOperation({ summary: '收银台：本单评价二维码地址' })
  posUrl(@Query('no') no: string, @Req() req: any) {
    return this.service.posUrl(no, req.headers['host'], req.protocol || 'http');
  }
}
