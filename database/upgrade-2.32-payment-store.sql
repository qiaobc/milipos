-- 2.32 付款方式按门店分配 + 门店独立支付通道参数
-- 说明：
--   1) 一张 payment_method_store 行 = 某付款方式在某门店的可用性/别名/通道参数；
--   2) 新增付款方式时默认全部门店可用（status=1）；
--   3) 门店行 config_json 为空表示沿用总部（payment_method.config_json）参数；
--   4) name 为空表示沿用付款方式原名，填了就是该门店的别名（如「巨彩付」在 2 店叫「随行付」）。

CREATE TABLE IF NOT EXISTS `payment_method_store` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `payment_method_id` bigint(20) NOT NULL COMMENT '付款方式ID',
  `store_id` bigint(20) NOT NULL COMMENT '门店ID',
  `status` tinyint(4) NOT NULL DEFAULT 1 COMMENT '1可用 0该门店不可用',
  `name` varchar(50) DEFAULT NULL COMMENT '门店别名，空则用付款方式名称',
  `config_json` text COMMENT '门店专属通道参数，空则用总部参数',
  `is_deleted` tinyint(4) NOT NULL DEFAULT 0,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pm_store` (`payment_method_id`,`store_id`),
  KEY `idx_store` (`store_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='付款方式-门店分配/参数';

-- 存量数据：已有付款方式按「全部门店可用」初始化
INSERT IGNORE INTO `payment_method_store` (`payment_method_id`,`store_id`,`status`)
SELECT p.id, s.id, 1
FROM `payment_method` p
JOIN `store` s ON s.is_deleted = 0
WHERE p.is_deleted = 0;

-- 太米会话按门店隔离（每个门店一套太米账号时，登录态不能互相串）
ALTER TABLE `taimi_session`
  ADD COLUMN `store_id` bigint(20) NOT NULL DEFAULT 0 COMMENT '门店ID，0=总部' AFTER `payment_id`;
ALTER TABLE `taimi_session` DROP INDEX `uk_pid`;
ALTER TABLE `taimi_session` ADD UNIQUE KEY `uk_pid_store` (`payment_id`,`store_id`);
