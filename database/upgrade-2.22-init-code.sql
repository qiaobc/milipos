-- ============================================================
-- 升级 2.22：初始化设置（建码规则）
-- 口径（2026-12-17 定稿）：
--   1) 类别编码：拼接式，子码 = 父码 + 本级流水；
--   2) 商品编码：系统内唯一码，必填、不允许重复；
--   3) 商品国际条码：允许重复（一条码可挂多个商品）；
--   4) 会员号：纯数字、不带字母，支持顺序/随机，可批量生成；
--   5) 手机号：会员唯一识别字段，但允许为空（储值卡可不登记）。
-- 执行：mysql -D jsh_pos，脚本可重复执行
-- ============================================================

-- 1) 编码发号流水表（各档案共用，按 kind + 发号段隔离）
CREATE TABLE IF NOT EXISTS `sys_code_seq` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `kind` varchar(32) NOT NULL COMMENT 'product/category/supplier/customer/member_no/member_card',
  `scope_key` varchar(64) NOT NULL DEFAULT 'global' COMMENT '发号段：global / cat:01 / store:3 等',
  `current` bigint(20) NOT NULL DEFAULT '0' COMMENT '该段已发出的最大序号',
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_kind_scope` (`kind`,`scope_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='编码发号流水';

-- 2) 副条码表放宽：国际条码本身会重复，一条码允许挂多个商品
DROP PROCEDURE IF EXISTS `tmp_relax_product_barcode`;
DELIMITER $$
CREATE PROCEDURE `tmp_relax_product_barcode`()
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.STATISTICS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_barcode'
               AND INDEX_NAME = 'uk_store_barcode') THEN
    ALTER TABLE `product_barcode` DROP INDEX `uk_store_barcode`;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_barcode'
                   AND INDEX_NAME = 'idx_store_barcode') THEN
    ALTER TABLE `product_barcode` ADD INDEX `idx_store_barcode` (`store_id`,`barcode`);
  END IF;
END$$
DELIMITER ;
CALL `tmp_relax_product_barcode`();
DROP PROCEDURE IF EXISTS `tmp_relax_product_barcode`;

-- 3) 会员手机号允许为空（储值卡/实体卡可以不登记手机号）
--    唯一键 uk_store_phone 保留：MySQL 唯一索引允许多个 NULL，不冲突
DROP PROCEDURE IF EXISTS `tmp_member_phone_null`;
DELIMITER $$
CREATE PROCEDURE `tmp_member_phone_null`()
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'member'
               AND COLUMN_NAME = 'phone' AND IS_NULLABLE = 'NO') THEN
    ALTER TABLE `member` MODIFY COLUMN `phone` varchar(20) DEFAULT NULL COMMENT '手机号（唯一识别，可为空：储值卡可不登记）';
  END IF;
END$$
DELIMITER ;
CALL `tmp_member_phone_null`();
DROP PROCEDURE IF EXISTS `tmp_member_phone_null`;

-- 4) 建码参数（sys_config，store_id=0 全局，已存在的不覆盖）
INSERT INTO `sys_config` (`store_id`, `config_key`, `config_value`, `remark`)
SELECT 0, k, v, r FROM (
  -- 初始化状态
  SELECT 'init.locked' k, '0' v, '编码规则是否已锁定：1=已锁定' r
  UNION ALL SELECT 'init.locked_at', '', '锁定时间'
  UNION ALL SELECT 'init.locked_by', '', '锁定人'
  -- 类别编码：拼接式
  UNION ALL SELECT 'code.category.auto', '1', '类别编码自动生成'
  UNION ALL SELECT 'code.category.concat', '1', '子类编码拼接父类编码'
  UNION ALL SELECT 'code.category.seg_len', '2,2,2', '每级位数，逗号分隔'
  -- 商品编码：唯一码
  UNION ALL SELECT 'code.product.auto', '0', '商品编码自动生成（0=仍手工录入）'
  UNION ALL SELECT 'code.product.prefix_type', 'category', '前缀来源：none/fixed/category/supplier'
  UNION ALL SELECT 'code.product.prefix', '', '固定前缀值'
  UNION ALL SELECT 'code.product.prefix_len', '2', '取类别/供应商编码前N位'
  UNION ALL SELECT 'code.product.seq_len', '4', '流水位数'
  UNION ALL SELECT 'code.product.start', '1', '起始序号'
  -- 供应商
  UNION ALL SELECT 'code.supplier.auto', '0', '供应商编码自动生成'
  UNION ALL SELECT 'code.supplier.prefix', '', '供应商编码固定前缀'
  UNION ALL SELECT 'code.supplier.seq_len', '4', '供应商编码流水位数'
  -- 批发客户
  UNION ALL SELECT 'code.customer.auto', '0', '批发客户编码自动生成'
  UNION ALL SELECT 'code.customer.prefix_type', 'fixed', '前缀来源：fixed/area'
  UNION ALL SELECT 'code.customer.prefix', '', '批发客户编码固定前缀'
  UNION ALL SELECT 'code.customer.prefix_len', '2', '取区域编码前N位'
  UNION ALL SELECT 'code.customer.seq_len', '4', '批发客户编码流水位数'
  -- 会员号：纯数字
  UNION ALL SELECT 'code.member.auto', '1', '会员号自动生成'
  UNION ALL SELECT 'code.member.mode', 'seq', '生成方式：seq=顺序，random=随机'
  UNION ALL SELECT 'code.member.prefix', '', '会员号前缀（纯数字，可空）'
  UNION ALL SELECT 'code.member.store_code', '1', '会员号是否带门店码'
  UNION ALL SELECT 'code.member.seq_len', '6', '会员号数字位数'
  -- 会员卡（2.24 制卡用，先把参数位留好）
  UNION ALL SELECT 'code.membercard.mode', 'random', '卡号生成方式：seq/random'
  UNION ALL SELECT 'code.membercard.seq_len', '12', '卡号位数'
) t
WHERE NOT EXISTS (SELECT 1 FROM `sys_config` c WHERE c.store_id = 0 AND c.config_key = t.k);

-- 5) 权限：系统管理(110) 下新增「初始化设置」+ 保存 + 解锁
INSERT INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`)
VALUES
  (1106, 110, '初始化设置', 'system:init', 2, 'initSetting', NULL, 6, 1),
  (1107, 110, '保存编码规则', 'system:init:save', 3, NULL, NULL, 6, 1),
  (1108, 110, '解锁编码规则', 'system:init:unlock', 3, NULL, NULL, 7, 1)
ON DUPLICATE KEY UPDATE `name` = VALUES(`name`), `code` = VALUES(`code`), `path` = VALUES(`path`), `status` = 1;

-- 超管全给；店长只给查看；收银员不给
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES
  (1,1106),(1,1107),(1,1108),
  (3,1106);

-- 6) 商品设置默认值对齐新口径
--    条码允许重复（国际条码会重复）；商品编码唯一由代码固定，不再可配
INSERT INTO `sys_config` (`store_id`, `config_key`, `config_value`, `remark`)
SELECT 0, 'productBarcodeDuplicate', 'true', '条码允许重复'
WHERE NOT EXISTS (SELECT 1 FROM `sys_config` c WHERE c.store_id = 0 AND c.config_key = 'productBarcodeDuplicate');

SELECT '2.22 初始化设置升级完成' AS result,
       (SELECT COUNT(*) FROM `sys_code_seq`) AS seq_rows,
       (SELECT COUNT(*) FROM `sys_config` WHERE store_id = 0 AND (config_key LIKE 'code.%' OR config_key LIKE 'init.%')) AS cfg_rows;
