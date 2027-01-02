import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { SupplyService } from './supply.service';
import { SupplierService } from './supplier.service';
import { todayYmd } from '../../common/datetime';

/**
 * 进销存接口（采购 + 库存 + 门店供应商 + 快速盘库）。
 * 路由：供应商档案、采购订单/收货/退货、库存查询与流水、库存盘点与其它出入库、库存预警、快速改库存。
 * 具体业务规则在 SupplyService，本类只做入参绑定、权限与文件导出。
 */
@ApiTags('进销存 · 采购与库存')
@ApiBearerAuth()
@UseGuards(JwtGuard)
// 进销存整套接口都属后台作业：任一进销存权限即可进入，收银员账号不持有这些权限
@RequirePerm('supplier:list', 'purchase:order', 'purchase:receive', 'purchase:return',
  'inventory:list', 'inventory:check', 'inventory:other', 'inventory:flow', 'inventory:alert', 'stock:quick')
@Controller()
export class SupplyController {
  /** supplier 只管供应商档案/证照/日志；service 管采购、库存、盘点。两者互不调用。 */
  constructor(private service: SupplyService, private supplier: SupplierService) {}

  @Get('suppliers')
  @ApiOperation({ summary: '供应商档案列表（全量，供下拉选择；带 storeId 时按该门店取总部+门店专属供应商）' })
  suppliers(@Query('storeId') storeId?: string) {
    return this.supplier.listSuppliers(storeId ? Number(storeId) : undefined);
  }

  @Get('suppliers/page')
  @ApiOperation({ summary: '供应商档案分页查询' })
  suppliersPaged(@Query('keyword') keyword?: string, @Query('supplierType') supplierType?: string,
                 @Query('page') page?: string, @Query('size') size?: string) {
    return this.supplier.listSuppliersPaged(keyword, page ? Number(page) : 1, size ? Number(size) : 20,
      supplierType ? Number(supplierType) : undefined);
  }

  @RequirePerm('supplier:list')
  @Post('suppliers')
  @ApiOperation({ summary: '新增供应商' })
  addSupplier(@Body() body: any) { return this.supplier.createSupplier(body); }

  @RequirePerm('supplier:list')
  @Put('suppliers/:id')
  @ApiOperation({ summary: '修改供应商' })
  editSupplier(@Param('id') id: string, @Body() body: any) { return this.supplier.updateSupplier(Number(id), body); }

  @RequirePerm('supplier:list')
  @Delete('suppliers/:id')
  @ApiOperation({ summary: '删除供应商' })
  removeSupplier(@Param('id') id: string) { return this.supplier.deleteSupplier(Number(id)); }

  @Get('suppliers/:id/biz-check')
  @ApiOperation({ summary: '经营方式变更核验（商品/库存/在途单据）' })
  supplierBizCheck(@Param('id') id: string) { return this.supplier.bizModeCheck(Number(id)); }

  @Get('suppliers/:id/licenses')
  @ApiOperation({ summary: '供应商证照资料列表' })
  supplierLicenses(@Param('id') id: string) { return this.supplier.listSupplierLicenses(Number(id)); }

  @RequirePerm('supplier:list')
  @Post('suppliers/:id/licenses')
  @ApiOperation({ summary: '上传供应商证照（base64 图片，后端落盘）' })
  addSupplierLicense(@Param('id') id: string, @Body() body: any) {
    return this.supplier.saveSupplierLicense(Number(id), body);
  }

  @RequirePerm('supplier:list')
  @Delete('suppliers/:id/licenses/:licId')
  @ApiOperation({ summary: '删除供应商证照' })
  removeSupplierLicense(@Param('id') id: string, @Param('licId') licId: string) {
    return this.supplier.deleteSupplierLicense(Number(id), Number(licId));
  }

  @Get('suppliers/:id/logs')
  @ApiOperation({ summary: '供应商维护记录' })
  supplierLogs(@Param('id') id: string) { return this.supplier.listSupplierLogs(Number(id)); }

  @Get('purchase-orders')
  @ApiOperation({ summary: '采购订单列表' })
  purchaseOrders(@Query('status') status?: string, @Query('keyword') keyword?: string,
                  @Query('page') page?: string, @Query('size') size?: string,
                  @Query('audited') audited?: string, @Query('pending') pending?: string) {
    return this.service.listPurchaseOrders(status ? Number(status) : undefined, keyword,
      page ? Number(page) : 1, size ? Number(size) : 20,
      audited === undefined || audited === '' ? undefined : Number(audited),
      pending === '1' || pending === 'true');
  }

