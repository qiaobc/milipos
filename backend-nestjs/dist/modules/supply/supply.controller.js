"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SupplyController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const supply_service_1 = require("./supply.service");
const supplier_service_1 = require("./supplier.service");
const datetime_1 = require("../../common/datetime");
let SupplyController = class SupplyController {
    service;
    supplier;
    constructor(service, supplier) {
        this.service = service;
        this.supplier = supplier;
    }
    suppliers(storeId) {
        return this.supplier.listSuppliers(storeId ? Number(storeId) : undefined);
    }
    suppliersPaged(keyword, supplierType, page, size) {
        return this.supplier.listSuppliersPaged(keyword, page ? Number(page) : 1, size ? Number(size) : 20, supplierType ? Number(supplierType) : undefined);
    }
    addSupplier(body) { return this.supplier.createSupplier(body); }
    editSupplier(id, body) { return this.supplier.updateSupplier(Number(id), body); }
    removeSupplier(id) { return this.supplier.deleteSupplier(Number(id)); }
    supplierBizCheck(id) { return this.supplier.bizModeCheck(Number(id)); }
    supplierLicenses(id) { return this.supplier.listSupplierLicenses(Number(id)); }
    addSupplierLicense(id, body) {
        return this.supplier.saveSupplierLicense(Number(id), body);
    }
    removeSupplierLicense(id, licId) {
        return this.supplier.deleteSupplierLicense(Number(id), Number(licId));
    }
    supplierLogs(id) { return this.supplier.listSupplierLogs(Number(id)); }
    purchaseOrders(status, keyword, page, size, audited, pending) {
        return this.service.listPurchaseOrders(status ? Number(status) : undefined, keyword, page ? Number(page) : 1, size ? Number(size) : 20, audited === undefined || audited === '' ? undefined : Number(audited), pending === '1' || pending === 'true');
    }
    purchaseOrder(id) { return this.service.purchaseOrderDetail(Number(id)); }
    addPurchaseOrder(body) { return this.service.createPurchaseOrder(body); }
    editPurchaseOrder(id, body) { return this.service.updatePurchaseOrder(Number(id), body); }
    removePurchaseOrder(id) { return this.service.deletePurchaseOrder(Number(id)); }
    auditPurchaseOrder(id, body) {
        return this.service.auditPurchaseOrder(Number(id), body?.audited === true || body?.audited === 1);
    }
    receive(id, body) {
        return this.service.receivePurchaseOrder(Number(id), body ?? {});
    }
    inventory(q) {
        return this.service.listInventory(q, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 100);
    }
    inventoryLedger(q) {
        return this.service.inventoryLedger(q, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
    }
    searchInventory(q) {
        return this.service.searchInventory({
            storeId: q.storeId, warehouseId: q.warehouseId,
            sku: q.sku, barcode: q.barcode, name: q.name, keyword: q.keyword,
            categoryId: q.categoryId, brandId: q.brandId, supplierId: q.supplierId,
            productStatus: q.productStatus, qtyOp: q.qtyOp, qtyVal: q.qtyVal, orderBy: q.orderBy,
        }, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
    }
    flows(q) {
        return this.service.listStockFlows(q, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 100);
    }
    batches(q) { return this.service.listBatches(q); }
    alerts(q) { return this.service.listStockAlerts(q); }
    setSafetyStockByProduct(body) {
        return this.service.setSafetyStockByProduct(Number(body?.storeId), Number(body?.productId), body?.safetyStock);
    }
    setSafetyStock(id, body) {
        return this.service.setSafetyStock(Number(id), body?.safetyStock);
    }
    purchaseReceipts(q) {
        return this.service.listPurchaseReceipts({
            keyword: q.keyword, receiptNo: q.receiptNo, orderNo: q.orderNo,
            barcode: q.barcode, productName: q.productName,
            supplierId: q.supplierId, supplierName: q.supplierName,
            dateFrom: q.dateFrom, dateTo: q.dateTo, minAmount: q.minAmount, maxAmount: q.maxAmount,
            auditStatus: q.auditStatus, voidStatus: q.voidStatus,
        }, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
    }
    purchaseReceipt(id) { return this.service.purchaseReceiptDetail(Number(id)); }
    addPurchaseReceipt(body) { return this.service.createPurchaseReceipt(body); }
    removePurchaseReceipt(id) { return this.service.deletePurchaseReceipt(Number(id)); }
    inventoryQty(warehouseId, productId) {
        return this.service.inventoryQty(Number(warehouseId), Number(productId));
    }
    auditPurchaseReceipts(body) { return this.service.auditPurchaseReceipts(body?.ids || []); }
    markReceiptPrinted(id) { return this.service.markPrinted('receipt', Number(id)); }
    unauditPurchaseReceipt(id) { return this.service.unauditPurchaseReceipt(Number(id)); }
    voidPurchaseReceipt(id, body) {
        return this.service.voidPurchaseReceipt(Number(id), body?.reason);
    }
    async exportPurchaseReceipts(q, res) {
        const csv = await this.service.exportPurchaseReceipts({
            keyword: q.keyword, receiptNo: q.receiptNo, warehouseId: q.warehouseId,
            supplierId: q.supplierId, operator: q.operator, auditBy: q.auditBy,
            auditStatus: q.auditStatus, dateMode: q.dateMode, dateFrom: q.dateFrom, dateTo: q.dateTo,
            productName: q.productName, barcode: q.barcode, voidStatus: q.voidStatus, remark: q.remark,
        });
        const name = encodeURIComponent('采购入库单-' + (0, datetime_1.todayYmd)() + '.csv');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${name}"; filename*=UTF-8''${name}`);
        res.send(csv);
    }
    purchaseReturns(q) {
        return this.service.listPurchaseReturns({
            keyword: q.keyword, returnNo: q.returnNo, relatedNo: q.relatedNo,
            barcode: q.barcode, productName: q.productName,
            supplierId: q.supplierId, supplierName: q.supplierName,
            dateFrom: q.dateFrom, dateTo: q.dateTo, minAmount: q.minAmount, maxAmount: q.maxAmount,
            auditStatus: q.auditStatus, voidStatus: q.voidStatus,
        }, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
    }
    purchaseReturn(id) { return this.service.purchaseReturnDetail(Number(id)); }
    addPurchaseReturn(body) { return this.service.createPurchaseReturn(body); }
    removePurchaseReturn(id) { return this.service.deletePurchaseReturn(Number(id)); }
    markReturnPrinted(id) { return this.service.markPrinted('return', Number(id)); }
    unauditPurchaseReturn(id) { return this.service.unauditPurchaseReturn(Number(id)); }
    voidPurchaseReturn(id, body) {
        return this.service.voidPurchaseReturn(Number(id), body?.reason);
    }
    auditPurchaseReturn(id) { return this.service.auditPurchaseReturn(Number(id)); }
    auditPurchaseReturns(body) { return this.service.auditPurchaseReturns((body?.ids || []).map(Number)); }
    async exportPurchaseReturns(q, res) {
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
    otherStocks(type, q) {
        return this.service.listOtherStocks(Number(type), q, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
    }
    addOtherStock(body) { return this.service.createOtherStock(Number(body?.type), body); }
    removeOtherStock(id) { return this.service.deleteOtherStock(Number(id)); }
    stockChecks(q) {
        return this.service.listStockChecks(q, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
    }
    async exportStockChecks(q, res) {
        const csv = await this.service.exportStockChecks(q);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="stock-checks-${Date.now()}.csv"`);
        res.send(csv);
    }
    quickCheckProducts(q) { return this.service.quickCheckProducts(q); }
    submitQuickCheck(body) { return this.service.submitQuickCheck(body); }
    stockCheckDiffReport(q) { return this.service.stockCheckDiffReport(q); }
    stockCheckDetail(id) { return this.service.stockCheckDetail(Number(id)); }
    addStockCheck(body) { return this.service.createStockCheck(body); }
    saveStockCheck(id, body) {
        return this.service.saveStockCheck(Number(id), body);
    }
    auditStockCheck(id) { return this.service.auditStockCheck(Number(id)); }
    unauditStockCheck(id) { return this.service.unauditStockCheck(Number(id)); }
    removeStockCheck(id) { return this.service.deleteStockCheck(Number(id)); }
    inventorySummary(q) {
        return this.service.listInventorySummary(q, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
    }
    rebuildSummary(body) { return this.service.rebuildInventorySummary(body?.date); }
};
exports.SupplyController = SupplyController;
__decorate([
    (0, common_1.Get)('suppliers'),
    (0, swagger_1.ApiOperation)({ summary: '供应商档案列表（全量，供下拉选择；带 storeId 时按该门店取总部+门店专属供应商）' }),
    __param(0, (0, common_1.Query)('storeId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "suppliers", null);
__decorate([
    (0, common_1.Get)('suppliers/page'),
    (0, swagger_1.ApiOperation)({ summary: '供应商档案分页查询' }),
    __param(0, (0, common_1.Query)('keyword')),
    __param(1, (0, common_1.Query)('supplierType')),
    __param(2, (0, common_1.Query)('page')),
    __param(3, (0, common_1.Query)('size')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String, String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "suppliersPaged", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('supplier:list'),
    (0, common_1.Post)('suppliers'),
    (0, swagger_1.ApiOperation)({ summary: '新增供应商' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "addSupplier", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('supplier:list'),
    (0, common_1.Put)('suppliers/:id'),
    (0, swagger_1.ApiOperation)({ summary: '修改供应商' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "editSupplier", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('supplier:list'),
    (0, common_1.Delete)('suppliers/:id'),
    (0, swagger_1.ApiOperation)({ summary: '删除供应商' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "removeSupplier", null);
__decorate([
    (0, common_1.Get)('suppliers/:id/biz-check'),
    (0, swagger_1.ApiOperation)({ summary: '经营方式变更核验（商品/库存/在途单据）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "supplierBizCheck", null);
__decorate([
    (0, common_1.Get)('suppliers/:id/licenses'),
    (0, swagger_1.ApiOperation)({ summary: '供应商证照资料列表' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "supplierLicenses", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('supplier:list'),
    (0, common_1.Post)('suppliers/:id/licenses'),
    (0, swagger_1.ApiOperation)({ summary: '上传供应商证照（base64 图片，后端落盘）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "addSupplierLicense", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('supplier:list'),
    (0, common_1.Delete)('suppliers/:id/licenses/:licId'),
    (0, swagger_1.ApiOperation)({ summary: '删除供应商证照' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Param)('licId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "removeSupplierLicense", null);
__decorate([
    (0, common_1.Get)('suppliers/:id/logs'),
    (0, swagger_1.ApiOperation)({ summary: '供应商维护记录' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "supplierLogs", null);
__decorate([
    (0, common_1.Get)('purchase-orders'),
    (0, swagger_1.ApiOperation)({ summary: '采购订单列表' }),
    __param(0, (0, common_1.Query)('status')),
    __param(1, (0, common_1.Query)('keyword')),
    __param(2, (0, common_1.Query)('page')),
    __param(3, (0, common_1.Query)('size')),
    __param(4, (0, common_1.Query)('audited')),
    __param(5, (0, common_1.Query)('pending')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String, String, String, String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "purchaseOrders", null);
__decorate([
    (0, common_1.Get)('purchase-orders/:id'),
    (0, swagger_1.ApiOperation)({ summary: '采购订单详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "purchaseOrder", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:order'),
    (0, common_1.Post)('purchase-orders'),
    (0, swagger_1.ApiOperation)({ summary: '新建采购订单' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "addPurchaseOrder", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:order'),
    (0, common_1.Put)('purchase-orders/:id'),
    (0, swagger_1.ApiOperation)({ summary: '修改采购订单（未审核未入库）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "editPurchaseOrder", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:order'),
    (0, common_1.Delete)('purchase-orders/:id'),
    (0, swagger_1.ApiOperation)({ summary: '删除采购订单（未审核未入库）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "removePurchaseOrder", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:order'),
    (0, common_1.Post)('purchase-orders/:id/audit'),
    (0, swagger_1.ApiOperation)({ summary: '审核/反审核采购订单' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "auditPurchaseOrder", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:order', 'purchase:receive'),
    (0, common_1.Post)('purchase-orders/:id/receive'),
    (0, swagger_1.ApiOperation)({ summary: '采购入库（支持部分入库）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "receive", null);
__decorate([
    (0, common_1.Get)('inventory'),
    (0, swagger_1.ApiOperation)({ summary: '库存台账（机构/仓库/类别/品牌/状态/数量多条件）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "inventory", null);
__decorate([
    (0, common_1.Get)('inventory/ledger'),
    (0, swagger_1.ApiOperation)({ summary: '库存台账按日期统计（期初 / 入库 / 出库 / 期末 + 分类明细）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "inventoryLedger", null);
__decorate([
    (0, common_1.Get)('inventory/search'),
    (0, swagger_1.ApiOperation)({ summary: '库存查询：按门店+仓库+商品逐行列出（总部可跨门店）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "searchInventory", null);
__decorate([
    (0, common_1.Get)('inventory/flows'),
    (0, swagger_1.ApiOperation)({ summary: '出入库明细流水（日期/机构/仓库/类型/出入标志/单号/商品检索）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "flows", null);
__decorate([
    (0, common_1.Get)('inventory/batches'),
    (0, swagger_1.ApiOperation)({ summary: '批次结存查询（按批管理的商品；默认只列还有结存的批次）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "batches", null);
__decorate([
    (0, common_1.Get)('inventory/alerts'),
    (0, swagger_1.ApiOperation)({ summary: '库存预警（仓库/类别/品牌/预警类型检索）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "alerts", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('inventory:other', 'inventory:list'),
    (0, common_1.Patch)('inventory/safety-stock'),
    (0, swagger_1.ApiOperation)({ summary: '按「门店×商品」设置安全库存（库存下限预警阈值）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "setSafetyStockByProduct", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('inventory:other', 'inventory:list'),
    (0, common_1.Patch)('inventory/:id/safety-stock'),
    (0, swagger_1.ApiOperation)({ summary: '设置某条库存记录的安全库存（库存下限预警阈值）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "setSafetyStock", null);
__decorate([
    (0, common_1.Get)('purchase-receipts'),
    (0, swagger_1.ApiOperation)({ summary: '采购入库单列表（单号/商品/条码/供应商/金额/日期检索）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "purchaseReceipts", null);
__decorate([
    (0, common_1.Get)('purchase-receipts/:id'),
    (0, swagger_1.ApiOperation)({ summary: '采购入库单详情（打印用）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "purchaseReceipt", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:receive', 'purchase:order'),
    (0, common_1.Post)('purchase-receipts'),
    (0, swagger_1.ApiOperation)({ summary: '新建采购入库单（可由采购订单转入，带 orderNo）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "addPurchaseReceipt", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:receive', 'purchase:order'),
    (0, common_1.Delete)('purchase-receipts/:id'),
    (0, swagger_1.ApiOperation)({ summary: '删除采购入库单（回滚库存与应付）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "removePurchaseReceipt", null);
__decorate([
    (0, common_1.Get)('purchase-receipts/inventory-qty/:warehouseId/:productId'),
    (0, swagger_1.ApiOperation)({ summary: '查询商品在某仓的现有库存（入库单明细用）' }),
    __param(0, (0, common_1.Param)('warehouseId')),
    __param(1, (0, common_1.Param)('productId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "inventoryQty", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:receive', 'purchase:order'),
    (0, common_1.Post)('purchase-receipts/audit'),
    (0, swagger_1.ApiOperation)({ summary: '批量审核采购入库单' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "auditPurchaseReceipts", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:receive', 'purchase:order'),
    (0, common_1.Post)('purchase-receipts/:id/print'),
    (0, swagger_1.ApiOperation)({ summary: '记录打印次数' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "markReceiptPrinted", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:receive:unaudit'),
    (0, common_1.Post)('purchase-receipts/:id/unaudit'),
    (0, swagger_1.ApiOperation)({ summary: '反审核采购入库单（限主管权限，已结算/已对账不可反审核）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "unauditPurchaseReceipt", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:receive:void'),
    (0, common_1.Post)('purchase-receipts/:id/void'),
    (0, swagger_1.ApiOperation)({ summary: '作废采购入库单（未审核才能作废，写红冲流水，原单保留）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "voidPurchaseReceipt", null);
__decorate([
    (0, common_1.Get)('purchase-receipts/export/list'),
    (0, swagger_1.ApiOperation)({ summary: '导出采购入库单 CSV（筛选条件同列表）' }),
    __param(0, (0, common_1.Query)()),
    __param(1, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], SupplyController.prototype, "exportPurchaseReceipts", null);
__decorate([
    (0, common_1.Get)('purchase-returns'),
    (0, swagger_1.ApiOperation)({ summary: '采购退货单列表（单号/商品/条码/供应商/金额/日期检索）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "purchaseReturns", null);
__decorate([
    (0, common_1.Get)('purchase-returns/:id'),
    (0, swagger_1.ApiOperation)({ summary: '采购退货单详情（打印用）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "purchaseReturn", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:return', 'purchase:receive'),
    (0, common_1.Post)('purchase-returns'),
    (0, swagger_1.ApiOperation)({ summary: '新建采购退货单（减库存+冲应付）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "addPurchaseReturn", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:return', 'purchase:receive'),
    (0, common_1.Delete)('purchase-returns/:id'),
    (0, swagger_1.ApiOperation)({ summary: '删除采购退货单（回滚库存）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "removePurchaseReturn", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:return', 'purchase:receive'),
    (0, common_1.Post)('purchase-returns/:id/print'),
    (0, swagger_1.ApiOperation)({ summary: '记录退货单打印次数' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "markReturnPrinted", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:return:unaudit'),
    (0, common_1.Post)('purchase-returns/:id/unaudit'),
    (0, swagger_1.ApiOperation)({ summary: '反审核采购退货单（限主管权限，退回待审核后才可删除）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "unauditPurchaseReturn", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:return:void'),
    (0, common_1.Post)('purchase-returns/:id/void'),
    (0, swagger_1.ApiOperation)({ summary: '作废采购退货单（未审核才能作废，库存回补+应付回增，原单保留）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "voidPurchaseReturn", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:return', 'purchase:receive'),
    (0, common_1.Post)('purchase-returns/:id/audit'),
    (0, swagger_1.ApiOperation)({ summary: '审核采购退货单（待审核 → 已生效）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "auditPurchaseReturn", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('purchase:return', 'purchase:receive'),
    (0, common_1.Post)('purchase-returns/audit'),
    (0, swagger_1.ApiOperation)({ summary: '批量审核采购退货单' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "auditPurchaseReturns", null);
__decorate([
    (0, common_1.Get)('purchase-returns/export/list'),
    (0, swagger_1.ApiOperation)({ summary: '导出采购退货单 CSV（筛选条件同列表）' }),
    __param(0, (0, common_1.Query)()),
    __param(1, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], SupplyController.prototype, "exportPurchaseReturns", null);
__decorate([
    (0, common_1.Get)('other-stocks'),
    (0, swagger_1.ApiOperation)({ summary: '其他出入库单列表（type 5入库 6出库 7报损；支持日期/仓库/单号/商品检索）' }),
    __param(0, (0, common_1.Query)('type')),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "otherStocks", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('inventory:other'),
    (0, common_1.Post)('other-stocks'),
    (0, swagger_1.ApiOperation)({ summary: '新建其他出入库单' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "addOtherStock", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('inventory:other'),
    (0, common_1.Delete)('other-stocks/:id'),
    (0, swagger_1.ApiOperation)({ summary: '删除其他出入库单（回滚库存）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "removeOtherStock", null);
__decorate([
    (0, common_1.Get)('stock-checks'),
    (0, swagger_1.ApiOperation)({ summary: '库存盘点单列表（单号/仓库/范围/状态/日期/制单审核检索）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "stockChecks", null);
__decorate([
    (0, common_1.Get)('stock-checks/export/list'),
    (0, swagger_1.ApiOperation)({ summary: '盘点单导出 CSV' }),
    __param(0, (0, common_1.Query)()),
    __param(1, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], SupplyController.prototype, "exportStockChecks", null);
__decorate([
    (0, common_1.Get)('stock-checks/quick-products'),
    (0, swagger_1.ApiOperation)({ summary: '快速盘点：按条码/名称/编码检索商品并带出账面数' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "quickCheckProducts", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('stock:quick', 'inventory:check'),
    (0, common_1.Post)('stock-checks/quick'),
    (0, swagger_1.ApiOperation)({ summary: '快速盘点：保存（可同时审核）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "submitQuickCheck", null);
__decorate([
    (0, common_1.Get)('stock-checks/diff-report'),
    (0, swagger_1.ApiOperation)({ summary: '盘点差异单：已审核盘点单的账面/实盘/差异明细（支持打印）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "stockCheckDiffReport", null);
__decorate([
    (0, common_1.Get)('stock-checks/:id'),
    (0, swagger_1.ApiOperation)({ summary: '盘点单详情（含明细）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "stockCheckDetail", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('inventory:check'),
    (0, common_1.Post)('stock-checks'),
    (0, swagger_1.ApiOperation)({ summary: '新建盘点单（按范围带出账面数，不改库存）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "addStockCheck", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('inventory:check'),
    (0, common_1.Put)('stock-checks/:id'),
    (0, swagger_1.ApiOperation)({ summary: '保存盘点明细（实盘数量）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "saveStockCheck", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('inventory:check'),
    (0, common_1.Post)('stock-checks/:id/audit'),
    (0, swagger_1.ApiOperation)({ summary: '审核盘点单（按盘盈盘亏调整库存）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "auditStockCheck", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('stock:check:unaudit'),
    (0, common_1.Post)('stock-checks/:id/unaudit'),
    (0, swagger_1.ApiOperation)({ summary: '反审核盘点单（回滚库存差异）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "unauditStockCheck", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('inventory:check'),
    (0, common_1.Delete)('stock-checks/:id'),
    (0, swagger_1.ApiOperation)({ summary: '删除盘点单（未审核）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "removeStockCheck", null);
__decorate([
    (0, common_1.Get)('inventory-summary'),
    (0, swagger_1.ApiOperation)({ summary: '进销存汇总表（日期区间/类别/商品检索）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "inventorySummary", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('inventory:list', 'inventory:other'),
    (0, common_1.Post)('inventory-summary/rebuild'),
    (0, swagger_1.ApiOperation)({ summary: '重算指定日期进销存汇总' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SupplyController.prototype, "rebuildSummary", null);
exports.SupplyController = SupplyController = __decorate([
    (0, swagger_1.ApiTags)('进销存 · 采购与库存'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, require_perm_decorator_1.RequirePerm)('supplier:list', 'purchase:order', 'purchase:receive', 'purchase:return', 'inventory:list', 'inventory:check', 'inventory:other', 'inventory:flow', 'inventory:alert', 'stock:quick'),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [supply_service_1.SupplyService, supplier_service_1.SupplierService])
], SupplyController);
//# sourceMappingURL=supply.controller.js.map