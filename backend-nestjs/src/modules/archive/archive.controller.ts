import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ArchiveService } from './archive.service';

@ApiTags('商品档案 · 基础资料')
@ApiBearerAuth()
@UseGuards(JwtGuard)
// 类别/品牌/单位维护属后台档案作业
@RequirePerm('product:category', 'product:brand', 'product:unit')
@Controller()
export class ArchiveController {
  constructor(private service: ArchiveService) {}

  // ---------- 商品类别（三级树） ----------
  @Get('product-categories/tree')
  @ApiOperation({ summary: '商品类别三级树' })
  categoryTree(@Query('keyword') keyword?: string) { return this.service.categoryTree(keyword); }

  @Get('product-categories/options')
  @ApiOperation({ summary: '商品类别扁平选项（带层级路径）' })
  categoryOptions() { return this.service.categoryOptions(); }

  // 1.36.1：类别维护只认「商品类别」这一项，别让只有品牌/单位的角色顺手改类别
  @RequirePerm('product:category')
  @Post('product-categories')
  @ApiOperation({ summary: '新增商品类别（最多三级）' })
  addCategory(@Body() body: any) { return this.service.createCategory(body); }

  @RequirePerm('product:category')
  @Put('product-categories/:id')
  @ApiOperation({ summary: '修改商品类别' })
  editCategory(@Param('id') id: string, @Body() body: any) { return this.service.updateCategory(Number(id), body); }

  @RequirePerm('product:category')
  @Delete('product-categories/:id')
  @ApiOperation({ summary: '删除商品类别' })
  removeCategory(@Param('id') id: string) { return this.service.deleteCategory(Number(id)); }

  // ---------- 商品品牌 ----------
  @Get('brands')
  @ApiOperation({ summary: '品牌查询' })
  brands(@Query('keyword') keyword?: string) { return this.service.listBrands(keyword); }

  @RequirePerm('product:brand')
  @Post('brands')
  @ApiOperation({ summary: '新增品牌（编码自动生成）' })
  addBrand(@Body() body: any) { return this.service.createBrand(body); }

  @RequirePerm('product:brand')
  @Put('brands/:id')
  @ApiOperation({ summary: '修改品牌' })
  editBrand(@Param('id') id: string, @Body() body: any) { return this.service.updateBrand(Number(id), body); }

  @RequirePerm('product:brand')
  @Delete('brands/:id')
  @ApiOperation({ summary: '删除品牌' })
  removeBrand(@Param('id') id: string) { return this.service.deleteBrand(Number(id)); }

  // ---------- 商品单位 ----------
  @Get('product-units')
  @ApiOperation({ summary: '单位查询' })
  units(@Query('keyword') keyword?: string) { return this.service.listUnits(keyword); }

  @RequirePerm('product:unit')
  @Post('product-units')
  @ApiOperation({ summary: '新增单位' })
  addUnit(@Body() body: any) { return this.service.createUnit(body); }

  @RequirePerm('product:unit')
  @Put('product-units/:id')
  @ApiOperation({ summary: '修改单位' })
  editUnit(@Param('id') id: string, @Body() body: any) { return this.service.updateUnit(Number(id), body); }

  @RequirePerm('product:unit')
  @Delete('product-units/:id')
  @ApiOperation({ summary: '删除单位' })
  removeUnit(@Param('id') id: string) { return this.service.deleteUnit(Number(id)); }
}
