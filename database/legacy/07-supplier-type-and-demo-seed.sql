-- ============================================================
-- 供应商类型（联营/代销/租赁/经销）字段升级
-- 可重复执行
-- ============================================================
SET NAMES utf8mb4;

SET @col := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'supplier' AND COLUMN_NAME = 'supplier_type');
SET @sql := IF(@col = 0,
  'ALTER TABLE `supplier` ADD COLUMN `supplier_type` TINYINT(4) NOT NULL DEFAULT 1 COMMENT ''供应商类型 1经销 2代销 3联营 4租赁'' AFTER `code`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 联营类供应商需要记录扣点
SET @col2 := (SELECT COUNT(*) FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'supplier' AND COLUMN_NAME = 'joint_deduct');
SET @sql2 := IF(@col2 = 0,
  'ALTER TABLE `supplier` ADD COLUMN `joint_deduct` DECIMAL(10,2) NOT NULL DEFAULT 0.00 COMMENT ''联营扣点%'' AFTER `supplier_type`',
  'SELECT 1');
PREPARE stmt2 FROM @sql2; EXECUTE stmt2; DEALLOCATE PREPARE stmt2;

-- 历史数据处理：结算方式为代销(3)的视为代销供应商，其余视为经销
UPDATE `supplier` SET `supplier_type` = 2 WHERE `settlement_type` = 3 AND (`supplier_type` IS NULL OR `supplier_type` = 1);
UPDATE `supplier` SET `supplier_type` = 1 WHERE `supplier_type` IS NULL;

-- 索引（幂等）
SET @idx := (SELECT COUNT(*) FROM information_schema.STATISTICS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'supplier' AND INDEX_NAME = 'idx_supplier_type');
SET @sql3 := IF(@idx = 0, 'ALTER TABLE `supplier` ADD INDEX `idx_supplier_type` (`supplier_type`)', 'SELECT 1');
PREPARE stmt3 FROM @sql3; EXECUTE stmt3; DEALLOCATE PREPARE stmt3;
