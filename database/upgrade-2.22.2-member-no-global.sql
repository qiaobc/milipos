-- 2.22.2 会员号改为全公司统一编号（不拼门店码）
-- 幂等：可重复执行
SET NAMES utf8mb4;

-- 1) 配置回落：不再带门店码
INSERT INTO sys_config (store_id, config_key, config_value, remark)
VALUES (0, 'code.member.store_code', '0', '会员号是否带门店码（2.22.2 起固定为不带）')
ON DUPLICATE KEY UPDATE config_value='0';

-- 2) 序号并轨：把各门店号段(s:N)合并到 all
SET @mx := (SELECT COALESCE(MAX(CAST(member_no AS UNSIGNED)), 0)
            FROM member WHERE member_no REGEXP '^[0-9]+$');
INSERT INTO sys_code_seq (kind, scope_key, current)
VALUES ('member_no', 'all', @mx)
ON DUPLICATE KEY UPDATE current = GREATEST(current, VALUES(current));
DELETE FROM sys_code_seq WHERE kind='member_no' AND scope_key <> 'all';

-- 3) 唯一约束：member_no 全公司唯一（原来是 (store_id, member_no)）
--    有跨店重号时先不改索引，避免直接失败；跑完看下面的检查结果
SET @dup := (SELECT COUNT(*) FROM (
              SELECT member_no FROM member WHERE member_no IS NOT NULL AND member_no<>''
              GROUP BY member_no HAVING COUNT(*)>1) t);

SET @has_old := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='member' AND INDEX_NAME='uk_store_member_no');
SET @has_new := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='member' AND INDEX_NAME='uk_member_no');

SET @sql := IF(@dup=0 AND @has_new=0,
  IF(@has_old>0,
     'ALTER TABLE member DROP INDEX uk_store_member_no, ADD UNIQUE KEY uk_member_no (member_no)',
     'ALTER TABLE member ADD UNIQUE KEY uk_member_no (member_no)'),
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 4) 结果自检
SELECT '跨店重复会员号条数' AS chk, @dup AS value
UNION ALL SELECT '会员号序号当前值', (SELECT current FROM sys_code_seq WHERE kind='member_no' AND scope_key='all')
UNION ALL SELECT '是否有 uk_member_no', (SELECT COUNT(*) FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='member' AND INDEX_NAME='uk_member_no');
