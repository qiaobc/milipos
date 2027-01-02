import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { GiftCardService } from './gift-card.service';

@ApiTags('礼品卡')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('gift-cards')
export class GiftCardController {
  constructor(private service: GiftCardService) {}

  @Get()
  @RequirePerm('member:gift')
  @ApiOperation({ summary: '礼品卡列表（卡号 / 余额 / 状态）' })
  list(@Query() q: any) {
    return this.service.list({ keyword: q.keyword, status: q.status, page: q.page, size: q.size });
  }

  @Post('issue')
  @RequirePerm('member:gift:issue')
  @ApiOperation({ summary: '批量发卡（只建空卡，待售状态）' })
  issue(@Body() body: any) { return this.service.issue(body); }

  @Post(':id/sale')
  @RequirePerm('member:gift:issue')
  @ApiOperation({ summary: '售卡（收款走会员充值，钱进卡里）' })
  sale(@Param('id') id: string, @Body() body: any) { return this.service.sale(Number(id), body); }

  @Post(':id/void')
  @RequirePerm('member:gift:void')
  @ApiOperation({ summary: '作废礼品卡（余额必须为 0）' })
  voidCard(@Param('id') id: string, @Body() body: any) {
    return this.service.voidCard(Number(id), body?.reason);
  }
}
