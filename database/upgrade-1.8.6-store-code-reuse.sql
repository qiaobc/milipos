-- ============================================================================
--  V1.8.6 门店编码可回收复用（2026-12-23）
-- ----------------------------------------------------------------------------
--  问题：门店 001 删除后，再次创建 001 提示「机构编码已被占用（含已注销门店）」
--  原因：store.is_deleted 只记 1，而唯一索引是 (company_id, code)，
--        已删除的那一行照样占着 001 这个编码，永远腾不出来。
--  做法：① is_deleted 改成 int，删除时写入自身 id（>0 即已删除，语义不变）
--        ② 唯一索引改为 (company_id, code, is_deleted)
--           —— 两个"活的"001 仍然会撞（防重复）；
--           —— 两个"已删除"的 001 因为 is_deleted 是各自 id，不会撞。
--        ③ 历史已删除行统一把 is_deleted 从 1 改成自身 id
--
--  影响：所有 `is_deleted=0` 的查询、列表、下拉、报表口径完全不变；
--        门店名称和编码都保留，历史单据按 store_id 仍能显示原来的门店。
--
--  幂等：可重复执行。若提示 "Duplicate key name 'uk_company_code'"，说明已经改过，
--        忽略即可（脚本里的 DROP/ADD 是成对的）。
-- ============================================================================

-- ① 删除标记改成 int（存自身 id）
ALTER TABLE `store`
  MODIFY COLUMN `is_deleted` int(11) NOT NULL DEFAULT 0 COMMENT '0=正常；删除时写入自身id（>0 即已删除）';

-- ② 历史已删除行：1 → 自身 id（原来 NULL 的一并归零，视为正常）
UPDATE `store` SET `is_deleted` = 0 WHERE `is_deleted` IS NULL;
UPDATE `store` SET `is_deleted` = `id` WHERE `is_deleted` <> 0;

-- ③ 唯一索引带上 is_deleted（已经是三列就跳过，重复执行不报错）
SET @idx_len := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'store' AND INDEX_NAME = 'uk_company_code'
);
SET @sql := IF(@idx_len = 3,
  'SELECT ''uk_company_code 已是三列，跳过'' AS msg',
  'ALTER TABLE `store` DROP INDEX `uk_company_code`'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx_len := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'store' AND INDEX_NAME = 'uk_company_code'
);
SET @sql := IF(@idx_len = 3,
  'SELECT ''唯一索引已是 (company_id,code,is_deleted)'' AS msg',
  'ALTER TABLE `store` ADD UNIQUE KEY `uk_company_code` (`company_id`, `code`, `is_deleted`)'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 校验（执行后可手工确认）
-- SELECT id, code, name, is_deleted FROM store ORDER BY id;
