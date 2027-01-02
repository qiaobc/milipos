import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { PriceChangeService, PRICE_KINDS } from './price-change.service';

@ApiTags('零售 · 调价单')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('price-changes')
export class PriceChangeController {
  constructor(private service: PriceChangeService) {}

  @Get('price-types')
  @ApiOperation({ summary: '改价标识字典（零售价/会员价/进价/最低售价）' })
  priceTypes() {
    return PRICE_KINDS.map((t) => ({ key: t.key, name: t.name, col: t.col }));
  }

  @Get()
  @RequirePerm('retail:price')
  @ApiOperation({ summary: '调价单列表' })
  list(@Query() q: any) { return this.service.list(q); }

  @Post('price-preview')
  @RequirePerm('retail:price')
  @ApiOperation({ summary: '按门店取当前生效价（换门店/换标识后刷原价）' })
  pricePreview(@Body() body: any) { return this.service.pricePreview(body); }

  @Get('scale-items/by-no/:no')
  @ApiOperation({ summary: '按调价单号取传秤/价签商品（工具手输单号用）' })
  scaleItemsByNo(@Param('no') no: string) { return this.service.scaleItemsByNo(no); }

  @Get(':id/scale-items')
  @ApiOperation({ summary: '按单号取传秤/价签商品（桌面工具用，中文 key 直接吃）' })
  scaleItems(@Param('id') id: string) { return this.service.scaleItems(Number(id)); }

  @Get(':id')
  @RequirePerm('retail:price')
  @ApiOperation({ summary: '调价单详情' })
  detail(@Param('id') id: string) { return this.service.detail(Number(id)); }

  @Post()
  @RequirePerm('retail:price')
  @ApiOperation({ summary: '新建调价单' })
  create(@Body() body: any) { return this.service.create(body); }

  @Put(':id')
  @RequirePerm('retail:price')
  @ApiOperation({ summary: '修改调价单（待审核）' })
  update(@Param('id') id: string, @Body() body: any) { return this.service.update(Number(id), body); }

  @Post(':id/audit')
  @RequirePerm('retail:price')
  @ApiOperation({ summary: '审核调价单（写回商品价格）' })
  audit(@Param('id') id: string) { return this.service.audit(Number(id)); }

  @Post(':id/void')
  @RequirePerm('retail:price')
  @ApiOperation({ summary: '作废调价单' })
  void(@Param('id') id: string) { return this.service.void(Number(id)); }

  @Delete(':id')
  @RequirePerm('retail:price')
  @ApiOperation({ summary: '删除调价单（未审核）' })
  remove(@Param('id') id: string) { return this.service.remove(Number(id)); }
}
