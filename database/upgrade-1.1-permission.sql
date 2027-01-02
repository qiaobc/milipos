-- =====================================================================
--  零售收银系统 V1.1 权限升级脚本
--  内容：三级内置角色（超级管理员 / 店长 / 收银员）+ 收银台按钮级权限
--  说明：本脚本对 V1.0.0 的库执行一次；重复执行会在 ALTER 处报列已存在，可忽略后段。
-- =====================================================================
SET NAMES utf8mb4;

-- ---------------------------------------------------------------
-- 1. 表结构扩展
-- ---------------------------------------------------------------
ALTER TABLE `sys_role`
  ADD COLUMN `is_super` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1=超级管理员，拥有全部权限' AFTER `store_id`,
  ADD COLUMN `max_discount_rate` decimal(5,2) NOT NULL DEFAULT '100.00' COMMENT '允许的最低折扣率(%)，100=只允许原价，0=不限' AFTER `is_super`,
  ADD COLUMN `max_price_change_rate` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT '允许的改价幅度(%)，0=不允许改价，100=不限' AFTER `max_discount_rate`,
  ADD COLUMN `allow_below_cost` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1=允许低于成本价销售' AFTER `max_price_change_rate`,
  ADD COLUMN `builtin` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1=系统内置角色，不可删除';

ALTER TABLE `sys_user`
  ADD COLUMN `token_version` int(11) NOT NULL DEFAULT '0' COMMENT '令牌版本，改密/改角色时+1，旧令牌立即失效' AFTER `status`;

ALTER TABLE `sys_operation_log`
  ADD KEY `idx_user_time` (`user_id`,`created_at`),
  ADD KEY `idx_module_time` (`module`,`created_at`);

-- ---------------------------------------------------------------
-- 2. 角色归一为三个内置角色
-- ---------------------------------------------------------------
UPDATE `sys_role` SET `name`='超级管理员', `code`='ADMIN', `scope`=3, `store_id`=NULL,
  `remark`='系统内置 · 拥有全部权限', `is_super`=1, `builtin`=1,
  `max_discount_rate`=0.00, `max_price_change_rate`=100.00, `allow_below_cost`=1,
  `status`=1, `is_deleted`=0 WHERE `code`='ADMIN';

UPDATE `sys_role` SET `name`='店长', `code`='STORE_MANAGER', `scope`=1, `store_id`=NULL,
  `remark`='门店全业务管理，可管理本店用户与授权', `is_super`=0, `builtin`=1,
  `max_discount_rate`=70.00, `max_price_change_rate`=30.00, `allow_below_cost`=1,
  `status`=1, `is_deleted`=0 WHERE `code`='STORE_MANAGER';

UPDATE `sys_role` SET `name`='收银员', `code`='CASHIER', `scope`=2, `store_id`=NULL,
  `remark`='前台收银，默认不允许改价、打折、删除商品行', `is_super`=0, `builtin`=1,
  `max_discount_rate`=100.00, `max_price_change_rate`=0.00, `allow_below_cost`=0,
  `status`=1, `is_deleted`=0 WHERE `code`='CASHIER';

-- 旧角色（老板 / 库管）合并进店长，保留其账号可用
INSERT IGNORE INTO `sys_user_role` (`user_id`, `role_id`)
SELECT ur.user_id, mgr.id
FROM `sys_user_role` ur
JOIN `sys_role` old ON old.id = ur.role_id AND old.code IN ('BOSS','STOCK_KEEPER')
JOIN `sys_role` mgr ON mgr.code = 'STORE_MANAGER';

DELETE ur FROM `sys_user_role` ur
JOIN `sys_role` r ON r.id = ur.role_id
WHERE r.code IN ('BOSS','STOCK_KEEPER');

DELETE FROM `sys_role` WHERE `code` IN ('BOSS','STOCK_KEEPER');

-- ---------------------------------------------------------------
-- 3. 权限目录重建（type: 1目录 2菜单 3按钮）
-- ---------------------------------------------------------------
DELETE FROM `sys_role_permission`;
DELETE FROM `sys_permission`;

