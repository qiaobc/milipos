import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { PromotionService } from './promotion.service';

@ApiTags('促销方案')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('promotion')
export class PromotionController {
  constructor(private service: PromotionService) {}

  @Get('modes')
  @ApiOperation({ summary: '促销模式 / 促销方式定义' })
  modes() { return this.service.modes(); }

  @Get('list')
  @RequirePerm('promotion:list')
  @ApiOperation({ summary: '促销单列表（浏览态）' })
  list(@Query() q: any) { return this.service.list(q); }

  @Get('conflicts')
  @RequirePerm('promotion:list')
  @ApiOperation({ summary: '明细商品是否已有生效中的促销' })
  conflicts(@Query('ids') ids: string, @Query('excludeId') excludeId?: string) {
    return this.service.conflicts(ids, excludeId ? Number(excludeId) : undefined);
  }

  @Get(':id')
  @RequirePerm('promotion:list')
  @ApiOperation({ summary: '促销单详情（含商品明细）' })
  detail(@Param('id') id: string) { return this.service.detail(Number(id)); }

  @Post()
  @RequirePerm('promotion:add')
  @ApiOperation({ summary: '新增促销单' })
  create(@Body() body: any) { return this.service.create(body); }

  @Post('quote')
  @RequirePerm('pos:sell')
  @ApiOperation({ summary: '按促销规则试算购物车（会员价优先，member_stack 决定是否叠加）' })
  quote(@Body() body: any) { return this.service.quote(body); }

  @Put(':id')
  @RequirePerm('promotion:edit')
  @ApiOperation({ summary: '修改促销单' })
  update(@Param('id') id: string, @Body() body: any) { return this.service.update(Number(id), body); }

  @Post(':id/audit')
  @RequirePerm('promotion:audit')
  @ApiOperation({ summary: '促销单审核 / 反审核' })
  audit(@Param('id') id: string, @Body() body: any) {
    return this.service.audit(Number(id), body?.action === 'cancel' ? 'cancel' : 'audit');
  }

  @Delete(':id')
  @RequirePerm('promotion:del')
  @ApiOperation({ summary: '删除促销单（未审核）' })
  remove(@Param('id') id: string) { return this.service.remove(Number(id)); }
}
