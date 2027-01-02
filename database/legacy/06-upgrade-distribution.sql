-- =============================================================
-- 连锁多门店 / 多仓调拨 升级脚本
-- 内容：门店主仓标记、调拨单仓库维度、要货单增强、往来账语义、演示数据校准
-- 说明：可重复执行（幂等），已有字段会跳过
-- =============================================================

SET NAMES utf8mb4;
USE `jsh_pos`;

-- -------------------------------------------------------------
-- 1. 仓库：门店主仓标记
--    门店在连锁体系里等价于一个"默认收货仓库"，调拨/配送默认落到主仓，
--    门店收到货后再自行做仓库调拨，把货分到具体货架仓/冷仓。
-- -------------------------------------------------------------
SET @exist := (SELECT COUNT(*) FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA='jsh_pos' AND TABLE_NAME='warehouse' AND COLUMN_NAME='is_default');
SET @sql := IF(@exist=0,
  'ALTER TABLE `warehouse` ADD COLUMN `is_default` TINYINT NOT NULL DEFAULT 0 COMMENT ''是否门店主仓 1是 0否'' AFTER `type`',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- -------------------------------------------------------------
-- 2. 配送/调拨单：补仓库维度与操作信息
--    一笔调拨必然发生在"某个仓 → 某个仓"，只记门店无法定位实际扣减行。
-- -------------------------------------------------------------
SET @exist := (SELECT COUNT(*) FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA='jsh_pos' AND TABLE_NAME='distribution_order' AND COLUMN_NAME='from_warehouse_id');
SET @sql := IF(@exist=0,
  'ALTER TABLE `distribution_order`
     ADD COLUMN `from_warehouse_id` BIGINT DEFAULT NULL COMMENT ''调出仓库'' AFTER `to_store_id`,
     ADD COLUMN `to_warehouse_id` BIGINT DEFAULT NULL COMMENT ''调入仓库（默认对方主仓）'' AFTER `from_warehouse_id`,
     ADD COLUMN `from_store_name` VARCHAR(100) DEFAULT NULL COMMENT ''调出门店名称快照'' AFTER `to_warehouse_id`,
     ADD COLUMN `to_store_name` VARCHAR(100) DEFAULT NULL COMMENT ''调入门店名称快照'' AFTER `from_store_name`,
     ADD COLUMN `operator_id` BIGINT DEFAULT NULL,
     ADD COLUMN `remark` VARCHAR(200) DEFAULT NULL,
     ADD COLUMN `out_change_no` VARCHAR(50) DEFAULT NULL COMMENT ''调出流水单号(type=8)'',
     ADD COLUMN `in_change_no` VARCHAR(50) DEFAULT NULL COMMENT ''调入流水单号(type=9)''',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 调拨明细补商品名称快照，避免商品改名后历史单据失真
SET @exist := (SELECT COUNT(*) FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA='jsh_pos' AND TABLE_NAME='distribution_order_item' AND COLUMN_NAME='product_name');
SET @sql := IF(@exist=0,
  'ALTER TABLE `distribution_order_item`
     ADD COLUMN `product_name` VARCHAR(150) DEFAULT NULL AFTER `product_id`,
     ADD COLUMN `sku` VARCHAR(50) DEFAULT NULL AFTER `product_name`',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- -------------------------------------------------------------
-- 3. 要货申请单：补操作信息与关联配送单
-- -------------------------------------------------------------
SET @exist := (SELECT COUNT(*) FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA='jsh_pos' AND TABLE_NAME='distribution_request' AND COLUMN_NAME='distribution_no');
SET @sql := IF(@exist=0,
  'ALTER TABLE `distribution_request`
     ADD COLUMN `distribution_no` VARCHAR(50) DEFAULT NULL COMMENT ''审核后生成的配送单号'' AFTER `from_store_id`,
     ADD COLUMN `expect_date` DATE DEFAULT NULL COMMENT ''期望到货日'' AFTER `distribution_no`,
     ADD COLUMN `operator_id` BIGINT DEFAULT NULL,
     ADD COLUMN `remark` VARCHAR(200) DEFAULT NULL,
     ADD COLUMN `audited_at` DATETIME DEFAULT NULL COMMENT ''审核时间''',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 要货明细补商品名称快照
SET @exist := (SELECT COUNT(*) FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA='jsh_pos' AND TABLE_NAME='distribution_request_item' AND COLUMN_NAME='product_name');
SET @sql := IF(@exist=0,
  'ALTER TABLE `distribution_request_item`
     ADD COLUMN `product_name` VARCHAR(150) DEFAULT NULL AFTER `product_id`,
     ADD COLUMN `sku` VARCHAR(50) DEFAULT NULL AFTER `product_name`',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- -------------------------------------------------------------
-- 4. 往来账：补备注与结算单关联
--    change_type 语义：1采购入库(应付+) 2采购退货(应付-) 3配送/调拨往来 4结算核销 5期初调整
-- -------------------------------------------------------------
SET @exist := (SELECT COUNT(*) FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA='jsh_pos' AND TABLE_NAME='settle_ledger' AND COLUMN_NAME='remark');
SET @sql := IF(@exist=0,
  'ALTER TABLE `settle_ledger`
     ADD COLUMN `remark` VARCHAR(200) DEFAULT NULL,
     ADD COLUMN `statement_no` VARCHAR(50) DEFAULT NULL COMMENT ''核销时关联的结算单号''',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- -------------------------------------------------------------
-- 5. 演示数据校准
-- -------------------------------------------------------------

-- 5.1 门店层级：1/2 为直营门店，3 为总部（总部全企业唯一）
UPDATE `store` SET `type`=2, `allow_inout`=1, `allow_retail`=1, `allow_delivery`=1,
       `negative_stock_mode`='同系统设置'
WHERE `id` IN (1,2);

INSERT INTO `store`
  (`id`,`company_id`,`name`,`code`,`mnemonic`,`region`,`category`,`type`,`property`,
   `parent_id`,`status`,`use_flag`,`allow_inout`,`allow_retail`,`allow_delivery`,
   `negative_stock_mode`,`document_prefix`,`rounding_mode`)
VALUES
  (3,1,'总部','HQ001','ZB','临沂','总部',1,'直营',NULL,'1','1',1,0,1,'同系统设置','HQ','同系统设置')
ON DUPLICATE KEY UPDATE `type`=1, `name`='总部', `allow_inout`=1, `allow_delivery`=1, `is_deleted`=0;

UPDATE `store` SET `parent_id`=3 WHERE `id` IN (1,2);
UPDATE `store` SET `is_deleted`=1 WHERE `code`='TEST01';

-- 5.2 仓库主仓标记：总部中心仓 + 各门店默认仓
UPDATE `warehouse` SET `is_default`=0;
UPDATE `warehouse` SET `is_default`=1 WHERE `id` IN (1,2,3);

-- 总部中心仓归属总部门店（原用 store_id=0 表示总部仓，多门店后改为挂到总部机构下，
-- 这样「门店 → 仓库」是统一的一对多关系，界面选门店就能直接带出它的仓）
UPDATE `warehouse` SET `store_id`=3, `is_default`=1 WHERE `id`=1;
UPDATE `inventory` SET `store_id`=3 WHERE `warehouse_id`=1;

-- 5.3 门店第二仓库（演示"门店多仓 + 仓间调拨"）
INSERT INTO `warehouse`
  (`id`,`store_id`,`name`,`code`,`type`,`is_default`,`category`,`manager`,`status`)
VALUES
  (4,1,'罗庄店冷藏仓','WH004',2,0,'冷仓','王冷库',1),
  (5,2,'兰山店冷藏仓','WH005',2,0,'冷仓','李冷库',1)
ON DUPLICATE KEY UPDATE `status`=1, `is_deleted`=0;

-- 5.4 总部中心仓补库存：总部无货则无法演示"总部配送给门店"
--     数量取各门店当前库存的 3 倍，保证配送、要货都有货可发
INSERT INTO `inventory`
  (`store_id`,`warehouse_id`,`product_id`,`quantity`,`locked_quantity`,`available_quantity`,`cost_price`,`safety_stock`)
SELECT 3, 1, p.id, 200, 0, 200, IFNULL(p.cost_price,0), 20
FROM `product` p
WHERE p.is_deleted=0
  AND NOT EXISTS (SELECT 1 FROM `inventory` i WHERE i.warehouse_id=1 AND i.product_id=p.id);

-- 5.5 兰山店主仓给少量铺底货，其余靠要货/配送补充
INSERT INTO `inventory`
  (`store_id`,`warehouse_id`,`product_id`,`quantity`,`locked_quantity`,`available_quantity`,`cost_price`,`safety_stock`)
SELECT 2, 3, p.id, 10, 0, 10, IFNULL(p.cost_price,0), 5
FROM `product` p
WHERE p.is_deleted=0
  AND NOT EXISTS (SELECT 1 FROM `inventory` i WHERE i.warehouse_id=3 AND i.product_id=p.id);

-- 5.6 历史库存行归属校准：确保 inventory.store_id 与 warehouse.store_id 一致
UPDATE `inventory` i
JOIN `warehouse` w ON w.id=i.warehouse_id
SET i.store_id = IF(w.store_id=0, 3, w.store_id)
WHERE w.store_id<>0 AND i.store_id<>w.store_id;

SELECT '升级完成' AS result;
SELECT id,name,code,type,parent_id,allow_inout,allow_delivery FROM `store` WHERE is_deleted=0 ORDER BY id;
SELECT id,store_id,name,type,is_default FROM `warehouse` WHERE is_deleted=0 ORDER BY id;
SELECT store_id,warehouse_id,COUNT(*) rows_cnt,SUM(quantity) qty FROM `inventory` GROUP BY store_id,warehouse_id;
