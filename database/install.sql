-- #####################################################################
--  【已废弃 · 不要用它装新机】2026-12-27
--  本文件停在旧基线：81 张表，且带「临沂/兰山」演示门店与演示数据。
--  · 新机安装 → 用同目录 install-full.sql（149 张表、无演示数据、含 1.34.1 的三张表）
--  · 老库升级 → 走后台「系统升级」或服务启动时的自迁移，不要手工跑本文件
--  保留本文件只为查历史表结构与做字段对比。
-- #####################################################################

-- =====================================================================
--  零售系统 V1.0.0  ·  一站式安装脚本（单文件，替代 01~07 逐个导入）
--  ---------------------------------------------------------------------
--  用法一（命令行）：
--      mysql -h127.0.0.1 -P3306 -uroot -p < install.sql
--  用法二（图形工具）：
--      Navicat / DBeaver 打开本文件 → 全选 → 执行一次
--
--  特点：
--    1. 建库 + 76 张表 + 基础数据，一次跑完，不需要按顺序导 7 个脚本
--    2. CREATE TABLE 全部 IF NOT EXISTS、数据全部 INSERT IGNORE
--       → 重复执行不会报错、不会重复插数据
--    3. 结构与线上生产环境（已验证跑通的库）逐字段一致
--
--  装完即可登录：http://localhost:53835/   账号 admin / 123456
--  想要商品/供应商/库存等演示数据，再执行一条命令（可选）：
--      node scripts/seed-demo-master-data.js
-- =====================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE DATABASE IF NOT EXISTS `jsh_pos`
  DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
USE `jsh_pos`;

-- =====================================================================
--  第一部分 / 表结构（76 张表）
-- =====================================================================

CREATE TABLE IF NOT EXISTS `brand` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL,
  `code` varchar(50) DEFAULT NULL,
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品品牌';
CREATE TABLE IF NOT EXISTS `cashier_shift` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `shift_no` varchar(50) NOT NULL COMMENT '班次号',
  `cashier_id` bigint(20) NOT NULL COMMENT '收银员',
  `open_time` datetime NOT NULL COMMENT '开班时间',
  `close_time` datetime DEFAULT NULL COMMENT '交班时间',
  `open_amount` decimal(12,2) DEFAULT '0.00' COMMENT '开班备用金',
  `close_amount` decimal(12,2) DEFAULT NULL COMMENT '交班现金',
  `order_count` int(11) DEFAULT '0' COMMENT '班次订单数',
  `total_amount` decimal(12,2) DEFAULT '0.00' COMMENT '班次营业额',
  `status` tinyint(4) DEFAULT '1' COMMENT '1营业中 2已交班',
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_shift_no` (`shift_no`),
  KEY `idx_store_cashier` (`store_id`,`cashier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='收银交班';
CREATE TABLE IF NOT EXISTS `company` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT COMMENT '主键',
  `name` varchar(100) NOT NULL COMMENT '企业名称',
  `code` varchar(50) NOT NULL COMMENT '企业编码',
  `contact` varchar(50) DEFAULT NULL COMMENT '联系人',
  `phone` varchar(20) DEFAULT NULL COMMENT '联系电话',
  `status` tinyint(4) DEFAULT '1' COMMENT '1启用 0停用',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='企业/总部';
CREATE TABLE IF NOT EXISTS `coupon` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `name` varchar(100) NOT NULL COMMENT '电子券/优惠券名称',
  `type` tinyint(4) DEFAULT '1' COMMENT '1代金券 2折扣券 3兑换券',
  `face_value` decimal(12,2) DEFAULT NULL,
  `discount` decimal(5,2) DEFAULT NULL,
  `min_amount` decimal(12,2) DEFAULT '0.00' COMMENT '使用门槛',
  `valid_days` int(11) DEFAULT NULL,
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='优惠券方案';
CREATE TABLE IF NOT EXISTS `distribution_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL COMMENT '调出门店',
  `to_store_id` bigint(20) NOT NULL COMMENT '调入门店',
  `from_warehouse_id` bigint(20) DEFAULT NULL COMMENT '调出仓库',
  `to_warehouse_id` bigint(20) DEFAULT NULL COMMENT '调入仓库（默认对方主仓）',
  `from_store_name` varchar(100) DEFAULT NULL COMMENT '调出门店名称快照',
  `to_store_name` varchar(100) DEFAULT NULL COMMENT '调入门店名称快照',
  `distribution_no` varchar(50) NOT NULL,
  `type` tinyint(4) DEFAULT '1' COMMENT '1配送 2调拨 3退货',
  `related_request_no` varchar(50) DEFAULT NULL,
  `total_qty` decimal(12,3) DEFAULT '0.000',
  `total_amount` decimal(12,2) DEFAULT '0.00',
  `status` tinyint(4) DEFAULT '1' COMMENT '1待发货 2在途 3已收货 4有差异 5已完成',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `received_at` datetime DEFAULT NULL,
  `operator_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `out_change_no` varchar(50) DEFAULT NULL COMMENT '调出流水单号(type=8)',
  `in_change_no` varchar(50) DEFAULT NULL COMMENT '调入流水单号(type=9)',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_distribution_no` (`distribution_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='配送/调拨单主表';
