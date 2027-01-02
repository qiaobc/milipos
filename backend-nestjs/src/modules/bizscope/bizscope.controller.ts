import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { BizScopeService } from './bizscope.service';

@ApiTags('商品档案 · 门店经营范围模板')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('biz-scope')
export class BizScopeController {
  constructor(private service: BizScopeService) {}

  @Get('list')
  @ApiOperation({ summary: '经营范围模板列表' })
  list(@Query() q: any) { return this.service.list(q?.keyword); }

  @Get('options')
  @ApiOperation({ summary: '类别/品牌/供应商/门店 下拉数据' })
  options() { return this.service.options(); }

  @Get('detail/:id')
  @ApiOperation({ summary: '模板详情（含规则与门店）' })
  detail(@Param('id') id: string) { return this.service.detail(Number(id)); }

  @Post('save')
  @RequirePerm('product:setting')
  @ApiOperation({ summary: '新建/保存模板（保存后自动重算生效商品）' })
  save(@Body() body: any) { return this.service.save(body || {}); }

  @Post('remove/:id')
  @RequirePerm('product:setting')
  @ApiOperation({ summary: '删除模板' })
  remove(@Param('id') id: string) { return this.service.remove(Number(id)); }

  @Post('rebuild/:id')
  @RequirePerm('product:setting')
  @ApiOperation({ summary: '重算单个模板的生效商品' })
  rebuild(@Param('id') id: string) { return this.service.rebuild(Number(id)); }

  @Post('rebuild-all')
  @RequirePerm('product:setting')
  @ApiOperation({ summary: '全部模板一起重算（批量导入商品后用）' })
  rebuildAll() { return this.service.rebuildAll(); }

  @Get('product/:id')
  @ApiOperation({ summary: '某商品在各模板里的归属状态' })
  ofProduct(@Param('id') id: string) { return this.service.ofProduct(Number(id)); }

  @Post('product-set')
  @RequirePerm('product:setting')
  @ApiOperation({ summary: '商品加入/排除某模板（action: include / exclude / auto）' })
  setProduct(@Body() body: any) {
    return this.service.setProductScope(
      Number(body?.productId), Number(body?.scopeId), body?.action,
    );
  }
}
