-- =====================================================================
-- V1.6.4  一品多码（商品副条码）
-- 一个商品除主条码外，再绑多个条码：旧包装码、供应商条码、外箱码……
-- 扫码任意一个都落到同一个商品上（库存、价格、销量都记主商品）。
-- 幂等执行：已存在的列/索引不会重复加。
-- =====================================================================

SET @sql := (SELECT IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_barcode' AND COLUMN_NAME = 'remark') = 0,
  'ALTER TABLE product_barcode ADD COLUMN remark varchar(100) NOT NULL DEFAULT '''' COMMENT ''备注：旧包装 / 供应商条码 / 外箱码'' AFTER barcode',
  'SELECT 1'));
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := (SELECT IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_barcode' AND COLUMN_NAME = 'status') = 0,
  'ALTER TABLE product_barcode ADD COLUMN status tinyint(4) NOT NULL DEFAULT 1 COMMENT ''1启用 0停用'' AFTER remark',
  'SELECT 1'));
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := (SELECT IF(
  (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_barcode' AND INDEX_NAME = 'idx_pb_barcode') = 0,
  'ALTER TABLE product_barcode ADD INDEX idx_pb_barcode (barcode)',
  'SELECT 1'));
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 建表兜底：全新库直接跑这一段也不会报错
CREATE TABLE IF NOT EXISTS product_barcode (
  id bigint(20) NOT NULL AUTO_INCREMENT,
  product_id bigint(20) NOT NULL,
  store_id bigint(20) NOT NULL DEFAULT 0,
  barcode varchar(64) NOT NULL,
  remark varchar(100) NOT NULL DEFAULT '',
  status tinyint(4) NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  KEY idx_pb_barcode (barcode),
  KEY idx_pb_product (product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