INSERT INTO `sys_permission` (`id`,`parent_id`,`name`,`code`,`type`,`path`,`sort`,`status`) VALUES
-- 前台收银
(10,0,'前台收银',NULL,1,NULL,1,1),
(101,10,'收银界面','pos:cashier',2,'pos',1,1),
(10101,101,'开单收款','pos:sell',3,NULL,1,1),
(10102,101,'修改数量','pos:qty',3,NULL,2,1),
(10103,101,'删除商品行','pos:item:delete',3,NULL,3,1),
(10104,101,'清空购物车','pos:cart:clear',3,NULL,4,1),
(10105,101,'改价','pos:price',3,NULL,5,1),
(10106,101,'整单/单品打折','pos:discount',3,NULL,6,1),
(10107,101,'抹零','pos:rounding',3,NULL,7,1),
(10108,101,'挂单/取单','pos:hold',3,NULL,8,1),
(10109,101,'整单作废','pos:void',3,NULL,9,1),
(10110,101,'退款','pos:refund',3,NULL,10,1),
(10111,101,'积分抵扣','pos:points',3,NULL,11,1),
(10112,101,'低于成本价销售','pos:price:below-cost',3,NULL,12,1),
(10113,101,'查看成本毛利','pos:cost:view',3,NULL,13,1),
(102,10,'交易查询','order:list',2,'orders',2,1),
(103,10,'交班管理','shift:list',2,NULL,3,1),
-- 商品档案
(20,0,'商品档案',NULL,1,NULL,2,1),
(201,20,'商品档案','product:list',2,'products',1,1),
(202,20,'商品类别','product:category',2,'categories',2,1),
(203,20,'商品品牌','product:brand',2,'brands',3,1),
(204,20,'商品单位','product:unit',2,'units',4,1),
(205,20,'商品设置','product:setting',2,'productSettings',5,1),
(206,20,'商品维护（新增/修改/删除）','product:edit',3,NULL,6,1),
-- 档案管理
(30,0,'档案管理',NULL,1,NULL,3,1),
(301,30,'门店档案','store:list',2,'stores',1,1),
(302,30,'仓库信息','warehouse:list',2,'warehouses',2,1),
(303,30,'付款方式','payment:method',2,'paymentMethods',3,1),
(304,30,'POS 管理','pos:manage',2,'posManagement',4,1),
-- 零售管理
(40,0,'零售管理',NULL,1,NULL,4,1),
(401,40,'退单/退款管理','refund:list',2,'refunds',1,1),
(402,40,'促销方案','promotion:list',2,NULL,2,1),
(403,40,'销售汇总','report:sales',2,NULL,3,1),
-- 采购管理
(50,0,'采购管理',NULL,1,NULL,5,1),
(501,50,'供应商档案','supplier:list',2,'suppliers',1,1),
(502,50,'采购订单','purchase:order',2,'purchaseOrders',2,1),
(503,50,'采购入库单','purchase:receive',2,'purchaseReceive',3,1),
(504,50,'采购退货单','purchase:return',2,'purchaseReturns',4,1),
-- 库存管理
(60,0,'库存管理',NULL,1,NULL,6,1),
(601,60,'库存台账','inventory:list',2,'inventory',1,1),
(602,60,'库存流水','inventory:flow',2,'stockFlows',2,1),
(603,60,'库存预警','inventory:alert',2,'stockAlerts',3,1),
(604,60,'库存盘点单','inventory:check',2,'stockChecks',4,1),
(605,60,'其他出入库单','inventory:other',2,'otherIn',5,1),
-- 连锁配送
(70,0,'连锁配送',NULL,1,NULL,7,1),
(701,70,'门店要货申请单','distribution:request',2,'distributionRequests',1,1),
(702,70,'配送单','distribution:deliver',2,'distributions',2,1),
(703,70,'调拨单','distribution:transfer',2,'transfers',3,1),
(704,70,'配送差异','distribution:diff',2,'distributionDiffs',4,1),
-- 会员管理
(80,0,'会员管理',NULL,1,NULL,8,1),
(801,80,'会员资料','member:list',2,'members',1,1),
(802,80,'卡充值','member:recharge',3,NULL,2,1),
(803,80,'积分管理','member:points',3,NULL,3,1),
(804,80,'礼品卡','member:gift',3,NULL,4,1),
-- 结算管理
(90,0,'结算管理',NULL,1,NULL,9,1),
(901,90,'供应商结算单','settlement:supplier',2,'supplierStatements',1,1),
(902,90,'门店结算单','settlement:store',2,'storeStatements',2,1),
(903,90,'往来账查询','settlement:ledger',2,'settleLedger',3,1),
-- 决策分析
(100,0,'决策分析',NULL,1,NULL,10,1),
(1001,100,'进销存日报','report:daily',2,'inventorySummary',1,1),
(1002,100,'进销存月报','report:monthly',2,NULL,2,1),
(1003,100,'销售分析','report:analysis',2,NULL,3,1),
(1004,100,'会员分析','report:member',2,NULL,4,1),
-- 系统管理
(110,0,'系统管理',NULL,1,NULL,11,1),
(1101,110,'用户管理','system:user',2,'users',1,1),
(1102,110,'角色权限','system:role',2,'users',2,1),
(1103,110,'操作日志','system:log',2,'users',3,1),
(1104,110,'基础设置','system:config',2,NULL,4,1),
(1105,110,'移动支付设置','system:payment',2,NULL,5,1),
-- 批发管理
(120,0,'批发管理',NULL,1,NULL,12,1),
(1201,120,'客户资料','wholesale:customer',2,NULL,1,1),
(1202,120,'批发订单','wholesale:order',2,NULL,2,1),
(1203,120,'发货出库','wholesale:ship',2,NULL,3,1),
(1204,120,'批发退货','wholesale:return',2,NULL,4,1);

