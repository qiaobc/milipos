-- 20261219 生产加工模块 P0
-- 组合 / 拆分 / BOM 加工：4 张业务表 + 商品加工类型 + 菜单权限
-- 幂等：可重复执行

CREATE TABLE IF NOT EXISTS `process_bom` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT 0 COMMENT '0=总部通用，>0=门店专属',
  `finished_product_id` bigint(20) NOT NULL COMMENT '成品/主商品',
  `name` varchar(100) DEFAULT NULL COMMENT '配方名称，空则用商品名',
  `output_qty` decimal(12,3) NOT NULL DEFAULT 1.000 COMMENT '标准产出数量',
  `output_unit` varchar(20) DEFAULT NULL COMMENT '产出单位',
  `cost_mode` tinyint(4) NOT NULL DEFAULT 2 COMMENT '1按数量 2按售价 3手工比例',
  `loss_rate` decimal(8,4) NOT NULL DEFAULT 0.0000 COMMENT '标准损耗率%',
  `version_no` int(11) NOT NULL DEFAULT 1 COMMENT '版本号',
  `status` tinyint(4) NOT NULL DEFAULT 1 COMMENT '1启用 2停用',
  `effective_from` date DEFAULT NULL COMMENT '生效日期',
  `remark` varchar(200) DEFAULT NULL,
  `created_by` bigint(20) DEFAULT NULL,
  `created_at` datetime DEFAULT current_timestamp(),
  `updated_at` datetime DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `is_deleted` tinyint(4) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_store_finished` (`store_id`,`finished_product_id`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci COMMENT='生产加工BOM配方';

CREATE TABLE IF NOT EXISTS `process_bom_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `bom_id` bigint(20) NOT NULL,
  `material_product_id` bigint(20) NOT NULL COMMENT '原料/成分/产出件',
  `qty` decimal(12,3) NOT NULL DEFAULT 0.000 COMMENT '相对 output_qty 的用量',
  `unit` varchar(20) DEFAULT NULL,
  `ratio` decimal(8,4) NOT NULL DEFAULT 0.0000 COMMENT '手工分摊比例%',
  `loss_rate` decimal(8,4) NOT NULL DEFAULT 0.0000 COMMENT '单项损耗%',
  `sort` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_bom` (`bom_id`),
  KEY `idx_material` (`material_product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci COMMENT='BOM配方明细';

CREATE TABLE IF NOT EXISTS `process_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `order_no` varchar(50) NOT NULL COMMENT '单号 JG开头',
  `type` tinyint(4) NOT NULL COMMENT '1组合 2拆分 3BOM加工',
  `warehouse_id` bigint(20) NOT NULL COMMENT '作业仓',
  `bom_id` bigint(20) DEFAULT NULL,
  `finished_product_id` bigint(20) DEFAULT NULL COMMENT '成品(组合/加工)或原料(拆分)',
  `plan_qty` decimal(12,3) NOT NULL DEFAULT 0.000 COMMENT '计划数量',
  `actual_qty` decimal(12,3) NOT NULL DEFAULT 0.000 COMMENT '实际产出/投入数量',
  `total_cost` decimal(12,2) NOT NULL DEFAULT 0.00 COMMENT '投入成本合计',
  `cost_mode` tinyint(4) NOT NULL DEFAULT 2 COMMENT '1数量 2售价 3手工',
  `status` tinyint(4) NOT NULL DEFAULT 1 COMMENT '1待审核 2已审核 3已作废',
  `bom_snapshot` text DEFAULT NULL COMMENT '配方快照JSON',
  `operator_id` bigint(20) DEFAULT NULL,
  `audit_by` bigint(20) DEFAULT NULL,
  `audit_at` datetime DEFAULT NULL,
  `void_by` bigint(20) DEFAULT NULL,
  `void_at` datetime DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT current_timestamp(),
  `updated_at` datetime DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_no` (`order_no`),
  KEY `idx_store_status` (`store_id`,`status`,`created_at`),
  KEY `idx_type` (`type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci COMMENT='生产加工单';

CREATE TABLE IF NOT EXISTS `process_order_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `order_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `direction` tinyint(4) NOT NULL COMMENT '1投入(出库) 2产出(入库)',
  `product_id` bigint(20) NOT NULL,
  `qty` decimal(12,3) NOT NULL DEFAULT 0.000 COMMENT '标准数量',
  `actual_qty` decimal(12,3) NOT NULL DEFAULT 0.000 COMMENT '实际数量',
  `diff_qty` decimal(12,3) NOT NULL DEFAULT 0.000 COMMENT '差异',
  `cost_price` decimal(12,2) NOT NULL DEFAULT 0.00,
  `amount` decimal(12,2) NOT NULL DEFAULT 0.00,
  `share_ratio` decimal(8,4) NOT NULL DEFAULT 0.0000,
  `batch_no` varchar(50) DEFAULT NULL,
  `expire_date` date DEFAULT NULL,
  `stock_change_item_id` bigint(20) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_id`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci COMMENT='生产加工单明细';

-- 商品档案：加工类型
SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='product' AND COLUMN_NAME='combo_type');
SET @ddl := IF(@has_col=0,
  'ALTER TABLE `product` ADD COLUMN `combo_type` tinyint(4) NOT NULL DEFAULT 0 COMMENT ''加工类型 0普通 1组合商品 2拆分商品 3BOM加工成品'' AFTER `processing_goods`',
  'SELECT 1');
