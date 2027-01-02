-- 采购退货单：与验收入库单对齐（三元抬头字段 + 明细包装/价格列）
-- 幂等：逐列检查后添加，可重复执行

DROP PROCEDURE IF EXISTS pr_add_col;
DELIMITER $$
CREATE PROCEDURE pr_add_col(IN tbl VARCHAR(64), IN col VARCHAR(64), IN def VARCHAR(200))
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tbl AND COLUMN_NAME = col) THEN
    SET @s = CONCAT('ALTER TABLE `', tbl, '` ADD COLUMN `', col, '` ', def);
    PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
  END IF;
END$$
DELIMITER ;

CALL pr_add_col('purchase_return', 'warehouse_id', 'bigint(20) DEFAULT NULL COMMENT ''退货仓库''');
CALL pr_add_col('purchase_return', 'return_date', 'date DEFAULT NULL COMMENT ''退货日期''');
CALL pr_add_col('purchase_return', 'total_qty', 'decimal(12,3) DEFAULT 0.000 COMMENT ''数量合计（最小单位）''');
CALL pr_add_col('purchase_return', 'remark', 'varchar(200) DEFAULT NULL COMMENT ''备注''');
CALL pr_add_col('purchase_return', 'buyer', 'varchar(50) DEFAULT NULL COMMENT ''业务员''');
CALL pr_add_col('purchase_return', 'validity_no', 'varchar(50) DEFAULT NULL COMMENT ''有效期号''');
CALL pr_add_col('purchase_return', 'gross_weight', 'decimal(12,3) DEFAULT 0.000 COMMENT ''毛重''');
CALL pr_add_col('purchase_return', 'tare_weight', 'decimal(12,3) DEFAULT 0.000 COMMENT ''皮重''');

CALL pr_add_col('purchase_return_item', 'store_id', 'bigint(20) DEFAULT NULL');
CALL pr_add_col('purchase_return_item', 'package_id', 'bigint(20) DEFAULT NULL');
CALL pr_add_col('purchase_return_item', 'package_name', 'varchar(50) DEFAULT NULL');
CALL pr_add_col('purchase_return_item', 'package_factor', 'int(11) DEFAULT 1');
CALL pr_add_col('purchase_return_item', 'qty_pkg', 'decimal(12,3) DEFAULT NULL COMMENT ''按包装计的退货数量''');
CALL pr_add_col('purchase_return_item', 'tax_rate', 'decimal(6,2) DEFAULT 0.00');
CALL pr_add_col('purchase_return_item', 'cost_price', 'decimal(12,2) DEFAULT 0.00 COMMENT ''进价（最小单位）''');
CALL pr_add_col('purchase_return_item', 'retail_price', 'decimal(12,2) DEFAULT 0.00');
CALL pr_add_col('purchase_return_item', 'member_price', 'decimal(12,2) DEFAULT 0.00');
CALL pr_add_col('purchase_return_item', 'special_price', 'decimal(12,2) DEFAULT 0.00');

DROP PROCEDURE IF EXISTS pr_add_col;

-- 历史单据补仓库（按当时生成的出库流水回填，取不到就留空）
UPDATE purchase_return pr
SET pr.warehouse_id = (
  SELECT sco.warehouse_id FROM stock_change_order sco
  WHERE sco.related_no = pr.return_no AND sco.type = 2 ORDER BY sco.id DESC LIMIT 1
)
WHERE pr.warehouse_id IS NULL;

-- 历史单据补退货日期与数量合计
UPDATE purchase_return SET return_date = DATE(created_at) WHERE return_date IS NULL;
UPDATE purchase_return pr
SET pr.total_qty = IFNULL((SELECT SUM(pi.qty) FROM purchase_return_item pi WHERE pi.return_id = pr.id), 0)
WHERE IFNULL(pr.total_qty, 0) = 0;
