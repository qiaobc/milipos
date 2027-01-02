-- ============================================================
-- 零售系统 V1.0 升级脚本 1.4：促销方案（促销单）
-- 适用 MySQL 5.7+，可重复执行
--
-- 说明：install.sql 里原来的 promotion / promotion_item 只是两张空壳表
-- （store_id/name/type/rule_json，没有任何代码用到），这里按促销单的真实结构重建。
-- ============================================================

DROP TABLE IF EXISTS `promotion_item`;
DROP TABLE IF EXISTS `promotion`;

CREATE TABLE `promotion` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `code` varchar(32) NOT NULL COMMENT '单据编号 PX0001+日期+流水',
  `mode` varchar(20) NOT NULL COMMENT '促销模式 special/discount/cutoff/gift/exchange/coupon/merge',
  `scheme` varchar(32) NOT NULL COMMENT '促销方式 item_special / order_amount_cutoff ...',
  `scope` varchar(16) NOT NULL DEFAULT '' COMMENT '适用范围 all/category/brand/item',
  `store_id` int(11) NOT NULL DEFAULT '0' COMMENT '门店 0=全场门店',
  `cust_group` varchar(64) NOT NULL DEFAULT '' COMMENT '消费群体',
  `remark` varchar(255) NOT NULL DEFAULT '' COMMENT '备注',
  `start_date` date DEFAULT NULL,
  `end_date` date DEFAULT NULL,
  `day_type` varchar(10) NOT NULL DEFAULT 'weekly' COMMENT 'weekly=按周 monthly=按月',
  `weekdays` varchar(20) NOT NULL DEFAULT '1,2,3,4,5,6,7' COMMENT '促销日 1=周一 … 7=周日',
  `monthdays` varchar(64) NOT NULL DEFAULT '' COMMENT '按月时的日期 1,15,28',
  `time_start` varchar(8) NOT NULL DEFAULT '00:00',
  `time_end` varchar(8) NOT NULL DEFAULT '23:59',
  `member_stack` tinyint(4) NOT NULL DEFAULT '0' COMMENT '会员折上折',
  `member_day_limit` int(11) NOT NULL DEFAULT '0' COMMENT '会员日限次 0=不限',
  `member_month_limit` int(11) NOT NULL DEFAULT '0' COMMENT '会员月限次 0=不限',
  `join_subsidy` tinyint(4) NOT NULL DEFAULT '0' COMMENT '参与促销补差',
  `join_coupon` tinyint(4) NOT NULL DEFAULT '1' COMMENT '参与用券',
  `threshold_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '门槛金额',
  `threshold_qty` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '门槛件数/数量',
  `discount_rate` decimal(6,2) NOT NULL DEFAULT '0.00' COMMENT '折扣率 70=7折',
  `reduce_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '减现金额',
  `gift_desc` varchar(255) NOT NULL DEFAULT '' COMMENT '赠品说明',
  `gift_qty` int(11) NOT NULL DEFAULT '0' COMMENT '赠送件数/买N送M的M',
  `coupon_desc` varchar(255) NOT NULL DEFAULT '' COMMENT '赠券说明',
  `exchange_price` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '换购价',
  `exchange_desc` varchar(255) NOT NULL DEFAULT '' COMMENT '换购商品说明',
  `multiple` int(11) NOT NULL DEFAULT '1' COMMENT '逢倍数',
  `params` text COMMENT '扩展参数 JSON',
  `status` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0未审核 1已审核',
  `audit_by` int(11) DEFAULT '0',
  `audit_name` varchar(50) NOT NULL DEFAULT '',
  `audit_at` datetime DEFAULT NULL,
  `creator_id` int(11) NOT NULL DEFAULT '0',
  `creator` varchar(50) NOT NULL DEFAULT '',
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_promotion_code` (`code`),
  KEY `idx_promotion_store` (`store_id`, `start_date`, `end_date`),
  KEY `idx_promotion_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='促销单';

CREATE TABLE `promotion_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `promotion_id` bigint(20) NOT NULL,
  `product_id` int(11) NOT NULL DEFAULT '0',
  `product_code` varchar(64) NOT NULL DEFAULT '' COMMENT '商品编码',
  `barcode` varchar(64) NOT NULL DEFAULT '' COMMENT '国际条码',
  `name` varchar(160) NOT NULL DEFAULT '' COMMENT '商品名称',
  `unit` varchar(20) NOT NULL DEFAULT '' COMMENT '单位',
  `spec` varchar(60) NOT NULL DEFAULT '' COMMENT '规格',
  `ref_in_price` decimal(12,4) NOT NULL DEFAULT '0.0000' COMMENT '参考原进价',
  `ref_gross` decimal(12,4) NOT NULL DEFAULT '0.0000' COMMENT '参考毛利',
  `sale_price` decimal(12,4) NOT NULL DEFAULT '0.0000' COMMENT '零售价',
  `promo_price` decimal(12,4) NOT NULL DEFAULT '0.0000' COMMENT '特价/促销价',
  `exchange_points` int(11) NOT NULL DEFAULT '0' COMMENT '换购积分',
  `limit_qty` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '单笔限购 0=不限',
  `fee_rate` decimal(6,2) NOT NULL DEFAULT '0.00' COMMENT '联费扣点(%)',
  `sort` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_pi_promotion` (`promotion_id`),
  KEY `idx_pi_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='促销单商品明细';

-- 促销方案按钮权限（挂在「促销方案」菜单 402 下）
INSERT INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `sort`, `status`)
SELECT 10301, 402, '促销单新增', 'promotion:add', 3, NULL, 1, 1 FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `sys_permission` WHERE `code`='promotion:add');

INSERT INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `sort`, `status`)
SELECT 10302, 402, '促销单修改', 'promotion:edit', 3, NULL, 2, 1 FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `sys_permission` WHERE `code`='promotion:edit');

INSERT INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `sort`, `status`)
SELECT 10303, 402, '促销单审核', 'promotion:audit', 3, NULL, 3, 1 FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `sys_permission` WHERE `code`='promotion:audit');

INSERT INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `sort`, `status`)
SELECT 10304, 402, '促销单删除', 'promotion:del', 3, NULL, 4, 1 FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `sys_permission` WHERE `code`='promotion:del');
