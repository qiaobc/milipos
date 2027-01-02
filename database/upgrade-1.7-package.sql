-- ============================================================
-- 1.7 一品多包装（多单位换算 / 自动组拆）
-- 口径：库存永远按「最小包装」计，包装只是录入与展示单位。
-- 例：可乐 瓶(1) / 提(6) / 箱(24)，入库 1 箱 => inventory 增加 24 瓶。
-- ============================================================

CREATE TABLE IF NOT EXISTS `product_package` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `product_id` bigint(20) NOT NULL,
  `name` varchar(50) NOT NULL COMMENT '包装名：瓶/盒/提/箱',
  `factor` decimal(12,4) NOT NULL DEFAULT '1.0000' COMMENT '相对最小包装的换算系数',
  `barcode` varchar(64) DEFAULT NULL COMMENT '该包装独立条码',
  `sale_price` decimal(12,2) DEFAULT NULL COMMENT '该包装售价，空=最小包装价*系数',
  `is_base` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1=最小包装（库存口径）',
  `sort` int(11) NOT NULL DEFAULT '0',
  `status` tinyint(4) NOT NULL DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_product_name` (`product_id`,`name`),
  KEY `idx_product` (`product_id`),
  KEY `idx_barcode` (`barcode`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品多包装（库存按最小包装计）';

-- 采购明细记录录入时用的包装，qty 仍是最小包装数量
ALTER TABLE `purchase_order_item`
  ADD COLUMN `package_id` bigint(20) DEFAULT NULL,
  ADD COLUMN `package_name` varchar(50) DEFAULT NULL,
  ADD COLUMN `package_factor` decimal(12,4) NOT NULL DEFAULT '1.0000',
  ADD COLUMN `qty_pkg` decimal(12,3) DEFAULT NULL COMMENT '按包装录入的数量';

-- 出入库流水记录包装，便于对账时看懂"1 箱"
ALTER TABLE `stock_change_item`
  ADD COLUMN `package_name` varchar(50) DEFAULT NULL,
  ADD COLUMN `qty_pkg` decimal(12,3) DEFAULT NULL;
