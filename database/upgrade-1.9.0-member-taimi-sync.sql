-- ============================================================================
--  V1.9.0 会员档案「同步太米」手动同步（2026-12-23）
-- ----------------------------------------------------------------------------
--  需求：会员档案列表每行右侧一个「同步太米」按钮，手动点击后按该会员手机号
--        去太米平台拉一次积分/余额，结果落库并在列表里显示，可看到三种状态：
--        未同步 / 已同步（附同步时间）/ 上次同步失败（附原因）。
--
--  说明：太米积分是外部账户，与本地 member.points 是两套账，
--        本组字段只做「太米快照」，不改本地余额、本地积分。
--
--  幂等：可重复执行，列已存在则跳过。
-- ============================================================================

SET @n := (SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='member' AND COLUMN_NAME='taimi_points');
SET @s := IF(@n>0,'SELECT ''taimi_points 已存在'' AS msg',
  'ALTER TABLE `member` ADD COLUMN `taimi_points` int(11) NOT NULL DEFAULT 0 COMMENT ''太米积分（快照）''');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @n := (SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='member' AND COLUMN_NAME='taimi_balance');
SET @s := IF(@n>0,'SELECT ''taimi_balance 已存在'' AS msg',
  'ALTER TABLE `member` ADD COLUMN `taimi_balance` decimal(12,2) NOT NULL DEFAULT 0.00 COMMENT ''太米余额（快照，元）''');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @n := (SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='member' AND COLUMN_NAME='taimi_sync_status');
SET @s := IF(@n>0,'SELECT ''taimi_sync_status 已存在'' AS msg',
  'ALTER TABLE `member` ADD COLUMN `taimi_sync_status` tinyint(4) NOT NULL DEFAULT 0 COMMENT ''0=未同步 1=成功 2=失败''');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @n := (SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='member' AND COLUMN_NAME='taimi_sync_msg');
SET @s := IF(@n>0,'SELECT ''taimi_sync_msg 已存在'' AS msg',
  'ALTER TABLE `member` ADD COLUMN `taimi_sync_msg` varchar(200) NOT NULL DEFAULT '''' COMMENT ''上次同步失败原因''');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @n := (SELECT COUNT(*) FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='member' AND COLUMN_NAME='taimi_synced_at');
SET @s := IF(@n>0,'SELECT ''taimi_synced_at 已存在'' AS msg',
  'ALTER TABLE `member` ADD COLUMN `taimi_synced_at` datetime NULL COMMENT ''上次同步时间''');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- 校验
-- SELECT id, name, phone, taimi_points, taimi_balance, taimi_sync_status, taimi_synced_at FROM member LIMIT 20;
