-- =============================================================
-- 聚商荟零售收银系统 - 退款模块结构升级脚本（MySQL 8.0）
-- 适用：已执行过 01/02/03 脚本的库，补齐退款相关字段与退款明细表
-- 全新安装无需执行本脚本（01-schema-core.sql 已包含最新结构）
-- =============================================================

SET NAMES utf8mb4;
USE `jsh_pos`;

-- 订单主表：累计已退金额
ALTER TABLE `sales_order`
  ADD COLUMN `refunded_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '累计已退金额' AFTER `change_amount`;

-- 支付流水：累计已退金额、状态语义调整
ALTER TABLE `sales_payment`
  ADD COLUMN `refunded_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '累计已退金额' AFTER `amount`;

-- 退款单：扩展幂等键/支付关联/通道/积分储值退回等字段
ALTER TABLE `sales_refund`
  ADD COLUMN `external_refund_no` VARCHAR(64) DEFAULT NULL COMMENT 'Win端本地退款单号（幂等键）' AFTER `refund_no`,
  ADD COLUMN `payment_id` BIGINT DEFAULT NULL COMMENT '关联支付流水ID' AFTER `order_id`,
  ADD COLUMN `refund_type` TINYINT DEFAULT 1 COMMENT '1整单退 2部分退(按明细)' AFTER `payment_id`,
  ADD COLUMN `channel` VARCHAR(30) DEFAULT NULL COMMENT '退款通道（原路退回）' AFTER `reason`,
  ADD COLUMN `channel_refund_no` VARCHAR(100) DEFAULT NULL COMMENT '通道退款交易号' AFTER `channel`,
  ADD COLUMN `points_refund` INT DEFAULT 0 COMMENT '退回积分' AFTER `channel_refund_no`,
  ADD COLUMN `fail_reason` VARCHAR(300) DEFAULT NULL COMMENT '退款失败原因' AFTER `status`,
  ADD COLUMN `audit_by` BIGINT DEFAULT NULL COMMENT '审核人',
  ADD COLUMN `audit_time` DATETIME DEFAULT NULL COMMENT '审核时间',
  ADD COLUMN `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  ADD UNIQUE KEY `uk_store_external_refund` (`store_id`, `external_refund_no`),
  ADD KEY `idx_status` (`status`);

-- 退款单明细表
CREATE TABLE IF NOT EXISTS `sales_refund_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `refund_id` BIGINT NOT NULL,
  `refund_no` VARCHAR(50) NOT NULL,
  `order_item_id` BIGINT NOT NULL COMMENT '原订单明细ID',
  `product_id` BIGINT NOT NULL,
  `product_name` VARCHAR(200) DEFAULT NULL,
  `refund_qty` DECIMAL(12,3) NOT NULL COMMENT '退货数量',
  `unit_price` DECIMAL(12,2) DEFAULT NULL,
  `amount` DECIMAL(12,2) NOT NULL COMMENT '该明细退款金额',
  PRIMARY KEY (`id`),
  KEY `idx_refund` (`refund_id`),
  KEY `idx_order_item` (`order_item_id`)
) ENGINE=InnoDB COMMENT='退款单明细（部分退按商品逐项退）';
