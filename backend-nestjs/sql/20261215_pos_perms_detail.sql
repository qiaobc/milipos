-- 收银台按钮级细分权限（第二轮扩充，2026-12-15）
-- 父级 101 = pos:cashier（收银界面）；type=3 表示按钮级权限
USE jsh_pos;

INSERT INTO sys_permission (id, parent_id, name, code, type, path, icon, sort, status) VALUES
 (10115, 101, '单品折扣',        'pos:discount:item',   3, NULL, NULL, 115, 1),
 (10116, 101, '整单折扣',        'pos:discount:order',  3, NULL, NULL, 116, 1),
 (10117, 101, '赠品/手工赠送',   'pos:gift',            3, NULL, NULL, 117, 1),
 (10118, 101, '会员识别查询',    'pos:member:query',    3, NULL, NULL, 118, 1),
 (10119, 101, '会员充值发卡',    'pos:member:recharge', 3, NULL, NULL, 119, 1),
 (10120, 101, '积分抵现',        'pos:points:redeem',   3, NULL, NULL, 120, 1),
 (10121, 101, '优惠券核销',      'pos:coupon',          3, NULL, NULL, 121, 1),
 (10122, 101, '单据查询/查单',   'pos:order:lookup',    3, NULL, NULL, 122, 1),
 (10123, 101, '已收款撤销/撤单', 'pos:order:revoke',    3, NULL, NULL, 123, 1),
 (10124, 101, '交班/日结对账',   'pos:shift',           3, NULL, NULL, 124, 1),
 (10125, 101, '营业报表查看',    'pos:report',          3, NULL, NULL, 125, 1),
 (10126, 101, '收银台快速建档',  'pos:goods:create',    3, NULL, NULL, 126, 1),
 (10127, 101, '商品/档案同步',   'pos:sync',            3, NULL, NULL, 127, 1),
 (10128, 101, '收银设置',        'pos:settings',        3, NULL, NULL, 128, 1),
 (10129, 101, '库存查询',        'pos:stock:view',      3, NULL, NULL, 129, 1)
ON DUPLICATE KEY UPDATE name=VALUES(name), code=VALUES(code), parent_id=VALUES(parent_id), sort=VALUES(sort), status=VALUES(status);

-- 超级管理员(1) / 店长(3)：新增项全给
INSERT IGNORE INTO sys_role_permission (role_id, permission_id)
SELECT r.id, p.id FROM sys_role r JOIN sys_permission p ON p.parent_id=101
WHERE r.id IN (1,3);

-- 收银员(4)：只给"日常收银必需、不碰钱价账"的项
INSERT IGNORE INTO sys_role_permission (role_id, permission_id)
SELECT 4, id FROM sys_permission WHERE parent_id=101 AND code IN (
  'pos:sell', 'pos:qty', 'pos:item:delete', 'pos:cart:clear', 'pos:hold', 'pos:void',
  'pos:member:query', 'pos:coupon', 'pos:order:lookup', 'pos:shift',
  'pos:goods:create', 'pos:stock:view'
);
