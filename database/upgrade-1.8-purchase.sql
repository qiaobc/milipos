-- ============================================================
-- 升级包 1.8 采购管理重构
-- 新增：采购入库单主表 / 明细表（含毛重、皮重、净重、收货日期、生产日期、有效期）
-- 采购订单 → 转入库单，入库单成为独立单据，可检索、可打印
-- ============================================================

CREATE TABLE IF NOT EXISTS `purchase_receipt` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `receipt_no` varchar(50) NOT NULL COMMENT '入库单号',
  `supplier_id` bigint(20) DEFAULT NULL COMMENT '供应商',
  `warehouse_id` bigint(20) NOT NULL COMMENT '入库仓库',
  `order_no` varchar(50) DEFAULT NULL COMMENT '来源采购订单号',
  `receive_date` date DEFAULT NULL COMMENT '收货日期',
  `total_qty` decimal(12,3) DEFAULT '0.000',
  `total_amount` decimal(12,2) DEFAULT '0.00',
  `gross_weight` decimal(12,3) DEFAULT '0.000' COMMENT '毛重',
  `tare_weight` decimal(12,3) DEFAULT '0.000' COMMENT '皮重',
  `net_weight` decimal(12,3) DEFAULT '0.000' COMMENT '净重 = 毛重 - 皮重',
  `status` tinyint(4) DEFAULT '2' COMMENT '2 已完成',
  `operator_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_receipt_no` (`receipt_no`),
  KEY `idx_store_date` (`store_id`,`receive_date`),
  KEY `idx_supplier` (`supplier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='采购入库单';

CREATE TABLE IF NOT EXISTS `purchase_receipt_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `receipt_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `qty` decimal(12,3) NOT NULL COMMENT '入库数量（最小包装）',
  `price` decimal(12,2) DEFAULT '0.00' COMMENT '单价（最小包装）',
  `amount` decimal(12,2) DEFAULT '0.00',
  `package_id` bigint(20) DEFAULT NULL,
  `package_name` varchar(50) DEFAULT NULL,
  `package_factor` int(11) DEFAULT '1',
  `qty_pkg` decimal(12,3) DEFAULT NULL COMMENT '录入的包装数量',
  `batch_no` varchar(50) DEFAULT NULL,
  `production_date` date DEFAULT NULL COMMENT '生产日期',
  `expire_date` date DEFAULT NULL COMMENT '有效期至',
  PRIMARY KEY (`id`),
  KEY `idx_receipt` (`receipt_id`),
  KEY `idx_expire` (`expire_date`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='采购入库单明细';
