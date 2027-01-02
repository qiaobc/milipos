-- ============================================================
-- 2.13 生鲜分级（等级商品）
-- 口径：等级只有「条码 + 售价」，库存与成本全部记在主商品上；
--       验收入库 / 退货 / 盘点只认主商品条码，等级条码只参与零售出库。
-- 执行库：jsh_pos
-- ============================================================

CREATE TABLE IF NOT EXISTS `product_grade` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `product_id` bigint(20) NOT NULL COMMENT '主商品 id（库存与成本核算主体）',
  `level_no` int(11) NOT NULL DEFAULT '1' COMMENT '等级序号 1..N',
  `name` varchar(100) NOT NULL COMMENT '等级名称：一级果 / 破壳蛋',
  `barcode` varchar(64) NOT NULL COMMENT '等级条码（收银台扫这个条码）',
  `sale_price` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '等级售价',
  `plu_no` int(11) DEFAULT NULL COMMENT '电子秤 PLU 序号（主商品占 1）',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1 启用 0 停用',
  `sort` int(11) NOT NULL DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_grade_barcode` (`barcode`),
  KEY `idx_grade_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='生鲜分级 / 等级商品条码表';

-- 订单明细记录等级，报表可按等级出销量与毛利
ALTER TABLE `sales_order_item`
  ADD COLUMN `grade_id` bigint(20) DEFAULT NULL COMMENT '等级商品 id' AFTER `product_id`,
  ADD COLUMN `grade_name` varchar(100) DEFAULT NULL COMMENT '等级名称快照' AFTER `grade_id`;
