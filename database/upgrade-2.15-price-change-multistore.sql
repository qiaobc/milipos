-- 2.15 调价单支持多门店（一张单可以同时调多家门店的价）
-- 2026-12-16
CREATE TABLE IF NOT EXISTS `price_change_store` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `change_id` bigint(20) NOT NULL COMMENT '调价单ID',
  `store_id` bigint(20) NOT NULL COMMENT '适用门店ID',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pcs_change_store` (`change_id`,`store_id`),
  KEY `idx_pcs_store` (`store_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='调价单适用门店（多选）';

-- 老单据回填：原来单据头只有一个 store_id，补一行进来
INSERT IGNORE INTO `price_change_store` (`change_id`, `store_id`)
SELECT p.id, p.store_id FROM `price_change` p
LEFT JOIN `price_change_store` x ON x.change_id = p.id AND x.store_id = p.store_id
WHERE p.store_id > 0 AND x.id IS NULL;
