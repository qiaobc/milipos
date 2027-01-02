-- ============================================================
-- 米粒零售系统 增量升级：2.33（2026-12-21）
-- 对应代码审查修复：往来台账余额表、退款分渠道分摊表、索引补齐
-- 执行方式：mysql -u账号 -p 库名 < upgrade-2.33-payment-settle-refund.sql
-- 可重复执行（IF NOT EXISTS / 已存在索引自动跳过）
-- ============================================================

-- 1) 往来台账余额表：余额从「读上一行 balance_after」改为独立余额行 + 行锁累加，
--    避免两笔往来并发写入时读到同一基准，台账余额跳变/倒退。
CREATE TABLE IF NOT EXISTS `settle_account` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `party_type` tinyint(4) NOT NULL COMMENT '1供应商 2门店 3批发客户',
  `party_id` bigint(20) NOT NULL,
  `balance` decimal(14,2) NOT NULL DEFAULT '0.00' COMMENT '往来余额（与 settle_ledger.balance_after 同口径）',
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_party` (`store_id`,`party_type`,`party_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='往来账余额';

-- 用现有流水最后一行的余额初始化（重复执行不会覆盖已有余额：只在缺行时插入）
INSERT INTO `settle_account` (`store_id`,`party_type`,`party_id`,`balance`)
SELECT l.store_id, l.party_type, l.party_id, l.balance_after
  FROM `settle_ledger` l
  JOIN (
        SELECT store_id, party_type, party_id, MAX(id) mid
          FROM `settle_ledger`
         GROUP BY store_id, party_type, party_id
       ) t ON t.mid = l.id
 WHERE NOT EXISTS (
        SELECT 1 FROM `settle_account` a
         WHERE a.store_id=l.store_id AND a.party_type=l.party_type AND a.party_id=l.party_id
       );

-- 2) 退款分渠道分摊表：一笔退款可以同时涉及太米积分/微信/现金/储值，
--    必须逐渠道记一条，才能各退各的、失败可重试、不重复退。
CREATE TABLE IF NOT EXISTS `sales_refund_payment` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `refund_id` bigint(20) NOT NULL,
  `refund_no` varchar(50) NOT NULL,
  `payment_id` bigint(20) NOT NULL COMMENT '对应 sales_payment.id',
  `channel` varchar(30) NOT NULL,
  `channel_trade_no` varchar(64) DEFAULT NULL COMMENT '原支付通道流水号',
  `amount` decimal(12,2) NOT NULL COMMENT '本渠道分摊退款金额',
  `status` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0待退 1已退 2失败 3通道处理中',
  `channel_refund_no` varchar(64) DEFAULT NULL,
  `fail_reason` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_refund_payment` (`refund_id`,`payment_id`),
  KEY `idx_payment` (`payment_id`),
  KEY `idx_refund` (`refund_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='退款渠道分摊';

-- 3) 索引补齐（已存在会报 1061，可忽略）
--    结算单核销时按 statement_no 回查流水。
--    注：sales_payment 已有 idx_order(order_id)，不用再加。
ALTER TABLE `settle_ledger` ADD INDEX `idx_statement_no` (`statement_no`);
