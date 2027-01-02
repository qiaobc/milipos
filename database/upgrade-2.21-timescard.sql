-- ============================================================
-- 升级 2.21：会员次卡（计次卡）模块
-- 口径：收入算营业额（售卡当期确认）；直营店，核销业绩算核销店；
--       核销是否必选技师、是否计积分、是否参与升级都做成参数；
--       退款默认原路退回，不做现金直退。
-- 执行：mysql -D jsh_pos，脚本可重复执行
-- ============================================================

-- 1) 次卡模板
CREATE TABLE IF NOT EXISTS `member_times_card_template` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=连锁通用，>0=建卡门店',
  `card_name` varchar(50) NOT NULL COMMENT '次卡名称',
  `card_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1单项 2套餐 3通用 4计时(预留)',
  `total_times` int(11) NOT NULL DEFAULT '0' COMMENT '总次数',
  `sale_price` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '售价',
  `unit_price` decimal(12,4) NOT NULL DEFAULT '0.0000' COMMENT '单次折算价',
  `expiry_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1购买后N天 2固定区间 3永久',
  `expiry_days` int(11) DEFAULT NULL COMMENT '有效期天数',
  `valid_from` date DEFAULT NULL COMMENT '固定开始日',
  `valid_to` date DEFAULT NULL COMMENT '固定结束日',
  `daily_limit` int(11) NOT NULL DEFAULT '0' COMMENT '每日上限，0不限',
  `use_interval` int(11) NOT NULL DEFAULT '0' COMMENT '每N天1次，0不限',
  `store_scope` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1全部门店 2指定门店',
  `store_ids` varchar(200) DEFAULT NULL COMMENT '指定门店ID，逗号分隔',
  `level_scope` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1全部等级 2指定等级',
  `level_ids` varchar(200) DEFAULT NULL COMMENT '指定等级ID，逗号分隔',
  `is_renewable` tinyint(4) NOT NULL DEFAULT '1' COMMENT '可续卡',
  `is_refundable` tinyint(4) NOT NULL DEFAULT '1' COMMENT '可退款',
  `is_transferable` tinyint(4) NOT NULL DEFAULT '0' COMMENT '可转让',
  `card_image` varchar(255) DEFAULT NULL COMMENT '封面图',
  `sale_product_id` bigint(20) DEFAULT NULL COMMENT '关联的卡商品ID（收银台卖卡用）',
  `description` varchar(500) DEFAULT NULL COMMENT '使用说明',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '0停用 1启用',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_store_status` (`store_id`, `status`),
  KEY `idx_name` (`card_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='次卡模板';

-- 2) 模板项目明细
CREATE TABLE IF NOT EXISTS `member_times_card_template_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `template_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=通用卡不限项目',
  `product_name` varchar(200) DEFAULT NULL,
  `times` int(11) NOT NULL DEFAULT '1' COMMENT '该项目次数',
  `sort` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_template` (`template_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='次卡模板项目';