  @Get('purchase-orders/:id')
  @ApiOperation({ summary: '采购订单详情' })
  purchaseOrder(@Param('id') id: string) { return this.service.purchaseOrderDetail(Number(id)); }

  @RequirePerm('purchase:order')
  @Post('purchase-orders')
  @ApiOperation({ summary: '新建采购订单' })
  addPurchaseOrder(@Body() body: any) { return this.service.createPurchaseOrder(body); }

  @RequirePerm('purchase:order')
  @Put('purchase-orders/:id')
  @ApiOperation({ summary: '修改采购订单（未审核未入库）' })
  editPurchaseOrder(@Param('id') id: string, @Body() body: any) { return this.service.updatePurchaseOrder(Number(id), body); }

  @RequirePerm('purchase:order')
  @Delete('purchase-orders/:id')
  @ApiOperation({ summary: '删除采购订单（未审核未入库）' })
  removePurchaseOrder(@Param('id') id: string) { return this.service.deletePurchaseOrder(Number(id)); }

  @RequirePerm('purchase:order')
  @Post('purchase-orders/:id/audit')
  @ApiOperation({ summary: '审核/反审核采购订单' })
  auditPurchaseOrder(@Param('id') id: string, @Body() body: any) {
    return this.service.auditPurchaseOrder(Number(id), body?.audited === true || body?.audited === 1);
  }

  @RequirePerm('purchase:order', 'purchase:receive')
  @Post('purchase-orders/:id/receive')
  @ApiOperation({ summary: '采购入库（支持部分入库）' })
  receive(@Param('id') id: string, @Body() body: any) {
    return this.service.receivePurchaseOrder(Number(id), body ?? {});
  }

  @Get('inventory')
  @ApiOperation({ summary: '库存台账（机构/仓库/类别/品牌/状态/数量多条件）' })
  inventory(@Query() q: any) {
    return this.service.listInventory(q, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 100);
  }

