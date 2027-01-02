-- ============================================================
-- 2.7 调价单（零售管理 → 调价单）
-- 幂等脚本：可重复执行
-- ============================================================

CREATE TABLE IF NOT EXISTS price_change (
  id bigint(20) NOT NULL AUTO_INCREMENT,
  store_id bigint(20) NOT NULL DEFAULT 0,
  bill_no varchar(40) NOT NULL COMMENT '单据号',
  bill_date date NOT NULL COMMENT '单据日期',
  price_type tinyint(4) NOT NULL DEFAULT 1 COMMENT '1零售价 2会员价 3会员价1 4会员价2 5会员价3 6进价',
  status tinyint(4) NOT NULL DEFAULT 0 COMMENT '0待审核 1已审核 2已作废',
  item_count int(11) NOT NULL DEFAULT 0,
  operator_id bigint(20) DEFAULT NULL,
  operator_name varchar(50) DEFAULT NULL,
  audit_user_id bigint(20) DEFAULT NULL,
  audit_user_name varchar(50) DEFAULT NULL,
  audit_time datetime DEFAULT NULL,
  remark varchar(200) DEFAULT NULL,
  is_deleted tinyint(4) NOT NULL DEFAULT 0,
  created_at datetime DEFAULT CURRENT_TIMESTAMP,
  updated_at datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_pc_bill_no (bill_no),
  KEY idx_pc_store_date (store_id, bill_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品调价单';

CREATE TABLE IF NOT EXISTS price_change_item (
  id bigint(20) NOT NULL AUTO_INCREMENT,
  change_id bigint(20) NOT NULL,
  store_id bigint(20) NOT NULL DEFAULT 0,
  product_id bigint(20) NOT NULL,
  product_name varchar(200) DEFAULT NULL,
  barcode varchar(64) DEFAULT NULL,
  spec varchar(100) DEFAULT NULL,
  unit_name varchar(50) DEFAULT NULL,
  old_price decimal(12,2) NOT NULL DEFAULT 0.00,
  new_price decimal(12,2) NOT NULL DEFAULT 0.00,
  diff_amount decimal(12,2) NOT NULL DEFAULT 0.00,
  remark varchar(200) DEFAULT NULL,
  PRIMARY KEY (id),
  KEY idx_pci_change (change_id),
  KEY idx_pci_product (product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品调价单明细';

-- 权限：零售管理 → 调价单
INSERT INTO sys_permission (id, parent_id, name, code, type, path, sort, status)
SELECT 808, 40, '调价单', 'retail:price', 2, 'priceChange', 4, 1
WHERE NOT EXISTS (SELECT 1 FROM sys_permission WHERE code='retail:price');

INSERT INTO sys_role_permission (role_id, permission_id)
SELECT r.role_id, 808 FROM (SELECT DISTINCT role_id FROM sys_role_permission) r
WHERE NOT EXISTS (SELECT 1 FROM sys_role_permission x WHERE x.role_id=r.role_id AND x.permission_id=808)
  AND r.role_id IN (1, 3);
