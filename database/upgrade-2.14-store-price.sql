-- 2.14 门店商品价格（调价单按门店生效）
-- 调价单只影响单据所属门店：共享商品(store_id=0)不再被直接改全局价，
-- 而是往本表写一条门店价；取价时门店价优先于商品档案的基础价。
CREATE TABLE IF NOT EXISTS `store_product_price` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL COMMENT '门店ID',
  `product_id` bigint(20) NOT NULL COMMENT '商品ID',
  `sale_price` decimal(12,2) DEFAULT NULL COMMENT '门店零售价',
  `member_price` decimal(12,2) DEFAULT NULL COMMENT '门店会员价',
  `member_price1` decimal(12,2) DEFAULT NULL COMMENT '门店会员价档1',
  `member_price2` decimal(12,2) DEFAULT NULL COMMENT '门店会员价档2',
  `member_price3` decimal(12,2) DEFAULT NULL COMMENT '门店会员价档3',
  `min_sale_price` decimal(12,2) DEFAULT NULL COMMENT '门店最低售价',
  `cost_price` decimal(12,2) DEFAULT NULL COMMENT '门店进价',
  `source_bill_id` bigint(20) DEFAULT NULL COMMENT '生效来源调价单ID',
  `updated_by` bigint(20) DEFAULT NULL,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_product` (`store_id`,`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='门店商品价格（调价单按门店生效）';
