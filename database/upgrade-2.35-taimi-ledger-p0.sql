-- ============================================================
-- 2.35 太米积分台账 P0 整改（2026-12-24）
-- 1) taimi_point_log 加 member_card_id（本地会员卡归属，退款/客诉才查得到人）
-- 2) taimi_point_log 加 checked_by / checked_by_name（核对、人工处置必须查得到是谁点的）
-- 3) 新增权限 taimi:audit（太米台账核对/处置），并把现有「有 system:payment 的角色」一并授权，
--    保证升级后没人因为权限收紧而进不去台账；收银员默认没有这个权限
-- 4) 历史数据：按手机号补本地会员卡（member_no = M+手机号，与收银台自动建档同一口径），回填 member_card_id
-- 可重复执行；兼容 MySQL 5.7 / MariaDB 10.x
-- ============================================================

-- ---------- 1. member_card_id ----------
SET @s := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE taimi_point_log ADD COLUMN member_card_id BIGINT NOT NULL DEFAULT 0 COMMENT ''本地会员卡ID'' AFTER member_name',
  'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'taimi_point_log' AND COLUMN_NAME = 'member_card_id');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------- 2. checked_by / checked_by_name ----------
SET @s := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE taimi_point_log ADD COLUMN checked_by BIGINT NOT NULL DEFAULT 0 COMMENT ''核对/处置人ID'' AFTER checked_at',
  'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'taimi_point_log' AND COLUMN_NAME = 'checked_by');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE taimi_point_log ADD COLUMN checked_by_name VARCHAR(50) NOT NULL DEFAULT '''' COMMENT ''核对/处置人姓名'' AFTER checked_by',
  'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'taimi_point_log' AND COLUMN_NAME = 'checked_by_name');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------- 3. 权限 taimi:audit（挂在「移动支付设置」下面） ----------
INSERT INTO `sys_permission` (`id`,`parent_id`,`name`,`code`,`type`,`path`,`icon`,`sort`,`status`)
VALUES (11051, 1105, '太米台账核对', 'taimi:audit', 2, NULL, NULL, 6, 1)
ON DUPLICATE KEY UPDATE `name`=VALUES(`name`), `code`=VALUES(`code`), `status`=1;

-- 原来有「移动支付设置」的角色，一律同步拿到「太米台账核对」，升级后没人被挡在门外
INSERT IGNORE INTO `sys_role_permission` (`role_id`,`permission_id`)
SELECT rp.role_id, (SELECT id FROM `sys_permission` WHERE code='taimi:audit' LIMIT 1)
FROM `sys_role_permission` rp
JOIN `sys_permission` p ON p.id = rp.permission_id AND p.code = 'system:payment';

-- 超级管理员恒有全部权限（is_super），这里仍显式补一条，避免前端权限清单缺项
INSERT IGNORE INTO `sys_role_permission` (`role_id`,`permission_id`)
SELECT r.id, (SELECT id FROM `sys_permission` WHERE code='taimi:audit' LIMIT 1)
FROM `sys_role` r WHERE r.code='ADMIN';

-- 店长必须有：就算店里只有店长一个人，夜里卡单也得他能核对、能处置（收银员不给）
INSERT IGNORE INTO `sys_role_permission` (`role_id`,`permission_id`)
SELECT r.id, (SELECT id FROM `sys_permission` WHERE code='taimi:audit' LIMIT 1)
FROM `sys_role` r WHERE r.code='STORE_MANAGER';

-- ---------- 4. 历史孤儿：按手机号补会员卡（只补台账里出现过、且本地确实没有卡的号码） ----------
INSERT INTO `member` (`store_id`,`member_no`,`name`,`phone`,`card_type`,`register_source`,`remark`,
                     `balance`,`points`,`total_consumption`,`consumption_count`,`status`,`is_deleted`)
SELECT 0,
       CONCAT('M', l.phone),
       CONCAT('太米会员', RIGHT(l.phone, 4)),
       l.phone, 1, '太米积分', '太米台账补建档（2.35 升级脚本）',
       0, 0, 0, 0, 1, 0
FROM (
  SELECT DISTINCT phone FROM `taimi_point_log`
  WHERE phone REGEXP '^1[3-9][0-9]{9}$'
    AND status IN ('success','unknown','pending')
) l
LEFT JOIN `member` m ON m.phone = l.phone AND m.is_deleted = 0
WHERE m.id IS NULL
  AND NOT EXISTS (SELECT 1 FROM `member` x WHERE x.member_no = CONCAT('M', l.phone))
ON DUPLICATE KEY UPDATE `is_deleted` = 0, `status` = 1;

-- 回填台账归属（同手机号取最早一张未删除的卡）
UPDATE `taimi_point_log` l
JOIN (SELECT phone, MIN(id) id FROM `member` WHERE is_deleted = 0 AND phone <> '' GROUP BY phone) m
  ON m.phone = l.phone
SET l.member_card_id = m.id
WHERE l.member_card_id = 0;

-- 订单上没挂会员的，顺手补上（会员消费统计、客诉回溯才连得上）
UPDATE `sales_order` o
JOIN `taimi_point_log` l ON l.order_no = o.order_no AND l.member_card_id > 0
SET o.member_id = l.member_card_id
WHERE (o.member_id IS NULL OR o.member_id = 0);

-- ---------- 校验（人工看一眼） ----------
-- SELECT COUNT(*) AS 无归属台账 FROM taimi_point_log WHERE member_card_id=0 AND status IN ('success','unknown','pending');
-- SELECT r.name, p.code FROM sys_role_permission rp JOIN sys_role r ON r.id=rp.role_id
--   JOIN sys_permission p ON p.id=rp.permission_id WHERE p.code='taimi:audit';
