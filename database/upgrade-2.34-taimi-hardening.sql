-- ============================================================
-- 2.34 太米积分加固（2026-12-24）
-- 1) taimi_point_log 加 used_before / checked_at（未知态核对锚点）
-- 2) 唯一键 uk_biz_dir(biz_no, direction)：同一业务号同一方向只允许一条
-- 3) taimi_session 补 store_id（老库 2.31 建表时没有，2.32 才加）
-- 可重复执行；兼容 MySQL 5.7 / MariaDB 10.x
-- ============================================================

-- ---------- 1. used_before ----------
SET @s := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE taimi_point_log ADD COLUMN used_before DECIMAL(12,2) NULL COMMENT ''扣减前已使用积分（未知态核对锚点）'' AFTER ratio',
  'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'taimi_point_log' AND COLUMN_NAME = 'used_before');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------- 2. checked_at ----------
SET @s := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE taimi_point_log ADD COLUMN checked_at DATETIME NULL COMMENT ''未知态核对时间'' AFTER status',
  'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'taimi_point_log' AND COLUMN_NAME = 'checked_at');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------- 2.5 status 放宽到 16：要装得下 not_charged ----------
SET @s := (SELECT IF(COALESCE(MAX(CHARACTER_MAXIMUM_LENGTH), 0) < 16,
  'ALTER TABLE taimi_point_log MODIFY COLUMN status VARCHAR(16) NOT NULL DEFAULT ''pending'' COMMENT ''pending/success/failed/unknown/not_charged/skipped''',
  'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'taimi_point_log' AND COLUMN_NAME = 'status');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------- 3. 历史重复：保留最早一条，其余改名（不删账！） ----------
UPDATE taimi_point_log l
JOIN (
  SELECT biz_no, direction, MIN(id) keep_id
  FROM taimi_point_log
  WHERE biz_no <> ''
  GROUP BY biz_no, direction
  HAVING COUNT(*) > 1
) d ON d.biz_no = l.biz_no AND d.direction = l.direction AND l.id <> d.keep_id
SET l.biz_no = CONCAT(l.biz_no, '-DUP', l.id),
    l.remark = CONCAT(LEFT(COALESCE(l.remark,''), 150), ' [历史重复行，已改名保留]');

-- ---------- 4. 唯一键 ----------
SET @s := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE taimi_point_log ADD UNIQUE KEY uk_biz_dir (biz_no, direction)',
  'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'taimi_point_log' AND INDEX_NAME = 'uk_biz_dir');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------- 5. taimi_session.store_id ----------
SET @s := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE taimi_session ADD COLUMN store_id BIGINT NOT NULL DEFAULT 0 COMMENT ''门店ID，0=总部'' AFTER payment_id',
  'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'taimi_session' AND COLUMN_NAME = 'store_id');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- 老唯一键 uk_pid 会挡住「总部 + 门店各一条会话」，有就删
SET @s := (SELECT IF(COUNT(*) > 0,
  'ALTER TABLE taimi_session DROP INDEX uk_pid',
  'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'taimi_session' AND INDEX_NAME = 'uk_pid');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE taimi_session ADD UNIQUE KEY uk_pid_store (payment_id, store_id)',
  'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'taimi_session' AND INDEX_NAME = 'uk_pid_store');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------- 6. 自检 ----------
SELECT 'used_before' col, COUNT(*) exists_flag FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='taimi_point_log' AND COLUMN_NAME='used_before'
UNION ALL
SELECT 'checked_at', COUNT(*) FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='taimi_point_log' AND COLUMN_NAME='checked_at'
UNION ALL
SELECT 'uk_biz_dir', COUNT(*) FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='taimi_point_log' AND INDEX_NAME='uk_biz_dir'
UNION ALL
SELECT 'taimi_session.store_id', COUNT(*) FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='taimi_session' AND COLUMN_NAME='store_id'
UNION ALL
SELECT 'uk_pid_store', COUNT(*) FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='taimi_session' AND INDEX_NAME='uk_pid_store';
