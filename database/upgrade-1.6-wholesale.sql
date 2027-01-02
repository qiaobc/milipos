-- ============================================================
-- 1.6 批发管理（客户等级 / 等级价 / 批发销售单 / 批发退货）
-- 2026-12-15
-- 说明：wholesale_* 四张表早就在建库脚本里，但没有等级、没有退货关联字段，
--       业务上也从来没接过口子（客户 0 条、单子 0 条）。这次补齐到能真开单。
-- 兼容 MySQL 5.7（2G 小机器，不用窗口函数）。
-- ============================================================

-- ① 客户等级：等级决定这一级客户看到的批发价
--    discount_rate = 折扣率(%)，100 = 按零售价，80 = 零售价 8 折
--    某个商品单独设了等级价（product_price.price_type=2）时，以那个价为准
CREATE TABLE IF NOT EXISTS `wholesale_level` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=全部门店通用',
  `name` varchar(50) NOT NULL COMMENT '等级名称',
  `discount_rate` decimal(5,2) NOT NULL DEFAULT '100.00' COMMENT '折扣率%，100=不打折',
  `is_default` tinyint(4) NOT NULL DEFAULT '0' COMMENT '新客户默认等级',
  `remark` varchar(200) DEFAULT '',
  `status` tinyint(4) NOT NULL DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_wl_store` (`store_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发客户等级';

-- ② 客户表补字段：等级、地址、备注、创建时间、软删除
ALTER TABLE `wholesale_customer`
  ADD COLUMN `level_id` bigint(20) DEFAULT NULL COMMENT '客户等级 id' AFTER `level`,
  ADD COLUMN `address` varchar(200) DEFAULT '' AFTER `phone`,
  ADD COLUMN `remark` varchar(200) DEFAULT '' AFTER `address`,
  ADD COLUMN `created_at` datetime DEFAULT CURRENT_TIMESTAMP AFTER `status`,
  ADD COLUMN `is_deleted` tinyint(4) NOT NULL DEFAULT '0' AFTER `created_at`;

-- ③ 批发单补字段：等级快照、备注、已退金额、出库时间
ALTER TABLE `wholesale_order`
  ADD COLUMN `level_id` bigint(20) DEFAULT NULL AFTER `customer_id`,
  ADD COLUMN `level_name` varchar(50) NOT NULL DEFAULT '' COMMENT '开单时的等级快照' AFTER `level_id`,
  ADD COLUMN `return_amount` decimal(12,2) NOT NULL DEFAULT '0.00' AFTER `profit_amount`,
  ADD COLUMN `remark` varchar(200) DEFAULT '' AFTER `status`,
  ADD COLUMN `shipped_at` datetime DEFAULT NULL AFTER `remark`;

-- ④ 退货单补字段：引用原单、经办人、备注
ALTER TABLE `wholesale_return`
  ADD COLUMN `order_id` bigint(20) DEFAULT NULL COMMENT '引用的批发单 id' AFTER `customer_id`,
  ADD COLUMN `operator_id` bigint(20) DEFAULT NULL AFTER `status`,
  ADD COLUMN `remark` varchar(200) DEFAULT '' AFTER `operator_id`;

-- ⑤ 退货明细补字段：商品名快照（原表只有 product_id，列表里看不出来是什么货）
ALTER TABLE `wholesale_return_item`
  ADD COLUMN `product_name` varchar(200) DEFAULT '' AFTER `product_id`;

-- ⑥ 三个默认等级（只在还没有任何等级时插入）
INSERT INTO `wholesale_level` (`store_id`, `name`, `discount_rate`, `is_default`, `remark`)
SELECT 0, '一级批发商', 75.00, 1, '走量大客户，零售价 75 折'
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `wholesale_level`);

INSERT INTO `wholesale_level` (`store_id`, `name`, `discount_rate`, `is_default`, `remark`)
SELECT 0, '二级批发商', 85.00, 0, '常规批发客户，零售价 85 折'
FROM DUAL WHERE (SELECT COUNT(*) FROM `wholesale_level`) = 1;

INSERT INTO `wholesale_level` (`store_id`, `name`, `discount_rate`, `is_default`, `remark`)
SELECT 0, '零批客户', 95.00, 0, '小批量拿货，零售价 95 折'
FROM DUAL WHERE (SELECT COUNT(*) FROM `wholesale_level`) = 2;