CREATE TABLE IF NOT EXISTS `distribution_order_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `distribution_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `product_name` varchar(150) DEFAULT NULL,
  `sku` varchar(50) DEFAULT NULL,
  `send_qty` decimal(12,3) NOT NULL COMMENT '发货数量',
  `receive_qty` decimal(12,3) DEFAULT '0.000' COMMENT '实收数量',
  `diff_qty` decimal(12,3) DEFAULT '0.000' COMMENT '差异数量',
  `cost_price` decimal(12,2) DEFAULT '0.00',
  PRIMARY KEY (`id`),
  KEY `idx_distribution` (`distribution_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='配送单明细';
CREATE TABLE IF NOT EXISTS `distribution_request` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL COMMENT '要货门店',
  `request_no` varchar(50) NOT NULL,
  `from_store_id` bigint(20) DEFAULT NULL COMMENT '供货方（总部/配送中心）',
  `distribution_no` varchar(50) DEFAULT NULL COMMENT '审核后生成的配送单号',
  `expect_date` date DEFAULT NULL COMMENT '期望到货日',
  `total_qty` decimal(12,3) DEFAULT '0.000',
  `status` tinyint(4) DEFAULT '1' COMMENT '1待处理 2已发货 3已完成 4已取消',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `operator_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `audited_at` datetime DEFAULT NULL COMMENT '审核时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_request_no` (`request_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='门店要货申请主表';
CREATE TABLE IF NOT EXISTS `distribution_request_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `request_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `product_name` varchar(150) DEFAULT NULL,
  `sku` varchar(50) DEFAULT NULL,
  `qty` decimal(12,3) NOT NULL,
  `approved_qty` decimal(12,3) DEFAULT '0.000',
  PRIMARY KEY (`id`),
  KEY `idx_request` (`request_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='要货申请明细';
CREATE TABLE IF NOT EXISTS `gift_card` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `card_no` varchar(50) NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  `balance` decimal(12,2) NOT NULL,
  `status` tinyint(4) DEFAULT '1' COMMENT '1未售 2已售 3已用完',
  `sale_order_no` varchar(50) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_card_no` (`card_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='礼品卡';
CREATE TABLE IF NOT EXISTS `inventory` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `warehouse_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `quantity` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '在库数量',
  `locked_quantity` decimal(12,3) DEFAULT '0.000' COMMENT '锁定数量',
  `available_quantity` decimal(12,3) DEFAULT '0.000' COMMENT '可用数量',
  `cost_price` decimal(12,2) DEFAULT '0.00' COMMENT '移动加权成本价',
  `safety_stock` decimal(12,3) DEFAULT '0.000' COMMENT '安全库存下限',
  `max_stock` decimal(12,3) DEFAULT NULL COMMENT '库存上限',
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wh_product` (`warehouse_id`,`product_id`),
  KEY `idx_store_product` (`store_id`,`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='库存台账';
CREATE TABLE IF NOT EXISTS `inventory_batch` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `warehouse_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `batch_no` varchar(50) NOT NULL COMMENT '批次号',
  `quantity` decimal(12,3) NOT NULL DEFAULT '0.000',
  `production_date` date DEFAULT NULL,
  `expire_date` date DEFAULT NULL COMMENT '保质期到期日',
  `cost_price` decimal(12,2) DEFAULT '0.00',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wh_batch` (`warehouse_id`,`product_id`,`batch_no`),
  KEY `idx_expire` (`expire_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='库存批次（效期管理）';
CREATE TABLE IF NOT EXISTS `marketing_flash_sale` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `sale_price` decimal(12,2) NOT NULL,
  `stock_limit` int(11) DEFAULT NULL,
  `start_time` datetime NOT NULL,
  `end_time` datetime NOT NULL,
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='秒杀活动';
CREATE TABLE IF NOT EXISTS `marketing_group_buy` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `group_price` decimal(12,2) NOT NULL,
  `group_size` int(11) NOT NULL DEFAULT '2' COMMENT '成团人数',
  `start_time` datetime NOT NULL,
  `end_time` datetime NOT NULL,
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='拼团活动';
CREATE TABLE IF NOT EXISTS `marketing_signin` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `member_id` bigint(20) NOT NULL,
  `signin_date` date NOT NULL,
  `points` int(11) DEFAULT '0' COMMENT '签到赠送积分',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_member_date` (`member_id`,`signin_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='签到有礼';
CREATE TABLE IF NOT EXISTS `member` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL COMMENT '开卡门店',
  `member_no` varchar(50) NOT NULL COMMENT '会员编号',
  `name` varchar(50) NOT NULL,
  `phone` varchar(20) NOT NULL COMMENT '手机号（唯一识别）',
  `gender` tinyint(4) DEFAULT NULL,
  `birthday` date DEFAULT NULL,
  `level_id` bigint(20) DEFAULT NULL,
  `card_no` varchar(50) DEFAULT NULL COMMENT '会员卡号',
  `card_type` tinyint(4) DEFAULT '1' COMMENT '1电子卡 2实体卡 3ID卡',
  `tag_ids` varchar(200) DEFAULT NULL COMMENT '标签ID，逗号分隔',
  `balance` decimal(12,2) DEFAULT '0.00' COMMENT '储值余额',
  `points` int(11) DEFAULT '0' COMMENT '积分',
  `total_consumption` decimal(12,2) DEFAULT '0.00' COMMENT '累计消费',
  `status` tinyint(4) DEFAULT '1' COMMENT '1正常 2冻结 3挂失',
  `open_store_id` bigint(20) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_member_no` (`store_id`,`member_no`),
  UNIQUE KEY `uk_store_phone` (`store_id`,`phone`),
  KEY `idx_card_no` (`card_no`),
  KEY `idx_phone` (`phone`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员档案';
CREATE TABLE IF NOT EXISTS `member_account_log` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `member_id` bigint(20) NOT NULL,
  `account_type` tinyint(4) NOT NULL COMMENT '1储值 2积分 3计次',
  `change_type` tinyint(4) NOT NULL COMMENT '1充值 2消费扣减 3调整增加 4调整减少 5退款',
  `amount` decimal(12,2) DEFAULT NULL COMMENT '储值变动金额',
  `points` int(11) DEFAULT NULL COMMENT '积分变动',
  `times` int(11) DEFAULT NULL COMMENT '计次变动',
  `balance_after` decimal(12,2) DEFAULT NULL,
  `points_after` int(11) DEFAULT NULL,
  `related_no` varchar(50) DEFAULT NULL COMMENT '关联单号',
  `remark` varchar(200) DEFAULT NULL,
  `operator_id` bigint(20) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_member` (`member_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员账户流水（储值/积分/计次）';
CREATE TABLE IF NOT EXISTS `member_count_card` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `member_id` bigint(20) NOT NULL,
  `plan_id` bigint(20) NOT NULL,
  `total_times` int(11) NOT NULL,
  `used_times` int(11) DEFAULT '0',
  `expire_date` date DEFAULT NULL,
  `status` tinyint(4) DEFAULT '1' COMMENT '1正常 2用完 3过期 4退卡',
  PRIMARY KEY (`id`),
  KEY `idx_member` (`member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员计次卡';
CREATE TABLE IF NOT EXISTS `member_count_plan` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `name` varchar(100) NOT NULL COMMENT '计次项目 如 洗车10次卡',
  `total_times` int(11) NOT NULL,
  `price` decimal(12,2) NOT NULL,
  `valid_days` int(11) DEFAULT NULL,
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='计次项目/方案';
CREATE TABLE IF NOT EXISTS `member_coupon` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `coupon_id` bigint(20) NOT NULL,
  `member_id` bigint(20) NOT NULL,
  `code` varchar(50) DEFAULT NULL COMMENT '券码',
  `status` tinyint(4) DEFAULT '1' COMMENT '1未使用 2已使用 3已过期',
  `used_at` datetime DEFAULT NULL,
  `related_no` varchar(50) DEFAULT NULL COMMENT '核销单号',
  `expire_date` date DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_member` (`member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员持有优惠券/发放核销记录';
CREATE TABLE IF NOT EXISTS `member_level` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `name` varchar(50) NOT NULL COMMENT '如 普通/银卡/金卡/钻石',
  `discount` decimal(5,2) DEFAULT '100.00' COMMENT '等级折扣%',
  `point_rate` decimal(5,2) DEFAULT '1.00' COMMENT '积分倍率',
  `upgrade_amount` decimal(12,2) DEFAULT NULL COMMENT '升级门槛累计消费',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员等级';
CREATE TABLE IF NOT EXISTS `member_recharge_rule` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `name` varchar(100) NOT NULL COMMENT '如 充500送50',
  `recharge_amount` decimal(12,2) NOT NULL,
  `gift_amount` decimal(12,2) DEFAULT '0.00',
  `gift_points` int(11) DEFAULT '0',
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员充值方案';
CREATE TABLE IF NOT EXISTS `member_tag` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `name` varchar(50) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员标签';
CREATE TABLE IF NOT EXISTS `payment_method` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `code` varchar(50) NOT NULL,
  `name` varchar(50) NOT NULL,
  `system_default` tinyint(4) DEFAULT '0',
  `allow_recharge` tinyint(4) DEFAULT '0',
  `show_pos` tinyint(4) DEFAULT '1',
  `status` tinyint(4) DEFAULT '1',
  `sort` int(11) DEFAULT '99',
  `remark` varchar(200) DEFAULT NULL,
  `config_json` text COMMENT '支付通道配置(商户号/密钥/环境等)',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pay_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS `payment_method_store` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT COMMENT '付款方式-门店分配',
  `payment_method_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1可用 0该门店不可用',
  `name` varchar(50) DEFAULT NULL COMMENT '门店别名，空则用付款方式名称',
  `config_json` text COMMENT '门店专属通道参数，空则用总部参数',
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pm_store` (`payment_method_id`,`store_id`),
  KEY `idx_store` (`store_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='付款方式-门店分配/门店参数';
CREATE TABLE IF NOT EXISTS `plus_member` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `member_id` bigint(20) NOT NULL,
  `start_date` date NOT NULL,
  `expire_date` date NOT NULL,
  `status` tinyint(4) DEFAULT '1' COMMENT '1有效 2过期',
  PRIMARY KEY (`id`),
  KEY `idx_member` (`member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='PLUS会员';
CREATE TABLE IF NOT EXISTS `pos_login_log` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) DEFAULT NULL COMMENT '登录门店，NULL总部',
  `user_id` bigint(20) NOT NULL,
  `username` varchar(50) DEFAULT NULL,
  `real_name` varchar(50) DEFAULT NULL,
  `client_id` varchar(100) DEFAULT NULL COMMENT '收银台终端标识',
  `login_at` datetime NOT NULL,
  `logout_at` datetime DEFAULT NULL,
  `online_minutes` int(11) DEFAULT '0' COMMENT '在线时长(分钟)',
  `user_type` tinyint(4) DEFAULT '2',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_login_at` (`login_at`),
  KEY `idx_store` (`store_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='收银台登录日志';
CREATE TABLE IF NOT EXISTS `product` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=总部商品，>0=门店专属商品',
  `sku` varchar(64) NOT NULL COMMENT '商品编码',
  `name` varchar(200) NOT NULL COMMENT '商品名称',
  `tags` varchar(100) DEFAULT NULL COMMENT '名称标签，逗号分隔',
  `short_name` varchar(100) DEFAULT NULL,
  `category_id` bigint(20) DEFAULT NULL,
  `brand_id` bigint(20) DEFAULT NULL,
  `supplier_id` bigint(20) DEFAULT NULL COMMENT '供应商',
  `unit_id` bigint(20) DEFAULT NULL,
  `spec` varchar(100) DEFAULT NULL COMMENT '规格',
  `image` varchar(255) DEFAULT NULL,
  `barcode` varchar(64) DEFAULT NULL COMMENT '主条码',
  `mnemonic` varchar(100) DEFAULT NULL COMMENT '助记码',
  `sale_price` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '零售价',
  `member_price` decimal(12,2) DEFAULT NULL COMMENT '会员价',
  `cost_price` decimal(12,2) DEFAULT NULL COMMENT '成本价',
  `purchase_factor` decimal(10,4) DEFAULT '1.0000' COMMENT '采购因子',
  `delivery_factor` decimal(10,4) DEFAULT '1.0000' COMMENT '配送因子',
  `wholesale_factor` decimal(10,4) DEFAULT '1.0000' COMMENT '批发因子',
  `is_presale` tinyint(4) DEFAULT '0' COMMENT '是否预售 1是',
  `is_weigh` tinyint(4) DEFAULT '0' COMMENT '是否称重商品 1是',
  `business_type` tinyint(4) DEFAULT '1' COMMENT '经营方式 1购销 2代销 3联营 4租赁',
  `price_type` tinyint(4) DEFAULT '1' COMMENT '计价方式 1普通 2计件 3称重',
  `display_flag` tinyint(4) DEFAULT '1' COMMENT '显示标识 1显示 0隐藏',
  `points_flag` tinyint(4) DEFAULT '1' COMMENT '积分标识 1积分 0不积分',
  `attr_fresh` tinyint(4) DEFAULT '0' COMMENT '生鲜商品',
  `attr_daily` tinyint(4) DEFAULT '0' COMMENT '日清商品',
  `attr_hot` tinyint(4) DEFAULT '0' COMMENT '爆款商品',
  `shelf_life_days` int(11) DEFAULT NULL COMMENT '保质期(天)，用于效期预警',
  `status` tinyint(4) DEFAULT '1' COMMENT '1上架 0下架',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `created_by` bigint(20) DEFAULT NULL,
  `updated_by` bigint(20) DEFAULT NULL,
  `is_deleted` tinyint(4) DEFAULT '0',
  `english_name` varchar(100) DEFAULT NULL COMMENT '英文名称',
  `packing_unit` varchar(50) DEFAULT NULL COMMENT '包装单位',
  `stock_manage` tinyint(4) DEFAULT '0' COMMENT '库存管理',
  `joint_deduct` decimal(10,2) DEFAULT '0.00' COMMENT '联营扣点%',
  `joint_promo_deduct` decimal(10,2) DEFAULT '0.00' COMMENT '联营促销扣点%',
  `picking_group` varchar(100) DEFAULT NULL COMMENT '拣货组',
  `origin` varchar(100) DEFAULT NULL COMMENT '产地',
  `grade_flag` tinyint(4) DEFAULT '0' COMMENT '等级商品',
  `front_pricing` tinyint(4) DEFAULT '0' COMMENT '前台定价',
  `package_box` tinyint(4) DEFAULT '0' COMMENT '包装盒',
  `hidden_flag` tinyint(4) DEFAULT '0' COMMENT '商品隐藏',
  `bulk_flag` tinyint(4) DEFAULT '0' COMMENT '散装商品',
  `fixed_supplier` tinyint(4) DEFAULT '0' COMMENT '固定供应商',
  `processing_goods` tinyint(4) DEFAULT '0' COMMENT '加工商品',
  `min_sale_price` decimal(12,2) DEFAULT NULL COMMENT '最低售价',
  `member_price1` decimal(12,2) DEFAULT NULL COMMENT '会员价一',
  `member_price2` decimal(12,2) DEFAULT NULL COMMENT '会员价二',
  `purchase_tax_rate` decimal(10,4) DEFAULT '0.0000' COMMENT '进货税率',
  `sales_tax_rate` decimal(10,4) DEFAULT '0.0000' COMMENT '销项税率',
  `enable_expiry` tinyint(4) DEFAULT '0' COMMENT '启用有效期管理',
  `expiry_alert_days` int(11) DEFAULT NULL COMMENT '失效预警天数',
  `daily_delivery` tinyint(4) DEFAULT '0' COMMENT '日配商品',
  `allow_points` tinyint(4) DEFAULT '1' COMMENT '允许商品积分',
  `points_per_item` decimal(10,2) DEFAULT NULL COMMENT '一件商品积分',
  `tax_code` varchar(100) DEFAULT NULL COMMENT '税收编码',
  `allow_gift` tinyint(4) DEFAULT '1' COMMENT '允许前台赠送',
  `commission_mode` tinyint(4) DEFAULT '1' COMMENT '营业员提成方式 1按比例 2按金额',
  `allow_manual_discount` tinyint(4) DEFAULT '0' COMMENT '允许前台手工折扣',
  `allow_member_discount` tinyint(4) DEFAULT '1' COMMENT '允许前台会员折扣',
  `commission_amount` decimal(10,2) DEFAULT NULL COMMENT '营业员提成金额',
  `allow_manual_bargain` tinyint(4) DEFAULT '1' COMMENT '允许前台手工议价',
  `commission_ratio` decimal(10,4) DEFAULT NULL COMMENT '营业员提成比例',
  `allow_return` tinyint(4) DEFAULT '1' COMMENT '允许前台退换货',
  `print_label` tinyint(4) DEFAULT '0' COMMENT '打印贴纸',
  `allow_sale` tinyint(4) DEFAULT '1' COMMENT '允许前台销售',
  `allow_change_price` tinyint(4) DEFAULT '1' COMMENT '允许前台调单价',
  `ingredients` text COMMENT '商品成分',
  `remark1` varchar(500) DEFAULT NULL COMMENT '备注一',
  `remark2` varchar(500) DEFAULT NULL COMMENT '备注二',
  `remark3` varchar(500) DEFAULT NULL COMMENT '备注三',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_sku` (`store_id`,`sku`),
  KEY `idx_barcode` (`barcode`),
  KEY `idx_name` (`name`),
  KEY `idx_store_cat` (`store_id`,`category_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品档案';
CREATE TABLE IF NOT EXISTS `product_barcode` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `product_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `barcode` varchar(64) NOT NULL COMMENT '副条码/称重码',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_barcode` (`store_id`,`barcode`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品条码（一码多品/一品多码）';
CREATE TABLE IF NOT EXISTS `product_category` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `name` varchar(100) NOT NULL,
  `code` varchar(20) DEFAULT NULL COMMENT '类别编码',
  `parent_id` bigint(20) DEFAULT '0',
  `sort` int(11) DEFAULT '0',
  `status` tinyint(4) DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_store_parent` (`store_id`,`parent_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品类别';
CREATE TABLE IF NOT EXISTS `product_combo` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `name` varchar(100) NOT NULL COMMENT '组合商品/套餐名称',
  `combo_price` decimal(12,2) NOT NULL,
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='组合商品主表';
CREATE TABLE IF NOT EXISTS `product_combo_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `combo_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `qty` int(11) NOT NULL DEFAULT '1',
  PRIMARY KEY (`id`),
  KEY `idx_combo` (`combo_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='组合商品明细';
CREATE TABLE IF NOT EXISTS `product_practice` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `name` varchar(100) NOT NULL COMMENT '做法分类/做法（餐饮场景）',
  `parent_id` bigint(20) DEFAULT '0',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品做法分类';
CREATE TABLE IF NOT EXISTS `product_price` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `price_type` tinyint(4) NOT NULL COMMENT '1零售价 2会员价 3等级价 4促销价',
  `level_id` bigint(20) DEFAULT NULL COMMENT '会员等级ID（等级价时）',
  `price` decimal(12,2) NOT NULL,
  `effective_from` datetime DEFAULT NULL,
  `effective_to` datetime DEFAULT NULL,
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`),
  KEY `idx_store_product_type` (`store_id`,`product_id`,`price_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品价格方案';
CREATE TABLE IF NOT EXISTS `product_unit` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `name` varchar(50) NOT NULL COMMENT '如 瓶/盒/袋/册',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品单位';
CREATE TABLE IF NOT EXISTS `promotion` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `name` varchar(100) NOT NULL COMMENT '促销方案名称',
  `type` tinyint(4) NOT NULL COMMENT '1折扣 2满减 3满赠 4第二件半价 5特价',
  `scope` tinyint(4) DEFAULT '1' COMMENT '1全店 2指定商品 3指定类别',
  `rule_json` json NOT NULL COMMENT '促销规则JSON',
  `start_time` datetime NOT NULL,
  `end_time` datetime NOT NULL,
  `status` tinyint(4) DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_store_status_time` (`store_id`,`status`,`start_time`,`end_time`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='促销方案主表';
CREATE TABLE IF NOT EXISTS `promotion_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `promotion_id` bigint(20) NOT NULL,
  `product_id` bigint(20) DEFAULT NULL,
  `category_id` bigint(20) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_promotion` (`promotion_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='促销适用商品/类别';
CREATE TABLE IF NOT EXISTS `purchase_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `order_no` varchar(50) NOT NULL,
  `supplier_id` bigint(20) NOT NULL,
  `order_date` date NOT NULL,
  `total_qty` decimal(12,3) DEFAULT '0.000',
  `total_amount` decimal(12,2) DEFAULT '0.00',
  `received_amount` decimal(12,2) DEFAULT '0.00' COMMENT '已入库金额',
  `status` tinyint(4) DEFAULT '1' COMMENT '1待入库 2部分入库 3已入库 4已取消',
  `audited` tinyint(4) DEFAULT '0' COMMENT '是否审核 0未审核 1已审核',
  `operator_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_no` (`order_no`),
  KEY `idx_store_supplier` (`store_id`,`supplier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='采购订单主表';
CREATE TABLE IF NOT EXISTS `purchase_order_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `order_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `qty` decimal(12,3) NOT NULL,
  `received_qty` decimal(12,3) DEFAULT '0.000',
  `price` decimal(12,2) NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='采购订单明细';
CREATE TABLE IF NOT EXISTS `purchase_return` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `return_no` varchar(50) NOT NULL,
  `supplier_id` bigint(20) NOT NULL,
  `related_no` varchar(50) DEFAULT NULL COMMENT '关联采购入库单',
  `total_amount` decimal(12,2) DEFAULT '0.00',
  `status` tinyint(4) DEFAULT '2',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_return_no` (`return_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='采购退货主表';
CREATE TABLE IF NOT EXISTS `purchase_return_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `return_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `qty` decimal(12,3) NOT NULL,
  `price` decimal(12,2) NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_return` (`return_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='采购退货明细';
CREATE TABLE IF NOT EXISTS `rpt_daily_store` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `stat_date` date NOT NULL,
  `order_count` int(11) DEFAULT '0' COMMENT '订单数',
  `sale_qty` decimal(12,3) DEFAULT '0.000' COMMENT '销售件数',
  `sale_amount` decimal(12,2) DEFAULT '0.00' COMMENT '营业额',
  `refund_amount` decimal(12,2) DEFAULT '0.00',
  `discount_amount` decimal(12,2) DEFAULT '0.00',
  `cost_amount` decimal(12,2) DEFAULT '0.00',
  `profit_amount` decimal(12,2) DEFAULT '0.00' COMMENT '毛利',
  `member_amount` decimal(12,2) DEFAULT '0.00' COMMENT '会员消费额',
  `new_members` int(11) DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_date` (`store_id`,`stat_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='门店营业日报';
CREATE TABLE IF NOT EXISTS `rpt_inventory_summary` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `stat_date` date NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `begin_qty` decimal(12,3) DEFAULT '0.000',
  `in_qty` decimal(12,3) DEFAULT '0.000',
  `out_qty` decimal(12,3) DEFAULT '0.000',
  `end_qty` decimal(12,3) DEFAULT '0.000',
  `cost_amount` decimal(12,2) DEFAULT '0.00',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_date_product` (`store_id`,`stat_date`,`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='进销存汇总宽表';
CREATE TABLE IF NOT EXISTS `rpt_sales_flow` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `flow_date` date NOT NULL,
  `order_no` varchar(50) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `product_name` varchar(200) DEFAULT NULL,
  `category_id` bigint(20) DEFAULT NULL,
  `brand_id` bigint(20) DEFAULT NULL,
  `qty` decimal(12,3) DEFAULT '0.000',
  `amount` decimal(12,2) DEFAULT '0.00',
  `cost_amount` decimal(12,2) DEFAULT '0.00',
  `profit_amount` decimal(12,2) DEFAULT '0.00',
  `member_id` bigint(20) DEFAULT NULL,
  `source` varchar(30) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_store_date` (`store_id`,`flow_date`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='销售流水宽表（分析用）';
CREATE TABLE IF NOT EXISTS `sales_deposit` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `deposit_no` varchar(50) NOT NULL,
  `customer_name` varchar(50) DEFAULT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `items_json` json NOT NULL COMMENT '寄存商品JSON',
  `pickup_code` varchar(20) DEFAULT NULL COMMENT '取货码',
  `status` tinyint(4) DEFAULT '1' COMMENT '1寄存中 2已取货',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `pickup_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_deposit_no` (`deposit_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品寄存';
CREATE TABLE IF NOT EXISTS `sales_hold_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `hold_no` varchar(50) NOT NULL,
  `cashier_id` bigint(20) NOT NULL,
  `items_json` json NOT NULL COMMENT '挂单商品JSON',
  `total_amount` decimal(12,2) NOT NULL,
  `status` tinyint(4) DEFAULT '1' COMMENT '1挂单中 2已恢复 3已取消',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_hold_no` (`hold_no`),
  KEY `idx_store_cashier` (`store_id`,`cashier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='挂单';
CREATE TABLE IF NOT EXISTS `sales_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `order_no` varchar(50) NOT NULL COMMENT '订单号',
  `external_no` varchar(64) DEFAULT NULL COMMENT 'Win exe 本地单号（离线幂等键）',
  `shift_id` bigint(20) DEFAULT NULL COMMENT '所属班次',
  `cashier_id` bigint(20) NOT NULL COMMENT '收银员',
  `member_id` bigint(20) DEFAULT NULL COMMENT '会员ID，散客为NULL',
  `order_type` tinyint(4) DEFAULT '1' COMMENT '1门店零售 2网店订单 3外卖 4批发',
  `source` varchar(50) DEFAULT NULL COMMENT '来源：POS/小程序/美团',
  `total_qty` int(11) DEFAULT '0' COMMENT '商品总件数',
  `original_amount` decimal(12,2) DEFAULT '0.00' COMMENT '原价金额',
  `discount_amount` decimal(12,2) DEFAULT '0.00' COMMENT '优惠金额',
  `rounding_amount` decimal(12,2) DEFAULT '0.00' COMMENT '抹零金额',
  `payable_amount` decimal(12,2) NOT NULL COMMENT '应收金额',
  `paid_amount` decimal(12,2) DEFAULT '0.00' COMMENT '实收金额',
  `change_amount` decimal(12,2) DEFAULT '0.00' COMMENT '找零',
  `refunded_amount` decimal(12,2) DEFAULT '0.00' COMMENT '累计已退金额',
  `points_used` int(11) DEFAULT '0' COMMENT '使用积分',
  `points_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '积分抵扣金额',
  `points_rate` decimal(10,4) NOT NULL DEFAULT '0.0100' COMMENT '积分抵扣比例（元/分）',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1待支付 2已支付 3已退款 4已取消 5挂单',
  `payment_method` varchar(30) DEFAULT NULL COMMENT '微信/支付宝/现金/银行卡/储值',
  `paid_at` datetime DEFAULT NULL,
  `refunded_at` datetime DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `sync_status` tinyint(4) DEFAULT '1' COMMENT '1已同步 0离线待同步',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_no` (`order_no`),
  UNIQUE KEY `uk_store_external` (`store_id`,`external_no`),
  KEY `idx_store_time` (`store_id`,`created_at`),
  KEY `idx_member` (`member_id`),
  KEY `idx_shift` (`shift_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='销售订单主表';
CREATE TABLE IF NOT EXISTS `sales_order_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `order_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `product_name` varchar(200) NOT NULL COMMENT '商品名称快照',
  `barcode` varchar(64) DEFAULT NULL,
  `qty` decimal(12,3) NOT NULL COMMENT '数量（支持称重小数）',
  `unit_price` decimal(12,2) NOT NULL COMMENT '成交单价',
  `discount_rate` decimal(5,2) DEFAULT '100.00' COMMENT '折扣率%',
  `subtotal` decimal(12,2) NOT NULL COMMENT '小计',
  `cost_price` decimal(12,2) DEFAULT NULL COMMENT '成本价快照（毛利统计）',
  `is_presale` tinyint(4) DEFAULT '0' COMMENT '预售标记',
  `refund_qty` decimal(12,3) DEFAULT '0.000' COMMENT '已退数量',
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_id`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='销售订单明细';
CREATE TABLE IF NOT EXISTS `sales_payment` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `order_id` bigint(20) NOT NULL,
  `pay_no` varchar(64) NOT NULL COMMENT '支付流水号',
  `channel` varchar(30) NOT NULL COMMENT '支付通道 wechat/alipay/cash/card/balance',
  `channel_trade_no` varchar(100) DEFAULT NULL COMMENT '第三方交易号',
  `amount` decimal(12,2) NOT NULL COMMENT '支付金额',
  `refunded_amount` decimal(12,2) DEFAULT '0.00' COMMENT '累计已退金额',
  `status` tinyint(4) DEFAULT '1' COMMENT '1成功 2失败 3已全额退款 4部分退款',
  `paid_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pay_no` (`pay_no`),
  -- 注意：这里刻意不做 (channel, channel_trade_no) 唯一索引 ——
  -- 积分通道 Demo 模式对所有订单返回同一个固定交易号，唯一索引会把正常单挡住。
  -- 防重复入账改在代码层做（payment.service.ts：同订单 + 同交易号只许一条）。
  KEY `idx_order` (`order_id`),
  KEY `idx_channel_trade` (`channel_trade_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='支付流水';
-- P0-3 支付预登记：通道已扣款、本地记账失败时留痕，交易号不随事务回滚消失
CREATE TABLE IF NOT EXISTS `payment_pending` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `order_id` bigint(20) NOT NULL,
  `order_no` varchar(40) NOT NULL,
  `channel` varchar(30) NOT NULL COMMENT '支付通道',
  `channel_trade_no` varchar(100) NOT NULL COMMENT '通道交易号（对账凭证）',
  `amount` decimal(12,2) NOT NULL COMMENT '本笔金额',
  `status` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0预登记 1已记账 2记账失败待核对',
  `fail_reason` varchar(200) DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_trade` (`channel`,`channel_trade_no`),
  KEY `idx_order` (`order_id`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='支付预登记（通道已扣款、本地记账失败待核对）';
CREATE TABLE IF NOT EXISTS `sales_refund` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `refund_no` varchar(50) NOT NULL COMMENT '退款单号',
  `external_refund_no` varchar(64) DEFAULT NULL COMMENT 'Win端本地退款单号（幂等键）',
  `order_id` bigint(20) NOT NULL,
  `payment_id` bigint(20) DEFAULT NULL COMMENT '关联支付流水ID',
  `refund_type` tinyint(4) DEFAULT '1' COMMENT '1整单退 2部分退(按明细)',
  `amount` decimal(12,2) NOT NULL COMMENT '退款金额',
  `reason` varchar(200) DEFAULT NULL COMMENT '退款原因',
  `channel` varchar(30) DEFAULT NULL COMMENT '退款通道（原路退回）',
  `channel_refund_no` varchar(100) DEFAULT NULL COMMENT '通道退款交易号',
  `points_refund` int(11) DEFAULT '0' COMMENT '退回积分',
  `status` tinyint(4) DEFAULT '1' COMMENT '1申请中 2已通过 3已拒绝 4退款中 5已退款 6退款失败',
  `fail_reason` varchar(300) DEFAULT NULL COMMENT '退款失败原因',
  `audit_by` bigint(20) DEFAULT NULL COMMENT '审核人',
  `audit_time` datetime DEFAULT NULL COMMENT '审核时间',
  `operator_id` bigint(20) DEFAULT NULL COMMENT '申请人/操作员',
  `refunded_at` datetime DEFAULT NULL COMMENT '退款完成时间',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_refund_no` (`refund_no`),
  UNIQUE KEY `uk_store_external_refund` (`store_id`,`external_refund_no`),
  KEY `idx_order` (`order_id`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='退款单';
CREATE TABLE IF NOT EXISTS `sales_refund_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `refund_id` bigint(20) NOT NULL,
  `refund_no` varchar(50) NOT NULL,
  `order_item_id` bigint(20) NOT NULL COMMENT '原订单明细ID',
  `product_id` bigint(20) NOT NULL,
  `product_name` varchar(200) DEFAULT NULL,
  `refund_qty` decimal(12,3) NOT NULL COMMENT '退货数量',
  `unit_price` decimal(12,2) DEFAULT NULL COMMENT '退货单价',
  `amount` decimal(12,2) NOT NULL COMMENT '该明细退款金额',
  PRIMARY KEY (`id`),
  KEY `idx_refund` (`refund_id`),
  KEY `idx_order_item` (`order_item_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='退款单明细（部分退按商品逐项退）';
CREATE TABLE IF NOT EXISTS `settle_ledger` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `party_type` tinyint(4) NOT NULL,
  `party_id` bigint(20) NOT NULL,
  `change_type` tinyint(4) NOT NULL COMMENT '1增加往来 2结算核销',
  `amount` decimal(12,2) NOT NULL,
  `balance_after` decimal(12,2) NOT NULL,
  `related_no` varchar(50) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `remark` varchar(200) DEFAULT NULL,
  `statement_no` varchar(50) DEFAULT NULL COMMENT '核销时关联的结算单号',
  PRIMARY KEY (`id`),
  KEY `idx_party` (`store_id`,`party_type`,`party_id`),
  KEY `idx_statement_no` (`statement_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='往来账';
CREATE TABLE IF NOT EXISTS `settle_prepayment` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `party_type` tinyint(4) NOT NULL COMMENT '1供应商 2门店 3批发客户',
  `party_id` bigint(20) NOT NULL,
  `change_type` tinyint(4) NOT NULL COMMENT '1预收/预付 2扣减 3退回',
  `amount` decimal(12,2) NOT NULL,
  `balance_after` decimal(12,2) NOT NULL,
  `related_no` varchar(50) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_party` (`store_id`,`party_type`,`party_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='预收预付款变动';
CREATE TABLE IF NOT EXISTS `settle_statement` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `statement_no` varchar(50) NOT NULL,
  `party_type` tinyint(4) NOT NULL COMMENT '1供应商 2门店 3批发客户',
  `party_id` bigint(20) NOT NULL,
  `period_start` date NOT NULL,
  `period_end` date NOT NULL,
  `total_amount` decimal(12,2) DEFAULT '0.00' COMMENT '应付/应收金额',
  `deduct_amount` decimal(12,2) DEFAULT '0.00' COMMENT '扣款/返利',
  `settle_amount` decimal(12,2) DEFAULT '0.00' COMMENT '实际结算金额',
  `status` tinyint(4) DEFAULT '1' COMMENT '1待结算 2已结算',
  `settled_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_statement_no` (`statement_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='结算单主表（供应商/门店/批发）';
CREATE TABLE IF NOT EXISTS `settle_statement_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `statement_id` bigint(20) NOT NULL,
  `related_no` varchar(50) NOT NULL COMMENT '关联业务单号',
  `biz_date` date DEFAULT NULL,
  `amount` decimal(12,2) NOT NULL,
  `remark` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_statement` (`statement_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='结算单明细';
CREATE TABLE IF NOT EXISTS `stock_alert` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `alert_type` tinyint(4) NOT NULL COMMENT '1库存下限 2库存上限 3保质期',
  `current_value` varchar(50) DEFAULT NULL COMMENT '当前值',
  `threshold_value` varchar(50) DEFAULT NULL COMMENT '阈值',
  `status` tinyint(4) DEFAULT '1' COMMENT '1未处理 2已处理',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_store_type` (`store_id`,`alert_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='库存/效期预警';
CREATE TABLE IF NOT EXISTS `stock_change_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `change_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `batch_no` varchar(50) DEFAULT NULL,
  `qty` decimal(12,3) NOT NULL,
  `cost_price` decimal(12,2) DEFAULT '0.00',
  `amount` decimal(12,2) DEFAULT '0.00',
  PRIMARY KEY (`id`),
  KEY `idx_change` (`change_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='库存变动单明细';
CREATE TABLE IF NOT EXISTS `stock_change_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `change_no` varchar(50) NOT NULL COMMENT '单据号',
  `type` tinyint(4) NOT NULL COMMENT '1采购入库 2采购退货 3销售出库 4销售退单 5其他入库 6其他出库 7报损 8转仓出 9转仓入 10调价',
  `warehouse_id` bigint(20) NOT NULL,
  `to_warehouse_id` bigint(20) DEFAULT NULL COMMENT '转仓目标仓',
  `related_no` varchar(50) DEFAULT NULL COMMENT '关联业务单号',
  `total_qty` decimal(12,3) DEFAULT '0.000',
  `total_amount` decimal(12,2) DEFAULT '0.00',
  `status` tinyint(4) DEFAULT '2' COMMENT '1待审核 2已完成 3已作废',
  `operator_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_change_no` (`change_no`),
  KEY `idx_store_type_time` (`store_id`,`type`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='库存变动单主表（出入库统一）';
CREATE TABLE IF NOT EXISTS `stock_check` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `check_no` varchar(50) NOT NULL COMMENT '盘点单号',
  `check_type` tinyint(4) DEFAULT '1' COMMENT '1快速盘点 2全盘 3抽盘',
  `warehouse_id` bigint(20) NOT NULL,
  `check_date` datetime NOT NULL,
  `status` tinyint(4) DEFAULT '1' COMMENT '1盘点中 2已生成差异 3已处理 4已作废',
  `operator_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_check_no` (`check_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='盘点单主表';
CREATE TABLE IF NOT EXISTS `stock_check_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `check_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `book_qty` decimal(12,3) DEFAULT '0.000' COMMENT '账面数量',
  `actual_qty` decimal(12,3) DEFAULT '0.000' COMMENT '实盘数量',
  `diff_qty` decimal(12,3) DEFAULT '0.000' COMMENT '差异数量',
  PRIMARY KEY (`id`),
  KEY `idx_check` (`check_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='盘点单明细';
CREATE TABLE IF NOT EXISTS `store` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT COMMENT '主键',
  `company_id` bigint(20) NOT NULL COMMENT '所属企业',
  `name` varchar(100) NOT NULL COMMENT '门店名称',
  `code` varchar(50) NOT NULL COMMENT '门店编码',
  `type` tinyint(4) DEFAULT '2' COMMENT '1总部 2直营店 3加盟店 4配送中心',
  `phone` varchar(20) DEFAULT NULL,
  `address` varchar(200) DEFAULT NULL,
  `status` tinyint(4) DEFAULT '1' COMMENT '1营业中 0停业',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` int(11) NOT NULL DEFAULT '0' COMMENT '0=正常；删除时写入自身id（>0 即已删除），编码可回收',
  `mnemonic` varchar(50) DEFAULT NULL,
  `region` varchar(100) DEFAULT NULL,
  `category` varchar(50) DEFAULT NULL COMMENT '机构类别',
  `property` varchar(50) DEFAULT NULL,
  `parent_id` bigint(20) DEFAULT NULL,
  `supervisor` varchar(50) DEFAULT NULL,
  `distribution_center` varchar(100) DEFAULT NULL,
  `delivery_cycle` varchar(50) DEFAULT NULL,
  `delivery_days` int(11) DEFAULT '0',
  `use_flag` tinyint(4) DEFAULT '1',
  `allow_inout` tinyint(4) DEFAULT '0',
  `allow_retail` tinyint(4) DEFAULT '0',
  `allow_delivery` tinyint(4) DEFAULT '0',
  `negative_stock_mode` varchar(50) DEFAULT '同系统设置',
  `document_prefix` varchar(50) DEFAULT NULL,
  `rounding_mode` varchar(50) DEFAULT '同系统设置',
  `request_time_start` varchar(20) DEFAULT NULL,
  `request_time_end` varchar(20) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_company_code` (`company_id`,`code`,`is_deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='门店档案';
CREATE TABLE IF NOT EXISTS `supplier` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `name` varchar(100) NOT NULL,
  `code` varchar(50) DEFAULT NULL,
  `supplier_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '供应商类型 1经销 2代销 3联营 4租赁',
  `joint_deduct` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT '联营扣点%',
  `contact` varchar(50) DEFAULT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `address` varchar(200) DEFAULT NULL,
  `bank_account` varchar(100) DEFAULT NULL,
  `settlement_type` tinyint(4) DEFAULT '1' COMMENT '1现结 2月结 3代销',
  `status` tinyint(4) DEFAULT '1',
  `region` varchar(100) DEFAULT NULL,
  `mnemonic` varchar(50) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_supplier_type` (`supplier_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='供应商档案';
CREATE TABLE IF NOT EXISTS `sync_offline_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `external_no` varchar(64) NOT NULL COMMENT 'Win端本地单号',
  `payload` json NOT NULL COMMENT '离线订单完整JSON',
  `sync_status` tinyint(4) DEFAULT '0' COMMENT '0待同步 1已同步 2冲突 3失败',
  `fail_reason` varchar(300) DEFAULT NULL,
  `synced_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_external` (`store_id`,`external_no`),
  KEY `idx_status` (`sync_status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Win exe 离线订单同步队列';
CREATE TABLE IF NOT EXISTS `sync_push_log` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `client_id` varchar(100) DEFAULT NULL COMMENT 'Win客户端标识',
  `sync_type` varchar(50) DEFAULT NULL COMMENT 'products/members/prices/inventory',
  `version` varchar(50) DEFAULT NULL COMMENT '数据版本号',
  `push_status` tinyint(4) DEFAULT '1' COMMENT '1成功 0失败',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_store_type` (`store_id`,`sync_type`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='服务端向Win端下发基础数据记录';
CREATE TABLE IF NOT EXISTS `sys_config` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=全局配置',
  `config_key` varchar(100) NOT NULL,
  `config_value` varchar(500) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_key` (`store_id`,`config_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='系统参数配置（抹零/小票/离线/支付即会员等）';
CREATE TABLE IF NOT EXISTS `sys_operation_log` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) DEFAULT NULL,
  `user_id` bigint(20) DEFAULT NULL,
  `module` varchar(50) DEFAULT NULL,
  `operation` varchar(200) DEFAULT NULL,
  `method` varchar(200) DEFAULT NULL,
  `url` varchar(300) DEFAULT NULL,
  `ip` varchar(50) DEFAULT NULL,
  `params` text,
  `result` text,
  `success` tinyint(4) DEFAULT '1',
  `cost_ms` int(11) DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_store_time` (`store_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='操作日志';
CREATE TABLE IF NOT EXISTS `sys_permission` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `parent_id` bigint(20) DEFAULT '0',
  `name` varchar(100) NOT NULL COMMENT '权限/菜单名称（对齐功能清单）',
  `code` varchar(100) DEFAULT NULL COMMENT '权限标识 如 product:list',
  `type` tinyint(4) DEFAULT '1' COMMENT '1目录 2菜单 3按钮',
  `path` varchar(200) DEFAULT NULL COMMENT '前端路由/API路径',
  `icon` varchar(100) DEFAULT NULL,
  `sort` int(11) DEFAULT '0',
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='权限/菜单';
CREATE TABLE IF NOT EXISTS `sys_role` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `name` varchar(50) NOT NULL COMMENT '角色名称',
  `code` varchar(50) NOT NULL COMMENT '角色编码',
  `scope` tinyint(4) DEFAULT '2' COMMENT '1后台角色 2前台角色 3老板角色',
  `store_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `status` tinyint(4) DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='角色';
CREATE TABLE IF NOT EXISTS `sys_role_permission` (
  `role_id` bigint(20) NOT NULL,
  `permission_id` bigint(20) NOT NULL,
  PRIMARY KEY (`role_id`,`permission_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='角色权限关联';
CREATE TABLE IF NOT EXISTS `sys_user` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `username` varchar(50) NOT NULL COMMENT '登录账号',
  `password` varchar(100) NOT NULL COMMENT 'BCrypt 密码',
  `real_name` varchar(50) NOT NULL COMMENT '姓名',
  `phone` varchar(20) DEFAULT NULL,
  `store_id` bigint(20) DEFAULT NULL COMMENT '所属门店，NULL=总部用户',
  `user_type` tinyint(4) DEFAULT '2' COMMENT '1老板 2店员/收银员 3管理员',
  `status` tinyint(4) DEFAULT '1' COMMENT '1启用 0禁用',
  `last_login_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `created_by` bigint(20) DEFAULT NULL,
  `updated_by` bigint(20) DEFAULT NULL,
  `is_deleted` tinyint(4) DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_username` (`username`),
  KEY `idx_store` (`store_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户/员工';
CREATE TABLE IF NOT EXISTS `sys_user_role` (
  `user_id` bigint(20) NOT NULL,
  `role_id` bigint(20) NOT NULL,
  PRIMARY KEY (`user_id`,`role_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户角色关联';
CREATE TABLE IF NOT EXISTS `warehouse` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '所属门店，0=总部仓',
  `name` varchar(100) NOT NULL COMMENT '仓库名称',
  `code` varchar(50) NOT NULL,
  `type` tinyint(4) DEFAULT '1' COMMENT '1普通仓 2门店仓',
  `is_default` tinyint(4) NOT NULL DEFAULT '0' COMMENT '是否门店主仓 1是 0否',
  `status` tinyint(4) DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) DEFAULT '0',
  `category` varchar(50) DEFAULT '常温仓',
  `area` decimal(10,2) DEFAULT NULL,
  `manager` varchar(50) DEFAULT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `address` varchar(200) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_code` (`store_id`,`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='仓库档案';
CREATE TABLE IF NOT EXISTS `warehouse_location` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `warehouse_id` bigint(20) NOT NULL,
  `code` varchar(50) NOT NULL COMMENT '库位号',
  `name` varchar(100) DEFAULT NULL,
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wh_code` (`warehouse_id`,`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='库位';
CREATE TABLE IF NOT EXISTS `wholesale_customer` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `name` varchar(100) NOT NULL,
  `code` varchar(50) DEFAULT NULL,
  `area` varchar(100) DEFAULT NULL COMMENT '客户区域',
  `level` varchar(50) DEFAULT NULL COMMENT '客户等级',
  `contact` varchar(50) DEFAULT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `balance` decimal(12,2) DEFAULT '0.00' COMMENT '预收款余额',
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发客户档案';
CREATE TABLE IF NOT EXISTS `wholesale_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `order_no` varchar(50) NOT NULL,
  `customer_id` bigint(20) NOT NULL,
  `total_qty` decimal(12,3) DEFAULT '0.000',
  `total_amount` decimal(12,2) DEFAULT '0.00',
  `cost_amount` decimal(12,2) DEFAULT '0.00',
  `profit_amount` decimal(12,2) DEFAULT '0.00' COMMENT '毛利',
  `status` tinyint(4) DEFAULT '1' COMMENT '1待发货 2已发货 3已完成 4已退货 5已取消',
  `operator_id` bigint(20) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wholesale_no` (`order_no`),
  KEY `idx_store_customer` (`store_id`,`customer_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发订单主表';
CREATE TABLE IF NOT EXISTS `wholesale_order_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `order_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `product_name` varchar(200) DEFAULT NULL,
  `qty` decimal(12,3) NOT NULL,
  `price` decimal(12,2) NOT NULL,
  `cost_price` decimal(12,2) DEFAULT NULL,
  `amount` decimal(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发订单明细';
CREATE TABLE IF NOT EXISTS `wholesale_return` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `return_no` varchar(50) NOT NULL,
  `customer_id` bigint(20) NOT NULL,
  `related_no` varchar(50) DEFAULT NULL,
  `total_amount` decimal(12,2) DEFAULT '0.00',
  `status` tinyint(4) DEFAULT '2',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_ws_return_no` (`return_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发退货主表';
CREATE TABLE IF NOT EXISTS `wholesale_return_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `return_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `qty` decimal(12,3) NOT NULL,
  `price` decimal(12,2) NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_return` (`return_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发退货明细';

-- =====================================================================
--  第二部分 / 基础数据
--  用户 4 / 角色 5 / 权限 14 / 角色权限 50 / 系统参数 23
--  门店 4 / 仓库 5 / 库位 2 / 付款方式 8 / 计量单位 6 / 会员等级 4
-- =====================================================================

INSERT IGNORE INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES (100,0,'收银业务',NULL,1,NULL,NULL,1,1);
INSERT IGNORE INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES (101,100,'前台收银','pos:cashier',2,NULL,NULL,1,1);
INSERT IGNORE INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES (102,100,'订单查询','order:list',2,NULL,NULL,2,1);
INSERT IGNORE INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES (103,100,'交班管理','shift:list',2,NULL,NULL,3,1);
INSERT IGNORE INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES (200,0,'商品与会员',NULL,1,NULL,NULL,2,1);
INSERT IGNORE INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES (201,200,'商品档案','product:list',2,NULL,NULL,1,1);
INSERT IGNORE INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES (202,200,'会员管理','member:list',2,NULL,NULL,2,1);
INSERT IGNORE INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES (300,0,'供应链',NULL,1,NULL,NULL,3,1);
INSERT IGNORE INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES (301,300,'库存管理','inventory:list',2,NULL,NULL,1,1);
INSERT IGNORE INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES (302,300,'采购管理','purchase:list',2,NULL,NULL,2,1);
INSERT IGNORE INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES (303,300,'批发管理','wholesale:list',2,NULL,NULL,3,1);
INSERT IGNORE INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES (400,0,'分析与设置',NULL,1,NULL,NULL,4,1);
INSERT IGNORE INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES (401,400,'决策分析','report:view',2,NULL,NULL,1,1);
INSERT IGNORE INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES (402,400,'系统设置','system:config',2,NULL,NULL,2,1);

INSERT IGNORE INTO `sys_role` (`id`, `name`, `code`, `scope`, `store_id`, `remark`, `status`, `created_at`, `updated_at`, `is_deleted`) VALUES (1,'超级管理员','ADMIN',3,NULL,'全系统权限',1,'2026-12-14 12:41:27','2026-12-14 12:41:27',0);
INSERT IGNORE INTO `sys_role` (`id`, `name`, `code`, `scope`, `store_id`, `remark`, `status`, `created_at`, `updated_at`, `is_deleted`) VALUES (2,'老板','BOSS',3,1,'老板角色，可查看报表',1,'2026-12-14 12:41:27','2026-12-14 12:41:27',0);
INSERT IGNORE INTO `sys_role` (`id`, `name`, `code`, `scope`, `store_id`, `remark`, `status`, `created_at`, `updated_at`, `is_deleted`) VALUES (3,'店长','STORE_MANAGER',1,1,'门店管理',1,'2026-12-14 12:41:27','2026-12-14 12:41:27',0);
INSERT IGNORE INTO `sys_role` (`id`, `name`, `code`, `scope`, `store_id`, `remark`, `status`, `created_at`, `updated_at`, `is_deleted`) VALUES (4,'收银员','CASHIER',2,1,'前台收银',1,'2026-12-14 12:41:27','2026-12-14 12:41:27',0);
INSERT IGNORE INTO `sys_role` (`id`, `name`, `code`, `scope`, `store_id`, `remark`, `status`, `created_at`, `updated_at`, `is_deleted`) VALUES (5,'库管','STOCK_KEEPER',1,1,'库存盘点采购',1,'2026-12-14 12:41:27','2026-12-14 12:41:27',0);

INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (1,100);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (1,101);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (1,102);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (1,103);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (1,200);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (1,201);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (1,202);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (1,300);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (1,301);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (1,302);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (1,303);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (1,400);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (1,401);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (1,402);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (2,100);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (2,102);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (2,200);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (2,202);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (2,400);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (2,401);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (3,100);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (3,101);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (3,102);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (3,103);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (3,200);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (3,201);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (3,202);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (3,300);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (3,301);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (3,302);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (3,303);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (3,400);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (3,401);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (3,402);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (4,100);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (4,101);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (4,102);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (4,103);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (4,200);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (4,201);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (4,202);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (4,301);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (5,100);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (5,102);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (5,200);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (5,201);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (5,300);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (5,301);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (5,302);
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (5,303);

INSERT IGNORE INTO `sys_user` (`id`, `username`, `password`, `real_name`, `phone`, `store_id`, `user_type`, `status`, `last_login_at`, `created_at`, `updated_at`, `created_by`, `updated_by`, `is_deleted`) VALUES (1,'admin','$2a$10$N.zmdr9k7uOCQb376NoUnuTJ8iAt6Z5EHsM8lE9lBOsl7iKTVKIUi','系统管理员','',NULL,3,1,'2026-12-14 19:51:01','2026-12-14 12:41:27','2026-12-14 19:51:01',NULL,NULL,0);
INSERT IGNORE INTO `sys_user` (`id`, `username`, `password`, `real_name`, `phone`, `store_id`, `user_type`, `status`, `last_login_at`, `created_at`, `updated_at`, `created_by`, `updated_by`, `is_deleted`) VALUES (2,'boss','$2a$10$N.zmdr9k7uOCQb376NoUnuTJ8iAt6Z5EHsM8lE9lBOsl7iKTVKIUi','张老板','13900000000',1,1,1,NULL,'2026-12-14 12:41:27','2026-12-14 12:41:27',NULL,NULL,0);
INSERT IGNORE INTO `sys_user` (`id`, `username`, `password`, `real_name`, `phone`, `store_id`, `user_type`, `status`, `last_login_at`, `created_at`, `updated_at`, `created_by`, `updated_by`, `is_deleted`) VALUES (3,'cashier01','$2a$10$N.zmdr9k7uOCQb376NoUnuTJ8iAt6Z5EHsM8lE9lBOsl7iKTVKIUi','张小明','13700000000',1,2,1,'2026-12-14 16:24:46','2026-12-14 12:41:27','2026-12-14 16:24:46',NULL,NULL,0);
INSERT IGNORE INTO `sys_user` (`id`, `username`, `password`, `real_name`, `phone`, `store_id`, `user_type`, `status`, `last_login_at`, `created_at`, `updated_at`, `created_by`, `updated_by`, `is_deleted`) VALUES (4,'stock01','$2a$10$N.zmdr9k7uOCQb376NoUnuTJ8iAt6Z5EHsM8lE9lBOsl7iKTVKIUi','李库管','13600000000',1,2,1,NULL,'2026-12-14 12:41:27','2026-12-14 12:41:27',NULL,NULL,0);

INSERT IGNORE INTO `sys_user_role` (`user_id`, `role_id`) VALUES (1,1);
INSERT IGNORE INTO `sys_user_role` (`user_id`, `role_id`) VALUES (2,2);
INSERT IGNORE INTO `sys_user_role` (`user_id`, `role_id`) VALUES (3,4);
INSERT IGNORE INTO `sys_user_role` (`user_id`, `role_id`) VALUES (4,5);

INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (1,0,'auto_rounding','false','自动抹零');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (2,0,'rounding_mode','0','0=不设置 1=舍去分 2=舍去角 3=四舍五入到角 4=四舍五入到元 5=零头不足阈值舍去');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (211,0,'rounding_free_yuan','0','零头阈值-元');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (212,0,'rounding_free_jiao','5','零头阈值-角');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (213,0,'rounding_free_fen','0','零头阈值-分');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (214,0,'rounding_apply_methods','cash','参与抹零的付款方式（逗号分隔的收款通道码）');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (3,0,'auto_print_receipt','true','支付后自动打印小票');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (4,0,'pay_as_member','false','支付即会员');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (5,0,'offline_pos_enabled','true','离线收银');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (6,0,'currency','CNY','币种');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (7,0,'payment_channels','wechat,alipay,cash,card,balance','启用的支付通道');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (8,0,'order_no_prefix','XS','销售单号前缀');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (9,1,'store_name','','门店名称');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (10,0,'productNameDuplicate','true','商品名称允许重复');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (11,0,'productSkuDuplicate','false','商品编码允许重复');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (12,0,'productBarcodeDuplicate','false','条码允许重复');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (13,0,'productBarcodeRequired','false','条码必须录入');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (14,0,'productCategoryRequired','false','商品类别必填');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (15,0,'productLeafCategoryRequired','false','必须选择末级类别');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (16,0,'productBrandRequired','false','品牌必填');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (17,0,'productUnitRequired','false','单位必填');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (18,0,'productCategoryMaxLevel','3','商品类别最大级数');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (19,0,'productCategoryNameDuplicate','false','同级类别名称允许重复');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (20,0,'productPriceGeCost','false','零售价不得低于进价');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (21,0,'productDefaultStatus','1','新增商品默认状态');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (43,0,'fresh_barcode_seq','00000','生鲜商品5位条码自增序号');
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (44,0,'productAllowNegativeStock','true','允许负库存销售');

INSERT IGNORE INTO `store` (`id`, `company_id`, `name`, `code`, `type`, `phone`, `address`, `status`, `created_at`, `updated_at`, `is_deleted`, `mnemonic`, `region`, `category`, `property`, `parent_id`, `supervisor`, `distribution_center`, `delivery_cycle`, `delivery_days`, `use_flag`, `allow_inout`, `allow_retail`, `allow_delivery`, `negative_stock_mode`, `document_prefix`, `rounding_mode`, `request_time_start`, `request_time_end`) VALUES (1,1,'','LX001',2,NULL,NULL,1,'2026-12-14 12:41:27','2026-12-14 17:45:03',0,NULL,NULL,'直营类别',NULL,3,NULL,NULL,NULL,0,1,1,1,1,'同系统设置',NULL,'同系统设置',NULL,NULL);
INSERT IGNORE INTO `store` (`id`, `company_id`, `name`, `code`, `type`, `phone`, `address`, `status`, `created_at`, `updated_at`, `is_deleted`, `mnemonic`, `region`, `category`, `property`, `parent_id`, `supervisor`, `distribution_center`, `delivery_cycle`, `delivery_days`, `use_flag`, `allow_inout`, `allow_retail`, `allow_delivery`, `negative_stock_mode`, `document_prefix`, `rounding_mode`, `request_time_start`, `request_time_end`) VALUES (2,1,'','LX002',2,'0539-7777777','临沂市兰山区',1,'2026-12-14 12:41:27','2026-12-14 17:45:03',0,NULL,NULL,NULL,NULL,3,NULL,NULL,NULL,0,1,1,1,1,'同系统设置',NULL,'同系统设置',NULL,NULL);
INSERT IGNORE INTO `store` (`id`, `company_id`, `name`, `code`, `type`, `phone`, `address`, `status`, `created_at`, `updated_at`, `is_deleted`, `mnemonic`, `region`, `category`, `property`, `parent_id`, `supervisor`, `distribution_center`, `delivery_cycle`, `delivery_days`, `use_flag`, `allow_inout`, `allow_retail`, `allow_delivery`, `negative_stock_mode`, `document_prefix`, `rounding_mode`, `request_time_start`, `request_time_end`) VALUES (3,1,'','HQ001',1,NULL,NULL,1,'2026-12-14 17:45:03','2026-12-14 17:45:03',0,'ZB','临沂','总部','直营',NULL,NULL,NULL,NULL,0,1,1,0,1,'同系统设置','HQ','同系统设置',NULL,NULL);
INSERT IGNORE INTO `store` (`id`, `company_id`, `name`, `code`, `type`, `phone`, `address`, `status`, `created_at`, `updated_at`, `is_deleted`, `mnemonic`, `region`, `category`, `property`, `parent_id`, `supervisor`, `distribution_center`, `delivery_cycle`, `delivery_days`, `use_flag`, `allow_inout`, `allow_retail`, `allow_delivery`, `negative_stock_mode`, `document_prefix`, `rounding_mode`, `request_time_start`, `request_time_end`) VALUES (7,1,'','TEST01',2,NULL,NULL,1,'2026-12-14 16:17:12','2026-12-14 16:17:19',1,NULL,'测试区','直营类别','直营店',NULL,NULL,NULL,NULL,0,1,0,0,0,'同系统设置',NULL,'同系统设置',NULL,NULL);

INSERT IGNORE INTO `warehouse` (`id`, `store_id`, `name`, `code`, `type`, `is_default`, `status`, `created_at`, `updated_at`, `is_deleted`, `category`, `area`, `manager`, `phone`, `address`, `remark`) VALUES (1,3,'总部中心仓','WH000',1,1,1,'2026-12-14 12:41:27','2026-12-14 17:50:42',0,'常温仓',NULL,NULL,NULL,NULL,NULL);
INSERT IGNORE INTO `warehouse` (`id`, `store_id`, `name`, `code`, `type`, `is_default`, `status`, `created_at`, `updated_at`, `is_deleted`, `category`, `area`, `manager`, `phone`, `address`, `remark`) VALUES (2,1,'罗庄店门店仓','WH001',2,1,1,'2026-12-14 12:41:27','2026-12-14 17:45:03',0,'常温仓',NULL,NULL,NULL,NULL,NULL);
INSERT IGNORE INTO `warehouse` (`id`, `store_id`, `name`, `code`, `type`, `is_default`, `status`, `created_at`, `updated_at`, `is_deleted`, `category`, `area`, `manager`, `phone`, `address`, `remark`) VALUES (3,2,'兰山店门店仓','WH002',2,1,1,'2026-12-14 12:41:27','2026-12-14 17:45:03',0,'常温仓',NULL,NULL,NULL,NULL,NULL);
INSERT IGNORE INTO `warehouse` (`id`, `store_id`, `name`, `code`, `type`, `is_default`, `status`, `created_at`, `updated_at`, `is_deleted`, `category`, `area`, `manager`, `phone`, `address`, `remark`) VALUES (4,1,'罗庄店冷藏仓','WH004',2,0,1,'2026-12-14 17:45:03','2026-12-14 17:45:03',0,'冷仓',NULL,'王冷库',NULL,NULL,NULL);
INSERT IGNORE INTO `warehouse` (`id`, `store_id`, `name`, `code`, `type`, `is_default`, `status`, `created_at`, `updated_at`, `is_deleted`, `category`, `area`, `manager`, `phone`, `address`, `remark`) VALUES (5,2,'兰山店冷藏仓','WH005',2,0,1,'2026-12-14 17:45:03','2026-12-14 17:45:03',0,'冷仓',NULL,'李冷库',NULL,NULL,NULL);

INSERT IGNORE INTO `warehouse_location` (`id`, `warehouse_id`, `code`, `name`, `status`) VALUES (1,2,'A-01','A区01位',1);
INSERT IGNORE INTO `warehouse_location` (`id`, `warehouse_id`, `code`, `name`, `status`) VALUES (2,2,'A-02','A区02位',1);

INSERT IGNORE INTO `payment_method` (`id`, `code`, `name`, `system_default`, `allow_recharge`, `show_pos`, `status`, `sort`, `remark`, `config_json`, `created_at`, `updated_at`, `is_deleted`) VALUES (1,'CASH','现金',1,0,1,1,1,NULL,NULL,'2026-12-14 15:50:20','2026-12-14 15:58:55',0);
INSERT IGNORE INTO `payment_method` (`id`, `code`, `name`, `system_default`, `allow_recharge`, `show_pos`, `status`, `sort`, `remark`, `config_json`, `created_at`, `updated_at`, `is_deleted`) VALUES (2,'MEMBER_CARD','会员卡',1,1,1,1,2,NULL,NULL,'2026-12-14 15:50:20','2026-12-14 16:24:34',0);
INSERT IGNORE INTO `payment_method` (`id`, `code`, `name`, `system_default`, `allow_recharge`, `show_pos`, `status`, `sort`, `remark`, `config_json`, `created_at`, `updated_at`, `is_deleted`) VALUES (3,'COUPON','优惠券',1,0,1,1,3,NULL,NULL,'2026-12-14 15:50:20','2026-12-14 15:50:20',0);
INSERT IGNORE INTO `payment_method` (`id`, `code`, `name`, `system_default`, `allow_recharge`, `show_pos`, `status`, `sort`, `remark`, `config_json`, `created_at`, `updated_at`, `is_deleted`) VALUES (4,'POINTS','积分',1,0,1,1,4,NULL,NULL,'2026-12-14 15:50:20','2026-12-14 15:50:20',0);
INSERT IGNORE INTO `payment_method` (`id`, `code`, `name`, `system_default`, `allow_recharge`, `show_pos`, `status`, `sort`, `remark`, `config_json`, `created_at`, `updated_at`, `is_deleted`) VALUES (5,'WECHAT','微信',1,1,1,1,5,NULL,NULL,'2026-12-14 15:50:20','2026-12-14 15:50:20',0);
INSERT IGNORE INTO `payment_method` (`id`, `code`, `name`, `system_default`, `allow_recharge`, `show_pos`, `status`, `sort`, `remark`, `config_json`, `created_at`, `updated_at`, `is_deleted`) VALUES (6,'ALIPAY','支付宝',1,1,1,1,6,NULL,NULL,'2026-12-14 15:50:20','2026-12-14 15:50:20',0);
INSERT IGNORE INTO `payment_method` (`id`, `code`, `name`, `system_default`, `allow_recharge`, `show_pos`, `status`, `sort`, `remark`, `config_json`, `created_at`, `updated_at`, `is_deleted`) VALUES (8,'JUCAI','巨彩付',1,0,1,1,7,NULL,'{\"mode\":\"demo\",\"api_url\":\"https://dev.jucaishangfu.com\",\"mch_no\":\"\",\"app_id\":\"\",\"secret\":\"\",\"term_id\":\"88888888\",\"business_source\":\"A007\",\"notify_url\":\"\",\"prod_api_url\":\"\"}','2026-12-14 16:19:56','2026-12-14 16:31:20',0);
INSERT IGNORE INTO `payment_method` (`id`, `code`, `name`, `system_default`, `allow_recharge`, `show_pos`, `status`, `sort`, `remark`, `config_json`, `created_at`, `updated_at`, `is_deleted`) VALUES (9,'CONGMINGPAY','聪明付款',1,0,1,1,8,NULL,'{\"mode\":\"demo\",\"api_url\":\"http://pay.congmingpay.com\",\"shop_id\":\"\",\"key\":\"\",\"device\":\"100101\",\"notify_url\":\"\",\"env\":\"sandbox\"}','2026-12-14 16:19:56','2026-12-14 16:31:20',0);

INSERT IGNORE INTO `product_unit` (`id`, `name`) VALUES (1,'瓶');
INSERT IGNORE INTO `product_unit` (`id`, `name`) VALUES (2,'盒');
INSERT IGNORE INTO `product_unit` (`id`, `name`) VALUES (3,'袋');
INSERT IGNORE INTO `product_unit` (`id`, `name`) VALUES (4,'册');
INSERT IGNORE INTO `product_unit` (`id`, `name`) VALUES (5,'个');
INSERT IGNORE INTO `product_unit` (`id`, `name`) VALUES (6,'千克');

INSERT IGNORE INTO `member_level` (`id`, `store_id`, `name`, `discount`, `point_rate`, `upgrade_amount`) VALUES (1,0,'普通',100.00,1.00,0.00);
INSERT IGNORE INTO `member_level` (`id`, `store_id`, `name`, `discount`, `point_rate`, `upgrade_amount`) VALUES (2,0,'银卡',95.00,1.20,1000.00);
INSERT IGNORE INTO `member_level` (`id`, `store_id`, `name`, `discount`, `point_rate`, `upgrade_amount`) VALUES (3,0,'金卡',90.00,1.50,5000.00);
INSERT IGNORE INTO `member_level` (`id`, `store_id`, `name`, `discount`, `point_rate`, `upgrade_amount`) VALUES (4,0,'钻石',85.00,2.00,20000.00);

INSERT IGNORE INTO `member_recharge_rule` (`id`, `store_id`, `name`, `recharge_amount`, `gift_amount`, `gift_points`, `status`) VALUES (1,0,'充500送50',500.00,50.00,500,1);
INSERT IGNORE INTO `member_recharge_rule` (`id`, `store_id`, `name`, `recharge_amount`, `gift_amount`, `gift_points`, `status`) VALUES (2,0,'充1000送150',1000.00,150.00,1200,1);

-- ---------------------------------------------------------------------
--  V1.2.4（2.33）新增：往来账余额表 + 退款渠道分摊表
--   往来余额从「读上一行 balance_after」改为独立余额行 + 行锁累加；
--   一笔退款可能涉及多个付款渠道（太米积分/微信/现金/储值），逐渠道记一条。
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `settle_account` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `party_type` tinyint(4) NOT NULL COMMENT '1供应商 2门店 3批发客户',
  `party_id` bigint(20) NOT NULL,
  `balance` decimal(14,2) NOT NULL DEFAULT '0.00' COMMENT '往来余额（与 settle_ledger.balance_after 同口径）',
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_party` (`store_id`,`party_type`,`party_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='往来账余额';

CREATE TABLE IF NOT EXISTS `sales_refund_payment` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `refund_id` bigint(20) NOT NULL,
  `refund_no` varchar(50) NOT NULL,
  `payment_id` bigint(20) NOT NULL COMMENT '对应 sales_payment.id',
  `channel` varchar(30) NOT NULL,
  `channel_trade_no` varchar(100) DEFAULT NULL COMMENT '原支付通道流水号',
  `amount` decimal(12,2) NOT NULL COMMENT '本渠道分摊退款金额',
  `status` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0待退 1已退 2失败 3通道处理中',
  `channel_refund_no` varchar(64) DEFAULT NULL,
  `fail_reason` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_refund_payment` (`refund_id`,`payment_id`),
  KEY `idx_payment` (`payment_id`),
  KEY `idx_refund` (`refund_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='退款渠道分摊';

SET FOREIGN_KEY_CHECKS = 1;

-- =====================================================================
--  安装完成
--  自检：
--    SELECT COUNT(*) FROM information_schema.tables
--     WHERE table_schema='jsh_pos';          -- 结果应为 76
--    SELECT username FROM sys_user;           -- 应有 admin 等账号
--  登录：admin / 123456
-- =====================================================================
