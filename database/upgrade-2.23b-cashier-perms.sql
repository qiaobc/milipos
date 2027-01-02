-- 2.23b：用户「收银员权限」+「配送门店受理权限」（与竞品授权信息三个页签对齐）
-- cashier_perms：逗号分隔的 pos:* 键；NULL = 沿用角色权限（默认，不影响存量账号）；空串 = 明确不授权
-- delivery_store_ids：逗号分隔门店 id；NULL = 全部门店都可受理
ALTER TABLE sys_user ADD COLUMN cashier_perms TEXT NULL COMMENT '收银员权限勾选（csv，NULL=沿用角色权限）';
ALTER TABLE sys_user ADD COLUMN delivery_store_ids TEXT NULL COMMENT '配送门店受理范围（csv 门店id，NULL=全部门店）';
