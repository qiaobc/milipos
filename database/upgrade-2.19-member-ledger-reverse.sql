-- =====================================================================
-- 升级 2.19：会员流水「只增不改 + 冲正」
--   1. member_account_log 增加 reverse_of 字段：冲正流水指向被冲正的原流水 ID；
--   2. 流水不允许 UPDATE / DELETE，记错只能新写一条相反数流水（change_type=6 冲正）；
--   3. 后台加「储值冲正」权限，默认给已有「卡充值」权限的角色（超管/店长）。
-- 可重复执行：字段、索引、权限都有存在性判断。
-- =====================================================================

-- ① 冲正指向字段
SET @has_col := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'member_account_log' AND COLUMN_NAME = 'reverse_of'
);
SET @ddl := IF(@has_col = 0,
  'ALTER TABLE member_account_log ADD COLUMN reverse_of BIGINT(20) NULL COMMENT ''冲正指向的原流水ID'' AFTER related_no',
  'DO 0');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

-- ② 反查索引（判断一笔流水是否已被冲正）
SET @has_idx := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'member_account_log' AND INDEX_NAME = 'idx_reverse_of'
);
SET @ddl := IF(@has_idx = 0,
  'ALTER TABLE member_account_log ADD INDEX idx_reverse_of (reverse_of)',
  'DO 0');
PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;

-- ③ 冲正权限节点
INSERT INTO sys_permission (parent_id, name, code, type, path, icon, sort, status)
SELECT 800, '储值冲正', 'member:balance:reverse', 2, '', '', 90, 1
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM sys_permission WHERE code = 'member:balance:reverse');

-- ④ 有「卡充值」权限的角色，同步给「储值冲正」
INSERT INTO sys_role_permission (role_id, permission_id)
SELECT rp.role_id, np.id
  FROM sys_role_permission rp
  JOIN sys_permission op ON op.id = rp.permission_id AND op.code = 'member:recharge'
  JOIN sys_permission np ON np.code = 'member:balance:reverse'
 WHERE NOT EXISTS (
   SELECT 1 FROM sys_role_permission x WHERE x.role_id = rp.role_id AND x.permission_id = np.id
 );

-- 校验：字段与索引
-- SHOW COLUMNS FROM member_account_log LIKE 'reverse_of';
-- SHOW INDEX FROM member_account_log WHERE Key_name='idx_reverse_of';
