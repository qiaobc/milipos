-- 2026-12-15 打印模板（可自定义单据打印样式）
CREATE TABLE IF NOT EXISTS print_template (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  store_id BIGINT NOT NULL DEFAULT 0 COMMENT '0=全公司通用',
  code VARCHAR(40) NOT NULL COMMENT '单据类型：receipt 采购入库 / return 采购退货 / order 采购订单 / ticket 小票',
  name VARCHAR(60) NOT NULL COMMENT '模板名称',
  title VARCHAR(60) DEFAULT NULL COMMENT '打印标题',
  content MEDIUMTEXT COMMENT '单据头部 HTML，支持 {{字段}} 占位符',
  config TEXT COMMENT 'JSON：纸张/字体/字号/明细列/签字栏/印章',
  is_default TINYINT DEFAULT 0 COMMENT '是否默认模板',
  status TINYINT DEFAULT 1 COMMENT '1启用 0停用',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  updated_by BIGINT DEFAULT NULL,
  KEY idx_code (store_id, code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='单据打印模板';
