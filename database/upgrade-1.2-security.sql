-- =====================================================================
-- 零售系统 1.2 安全升级脚本（针对 .exe 收银端联调所需的后台加固）
-- 内容：
--   1) 新增按钮权限「审核退款」pos:refund:audit（收银员申请、店长审批）
--   2) 授予 店长(STORE_MANAGER) 审核退款权限；超级管理员 is_super 天然拥有
-- 说明：可重复执行（INSERT ... WHERE NOT EXISTS / INSERT IGNORE）
-- =====================================================================

-- 1. 权限节点：挂在「收银界面」pos:cashier（id=101）下，排在「退款」之后
INSERT INTO sys_permission (id, code, name, type, parent_id, sort, status)
SELECT 10114, 'pos:refund:audit', '审核退款', 3, 101, 14, 1
WHERE NOT EXISTS (SELECT 1 FROM sys_permission WHERE code = 'pos:refund:audit');

-- 2. 授予店长
INSERT IGNORE INTO sys_role_permission (role_id, permission_id)
SELECT r.id, p.id FROM sys_role r, sys_permission p
WHERE r.code = 'STORE_MANAGER' AND p.code = 'pos:refund:audit';
