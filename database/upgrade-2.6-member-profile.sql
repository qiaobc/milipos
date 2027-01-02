-- ============================================================
-- 2.6 会员档案扩展 + 会员设置（必填字段）
-- 幂等脚本：可重复执行
-- ============================================================

-- ---------- member 表扩展（逐列判断，已存在则跳过） ----------
SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='orig_card_no')=0,
  'ALTER TABLE member ADD COLUMN orig_card_no varchar(50) NULL COMMENT ''原始卡号''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='register_source')=0,
  'ALTER TABLE member ADD COLUMN register_source varchar(50) NULL COMMENT ''注册来源''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='join_date')=0,
  'ALTER TABLE member ADD COLUMN join_date date NULL COMMENT ''入会日期''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='expire_date')=0,
  'ALTER TABLE member ADD COLUMN expire_date date NULL COMMENT ''失效日期''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='issue_date')=0,
  'ALTER TABLE member ADD COLUMN issue_date date NULL COMMENT ''发卡日期''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='issue_org')=0,
  'ALTER TABLE member ADD COLUMN issue_org varchar(100) NULL COMMENT ''发卡机构''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='deposit')=0,
  'ALTER TABLE member ADD COLUMN deposit decimal(12,2) NOT NULL DEFAULT 0.00 COMMENT ''押金''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='remark')=0,
  'ALTER TABLE member ADD COLUMN remark varchar(200) NULL COMMENT ''备注''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='wechat_nick')=0,
  'ALTER TABLE member ADD COLUMN wechat_nick varchar(100) NULL COMMENT ''微信昵称''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='lunar_birthday')=0,
  'ALTER TABLE member ADD COLUMN lunar_birthday varchar(20) NULL COMMENT ''阴历生日''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='id_card')=0,
  'ALTER TABLE member ADD COLUMN id_card varchar(30) NULL COMMENT ''身份证号''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='tel')=0,
  'ALTER TABLE member ADD COLUMN tel varchar(30) NULL COMMENT ''座机号码''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='consumption_count')=0,
  'ALTER TABLE member ADD COLUMN consumption_count int(11) NOT NULL DEFAULT 0 COMMENT ''累计消费次数''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='total_recharge')=0,
  'ALTER TABLE member ADD COLUMN total_recharge decimal(12,2) NOT NULL DEFAULT 0.00 COMMENT ''充值总额''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='gift_balance')=0,
  'ALTER TABLE member ADD COLUMN gift_balance decimal(12,2) NOT NULL DEFAULT 0.00 COMMENT ''赠送余额''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='member' AND column_name='electronic_change')=0,
  'ALTER TABLE member ADD COLUMN electronic_change decimal(12,2) NOT NULL DEFAULT 0.00 COMMENT ''电子零钱''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------- 会员设置：默认必填字段（姓名 + 手机号，与现有校验口径一致） ----------
INSERT INTO sys_config (config_key, config_value, remark)
SELECT 'member_required_fields', 'name,phone', '会员档案必填字段，逗号分隔'
WHERE NOT EXISTS (SELECT 1 FROM sys_config WHERE config_key='member_required_fields');

INSERT INTO sys_config (config_key, config_value, remark)
SELECT 'member_card_no_auto', '1', '会员卡号留空时自动生成（1 是 / 0 否）'
WHERE NOT EXISTS (SELECT 1 FROM sys_config WHERE config_key='member_card_no_auto');

INSERT INTO sys_config (config_key, config_value, remark)
SELECT 'member_default_category_id', '0', '新增会员默认会员类别（0 表示不预选）'
WHERE NOT EXISTS (SELECT 1 FROM sys_config WHERE config_key='member_default_category_id');

-- ---------- 权限：会员设置 ----------
INSERT INTO sys_permission (id, parent_id, name, code, type, path, sort, status)
SELECT 807, 80, '会员设置', 'member:setting', 2, 'memberSettings', 7, 1
WHERE NOT EXISTS (SELECT 1 FROM sys_permission WHERE code='member:setting');

-- 已授权全量权限的角色（1 超管 / 3 店长）同步带上会员设置
INSERT INTO sys_role_permission (role_id, permission_id)
SELECT r.role_id, 807 FROM (SELECT DISTINCT role_id FROM sys_role_permission) r
WHERE NOT EXISTS (SELECT 1 FROM sys_role_permission x WHERE x.role_id=r.role_id AND x.permission_id=807)
  AND r.role_id IN (1, 3);
