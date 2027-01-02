-- 升级 2.1：会员类别（会员管理 → 会员类别）
-- 用途：把会员按「是否参与优惠、是否累计积分、是否支持储值、支持哪些卡类型」分组，
--       一个类别就是一套会员权益规则，会员档案后续可选所属类别。
-- 影响表：member_category（新建）、sys_permission / sys_role_permission（新增菜单权限）
-- 执行：mysql --host=127.0.0.1 --port=3307 --user=root --password=admin -D jsh_pos < upgrade-2.1-member-category.sql

CREATE TABLE IF NOT EXISTS `member_category` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=总部通用，门店可建自己的',
  `code` varchar(20) NOT NULL COMMENT '类别编码，如 MC001',
  `name` varchar(50) NOT NULL COMMENT '类别名称，如 储值会员',
  `allow_discount` tinyint(4) NOT NULL DEFAULT '1' COMMENT '是否参与优惠（折扣/促销）1是 0否',
  `allow_points` tinyint(4) NOT NULL DEFAULT '1' COMMENT '是否累计积分 1是 0否',
  `allow_stored_value` tinyint(4) NOT NULL DEFAULT '1' COMMENT '是否支持储值 1是 0否',
  `card_types` varchar(100) NOT NULL DEFAULT 'barcode' COMMENT '支持的卡类型：barcode 条码卡 / ic IC卡 / id ID卡 / mag 磁条卡 / qr 二维码卡，逗号分隔',
  `remark` varchar(200) DEFAULT NULL COMMENT '备注',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1启用 0停用',
  `sort` int(11) NOT NULL DEFAULT '0' COMMENT '排序，小的在前',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_member_category_code` (`code`),
  KEY `idx_member_category_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员类别（一套会员权益规则）';

-- 初始化两个常用类别，方便直接开卡
INSERT IGNORE INTO `member_category`
  (`id`,`store_id`,`code`,`name`,`allow_discount`,`allow_points`,`allow_stored_value`,`card_types`,`remark`,`status`,`sort`)
VALUES
  (1,0,'MC001','普通会员',1,1,0,'barcode','只做消费与积分，不充值',1,1),
  (2,0,'MC002','储值会员',1,1,1,'barcode,ic','可充值消费，带实体卡',1,2);

-- 会员档案挂上类别（可空，不影响现有会员；后续开卡时可指定）
ALTER TABLE `member`
  ADD COLUMN `member_category_id` bigint(20) DEFAULT NULL COMMENT '会员类别ID' AFTER `level_id`,
  ADD KEY `idx_member_category` (`member_category_id`);

-- 菜单权限：会员管理 → 会员类别（挂在 80 会员管理 下，沿用现有权限树）
INSERT IGNORE INTO `sys_permission` (`id`,`parent_id`,`name`,`code`,`type`,`path`,`sort`,`status`)
VALUES (805,80,'会员类别','member:category',2,'memberCategories',5,1);

-- 已有「会员资料」权限的角色，一并授予会员类别
INSERT IGNORE INTO `sys_role_permission` (`role_id`,`permission_id`)
SELECT rp.role_id, 805 FROM `sys_role_permission` rp
  JOIN `sys_permission` p ON p.id=rp.permission_id
 WHERE p.code='member:list';