-- 3) 会员次卡
CREATE TABLE IF NOT EXISTS `member_times_card` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `card_no` varchar(32) NOT NULL COMMENT '卡号',
  `store_id` bigint(20) NOT NULL COMMENT '发售门店',
  `member_id` bigint(20) NOT NULL,
  `member_name` varchar(50) DEFAULT NULL,
  `member_phone` varchar(20) DEFAULT NULL,
  `template_id` bigint(20) NOT NULL,
  `template_name` varchar(50) DEFAULT NULL,
  `card_type` tinyint(4) NOT NULL DEFAULT '1',
  `total_times` int(11) NOT NULL DEFAULT '0',
  `used_times` int(11) NOT NULL DEFAULT '0',
  `remain_times` int(11) NOT NULL DEFAULT '0',
  `sale_price` decimal(12,2) NOT NULL DEFAULT '0.00',
  `unit_price` decimal(12,4) NOT NULL DEFAULT '0.0000',
  `valid_from` date DEFAULT NULL,
  `valid_to` date DEFAULT NULL COMMENT 'NULL=永久有效',
  `daily_limit` int(11) NOT NULL DEFAULT '0',
  `use_interval` int(11) NOT NULL DEFAULT '0',
  `store_scope` tinyint(4) NOT NULL DEFAULT '1',
  `store_ids` varchar(200) DEFAULT NULL,
  `buy_order_no` varchar(40) DEFAULT NULL COMMENT '售卡销售单号',
  `buy_shift_id` bigint(20) DEFAULT NULL,
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1正常 2冻结 3已用完 4已过期 5已退款 6已作废',
  `freeze_reason` varchar(200) DEFAULT NULL,
  `freeze_by` varchar(50) DEFAULT NULL,
  `freeze_at` datetime DEFAULT NULL,
  `last_verify_date` date DEFAULT NULL,
  `today_used` int(11) NOT NULL DEFAULT '0' COMMENT '今日已核销次数缓存',
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_card_no` (`card_no`),
  KEY `idx_member` (`member_id`),
  KEY `idx_store_status` (`store_id`, `status`),
  KEY `idx_valid_to` (`valid_to`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员次卡';

-- 4) 套餐卡项目余量
CREATE TABLE IF NOT EXISTS `member_times_card_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `card_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL DEFAULT '0',
  `product_name` varchar(200) DEFAULT NULL,
  `total_times` int(11) NOT NULL DEFAULT '0',
  `used_times` int(11) NOT NULL DEFAULT '0',
  `remain_times` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_card` (`card_id`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='次卡项目余量';

-- 5) 次卡流水（只增不改不删，记错写冲正并指向原流水）
CREATE TABLE IF NOT EXISTS `member_times_card_log` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `card_id` bigint(20) NOT NULL,
  `card_no` varchar(32) DEFAULT NULL,
  `member_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `change_type` tinyint(4) NOT NULL COMMENT '1发卡 2核销 3撤销 4退款清零 5延期 6冻结 7解冻 8转出 9转入 10续卡 11调整 12作废',
  `times_delta` int(11) NOT NULL DEFAULT '0',
  `times_after` int(11) NOT NULL DEFAULT '0',
  `product_id` bigint(20) DEFAULT NULL,
  `order_no` varchar(40) DEFAULT NULL,
  `shift_id` bigint(20) DEFAULT NULL,
  `operator_id` bigint(20) DEFAULT NULL,
  `operator_name` varchar(50) DEFAULT NULL,
  `reverse_of` bigint(20) DEFAULT NULL COMMENT '冲正指向的原流水ID',
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_card` (`card_id`),
  KEY `idx_member` (`member_id`),
  KEY `idx_time` (`created_at`),
  KEY `idx_reverse_of` (`reverse_of`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='次卡流水';

-- 6) 核销单
CREATE TABLE IF NOT EXISTS `member_times_card_verify` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `verify_no` varchar(40) NOT NULL,
  `card_id` bigint(20) NOT NULL,
  `card_no` varchar(32) DEFAULT NULL,
  `member_id` bigint(20) NOT NULL,
  `member_name` varchar(50) DEFAULT NULL,
  `store_id` bigint(20) NOT NULL COMMENT '核销门店（业绩算这里）',
  `shift_id` bigint(20) DEFAULT NULL,
  `product_id` bigint(20) NOT NULL DEFAULT '0',
  `product_name` varchar(200) DEFAULT NULL,
  `times` int(11) NOT NULL DEFAULT '1',
  `unit_price` decimal(12,4) NOT NULL DEFAULT '0.0000',
  `amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '折算金额，仅业绩统计',
  `staff_id` bigint(20) DEFAULT NULL,
  `staff_name` varchar(50) DEFAULT NULL,
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1正常 2已撤销',
  `operator_id` bigint(20) DEFAULT NULL,
  `operator_name` varchar(50) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_verify_no` (`verify_no`),
  KEY `idx_card` (`card_id`),
  KEY `idx_store_time` (`store_id`, `created_at`),
  KEY `idx_member` (`member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='次卡核销单';

-- 7) 权限：两个页面 + 九个按钮，挂在会员管理(80)下
INSERT INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`)
VALUES
  (10320, 80, '次卡模板', 'member:timescard:template', 2, 'timesCardTemplates', NULL, 7, 1),
  (10321, 80, '会员次卡', 'member:timescard:view', 2, 'timesCards', NULL, 8, 1),
  (10322, 80, '维护次卡模板', 'member:timescard:manage', 3, NULL, NULL, 7, 1),
  (10323, 80, '售卡发卡', 'member:timescard:sale', 3, NULL, NULL, 8, 1),
  (10324, 80, '次卡核销', 'member:timescard:verify', 3, NULL, NULL, 9, 1),
  (10325, 80, '撤销核销', 'member:timescard:reverse', 3, NULL, NULL, 10, 1),
  (10326, 80, '次卡退款', 'member:timescard:refund', 3, NULL, NULL, 11, 1),
  (10327, 80, '次卡延期', 'member:timescard:delay', 3, NULL, NULL, 12, 1),
  (10328, 80, '冻结解冻', 'member:timescard:freeze', 3, NULL, NULL, 13, 1),
  (10329, 80, '调整次数', 'member:timescard:adjust', 3, NULL, NULL, 14, 1),
  (10330, 80, '次卡转让', 'member:timescard:transfer', 3, NULL, NULL, 15, 1)
