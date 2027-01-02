-- =============================================================
-- 聚商荟零售收银系统 - 初始化数据（MySQL 8.0）
-- 依赖：01-schema-core.sql → 02-schema-supply.sql
-- 说明：默认账号密码均为 123456（BCrypt 哈希）
-- =============================================================

SET NAMES utf8mb4;
USE `jsh_pos`;
SET FOREIGN_KEY_CHECKS = 0;

-- ---------- 企业与门店 ----------
INSERT INTO `company` (`id`,`name`,`code`,`contact`,`phone`) VALUES
(1,'聚商荟零售连锁','JSH001','总部','400-000-0000');

INSERT INTO `store` (`id`,`company_id`,`name`,`code`,`type`,`phone`,`address`) VALUES
(1,1,'临沂罗庄店','LX001',1,'0539-8888888','临沂市罗庄区'),
(2,1,'临沂兰山店','LX002',1,'0539-7777777','临沂市兰山区');

INSERT INTO `warehouse` (`id`,`store_id`,`name`,`code`,`type`) VALUES
(1,0,'总部中心仓','WH000',1),
(2,1,'罗庄店门店仓','WH001',2),
(3,2,'兰山店门店仓','WH002',2);

INSERT INTO `warehouse_location` (`id`,`warehouse_id`,`code`,`name`) VALUES
(1,2,'A-01','A区01位'),
(2,2,'A-02','A区02位');

-- ---------- 角色 ----------
INSERT INTO `sys_role` (`id`,`name`,`code`,`scope`,`store_id`,`remark`) VALUES
(1,'超级管理员','ADMIN',3,NULL,'全系统权限'),
(2,'老板','BOSS',3,1,'老板角色，可查看报表'),
(3,'店长','STORE_MANAGER',1,1,'门店管理'),
(4,'收银员','CASHIER',2,1,'前台收银'),
(5,'库管','STOCK_KEEPER',1,1,'库存盘点采购');

-- ---------- 用户（密码 123456）----------
-- BCrypt($2a$10$) 哈希，可按需重置
INSERT INTO `sys_user` (`id`,`username`,`password`,`real_name`,`phone`,`store_id`,`user_type`,`status`) VALUES
(1,'admin','$2a$10$N.zmdr9k7uOCQb376NoUnuTJ8iAt6Z5EHsM8lE9lBOsl7iKTVKIUi','系统管理员','13800000000',NULL,3,1),
(2,'boss','$2a$10$N.zmdr9k7uOCQb376NoUnuTJ8iAt6Z5EHsM8lE9lBOsl7iKTVKIUi','张老板','13900000000',1,1,1),
(3,'cashier01','$2a$10$N.zmdr9k7uOCQb376NoUnuTJ8iAt6Z5EHsM8lE9lBOsl7iKTVKIUi','张小明','13700000000',1,2,1),
(4,'stock01','$2a$10$N.zmdr9k7uOCQb376NoUnuTJ8iAt6Z5EHsM8lE9lBOsl7iKTVKIUi','李库管','13600000000',1,2,1);

INSERT INTO `sys_user_role` (`user_id`,`role_id`) VALUES
(1,1),(2,2),(3,4),(4,5);

-- ---------- 系统配置 ----------
INSERT INTO `sys_config` (`store_id`,`config_key`,`config_value`,`remark`) VALUES
(0,'auto_rounding','true','自动抹零'),
(0,'rounding_mode','1','1=抹分 2=抹角'),
(0,'auto_print_receipt','true','支付后自动打印小票'),
(0,'pay_as_member','false','支付即会员'),
(0,'offline_pos_enabled','true','离线收银'),
(0,'currency','CNY','币种'),
(0,'payment_channels','wechat,alipay,cash,card,balance','启用的支付通道'),
(0,'order_no_prefix','XS','销售单号前缀'),
(0,'productNameDuplicate','true','商品名称允许重复'),
(0,'productSkuDuplicate','false','商品编码允许重复'),
(0,'productBarcodeDuplicate','false','条码允许重复'),
(0,'productBarcodeRequired','false','条码必须录入'),
(0,'productCategoryRequired','false','商品类别必填'),
(0,'productLeafCategoryRequired','false','商品必须选择末级类别'),
(0,'productBrandRequired','false','品牌必填'),
(0,'productUnitRequired','false','单位必填'),
(0,'productCategoryMaxLevel','3','商品类别最大级数'),
(0,'productCategoryNameDuplicate','false','同级类别名称允许重复'),
(0,'productPriceGeCost','false','零售价不得低于进价'),
(0,'productDefaultStatus','1','新增商品默认状态'),
(0,'fresh_barcode_seq','00000','生鲜商品5位条码自增序号');

