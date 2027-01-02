import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ProductStatusService } from './product-status.service';

@ApiTags('商品档案 · 商品状态设置')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('product-status')
export class ProductStatusController {
  constructor(private service: ProductStatusService) {}

  @Get('rules')
  @ApiOperation({ summary: '商品状态流转规则 + 各阶段数量 + 待确认数量' })
  rules() { return this.service.describe(); }

  @Put('rules')
  @RequirePerm('product:setting')
  @ApiOperation({ summary: '保存商品状态流转规则' })
  saveRules(@Body() body: any) { return this.service.saveRules(body); }

  @Post('scan')
  @RequirePerm('product:setting')
  @ApiOperation({ summary: '按规则扫描，生成待确认数据（自动模式直接流转）' })
  scan() { return this.service.scan(); }

  @Get('pending')
  @ApiOperation({ summary: '待确认数据（分页）' })
  pending(@Query() q: any) {
    return this.service.pendingList(q, Number(q.page) || 1, Number(q.size) || 20);
  }

  @Post('pending/:id/confirm')
  @RequirePerm('product:setting')
  @ApiOperation({ summary: '确认转换' })
  confirm(@Param('id') id: string) { return this.service.confirm(Number(id)); }

  @Post('pending/:id/ignore')
  @RequirePerm('product:setting')
  @ApiOperation({ summary: '忽略该条待确认' })
  ignore(@Param('id') id: string) { return this.service.ignore(Number(id)); }

  @Post('pending/confirm-all')
  @RequirePerm('product:setting')
  @ApiOperation({ summary: '全部确认' })
  confirmAll(@Body() body: any) { return this.service.confirmAll(body || {}); }

  @Post('set')
  @RequirePerm('product:setting')
  @ApiOperation({ summary: '批量设置商品状态（1新品 2正常 3停购 4停售 5淘汰）' })
  setStatus(@Body() body: any) {
    return this.service.setStatus(body?.productIds || [], Number(body?.status));
  }
}
