-- =====================================================================
-- 2.16 供应商档案升级：结算信息字段 + 证照上传 + 维护记录
-- 适用：MySQL 5.7 / jsh_pos
-- 说明：本脚本重复执行时 ALTER 会报 Duplicate column，属正常，跳过即可
-- =====================================================================

ALTER TABLE supplier
  ADD COLUMN mobile varchar(20) DEFAULT NULL COMMENT '手机号码',
  ADD COLUMN email varchar(100) DEFAULT NULL COMMENT '邮件',
  ADD COLUMN fax varchar(30) DEFAULT NULL COMMENT '传真',
  ADD COLUMN zipcode varchar(10) DEFAULT NULL COMMENT '邮编',
  ADD COLUMN purchase_cycle int NOT NULL DEFAULT 0 COMMENT '采购周期(天)',
  ADD COLUMN delivery_days int NOT NULL DEFAULT 0 COMMENT '送货天数',
  ADD COLUMN settle_day int NOT NULL DEFAULT 0 COMMENT '结账日(每月几号)',
  ADD COLUMN settle_days int NOT NULL DEFAULT 0 COMMENT '结算天数',
  ADD COLUMN joint_promo_deduct decimal(10,2) NOT NULL DEFAULT 0.00 COMMENT '联营促销扣点%',
  ADD COLUMN bank_name varchar(100) DEFAULT NULL COMMENT '开户行',
  ADD COLUMN bank_owner varchar(50) DEFAULT NULL COMMENT '开户人',
  ADD COLUMN cash_bank_name varchar(100) DEFAULT NULL COMMENT '现金开户行',
  ADD COLUMN cash_bank_account varchar(100) DEFAULT NULL COMMENT '现金银行账号',
  ADD COLUMN tax_no varchar(50) DEFAULT NULL COMMENT '税务登记号',
  ADD COLUMN license_no varchar(50) DEFAULT NULL COMMENT '营业执照号';

CREATE TABLE IF NOT EXISTS supplier_license (
  id bigint(20) NOT NULL AUTO_INCREMENT,
  supplier_id bigint(20) NOT NULL,
  lic_type tinyint(4) NOT NULL DEFAULT 1 COMMENT '1营业执照 2生产许可 3食品经营许可 4税务登记 5质检报告 6其他',
  title varchar(100) DEFAULT NULL COMMENT '自定义名称，如 2026年营业执照',
  file_path varchar(255) NOT NULL COMMENT '相对 uploads/ 的路径',
  mime varchar(50) DEFAULT 'image/jpeg',
  file_size int(11) NOT NULL DEFAULT 0 COMMENT '压缩后字节',
  raw_size int(11) NOT NULL DEFAULT 0 COMMENT '压缩前字节',
  width int(11) DEFAULT 0,
  height int(11) DEFAULT 0,
  uploaded_by varchar(50) DEFAULT NULL,
  created_at datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_supplier (supplier_id),
  KEY idx_type (lic_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='供应商证照资料（图片，压缩后存服务器）';

CREATE TABLE IF NOT EXISTS supplier_log (
  id bigint(20) NOT NULL AUTO_INCREMENT,
  supplier_id bigint(20) NOT NULL,
  action varchar(30) NOT NULL COMMENT '新增/修改/变更经营方式/上传证照/删除证照',
  detail varchar(500) DEFAULT NULL,
  operator varchar(50) DEFAULT NULL,
  created_at datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_supplier (supplier_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='供应商档案维护记录';
