-- 2.31 太米积分支付（外部积分抵扣）
-- 说明：太米不是标准支付网关，是复用太米商户后台会话完成「按手机号查会员 → 实时扣减积分」。
--       本脚本只建台账/会话两张表；付款方式 TAIMI 由后端启动时自动补齐（payment_method）。
-- 兼容 MySQL 5.7。

CREATE TABLE IF NOT EXISTS `taimi_point_log` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `order_no` VARCHAR(40) NOT NULL DEFAULT '' COMMENT '我方订单号',
  `phone` VARCHAR(20) NOT NULL DEFAULT '' COMMENT '会员手机号',
  `member_id` VARCHAR(32) NOT NULL DEFAULT '' COMMENT '太米会员ID',
  `member_name` VARCHAR(50) NOT NULL DEFAULT '' COMMENT '会员名称',
  `payment_id` INT NOT NULL DEFAULT 0 COMMENT '付款方式副本ID',
  `direction` VARCHAR(10) NOT NULL DEFAULT '' COMMENT 'reduce 扣减 / add 退回',
  `points` DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '积分（金额×比例）',
  `amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '对应现金金额',
  `ratio` DECIMAL(10,4) NOT NULL DEFAULT 0.0000 COMMENT '1元=N积分',
  `biz_no` VARCHAR(64) NOT NULL DEFAULT '' COMMENT '业务号（收款 TM+订单号 / 退款 退款单号）',
  `remark` VARCHAR(200) NOT NULL DEFAULT '',
  `status` VARCHAR(10) NOT NULL DEFAULT 'pending' COMMENT 'pending/success/failed/skipped',
  `resp_msg` VARCHAR(255) NOT NULL DEFAULT '',
  `operator_id` BIGINT DEFAULT 0,
  `operator_name` VARCHAR(50) DEFAULT '',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY `idx_order` (`order_no`),
  KEY `idx_phone` (`phone`),
  KEY `idx_status` (`status`),
  KEY `idx_biz` (`biz_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='太米积分抵扣台账';

CREATE TABLE IF NOT EXISTS `taimi_session` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `payment_id` INT NOT NULL,
  `cookies` TEXT,
  `token` VARCHAR(255) NOT NULL DEFAULT '',
  `public_key` TEXT,
  `shop_name` VARCHAR(100) NOT NULL DEFAULT '',
  `login_at` DATETIME NULL,
  `last_active` INT NOT NULL DEFAULT 0,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `uk_pid` (`payment_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='太米后台登录会话（按付款方式隔离）';
