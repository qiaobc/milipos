-- ============================================================
-- v1.15.0 支付 / 会员 / 资产加固（2026-12-24 代码体检修复）
-- 对应缺陷：P0-3 支付预登记、P1-1 充值幂等、P1-2 通道交易号唯一
-- 兼容 MySQL 5.7，可重复执行（已存在则跳过）
-- ============================================================

-- ① P1-1 充值幂等键：外部充值单号
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='member_recharge' AND COLUMN_NAME='external_recharge_no');
SET @s := IF(@c=0,
  'ALTER TABLE `member_recharge` ADD COLUMN `external_recharge_no` varchar(64) DEFAULT NULL COMMENT ''外部充值单号（幂等键）'' AFTER `recharge_no`',
  'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @i := (SELECT COUNT(*) FROM information_schema.STATISTICS
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='member_recharge' AND INDEX_NAME='uk_external_recharge');
SET @s := IF(@i=0,
  'ALTER TABLE `member_recharge` ADD UNIQUE KEY `uk_external_recharge` (`external_recharge_no`)',
  'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ② P0-3 支付预登记：通道已扣款、本地记账失败时，交易号不会随事务回滚一起消失
CREATE TABLE IF NOT EXISTS `payment_pending` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `order_id` bigint(20) NOT NULL,
  `order_no` varchar(40) NOT NULL,
  `channel` varchar(30) NOT NULL COMMENT '支付通道',
  `channel_trade_no` varchar(100) NOT NULL COMMENT '通道交易号（对账凭证）',
  `amount` decimal(12,2) NOT NULL COMMENT '本笔金额',
  `status` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0预登记 1已记账 2记账失败待核对',
  `fail_reason` varchar(200) DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_trade` (`channel`,`channel_trade_no`),
  KEY `idx_order` (`order_id`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='支付预登记（通道已扣款、本地记账失败待核对）';

-- ③ P1-2 通道交易号防重复入账 —— 不在数据库加唯一索引，改在代码里查重。
-- 为什么放弃唯一索引：太米/鲸有米的 Demo 模式对任何订单都返回同一个固定交易号
-- （本地库实测：4 张不同订单共用 TAIMI-SELFTEST），加 UNIQUE(channel, channel_trade_no)
-- 会让这些正常单直接写不进去。防重复的正确口径是「同一订单 + 同一交易号不能入两次」，
-- 已在 payment.service.ts 的 settlePayment 里用查询拦截（P1-2 代码修复）。
-- 需要人工核查历史重复时用这条（同订单同号才算异常）：
--   SELECT order_id, channel, channel_trade_no, COUNT(*) c FROM sales_payment
--    WHERE channel_trade_no IS NOT NULL AND channel_trade_no<>''
--    GROUP BY order_id, channel, channel_trade_no HAVING c>1;
SELECT '3. P1-2 已在代码层按「同订单+同交易号」查重，本脚本不加唯一索引' AS note;