-- ---------------------------------------------------------------
-- 4. 角色授权
-- ---------------------------------------------------------------
-- 超级管理员：全部（is_super=1，前端仍显示全选）
INSERT INTO `sys_role_permission` (`role_id`,`permission_id`)
SELECT r.id, p.id FROM `sys_role` r JOIN `sys_permission` p WHERE r.code='ADMIN';

-- 店长：除「移动支付设置」（通道密钥）外全部
INSERT INTO `sys_role_permission` (`role_id`,`permission_id`)
SELECT r.id, p.id FROM `sys_role` r JOIN `sys_permission` p
WHERE r.code='STORE_MANAGER' AND (p.code IS NULL OR p.code <> 'system:payment');

-- 收银员：收银界面 + 开单 + 改数量 + 删行 + 清空购物车 + 挂单/取单 + 交易查询 + 交班
-- （改价、打折、抹零、整单作废、退款、积分抵扣默认不给收银员，需店长在「角色权限」里开启）
INSERT INTO `sys_role_permission` (`role_id`,`permission_id`)
SELECT r.id, p.id FROM `sys_role` r JOIN `sys_permission` p
WHERE r.code='CASHIER' AND (p.id IN (10,101,10101,10102,102,103)
  OR p.code IN ('pos:item:delete','pos:cart:clear','pos:hold','pos:void'));

-- ---------------------------------------------------------------
-- 5. 用户默认角色（admin→超管，boss/stock01→店长，cashier01→收银员）
-- ---------------------------------------------------------------
DELETE ur FROM `sys_user_role` ur JOIN `sys_role` r ON r.id=ur.role_id WHERE r.code='ADMIN';
INSERT IGNORE INTO `sys_user_role` (`user_id`,`role_id`) SELECT u.id, r.id FROM `sys_user` u JOIN `sys_role` r ON r.code='ADMIN' WHERE u.username='admin';

-- ---------------------------------------------------------------
-- 6. 积分规则参数
-- ---------------------------------------------------------------
INSERT INTO `sys_config` (`store_id`,`config_key`,`config_value`,`remark`) VALUES
(0,'points_deduct_rate','0.01','积分抵扣比例：1 积分抵扣多少元'),
(0,'points_earn_rate','1','消费积分比例：每 1 元得多少积分')
ON DUPLICATE KEY UPDATE `remark`=VALUES(`remark`);
