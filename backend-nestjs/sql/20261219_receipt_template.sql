-- 2026-12-19 小票模板（零售管理 → 小票模板）
-- 收银台（Windows / Web / 安卓）统一从后台拉取生效模板，按同一份区块定义排版打印
CREATE TABLE IF NOT EXISTS receipt_template (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  store_id BIGINT NOT NULL DEFAULT 0 COMMENT '0=全公司通用',
  name VARCHAR(60) NOT NULL COMMENT '模板名称',
  paper VARCHAR(8) NOT NULL DEFAULT '58' COMMENT '纸宽：58 / 80',
  cols INT NOT NULL DEFAULT 32 COMMENT '一行半角字符数（58mm=32，80mm=48）',
  layout MEDIUMTEXT COMMENT 'JSON：{ blocks:[{t,on,align,size,bold,pad,text,char,items,...}] }',
  remark VARCHAR(200) DEFAULT NULL COMMENT '备注',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '1启用 0停用',
  is_default TINYINT NOT NULL DEFAULT 0 COMMENT '本店默认模板',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  updated_by BIGINT DEFAULT NULL,
  KEY idx_store (store_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='销售小票模板';

-- 权限：零售管理（parent 20）下的小票模板
INSERT INTO sys_permission (id, parent_id, name, code, type, path, icon, sort, status)
SELECT 10341, 20, '小票模板', 'receipt:template', 2, '/receipt-templates', NULL, 60, 1
WHERE NOT EXISTS (SELECT 1 FROM sys_permission WHERE code='receipt:template');

INSERT INTO sys_permission (id, parent_id, name, code, type, path, icon, sort, status)
SELECT 10342, 10341, '编辑小票模板', 'receipt:template:edit', 3, NULL, NULL, 1, 1
WHERE NOT EXISTS (SELECT 1 FROM sys_permission WHERE code='receipt:template:edit');