-- ---------- 商品基础档案 ----------
INSERT INTO `product_unit` (`id`,`name`) VALUES (1,'瓶'),(2,'盒'),(3,'袋'),(4,'册'),(5,'个'),(6,'千克');

INSERT INTO `product_category` (`id`,`store_id`,`name`,`parent_id`,`sort`) VALUES
(1,0,'饮料',0,1),(2,0,'零食',0,2),(3,0,'文具',0,3),(4,0,'图书',0,4),(5,0,'日用品',0,5),
(6,0,'饮用水',1,1),(7,0,'天然矿泉水',6,1),(8,0,'碳酸饮料',1,2),
(9,0,'膨化食品',2,1),(10,0,'薯片',9,1),
(11,0,'办公用笔',3,1),(12,0,'中性笔',11,1),
(13,0,'洗护用品',5,1),(14,0,'洗发水',13,1);

INSERT INTO `brand` (`id`,`name`,`code`) VALUES
(1,'农夫山泉','NFSQ'),(2,'可口可乐','COCA'),(3,'乐事','LAY'),(4,'晨光','M&G'),(5,'新华书店','XHSD');

INSERT INTO `member_level` (`id`,`store_id`,`name`,`discount`,`point_rate`,`upgrade_amount`) VALUES
(1,0,'普通',100,1,0),
(2,0,'银卡',95,1.2,1000),
(3,0,'金卡',90,1.5,5000),
(4,0,'钻石',85,2,20000);

INSERT INTO `member_recharge_rule` (`store_id`,`name`,`recharge_amount`,`gift_amount`,`gift_points`) VALUES
(0,'充500送50',500,50,500),
(0,'充1000送150',1000,150,1200);

-- ---------- 示例商品 ----------
-- is_presale（预售）仅为业务标记，不影响库存扣减：所有销售出库一律扣库存
INSERT INTO `product` (`id`,`store_id`,`sku`,`name`,`category_id`,`brand_id`,`unit_id`,`spec`,`barcode`,`sale_price`,`member_price`,`cost_price`,`is_presale`,`is_weigh`,`status`) VALUES
(1,0,'SK100001','农夫山泉 饮用天然水 550ml',1,1,1,'550ml','6921168509256',2.00,1.90,1.20,0,0,1),
(2,0,'SK100002','可口可乐 330ml 罐装',1,2,1,'330ml','6906188001273',3.50,3.30,2.20,0,0,1),
(3,0,'SK100003','维他命柠檬茶 250ml',1,NULL,1,'250ml','4891028712222',4.00,3.80,2.50,0,0,1),
(4,0,'SK100004','乐事薯片 原味 75g',2,NULL,3,'75g','6923450601034',8.50,8.00,5.50,0,0,1),
(5,0,'SK100005','三只松鼠 每日坚果 30包',2,NULL,3,'30包装','6970417310021',39.90,37.90,26.00,0,0,1),
(6,0,'SK100006','晨光中性笔 0.5mm 黑色',3,NULL,1,'0.5mm','6954348100232',2.50,2.40,1.50,0,0,1),
(7,0,'SK100007','得力A4笔记本',3,NULL,3,'A4','6921734901234',9.90,9.40,6.00,0,0,1),
(8,0,'SK100008','小学同步练习册 数学 三年级下册',4,NULL,3,'三年级下册','9787107256011',13.50,12.80,8.00,0,0,1),
(9,0,'SK100009','六三制寒假作业 三年级',4,NULL,3,'三年级','9787107256028',12.00,11.40,7.00,0,0,1),
(10,0,'SK100010','新华字典 第12版',4,NULL,3,'第12版','9787100173916',19.80,18.80,12.00,0,0,1);

