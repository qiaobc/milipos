-- 采购单据反审核：权限节点 + 退货单审核人字段
-- 可重复执行

-- 1) 按钮级权限：入库单反审核 / 退货单反审核
INSERT INTO sys_permission (parent_id, name, code, type, sort, status)
SELECT 50, '入库单反审核', 'purchase:receive:unaudit', 3, 5, 1
WHERE NOT EXISTS (SELECT 1 FROM sys_permission WHERE code = 'purchase:receive:unaudit');

INSERT INTO sys_permission (parent_id, name, code, type, sort, status)
SELECT 50, '退货单反审核', 'purchase:return:unaudit', 3, 6, 1
WHERE NOT EXISTS (SELECT 1 FROM sys_permission WHERE code = 'purchase:return:unaudit');

-- 2) 店长角色默认拥有反审核（超管恒有；收银员不给）
INSERT INTO sys_role_permission (role_id, permission_id)
SELECT r.id, p.id FROM sys_role r CROSS JOIN sys_permission p
WHERE r.code = 'STORE_MANAGER'
  AND p.code IN ('purchase:receive:unaudit', 'purchase:return:unaudit')
  AND NOT EXISTS (
    SELECT 1 FROM sys_role_permission rp WHERE rp.role_id = r.id AND rp.permission_id = p.id
  );

-- 3) 退货单补审核人字段（反审核要清空，打印要显示）
ALTER TABLE purchase_return
  ADD COLUMN audit_by VARCHAR(50) NULL COMMENT '审核/生效人',
  ADD COLUMN audit_at DATETIME NULL COMMENT '审核/生效时间',
  ADD COLUMN audit_by_id BIGINT NULL COMMENT '审核人ID';
