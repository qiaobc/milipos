-- 1.18.0 商品转供应商单
-- 供应商要改经营方式（购销/联营等）时，必须先把该供应商下的商品转到别家：
-- 转的是商品档案上的供应商（product.supplier_id），转之前商品库存必须为 0，
-- 库存怎么清由用户自己处理（盘点、退货、报损等），本单只做「换供应商」这件事。

CREATE TABLE IF NOT EXISTS product_supplier_transfer (
  id INT AUTO_INCREMENT NOT NULL PRIMARY KEY,
  store_id INT NOT NULL DEFAULT 0,
  transfer_no VARCHAR(40) NOT NULL,
  from_supplier_id INT NOT NULL DEFAULT 0,
  to_supplier_id INT NOT NULL DEFAULT 0,
  item_count INT NOT NULL DEFAULT 0,
  total_stock DECIMAL(14,3) NOT NULL DEFAULT 0.000,
  status TINYINT NOT NULL DEFAULT 1 COMMENT '1 待审核 2 已生效 3 已作废',
  remark VARCHAR(255) NULL,
  created_by INT NULL,
  created_by_name VARCHAR(64) NULL,
  created_at DATETIME NULL,
  audited_by INT NULL,
  audited_by_name VARCHAR(64) NULL,
  audited_at DATETIME NULL,
  UNIQUE KEY uk_pst_no (transfer_no),
  KEY idx_pst_status (status),
  KEY idx_pst_from (from_supplier_id),
  KEY idx_pst_to (to_supplier_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品转供应商单';

CREATE TABLE IF NOT EXISTS product_supplier_transfer_item (
  id INT AUTO_INCREMENT NOT NULL PRIMARY KEY,
  transfer_id INT NOT NULL,
  transfer_no VARCHAR(40) NULL,
  product_id INT NOT NULL,
  product_name VARCHAR(160) NULL,
  sku VARCHAR(64) NULL,
  barcode VARCHAR(64) NULL,
  from_supplier_id INT NOT NULL DEFAULT 0,
  to_supplier_id INT NOT NULL DEFAULT 0,
  stock DECIMAL(14,3) NOT NULL DEFAULT 0.000,
  created_at DATETIME NULL,
  KEY idx_psti_tid (transfer_id),
  KEY idx_psti_pid (product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品转供应商单明细';

INSERT IGNORE INTO sys_permission (id, parent_id, name, code, type, path, sort)
VALUES (10335, 20, '商品转供应商单', 'product:transfer', 2, 'productTransfers', 31);
INSERT IGNORE INTO sys_permission (id, parent_id, name, code, type, path, sort)
VALUES (10336, 10335, '转供应商单：新增/修改/删除', 'product:transfer:edit', 3, NULL, 1);
INSERT IGNORE INTO sys_permission (id, parent_id, name, code, type, path, sort)
VALUES (10337, 10335, '转供应商单：审核生效', 'product:transfer:audit', 3, NULL, 2);