  @Get('inventory/ledger')
  @ApiOperation({ summary: '库存台账按日期统计（期初 / 入库 / 出库 / 期末 + 分类明细）' })
  inventoryLedger(@Query() q: any) {
    return this.service.inventoryLedger(q, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
  }

  @Get('inventory/search')
  @ApiOperation({ summary: '库存查询：按门店+仓库+商品逐行列出（总部可跨门店）' })
  searchInventory(@Query() q: any) {
    return this.service.searchInventory({
      storeId: q.storeId, warehouseId: q.warehouseId,
      sku: q.sku, barcode: q.barcode, name: q.name, keyword: q.keyword,
      categoryId: q.categoryId, brandId: q.brandId, supplierId: q.supplierId,
      productStatus: q.productStatus, qtyOp: q.qtyOp, qtyVal: q.qtyVal, orderBy: q.orderBy,
    }, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
  }

  @Get('inventory/flows')
  @ApiOperation({ summary: '出入库明细流水（日期/机构/仓库/类型/出入标志/单号/商品检索）' })
  flows(@Query() q: any) {
    return this.service.listStockFlows(q, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 100);
  }

  @Get('inventory/batches')
  @ApiOperation({ summary: '批次结存查询（按批管理的商品；默认只列还有结存的批次）' })
  batches(@Query() q: any) { return this.service.listBatches(q); }

  @Get('inventory/alerts')
  @ApiOperation({ summary: '库存预警（仓库/类别/品牌/预警类型检索）' })
  alerts(@Query() q: any) { return this.service.listStockAlerts(q); }

  @RequirePerm('inventory:other', 'inventory:list')
  @Patch('inventory/safety-stock')
  @ApiOperation({ summary: '按「门店×商品」设置安全库存（库存下限预警阈值）' })
  setSafetyStockByProduct(@Body() body: any) {
    return this.service.setSafetyStockByProduct(Number(body?.storeId), Number(body?.productId), body?.safetyStock);
  }

  @RequirePerm('inventory:other', 'inventory:list')
  @Patch('inventory/:id/safety-stock')
  @ApiOperation({ summary: '设置某条库存记录的安全库存（库存下限预警阈值）' })
  setSafetyStock(@Param('id') id: string, @Body() body: any) {
    return this.service.setSafetyStock(Number(id), body?.safetyStock);
  }

  // ---------- 采购入库单 ----------
  @Get('purchase-receipts')
  @ApiOperation({ summary: '采购入库单列表（单号/商品/条码/供应商/金额/日期检索）' })
  purchaseReceipts(@Query() q: any) {
    return this.service.listPurchaseReceipts({
      keyword: q.keyword, receiptNo: q.receiptNo, orderNo: q.orderNo,
      barcode: q.barcode, productName: q.productName,
      supplierId: q.supplierId, supplierName: q.supplierName,
      dateFrom: q.dateFrom, dateTo: q.dateTo, minAmount: q.minAmount, maxAmount: q.maxAmount,
      // 2026-12-22：首页「待审核」卡片要能点进列表按同一口径筛
      auditStatus: q.auditStatus, voidStatus: q.voidStatus,
    }, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
  }

  @Get('purchase-receipts/:id')
  @ApiOperation({ summary: '采购入库单详情（打印用）' })
  purchaseReceipt(@Param('id') id: string) { return this.service.purchaseReceiptDetail(Number(id)); }

  @RequirePerm('purchase:receive', 'purchase:order')
  @Post('purchase-receipts')
  @ApiOperation({ summary: '新建采购入库单（可由采购订单转入，带 orderNo）' })
  addPurchaseReceipt(@Body() body: any) { return this.service.createPurchaseReceipt(body); }

  @RequirePerm('purchase:receive', 'purchase:order')
  @Delete('purchase-receipts/:id')
  @ApiOperation({ summary: '删除采购入库单（回滚库存与应付）' })
  removePurchaseReceipt(@Param('id') id: string) { return this.service.deletePurchaseReceipt(Number(id)); }

  @Get('purchase-receipts/inventory-qty/:warehouseId/:productId')
  @ApiOperation({ summary: '查询商品在某仓的现有库存（入库单明细用）' })
  inventoryQty(@Param('warehouseId') warehouseId: string, @Param('productId') productId: string) {
    return this.service.inventoryQty(Number(warehouseId), Number(productId));
  }

  @RequirePerm('purchase:receive', 'purchase:order')
  @Post('purchase-receipts/audit')
  @ApiOperation({ summary: '批量审核采购入库单' })
  auditPurchaseReceipts(@Body() body: any) { return this.service.auditPurchaseReceipts(body?.ids || []); }

  @RequirePerm('purchase:receive', 'purchase:order')
  @Post('purchase-receipts/:id/print')
  @ApiOperation({ summary: '记录打印次数' })
  markReceiptPrinted(@Param('id') id: string) { return this.service.markPrinted('receipt', Number(id)); }

  @RequirePerm('purchase:receive:unaudit')
  @Post('purchase-receipts/:id/unaudit')
  @ApiOperation({ summary: '反审核采购入库单（限主管权限，已结算/已对账不可反审核）' })
  unauditPurchaseReceipt(@Param('id') id: string) { return this.service.unauditPurchaseReceipt(Number(id)); }

  @RequirePerm('purchase:receive:void')
  @Post('purchase-receipts/:id/void')
  @ApiOperation({ summary: '作废采购入库单（未审核才能作废，写红冲流水，原单保留）' })
  voidPurchaseReceipt(@Param('id') id: string, @Body() body: any) {
    return this.service.voidPurchaseReceipt(Number(id), body?.reason);
  }

  @Get('purchase-receipts/export/list')
  @ApiOperation({ summary: '导出采购入库单 CSV（筛选条件同列表）' })
  async exportPurchaseReceipts(@Query() q: any, @Res() res: any) {
    const csv = await this.service.exportPurchaseReceipts({
      keyword: q.keyword, receiptNo: q.receiptNo, warehouseId: q.warehouseId,
      supplierId: q.supplierId, operator: q.operator, auditBy: q.auditBy,
      auditStatus: q.auditStatus, dateMode: q.dateMode, dateFrom: q.dateFrom, dateTo: q.dateTo,
      productName: q.productName, barcode: q.barcode, voidStatus: q.voidStatus, remark: q.remark,
    });
    // 文件名里的日期按东八区取：toISOString 是 UTC，早上 8 点前导出会变成昨天的日期
    const name = encodeURIComponent('采购入库单-' + todayYmd() + '.csv');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"; filename*=UTF-8''${name}`);
    res.send(csv);
  }

  // ---------- 采购退货单 ----------
  @Get('purchase-returns')
  @ApiOperation({ summary: '采购退货单列表（单号/商品/条码/供应商/金额/日期检索）' })
  purchaseReturns(@Query() q: any) {
    return this.service.listPurchaseReturns({
      keyword: q.keyword, returnNo: q.returnNo, relatedNo: q.relatedNo,
      barcode: q.barcode, productName: q.productName,
      supplierId: q.supplierId, supplierName: q.supplierName,
      dateFrom: q.dateFrom, dateTo: q.dateTo, minAmount: q.minAmount, maxAmount: q.maxAmount,
      // 2026-12-22：首页「待审核」卡片要能点进列表按同一口径筛
      auditStatus: q.auditStatus, voidStatus: q.voidStatus,
    }, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
  }

  @Get('purchase-returns/:id')
  @ApiOperation({ summary: '采购退货单详情（打印用）' })
  purchaseReturn(@Param('id') id: string) { return this.service.purchaseReturnDetail(Number(id)); }

  @RequirePerm('purchase:return', 'purchase:receive')
  @Post('purchase-returns')
  @ApiOperation({ summary: '新建采购退货单（减库存+冲应付）' })
  addPurchaseReturn(@Body() body: any) { return this.service.createPurchaseReturn(body); }

  @RequirePerm('purchase:return', 'purchase:receive')
  @Delete('purchase-returns/:id')
  @ApiOperation({ summary: '删除采购退货单（回滚库存）' })
  removePurchaseReturn(@Param('id') id: string) { return this.service.deletePurchaseReturn(Number(id)); }

  @RequirePerm('purchase:return', 'purchase:receive')
  @Post('purchase-returns/:id/print')
  @ApiOperation({ summary: '记录退货单打印次数' })
  markReturnPrinted(@Param('id') id: string) { return this.service.markPrinted('return', Number(id)); }

  @RequirePerm('purchase:return:unaudit')
  @Post('purchase-returns/:id/unaudit')
  @ApiOperation({ summary: '反审核采购退货单（限主管权限，退回待审核后才可删除）' })
  unauditPurchaseReturn(@Param('id') id: string) { return this.service.unauditPurchaseReturn(Number(id)); }

  @RequirePerm('purchase:return:void')
  @Post('purchase-returns/:id/void')
  @ApiOperation({ summary: '作废采购退货单（未审核才能作废，库存回补+应付回增，原单保留）' })
  voidPurchaseReturn(@Param('id') id: string, @Body() body: any) {
    return this.service.voidPurchaseReturn(Number(id), body?.reason);
  }

  @RequirePerm('purchase:return', 'purchase:receive')
  @Post('purchase-returns/:id/audit')
  @ApiOperation({ summary: '审核采购退货单（待审核 → 已生效）' })
  auditPurchaseReturn(@Param('id') id: string) { return this.service.auditPurchaseReturn(Number(id)); }

  @RequirePerm('purchase:return', 'purchase:receive')
  @Post('purchase-returns/audit')
  @ApiOperation({ summary: '批量审核采购退货单' })
  auditPurchaseReturns(@Body() body: any) { return this.service.auditPurchaseReturns((body?.ids || []).map(Number)); }

  @Get('purchase-returns/export/list')
  @ApiOperation({ summary: '导出采购退货单 CSV（筛选条件同列表）' })
  async exportPurchaseReturns(@Query() q: any, @Res() res: any) {
    const csv = await this.service.exportPurchaseReturns({
      keyword: q.keyword, returnNo: q.returnNo, relatedNo: q.relatedNo, warehouseId: q.warehouseId,
      supplierId: q.supplierId, productName: q.productName, barcode: q.barcode,
      dateFrom: q.dateFrom, dateTo: q.dateTo, dateMode: q.dateMode,
      operator: q.operator, auditBy: q.auditBy, auditStatus: q.auditStatus, remark: q.remark,
      minAmount: q.minAmount, maxAmount: q.maxAmount,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="purchase-returns-${Date.now()}.csv"`);
    res.send(csv);
  }

  // ---------- 其他入库 / 其他出库 / 报损 ----------
  @Get('other-stocks')
  @ApiOperation({ summary: '其他出入库单列表（type 5入库 6出库 7报损；支持日期/仓库/单号/商品检索）' })
  otherStocks(@Query('type') type: string, @Query() q: any) {
    return this.service.listOtherStocks(Number(type), q, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
  }

  @RequirePerm('inventory:other')
  @Post('other-stocks')
  @ApiOperation({ summary: '新建其他出入库单' })
  addOtherStock(@Body() body: any) { return this.service.createOtherStock(Number(body?.type), body); }

  @RequirePerm('inventory:other')
  @Delete('other-stocks/:id')
  @ApiOperation({ summary: '删除其他出入库单（回滚库存）' })
  removeOtherStock(@Param('id') id: string) { return this.service.deleteOtherStock(Number(id)); }

  // ---------- 库存盘点单 ----------
  @Get('stock-checks')
  @ApiOperation({ summary: '库存盘点单列表（单号/仓库/范围/状态/日期/制单审核检索）' })
  stockChecks(@Query() q: any) {
    return this.service.listStockChecks(q, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
  }

  @Get('stock-checks/export/list')
  @ApiOperation({ summary: '盘点单导出 CSV' })
  async exportStockChecks(@Query() q: any, @Res() res: any) {
    const csv = await this.service.exportStockChecks(q);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="stock-checks-${Date.now()}.csv"`);
    res.send(csv);
  }

  @Get('stock-checks/quick-products')
  @ApiOperation({ summary: '快速盘点：按条码/名称/编码检索商品并带出账面数' })
  quickCheckProducts(@Query() q: any) { return this.service.quickCheckProducts(q); }

  @RequirePerm('stock:quick', 'inventory:check')
  @Post('stock-checks/quick')
  @ApiOperation({ summary: '快速盘点：保存（可同时审核）' })
  submitQuickCheck(@Body() body: any) { return this.service.submitQuickCheck(body); }

  @Get('stock-checks/diff-report')
  @ApiOperation({ summary: '盘点差异单：已审核盘点单的账面/实盘/差异明细（支持打印）' })
  stockCheckDiffReport(@Query() q: any) { return this.service.stockCheckDiffReport(q); }

  @Get('stock-checks/:id')
  @ApiOperation({ summary: '盘点单详情（含明细）' })
  stockCheckDetail(@Param('id') id: string) { return this.service.stockCheckDetail(Number(id)); }

  @RequirePerm('inventory:check')
  @Post('stock-checks')
  @ApiOperation({ summary: '新建盘点单（按范围带出账面数，不改库存）' })
  addStockCheck(@Body() body: any) { return this.service.createStockCheck(body); }

  @RequirePerm('inventory:check')
  @Put('stock-checks/:id')
  @ApiOperation({ summary: '保存盘点明细（实盘数量）' })
  saveStockCheck(@Param('id') id: string, @Body() body: any) {
    return this.service.saveStockCheck(Number(id), body);
  }

  @RequirePerm('inventory:check')
  @Post('stock-checks/:id/audit')
  @ApiOperation({ summary: '审核盘点单（按盘盈盘亏调整库存）' })
  auditStockCheck(@Param('id') id: string) { return this.service.auditStockCheck(Number(id)); }

  @RequirePerm('stock:check:unaudit')
  @Post('stock-checks/:id/unaudit')
  @ApiOperation({ summary: '反审核盘点单（回滚库存差异）' })
  unauditStockCheck(@Param('id') id: string) { return this.service.unauditStockCheck(Number(id)); }

  @RequirePerm('inventory:check')
  @Delete('stock-checks/:id')
  @ApiOperation({ summary: '删除盘点单（未审核）' })
  removeStockCheck(@Param('id') id: string) { return this.service.deleteStockCheck(Number(id)); }

  // ---------- 进销存汇总 ----------
  @Get('inventory-summary')
  @ApiOperation({ summary: '进销存汇总表（日期区间/类别/商品检索）' })
  inventorySummary(@Query() q: any) {
    return this.service.listInventorySummary(q, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
  }

  @RequirePerm('inventory:list', 'inventory:other')
  @Post('inventory-summary/rebuild')
  @ApiOperation({ summary: '重算指定日期进销存汇总' })
  rebuildSummary(@Body() body: any) { return this.service.rebuildInventorySummary(body?.date); }
}

