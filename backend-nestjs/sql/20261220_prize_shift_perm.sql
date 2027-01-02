-- =============================================================
-- 兑奖 P1 权限：零售管理-兑奖台账、结算管理-员工扣款
-- 日期：2026-12-20    幂等：重复执行不会重复插入
-- =============================================================

INSERT INTO sys_permission (parent_id, name, code, type, path, icon, sort, status)
SELECT 40, '兑奖台账', 'prize:record', 2, '/prize-records', NULL, 70, 1 FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM sys_permission WHERE code='prize:record');

INSERT INTO sys_permission (parent_id, name, code, type, path, icon, sort, status)
SELECT 90, '员工扣款', 'prize:deduction', 2, '/staff-deductions', NULL, 90, 1 FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM sys_permission WHERE code='prize:deduction');

INSERT INTO sys_permission (parent_id, name, code, type, path, icon, sort, status)
SELECT p.id, '扣款结案（已扣/已免除）', 'prize:deduction:edit', 3, NULL, NULL, 1, 1
  FROM sys_permission p
 WHERE p.code='prize:deduction'
   AND NOT EXISTS (SELECT 1 FROM sys_permission WHERE code='prize:deduction:edit');

-- 授权：超级管理员(1)、店长(3) 三个节点全给
INSERT INTO sys_role_permission (role_id, permission_id)
SELECT r.id, p.id FROM sys_role r CROSS JOIN sys_permission p
 WHERE r.id IN (1,3) AND p.code IN ('prize:record','prize:deduction','prize:deduction:edit')
   AND NOT EXISTS (SELECT 1 FROM sys_role_permission rp WHERE rp.role_id=r.id AND rp.permission_id=p.id);