-- 对应库存（罗庄店仓=2）
INSERT INTO `inventory` (`store_id`,`warehouse_id`,`product_id`,`quantity`,`locked_quantity`,`available_quantity`,`cost_price`,`safety_stock`,`max_stock`)
SELECT 1,2,id,CASE WHEN id IN (5,9) THEN 2 WHEN id=10 THEN 1 ELSE 60 END,0,
       CASE WHEN id IN (5,9) THEN 2 WHEN id=10 THEN 1 ELSE 60 END,cost_price,20,500
FROM `product` WHERE store_id=0;

INSERT INTO `sys_config` (`store_id`,`config_key`,`config_value`,`remark`) VALUES
(1,'store_name','临沂罗庄店','门店名称');

-- ---------- 权限/菜单（对齐功能清单）----------
INSERT INTO `sys_permission` (`id`,`parent_id`,`name`,`code`,`type`,`sort`) VALUES
(100,0,'收银业务',NULL,1,1),
(101,100,'前台收银','pos:cashier',2,1),
(102,100,'订单查询','order:list',2,2),
(103,100,'交班管理','shift:list',2,3),
(200,0,'商品与会员',NULL,1,2),
(201,200,'商品档案','product:list',2,1),
(202,200,'会员管理','member:list',2,2),
(300,0,'供应链',NULL,1,3),
(301,300,'库存管理','inventory:list',2,1),
(302,300,'采购管理','purchase:list',2,2),
(303,300,'批发管理','wholesale:list',2,3),
(400,0,'分析与设置',NULL,1,4),
(401,400,'决策分析','report:view',2,1),
(402,400,'系统设置','system:config',2,2);

-- 管理员拥有全部菜单
INSERT INTO `sys_role_permission` (`role_id`,`permission_id`) SELECT 1,id FROM `sys_permission`;
-- 收银员菜单
INSERT INTO `sys_role_permission` (`role_id`,`permission_id`) VALUES
(4,100),(4,101),(4,102),(4,103),(4,200),(4,201),(4,202),(4,301);
-- 老板菜单
INSERT INTO `sys_role_permission` (`role_id`,`permission_id`) VALUES
(2,100),(2,102),(2,200),(2,202),(2,400),(2,401);
-- 店长菜单
INSERT INTO `sys_role_permission` (`role_id`,`permission_id`) SELECT 3,id FROM `sys_permission`;
-- 库管菜单
INSERT INTO `sys_role_permission` (`role_id`,`permission_id`) VALUES
(5,100),(5,102),(5,200),(5,201),(5,300),(5,301),(5,302),(5,303);

-- 演示供应商（进销存闭环）
INSERT INTO `supplier` (`id`,`store_id`,`name`,`code`,`contact`,`phone`,`address`,`settlement_type`,`status`) VALUES
(1,0,'华北饮料供应商','SUP001','王经理','13800000001','北京市朝阳区建国路 1 号',1,1),
(2,0,'日用百货供应商','SUP002','李经理','13800000002','临沂市兰山区解放路 88 号',2,1);

SET FOREIGN_KEY_CHECKS = 1;

-- =============================================================
-- 初始化完成校验
-- =============================================================
SELECT '门店' AS 项目, COUNT(*) AS 数量 FROM store
UNION ALL SELECT '用户', COUNT(*) FROM sys_user
UNION ALL SELECT '商品', COUNT(*) FROM product
UNION ALL SELECT '库存', COUNT(*) FROM inventory
UNION ALL SELECT '权限菜单', COUNT(*) FROM sys_permission;
