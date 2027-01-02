-- 采购退货单/盘点单 UI 改造：盘点单增强 + 快速盘点（幂等，可重复执行）
-- 2026-12-16

DROP PROCEDURE IF EXISTS pd_add_col;
DELIMITER $$
CREATE PROCEDURE pd_add_col(IN tbl VARCHAR(64), IN col VARCHAR(64), IN def TEXT)
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tbl AND COLUMN_NAME = col) THEN
    SET @s = CONCAT('ALTER TABLE `', tbl, '` ADD COLUMN `', col, '` ', def);
    PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
  END IF;
END$$
DELIMITER ;

-- 主表：盘点范围、锁库、营业中盘点、汇总、审核人
CALL pd_add_col('stock_check', 'check_date_only', 'date NULL COMMENT ''盘点日期''');
CALL pd_add_col('stock_check', 'check_scope', 'tinyint(4) DEFAULT 1 COMMENT ''1全店 2类别 3品牌 4供应商 5指定商品''');
CALL pd_add_col('stock_check', 'scope_id', 'bigint(20) DEFAULT NULL COMMENT ''范围对象ID''');
CALL pd_add_col('stock_check', 'scope_name', 'varchar(100) DEFAULT NULL COMMENT ''范围对象名称''');
CALL pd_add_col('stock_check', 'lock_stock', 'tinyint(4) DEFAULT 0 COMMENT ''1盘点期间锁库''');
CALL pd_add_col('stock_check', 'biz_mode', 'tinyint(4) DEFAULT 1 COMMENT ''1停业盘点 2营业中盘点''');
CALL pd_add_col('stock_check', 'item_count', 'int(11) DEFAULT 0 COMMENT ''明细数''');
CALL pd_add_col('stock_check', 'total_book_qty', 'decimal(14,3) DEFAULT 0 COMMENT ''账面数量合计''');
CALL pd_add_col('stock_check', 'total_actual_qty', 'decimal(14,3) DEFAULT 0 COMMENT ''实盘数量合计''');
CALL pd_add_col('stock_check', 'diff_qty', 'decimal(14,3) DEFAULT 0 COMMENT ''差异数量合计''');
CALL pd_add_col('stock_check', 'diff_amount', 'decimal(14,2) DEFAULT 0 COMMENT ''盈亏金额''');
CALL pd_add_col('stock_check', 'operator_name', 'varchar(50) DEFAULT NULL COMMENT ''制单人''');
CALL pd_add_col('stock_check', 'audit_by', 'varchar(50) DEFAULT NULL COMMENT ''审核人''');
CALL pd_add_col('stock_check', 'audit_by_id', 'bigint(20) DEFAULT NULL');
CALL pd_add_col('stock_check', 'audit_at', 'datetime DEFAULT NULL');
CALL pd_add_col('stock_check', 'updated_at', 'datetime DEFAULT NULL');

-- 明细：商品快照、成本、金额
CALL pd_add_col('stock_check_item', 'product_code', 'varchar(64) DEFAULT NULL');
CALL pd_add_col('stock_check_item', 'barcode', 'varchar(64) DEFAULT NULL');
CALL pd_add_col('stock_check_item', 'product_name', 'varchar(200) DEFAULT NULL');
CALL pd_add_col('stock_check_item', 'spec', 'varchar(100) DEFAULT NULL');
CALL pd_add_col('stock_check_item', 'unit_name', 'varchar(20) DEFAULT NULL');
CALL pd_add_col('stock_check_item', 'cost_price', 'decimal(12,2) DEFAULT 0');
CALL pd_add_col('stock_check_item', 'diff_amount', 'decimal(14,2) DEFAULT 0');
CALL pd_add_col('stock_check_item', 'remark', 'varchar(200) DEFAULT NULL');

DROP PROCEDURE IF EXISTS pd_add_col;

-- 历史数据回填
UPDATE stock_check SET check_scope = 1 WHERE check_scope IS NULL;
UPDATE stock_check SET biz_mode = 1 WHERE biz_mode IS NULL;
UPDATE stock_check SET lock_stock = 0 WHERE lock_stock IS NULL;
UPDATE stock_check SET check_date_only = DATE(check_date) WHERE check_date_only IS NULL;
UPDATE stock_check SET scope_name = '全部商品' WHERE scope_name IS NULL;

-- 权限：盘点反审核 + 快速盘点
INSERT INTO sys_permission (id, parent_id, name, code, type, path, icon, sort, status)
SELECT 10310, 60, '盘点反审核', 'stock:check:unaudit', 3, NULL, NULL, 10, 1 FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM sys_permission WHERE code='stock:check:unaudit');
INSERT INTO sys_permission (id, parent_id, name, code, type, path, icon, sort, status)
SELECT 10311, 60, '快速盘点', 'stock:quick', 2, '/?page=stockQuickCheck', NULL, 11, 1 FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM sys_permission WHERE code='stock:quick');

-- 店长/超管授权
INSERT INTO sys_role_permission (role_id, permission_id)
SELECT 1, p.id FROM sys_permission p WHERE p.code IN ('stock:check:unaudit','stock:quick')
  AND NOT EXISTS (SELECT 1 FROM sys_role_permission rp WHERE rp.role_id=1 AND rp.permission_id=p.id);
INSERT INTO sys_role_permission (role_id, permission_id)
SELECT 3, p.id FROM sys_permission p WHERE p.code IN ('stock:check:unaudit','stock:quick')
  AND NOT EXISTS (SELECT 1 FROM sys_role_permission rp WHERE rp.role_id=3 AND rp.permission_id=p.id);
