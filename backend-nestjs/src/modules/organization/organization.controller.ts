import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { OrganizationService } from './organization.service';

@ApiTags('档案管理')
@ApiBearerAuth()
@UseGuards(JwtGuard)
// 门店/仓库/付款方式维护属后台作业；收银台需要的下拉与通道参数在方法上单独放行
@RequirePerm('store:list', 'warehouse:list', 'payment:method', 'system:config')
@Controller()
export class OrganizationController {
  constructor(private service: OrganizationService) {}

  // ---------- 门店档案 ----------
  @Get('store-types')
  @RequirePerm('pos:cashier', 'store:list') // 收银台装机/登录也要读门店类型字典
  @ApiOperation({ summary: '门店类型、机构属性、机构类别选项' })
  storeOptionsMeta() {
    return {
      types: this.service.storeTypes(),
      properties: this.service.storeProperties(),
      categories: this.service.storeCategories(),
    };
  }

  @Get('stores/options')
  @RequirePerm('pos:cashier', 'store:list') // 收银台顶部门店下拉
  @ApiOperation({ summary: '门店下拉选项' })
  storeOptions() { return this.service.storeOptions(); }

  @Get('stores')
  @ApiOperation({ summary: '门店档案分页查询' })
  stores(@Query() q: any) { return this.service.listStores(q); }

  @RequirePerm('store:list')
  @Post('stores')
  @ApiOperation({ summary: '新增门店' })
  addStore(@Body() body: any) { return this.service.createStore(body); }

  @RequirePerm('store:list')
  @Put('stores/:id')
  @ApiOperation({ summary: '修改门店' })
  editStore(@Param('id') id: string, @Body() body: any) { return this.service.updateStore(Number(id), body); }

  @RequirePerm('store:list')
  @Patch('stores/:id/status')
  @ApiOperation({ summary: '门店启用/停用' })
  patchStoreStatus(@Param('id') id: string, @Body() body: any) {
    return this.service.setStoreStatus(Number(id), Number(body?.status));
  }

  @RequirePerm('store:list')
  @Delete('stores/:id')
  @ApiOperation({ summary: '删除门店' })
  removeStore(@Param('id') id: string) { return this.service.deleteStore(Number(id)); }

  // ---------- 仓库信息 ----------
  @Get('warehouse-categories')
  @ApiOperation({ summary: '仓库类型选项' })
  warehouseCategories() { return this.service.warehouseCategories(); }

  @Get('warehouses')
  @ApiOperation({ summary: '仓库信息分页查询' })
  warehouses(@Query() q: any) { return this.service.listWarehouses(q); }

  @RequirePerm('warehouse:list')
  @Post('warehouses')
  @ApiOperation({ summary: '新增仓库' })
  addWarehouse(@Body() body: any) { return this.service.createWarehouse(body); }

  @RequirePerm('warehouse:list')
  @Put('warehouses/:id')
  @ApiOperation({ summary: '修改仓库' })
  editWarehouse(@Param('id') id: string, @Body() body: any) { return this.service.updateWarehouse(Number(id), body); }

  @RequirePerm('warehouse:list')
  @Delete('warehouses/:id')
  @ApiOperation({ summary: '删除仓库' })
  removeWarehouse(@Param('id') id: string) { return this.service.deleteWarehouse(Number(id)); }

  // ---------- 付款方式 ----------
  @Get('payment-methods')
  @ApiOperation({ summary: '付款方式分页查询' })
  paymentMethods(@Query() q: any) { return this.service.listPaymentMethods(q); }

  @RequirePerm('payment:method')
  @Post('payment-methods')
  @ApiOperation({ summary: '新增付款方式' })
  addPaymentMethod(@Body() body: any) { return this.service.createPaymentMethod(body); }

  @RequirePerm('payment:method')
  @Put('payment-methods/:id')
  @ApiOperation({ summary: '修改付款方式（系统默认仅允许配置开关）' })
  editPaymentMethod(@Param('id') id: string, @Body() body: any) {
    return this.service.updatePaymentMethod(Number(id), body);
  }

  @RequirePerm('payment:method')
  @Delete('payment-methods/:id')
  @ApiOperation({ summary: '删除付款方式（系统默认禁止）' })
  removePaymentMethod(@Param('id') id: string) { return this.service.deletePaymentMethod(Number(id)); }

  @Get('payment-methods/:id/stores')
  @ApiOperation({ summary: '付款方式的门店分配明细' })
  paymentMethodStores(@Param('id') id: string) { return this.service.paymentStores(Number(id)); }

  @RequirePerm('payment:method')
  @Put('payment-methods/:id/stores')
  @ApiOperation({ summary: '保存付款方式门店分配（可用性/门店别名/门店通道参数）' })
  savePaymentMethodStores(@Param('id') id: string, @Body() body: any) {
    return this.service.savePaymentStores(Number(id), body);
  }

  @Get('payment-methods/for-store/:storeId')
  @RequirePerm('pos:cashier') // 收银台登录要拉本店可用付款方式
  @ApiOperation({ summary: '某门店可用的付款方式（收银台口径，含门店别名）' })
  paymentMethodsForStore(@Param('storeId') storeId: string) {
    return this.service.paymentMethodsForStore(Number(storeId));
  }

  @Get('payment-methods/channel-env-presets')
  @ApiOperation({ summary: '支付通道测试/正式环境预设域名' })
  channelEnvPresets() { return this.service.channelEnvPresets(); }

  @Get('payment-methods/channel-config/:code')
  @RequirePerm('pos:cashier', 'payment:method') // 收银台扫码收款要读本店通道参数
  @ApiOperation({ summary: '读取支付通道配置（巨彩付/聪明付款）；带 storeId 读该门店生效配置' })
  channelConfig(@Param('code') code: string, @Query('storeId') storeId: string) {
    return this.service.channelConfig(code, Number(storeId) || 0);
  }

  // ---------- POS 管理：各门店收银台登录统计 ----------
  @Get('pos-login/summary')
  @ApiOperation({ summary: '收银台登录概览统计' })
  posLoginSummary() { return this.service.posLoginSummary(); }

  @Get('pos-login/stores')
  @ApiOperation({ summary: '各门店收银台登录统计（分页）' })
  posLoginStats(@Query() q: any) { return this.service.posLoginStats(q); }

  @Get('pos-login/logs')
  @ApiOperation({ summary: '收银台登录明细（分页）' })
  posLoginLogs(@Query() q: any) { return this.service.posLoginLogs(q); }
}
