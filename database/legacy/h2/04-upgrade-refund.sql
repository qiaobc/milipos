-- =============================================================
-- 聚商荟零售收银系统 - 退款模块结构升级脚本（MySQL 8.0）
-- 适用：已执行过 01/02/03 脚本的库，补齐退款相关字段与退款明细表
-- 全新安装无需执行本脚本（01-schema-core.sql 已包含最新结构）
-- =============================================================


-- 订单主表：累计已退金额
ALTER TABLE `sales_order`
  ADD COLUMN `refunded_amount` DECIMAL(12,2) DEFAULT 0 AFTER `change_amount`;

-- 支付流水：累计已退金额、状态语义调整
ALTER TABLE `sales_payment`
  ADD COLUMN `refunded_amount` DECIMAL(12,2) DEFAULT 0 AFTER `amount`;

-- 退款单：扩展幂等键/支付关联/通道/积分储值退回等字段
ALTER TABLE `sales_refund`
  ADD COLUMN `external_refund_no` VARCHAR(64) DEFAULT NULL AFTER `refund_no`,
  ADD COLUMN `payment_id` BIGINT DEFAULT NULL AFTER `order_id`,
  ADD COLUMN `refund_type` TINYINT DEFAULT 1 AFTER `payment_id`,
  ADD COLUMN `channel` VARCHAR(30) DEFAULT NULL AFTER `reason`,
  ADD COLUMN `channel_refund_no` VARCHAR(100) DEFAULT NULL AFTER `channel`,
  ADD COLUMN `points_refund` INT DEFAULT 0 AFTER `channel_refund_no`,
  ADD COLUMN `fail_reason` VARCHAR(300) DEFAULT NULL AFTER `status`,
  ADD COLUMN `audit_by` BIGINT DEFAULT NULL,
  ADD COLUMN `audit_time` DATETIME DEFAULT NULL,
  ADD COLUMN `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  ADD UNIQUE KEY `uk_store_external_refund` (`store_id`, `external_refund_no`),
  ADD KEY `idx_status` (`status`);

-- 退款单明细表
CREATE TABLE IF NOT EXISTS `sales_refund_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `refund_id` BIGINT NOT NULL,
  `refund_no` VARCHAR(50) NOT NULL,
  `order_item_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `product_name` VARCHAR(200) DEFAULT NULL,
  `refund_qty` DECIMAL(12,3) NOT NULL,
  `unit_price` DECIMAL(12,2) DEFAULT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_refund` (`refund_id`),
  KEY `idx_order_item` (`order_item_id`)
);
