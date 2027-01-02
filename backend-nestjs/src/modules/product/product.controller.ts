import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ProductService } from './product.service';

@ApiTags('商品')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('products')
export class ProductController {
  constructor(private service: ProductService) {}

  @Get()
  @ApiOperation({ summary: '商品档案浏览（多条件筛选 + 分页）' })
  list(@Query() q: any) {
    return this.service.list({
      keyword: q.keyword, name: q.name, barcode: q.barcode, mnemonic: q.mnemonic, sku: q.sku,
      categoryId: q.categoryId ? Number(q.categoryId) : undefined,
      brandId: q.brandId ? Number(q.brandId) : undefined,
      supplierId: q.supplierId ? Number(q.supplierId) : undefined,
      status: q.status, statuses: q.statuses, businessType: q.businessType, priceType: q.priceType,
      displayFlag: q.displayFlag, pointsFlag: q.pointsFlag, freshFlag: q.freshFlag, attr: q.attr,
      dateFrom: q.dateFrom, dateTo: q.dateTo,
      // 库存门店：空/0 = 全部门店（库存按门店分行展示）
      storeId: q.storeId ? Number(q.storeId) : 0,
      // 自定义字段筛选（1.31）：URL 上传 JSON 串，服务层负责解析与正则校验
      ext: q.ext,
    }, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
  }

  @Get('scale-list')
  @ApiOperation({ summary: '生鲜商品清单（传秤/价签工具全量下发用）' })
  scaleList() { return this.service.scaleList(); }

  @Get('sync/all')
  @ApiOperation({ summary: '商品下发（默认全部；带 page/size 时分页返回）' })
  syncAll(@Query('page') page?: string, @Query('size') size?: string) {
    return this.service.syncAll(
      page != null && page !== '' ? Number(page) : undefined,
      size != null && size !== '' ? Number(size) : undefined,
    );
  }

  @Get('barcode/:barcode')
  @ApiOperation({ summary: '扫码查询商品' })
  byBarcode(@Param('barcode') barcode: string) { return this.service.getByBarcode(barcode); }

  @Get('next-fresh-barcode')
  @ApiOperation({ summary: '预览下一个生鲜商品5位条码（不占用序号，保存时才递增）' })
  nextFreshBarcode() { return this.service.peekFreshBarcode(); }

  @Get('gen-barcode')
  @ApiOperation({ summary: '生成国际条码：fresh=1 返回生鲜5位码，否则随机 EAN-13' })
  genBarcode(@Query('fresh') fresh?: string) {
    return this.service.genBarcode(String(fresh ?? '') === '1');
  }

  @Get(':id')
  @ApiOperation({ summary: '商品详情（含多包装）' })
  detail(@Param('id') id: string) { return this.service.detail(Number(id)); }

  @Get(':id/packages')
  @ApiOperation({ summary: '商品多包装列表（开单/入库弹窗按需取）' })
  packages(@Param('id') id: string) { return this.service.packagesOf(Number(id)); }

  @Get(':id/grades')
  @ApiOperation({ summary: '生鲜分级：等级列表' })
  grades(@Param('id') id: string) { return this.service.gradesOf(Number(id)); }

  @Get(':id/store-prices')
  @RequirePerm('product:list')
  @ApiOperation({ summary: '门店价格：调价单按门店生效后的价格（只读）' })
  storePrices(@Param('id') id: string) { return this.service.storePricesOf(Number(id)); }

  @Get(':id/store-suppliers')
  @RequirePerm('product:list')
  @ApiOperation({ summary: '门店供应商：各门店实际使用的供应商（总部默认 / 入库自动 / 手工指定）' })
  storeSuppliers(@Param('id') id: string) { return this.service.storeSuppliersOf(Number(id)); }

  @Put(':id/store-suppliers/:storeId')
  @RequirePerm('product:edit')
  @ApiOperation({ summary: '门店供应商：手工指定某门店的供应商，supplierId=0 取消指定' })
  setStoreSupplier(@Param('id') id: string, @Param('storeId') storeId: string, @Body() body: any) {
    return this.service.setStoreSupplier(Number(id), Number(storeId), Number(body?.supplierId || 0));
  }

  @Put(':id/grades')
  @RequirePerm('product:edit')
  @ApiOperation({ summary: '生鲜分级：保存等级（整体覆盖）' })
  saveGrades(@Param('id') id: string, @Body() body: any) {
    return this.service.saveGrades(Number(id), body?.grades ?? body ?? []);
  }

  @Post()
  @RequirePerm('product:edit')
  @ApiOperation({ summary: '新增商品档案' })
  add(@Body() body: any) { return this.service.createProduct(body); }

  @Put(':id')
  @RequirePerm('product:edit')
  @ApiOperation({ summary: '修改商品档案' })
  edit(@Param('id') id: string, @Body() body: any) { return this.service.updateProduct(Number(id), body); }

  @Delete(':id')
  @RequirePerm('product:edit')
  @ApiOperation({ summary: '删除商品档案' })
  remove(@Param('id') id: string) { return this.service.deleteProduct(Number(id)); }
}
