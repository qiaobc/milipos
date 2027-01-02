-- ============================================================
-- 升级 2.20：会员充值收款单 + 采购入库/退货作废 + 相关权限
-- 执行：mysql -D jsh_pos 逐条跑（脚本可重复执行）
-- ============================================================

-- 1) 会员充值收款单：交班/日结靠它把充值收到的钱算进来
CREATE TABLE IF NOT EXISTS `member_recharge` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT COMMENT '主键',
  `recharge_no` varchar(50) NOT NULL COMMENT '充值单号',
  `store_id` bigint(20) NOT NULL COMMENT '门店',
  `member_id` bigint(20) NOT NULL COMMENT '会员',
  `member_name` varchar(100) DEFAULT NULL COMMENT '会员姓名快照',
  `member_card_no` varchar(50) DEFAULT NULL COMMENT '会员卡号快照',
  `amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '实收金额',
  `channel` varchar(20) NOT NULL DEFAULT 'cash' COMMENT '收款方式 cash/wechat/alipay/bank/other',
  `shift_id` bigint(20) DEFAULT NULL COMMENT '所属班次（交班归集用）',
  `operator_id` bigint(20) DEFAULT NULL COMMENT '操作人',
  `operator_name` varchar(50) DEFAULT NULL COMMENT '操作人姓名快照',
  `remark` varchar(200) DEFAULT NULL COMMENT '备注',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1正常 2已撤销',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_recharge_no` (`recharge_no`),
  KEY `idx_store_time` (`store_id`, `created_at`),
  KEY `idx_member` (`member_id`),
  KEY `idx_shift` (`shift_id`),
  KEY `idx_channel` (`channel`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员充值收款单';

-- 2) 采购退货单补作废标记（入库单本来就有 void_status）
ALTER TABLE `purchase_return`
  ADD COLUMN `void_status` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0正常 1已作废' AFTER `status`;

-- 3) 作废权限：采购入库单作废、采购退货单作废
INSERT INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`)
VALUES
  (10313, 50, '入库单作废', 'purchase:receive:void', 3, NULL, NULL, 7, 1),
  (10314, 50, '退货单作废', 'purchase:return:void', 3, NULL, NULL, 8, 1)
ON DUPLICATE KEY UPDATE `name` = VALUES(`name`), `code` = VALUES(`code`);

-- 授予超管、店长
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES
  (1, 10313), (1, 10314), (3, 10313), (3, 10314);