PREPARE st FROM @ddl; EXECUTE st; DEALLOCATE PREPARE st;

-- 菜单：商品管理(目录) → 生产加工
SET @pdir := (SELECT parent_id FROM `sys_permission` WHERE `code`='product:list' LIMIT 1);
INSERT INTO `sys_permission` (`parent_id`,`name`,`code`,`type`,`path`,`sort`,`status`)
SELECT @pdir,'生产加工','process:list',2,'/processOrders',30,1 FROM DUAL
WHERE @pdir IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `sys_permission` WHERE `code`='process:list');

SET @pmid := (SELECT id FROM `sys_permission` WHERE `code`='process:list' LIMIT 1);
INSERT INTO `sys_permission` (`parent_id`,`name`,`code`,`type`,`path`,`sort`,`status`)
SELECT @pmid,'加工单：新增/修改/作废','process:edit',3,NULL,1,1 FROM DUAL
WHERE @pmid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `sys_permission` WHERE `code`='process:edit');

INSERT INTO `sys_permission` (`parent_id`,`name`,`code`,`type`,`path`,`sort`,`status`)
SELECT @pmid,'加工单：审核','process:audit',3,NULL,2,1 FROM DUAL
WHERE @pmid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `sys_permission` WHERE `code`='process:audit');

INSERT INTO `sys_permission` (`parent_id`,`name`,`code`,`type`,`path`,`sort`,`status`)
SELECT @pmid,'BOM配方维护','process:bom',3,NULL,3,1 FROM DUAL
WHERE @pmid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `sys_permission` WHERE `code`='process:bom');

-- ===== 补字段（幂等：已存在则跳过）=====
SET @s1 := (SELECT IF(COUNT(*)=0,
  'ALTER TABLE `process_bom` ADD COLUMN `bom_type` TINYINT NOT NULL DEFAULT 1 COMMENT ''1组合 2拆分 3BOM加工'' AFTER `finished_product_id`',
  'SELECT 1') FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='process_bom' AND COLUMN_NAME='bom_type');
PREPARE st1 FROM @s1; EXECUTE st1; DEALLOCATE PREPARE st1;

SET @s2 := (SELECT IF(COUNT(*)=0,
  'ALTER TABLE `process_bom_item` ADD COLUMN `direction` TINYINT NOT NULL DEFAULT 1 COMMENT ''1投入 2产出'' AFTER `bom_id`',
  'SELECT 1') FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='process_bom_item' AND COLUMN_NAME='direction');
PREPARE st2 FROM @s2; EXECUTE st2; DEALLOCATE PREPARE st2;