ON DUPLICATE KEY UPDATE `name` = VALUES(`name`), `code` = VALUES(`code`), `path` = VALUES(`path`), `status` = 1;

-- 授权：超管、店长全给；收银员给页面+售卡+核销
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES
  (1,10320),(1,10321),(1,10322),(1,10323),(1,10324),(1,10325),(1,10326),(1,10327),(1,10328),(1,10329),(1,10330),
  (3,10320),(3,10321),(3,10322),(3,10323),(3,10324),(3,10325),(3,10326),(3,10327),(3,10328),(3,10329),(3,10330),
  (4,10321),(4,10323),(4,10324);

-- 9) 老库补字段：卡商品ID（已手动执行过的库会自动跳过）
DROP PROCEDURE IF EXISTS `tmp_add_tc_sale_product`;
DELIMITER $$
CREATE PROCEDURE `tmp_add_tc_sale_product`()
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'member_times_card_template'
                   AND COLUMN_NAME = 'sale_product_id') THEN
    ALTER TABLE `member_times_card_template` ADD COLUMN `sale_product_id` bigint(20) DEFAULT NULL COMMENT '关联的卡商品ID（收银台卖卡用）';
  END IF;
END$$
DELIMITER ;
CALL `tmp_add_tc_sale_product`();
DROP PROCEDURE IF EXISTS `tmp_add_tc_sale_product`;

-- 10) 参数（sys_config，store_id=0 全局，已存在的不覆盖）
INSERT INTO `sys_config` (`store_id`, `config_key`, `config_value`, `remark`)
SELECT 0, k, v, r FROM (
  SELECT 'timescard.revenue_mode' k, 'sale' v, '次卡收入口径：sale=售卡当期确认，verify=核销确认' r
  UNION ALL SELECT 'timescard.refund_fee_rate', '0', '次卡退款手续费比例(%)'
  UNION ALL SELECT 'timescard.expire_void_days', '0', '过期N天后自动作废，0=不作废'
  UNION ALL SELECT 'timescard.alert_days', '7', '到期前N天提醒'
  UNION ALL SELECT 'timescard.points_enabled', '0', '次卡核销是否计积分'
  UNION ALL SELECT 'timescard.upgrade_enabled', '0', '次卡核销是否参与会员升级'
  UNION ALL SELECT 'timescard.need_staff', '0', '核销是否必选技师'
  UNION ALL SELECT 'timescard.verify_staff_required', '0', '核销技师必选开关（同 need_staff，前端读取）'
) t
WHERE NOT EXISTS (SELECT 1 FROM `sys_config` c WHERE c.store_id = 0 AND c.config_key = t.k);
