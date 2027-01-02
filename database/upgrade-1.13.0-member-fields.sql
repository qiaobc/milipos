-- ============================================================
-- 1.13.0 会员档案字段扩展（2026-12-24）
-- 1) member 加 avatar（会员照片）、email（电子邮箱）
-- 2) 新建 member_external_account：第三方平台会员名/会员号，一个会员可挂多家
--    渠道预留 TAIMI / JINGYOUMI / MEITUAN / DOUYIN / MEITUAN_GROUP / OTHER，
--    以后接美团、抖音只加渠道编码，不再改表
-- 3) 存量会员没有会员分类的一律归到「第一个启用的分类」（会员分类改为必填）
-- 4) 会员必填字段设置里补上「会员类别」，老配置保留原来的勾选
-- 可重复执行；兼容 MySQL 5.7 / MariaDB 10.x
-- ============================================================

-- ---------- 1. member.avatar / member.email ----------
SET @s := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE member ADD COLUMN avatar VARCHAR(255) NULL COMMENT ''会员照片（站内 /uploads/member/ 路径）'' AFTER name',
  'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'member' AND COLUMN_NAME = 'avatar');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE member ADD COLUMN email VARCHAR(100) NULL COMMENT ''电子邮箱'' AFTER tel',
  'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'member' AND COLUMN_NAME = 'email');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------- 2. 第三方会员名（一家会员可在多家外部平台有账号） ----------
CREATE TABLE IF NOT EXISTS `member_external_account` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `member_id` BIGINT NOT NULL COMMENT '本地会员ID',
  `channel_code` VARCHAR(30) NOT NULL COMMENT 'TAIMI/JINGYOUMI/MEITUAN/DOUYIN/MEITUAN_GROUP/OTHER',
  `channel_name` VARCHAR(50) NOT NULL DEFAULT '' COMMENT '渠道显示名（自定义渠道填这里）',
  `external_name` VARCHAR(100) NOT NULL DEFAULT '' COMMENT '第三方会员名/昵称',
  `external_no` VARCHAR(100) DEFAULT NULL COMMENT '第三方会员号/ID（可空）',
  `remark` VARCHAR(200) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` TINYINT NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_member_channel` (`member_id`,`channel_code`),
  KEY `idx_channel_ext` (`channel_code`,`external_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员第三方平台账号（美团/抖音/太米等）';

-- ---------- 3. 存量会员归到第一个启用分类 ----------
UPDATE `member`
   SET `member_category_id` = (
     SELECT `id` FROM `member_category` WHERE `status` = 1 ORDER BY `id` LIMIT 1
   )
 WHERE `is_deleted` = 0
   AND (`member_category_id` IS NULL OR `member_category_id` = 0)
   AND EXISTS (SELECT 1 FROM `member_category` WHERE `status` = 1);

-- ---------- 4. 必填字段设置补「会员类别」 ----------
INSERT INTO `sys_config` (`store_id`,`config_key`,`config_value`)
SELECT 0, 'member_required_fields', 'name,phone,memberCategoryId'
 WHERE NOT EXISTS (
   SELECT 1 FROM (SELECT `id` FROM `sys_config` WHERE `store_id` = 0 AND `config_key` = 'member_required_fields') t
 );

UPDATE `sys_config`
   SET `config_value` = CONCAT(`config_value`, ',memberCategoryId')
 WHERE `store_id` = 0
   AND `config_key` = 'member_required_fields'
   AND `config_value` NOT LIKE '%memberCategoryId%';
