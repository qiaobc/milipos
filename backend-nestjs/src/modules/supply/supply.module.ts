/**
 * 供应链模块装配。
 * 按单一职责拆开装配：
 * - SupplierService：供应商档案 / 证照 / 维护日志（1.54.16 从 SupplyService 拆出）。
 * - SupplyService：采购订单与收货退货、库存台账与流水、盘点、其它出入库、进销存汇总。
 * - InventoryCoreService：销售出库等库存核心扣减，导出给订单/收银相关模块用。
 * - BatchService：批次核心（入库落批 / 先进先出扣批），SupplyService 与 InventoryCoreService 都要用。
 * SupplierService 与 SupplyService 之间没有互相调用，构造函数里谁都不注入谁，避免循环依赖。
 */
import { Module } from '@nestjs/common';
import { SupplyController } from './supply.controller';
import { SupplyService } from './supply.service';
import { SupplierService } from './supplier.service';
import { InventoryCoreService } from './inventory-core.service';
import { BatchService } from './batch.service';

@Module({
  controllers: [SupplyController],
  providers: [SupplyService, SupplierService, InventoryCoreService, BatchService],
  exports: [SupplyService, SupplierService, InventoryCoreService, BatchService],
})
export class SupplyModule {}
