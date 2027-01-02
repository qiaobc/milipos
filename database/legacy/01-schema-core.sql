-- =============================================================
-- 聚商荟零售收银系统 - 核心域建表脚本（MySQL 8.0）
-- 覆盖：组织门店 / 系统权限 / 商品 / 交易支付 / 会员
-- 约定：
--   1. 主键 BIGINT AUTO_INCREMENT；金额 DECIMAL(12,2)
--   2. 所有业务表带 store_id 做多门店数据隔离（0 = 总部）
--   3. 单据采用「主表 + 明细表」结构
--   4. 统一审计字段：created_at / updated_at / created_by / updated_by / is_deleted
--   5. 逻辑外键（不建物理 FK），便于离线同步与后续分库
-- 执行顺序：01-schema-core.sql → 02-schema-supply.sql → 03-init-data.sql
-- =============================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE DATABASE IF NOT EXISTS `jsh_pos` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
USE `jsh_pos`;

-- =============================================================
-- 一、组织与门店
-- =============================================================

CREATE TABLE `company` (
  `id` BIGINT NOT NULL AUTO_INCREMENT COMMENT '主键',
  `name` VARCHAR(100) NOT NULL COMMENT '企业名称',
  `code` VARCHAR(50) NOT NULL COMMENT '企业编码',
  `contact` VARCHAR(50) DEFAULT NULL COMMENT '联系人',
  `phone` VARCHAR(20) DEFAULT NULL COMMENT '联系电话',
  `status` TINYINT DEFAULT 1 COMMENT '1启用 0停用',
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_code` (`code`)
) ENGINE=InnoDB COMMENT='企业/总部';

CREATE TABLE `store` (
  `id` BIGINT NOT NULL AUTO_INCREMENT COMMENT '主键',
  `company_id` BIGINT NOT NULL COMMENT '所属企业',
  `name` VARCHAR(100) NOT NULL COMMENT '机构名称',
  `code` VARCHAR(50) NOT NULL COMMENT '机构编码',
  `mnemonic` VARCHAR(50) DEFAULT NULL COMMENT '助记码',
  `region` VARCHAR(100) DEFAULT NULL COMMENT '机构区域',
  `category` VARCHAR(50) DEFAULT NULL COMMENT '机构类别',
  `type` TINYINT DEFAULT 2 COMMENT '机构类型 1总部 2直营店 3加盟店 4配送中心（总部全企业唯一）',
  `property` VARCHAR(50) DEFAULT NULL COMMENT '机构属性',
  `parent_id` BIGINT DEFAULT NULL COMMENT '上级机构',
  `supervisor` VARCHAR(50) DEFAULT NULL COMMENT '督导',
  `distribution_center` VARCHAR(100) DEFAULT NULL COMMENT '配送中心',
  `delivery_cycle` VARCHAR(50) DEFAULT NULL COMMENT '配送周期',
  `delivery_days` INT DEFAULT 0 COMMENT '送货天数',
  `phone` VARCHAR(20) DEFAULT NULL,
  `address` VARCHAR(200) DEFAULT NULL,
  `status` TINYINT DEFAULT 1 COMMENT '1使用 0停用',
  `use_flag` TINYINT DEFAULT 1 COMMENT '使用标志',
  `allow_inout` TINYINT DEFAULT 0 COMMENT '允许出入库',
  `allow_retail` TINYINT DEFAULT 0 COMMENT '允许零售',
  `allow_delivery` TINYINT DEFAULT 0 COMMENT '允许配送',
  `negative_stock_mode` VARCHAR(50) DEFAULT '同系统设置' COMMENT '负库存出库',
  `document_prefix` VARCHAR(50) DEFAULT NULL COMMENT '单据标识',
  `rounding_mode` VARCHAR(50) DEFAULT '同系统设置' COMMENT '零头处理方式',
  `request_time_start` VARCHAR(20) DEFAULT NULL COMMENT '要货时段起',
  `request_time_end` VARCHAR(20) DEFAULT NULL COMMENT '要货时段止',
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_company_code` (`company_id`, `code`)
) ENGINE=InnoDB COMMENT='门店/机构档案';

CREATE TABLE `warehouse` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0 COMMENT '所属门店，0=总部仓',
  `name` VARCHAR(100) NOT NULL COMMENT '仓库名称',
  `code` VARCHAR(50) NOT NULL,
  `type` TINYINT DEFAULT 1 COMMENT '1总部仓 2门店仓',
  `category` VARCHAR(50) DEFAULT '常温仓' COMMENT '常温仓/冷仓/素材仓等',
  `area` DECIMAL(10,2) DEFAULT NULL COMMENT '仓库面积(平方米)',
  `manager` VARCHAR(50) DEFAULT NULL COMMENT '负责人',
  `phone` VARCHAR(20) DEFAULT NULL COMMENT '联系电话',
  `address` VARCHAR(200) DEFAULT NULL COMMENT '仓库地址',
  `remark` VARCHAR(200) DEFAULT NULL COMMENT '备注',
  `status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_code` (`store_id`, `code`)
) ENGINE=InnoDB COMMENT='仓库档案';

CREATE TABLE `payment_method` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(50) NOT NULL COMMENT '付款方式编码',
  `name` VARCHAR(50) NOT NULL COMMENT '付款方式名称',
  `system_default` TINYINT DEFAULT 0 COMMENT '1系统默认，禁止改编码名称和删除',
  `allow_recharge` TINYINT DEFAULT 0 COMMENT '是否允许充值使用',
  `show_pos` TINYINT DEFAULT 1 COMMENT '是否在收银台显示',
  `status` TINYINT DEFAULT 1 COMMENT '1启用 0停用',
  `sort` INT DEFAULT 99,
  `remark` VARCHAR(200) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pay_code` (`code`)
) ENGINE=InnoDB COMMENT='付款方式档案';

CREATE TABLE `warehouse_location` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `warehouse_id` BIGINT NOT NULL,
  `code` VARCHAR(50) NOT NULL COMMENT '库位号',
  `name` VARCHAR(100) DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wh_code` (`warehouse_id`, `code`)
) ENGINE=InnoDB COMMENT='库位';

-- =============================================================
-- 二、系统与权限（RBAC）
-- =============================================================

CREATE TABLE `sys_user` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(50) NOT NULL COMMENT '登录账号',
  `password` VARCHAR(100) NOT NULL COMMENT 'BCrypt 密码',
  `real_name` VARCHAR(50) NOT NULL COMMENT '姓名',
  `phone` VARCHAR(20) DEFAULT NULL,
  `store_id` BIGINT DEFAULT NULL COMMENT '所属门店，NULL=总部用户',
  `user_type` TINYINT DEFAULT 2 COMMENT '1老板 2店员/收银员 3管理员',
  `status` TINYINT DEFAULT 1 COMMENT '1启用 0禁用',
  `last_login_at` DATETIME DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `created_by` BIGINT DEFAULT NULL,
  `updated_by` BIGINT DEFAULT NULL,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_username` (`username`),
  KEY `idx_store` (`store_id`)
) ENGINE=InnoDB COMMENT='用户/员工';

CREATE TABLE `sys_role` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(50) NOT NULL COMMENT '角色名称',
  `code` VARCHAR(50) NOT NULL COMMENT '角色编码',
  `scope` TINYINT DEFAULT 2 COMMENT '1后台角色 2前台角色 3老板角色',
  `store_id` BIGINT DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_code` (`code`)
) ENGINE=InnoDB COMMENT='角色';

CREATE TABLE `sys_permission` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `parent_id` BIGINT DEFAULT 0,
  `name` VARCHAR(100) NOT NULL COMMENT '权限/菜单名称（对齐功能清单）',
  `code` VARCHAR(100) DEFAULT NULL COMMENT '权限标识 如 product:list',
  `type` TINYINT DEFAULT 1 COMMENT '1目录 2菜单 3按钮',
  `path` VARCHAR(200) DEFAULT NULL COMMENT '前端路由/API路径',
  `icon` VARCHAR(100) DEFAULT NULL,
  `sort` INT DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB COMMENT='权限/菜单';

CREATE TABLE `sys_user_role` (
  `user_id` BIGINT NOT NULL,
  `role_id` BIGINT NOT NULL,
  PRIMARY KEY (`user_id`, `role_id`)
) ENGINE=InnoDB COMMENT='用户角色关联';

CREATE TABLE `sys_role_permission` (
  `role_id` BIGINT NOT NULL,
  `permission_id` BIGINT NOT NULL,
  PRIMARY KEY (`role_id`, `permission_id`)
) ENGINE=InnoDB COMMENT='角色权限关联';

CREATE TABLE `sys_config` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0 COMMENT '0=全局配置',
  `config_key` VARCHAR(100) NOT NULL,
  `config_value` VARCHAR(500) DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_key` (`store_id`, `config_key`)
) ENGINE=InnoDB COMMENT='系统参数配置（抹零/小票/离线/支付即会员等）';

CREATE TABLE `sys_operation_log` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT DEFAULT NULL,
  `user_id` BIGINT DEFAULT NULL,
  `module` VARCHAR(50) DEFAULT NULL,
  `operation` VARCHAR(200) DEFAULT NULL,
  `method` VARCHAR(200) DEFAULT NULL,
  `url` VARCHAR(300) DEFAULT NULL,
  `ip` VARCHAR(50) DEFAULT NULL,
  `params` TEXT,
  `result` TEXT,
  `success` TINYINT DEFAULT 1,
  `cost_ms` INT DEFAULT 0,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_store_time` (`store_id`, `created_at`)
) ENGINE=InnoDB COMMENT='操作日志';

-- =============================================================
-- 三、商品档案
-- =============================================================

CREATE TABLE `product_category` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `name` VARCHAR(100) NOT NULL,
  `code` VARCHAR(20) DEFAULT NULL COMMENT '类别编码，如 010101',
  `parent_id` BIGINT DEFAULT 0,
  `sort` INT DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_store_parent` (`store_id`, `parent_id`)
) ENGINE=InnoDB COMMENT='商品类别';

CREATE TABLE `brand` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(100) NOT NULL,
  `code` VARCHAR(50) DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB COMMENT='商品品牌';

CREATE TABLE `product_unit` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(50) NOT NULL COMMENT '如 瓶/盒/袋/册',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB COMMENT='商品单位';

CREATE TABLE `product` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0 COMMENT '0=总部商品，>0=门店专属商品',
  `sku` VARCHAR(64) NOT NULL COMMENT '商品编码',
  `name` VARCHAR(200) NOT NULL COMMENT '商品名称',
  `tags` VARCHAR(100) DEFAULT NULL COMMENT '名称标签，如 新品,生鲜',
  `short_name` VARCHAR(100) DEFAULT NULL COMMENT '简称/助记码',
  `mnemonic` VARCHAR(100) DEFAULT NULL COMMENT '助记码（拼音首字母）',
  `category_id` BIGINT DEFAULT NULL,
  `brand_id` BIGINT DEFAULT NULL,
  `supplier_id` BIGINT DEFAULT NULL COMMENT '供应商',
  `unit_id` BIGINT DEFAULT NULL,
  `spec` VARCHAR(100) DEFAULT NULL COMMENT '规格',
  `image` VARCHAR(255) DEFAULT NULL,
  `barcode` VARCHAR(64) DEFAULT NULL COMMENT '国际条码/主条码',
  `sale_price` DECIMAL(12,2) NOT NULL DEFAULT 0 COMMENT '零售价',
  `member_price` DECIMAL(12,2) DEFAULT NULL COMMENT '会员价',
  `cost_price` DECIMAL(12,2) DEFAULT NULL COMMENT '成本价',
  `purchase_factor` DECIMAL(10,4) DEFAULT 1 COMMENT '采购因子',
  `delivery_factor` DECIMAL(10,4) DEFAULT 1 COMMENT '配送因子',
  `wholesale_factor` DECIMAL(10,4) DEFAULT 1 COMMENT '批发因子',
  `is_presale` TINYINT DEFAULT 0 COMMENT '是否预售 1是',
  `is_weigh` TINYINT DEFAULT 0 COMMENT '是否称重商品 1是',
  `business_type` TINYINT DEFAULT 1 COMMENT '经营方式 1购销 2代销 3联营 4租赁',
  `price_type` TINYINT DEFAULT 1 COMMENT '计价方式 1普通 2称重 3计件',
  `display_flag` TINYINT DEFAULT 1 COMMENT '显示标识 1显示 0隐藏',
  `points_flag` TINYINT DEFAULT 1 COMMENT '积分标识 1积分 0不积分',
  `attr_fresh` TINYINT DEFAULT 0 COMMENT '商品属性：生鲜商品',
  `attr_daily` TINYINT DEFAULT 0 COMMENT '商品属性：日清商品',
  `attr_hot` TINYINT DEFAULT 0 COMMENT '商品属性：爆款商品',
  `english_name` VARCHAR(100) DEFAULT NULL COMMENT '英文名称',
  `packing_unit` VARCHAR(50) DEFAULT NULL COMMENT '包装单位',
  `stock_manage` TINYINT DEFAULT 0 COMMENT '库存管理',
  `joint_deduct` DECIMAL(10,2) DEFAULT 0 COMMENT '联营扣点%',
  `joint_promo_deduct` DECIMAL(10,2) DEFAULT 0 COMMENT '联营促销扣点%',
  `picking_group` VARCHAR(100) DEFAULT NULL COMMENT '拣货组',
  `origin` VARCHAR(100) DEFAULT NULL COMMENT '产地',
  `grade_flag` TINYINT DEFAULT 0 COMMENT '等级商品',
  `front_pricing` TINYINT DEFAULT 0 COMMENT '前台定价',
  `package_box` TINYINT DEFAULT 0 COMMENT '包装盒',
  `hidden_flag` TINYINT DEFAULT 0 COMMENT '商品隐藏',
  `bulk_flag` TINYINT DEFAULT 0 COMMENT '散装商品',
  `fixed_supplier` TINYINT DEFAULT 0 COMMENT '固定供应商',
  `processing_goods` TINYINT DEFAULT 0 COMMENT '加工商品',
  `min_sale_price` DECIMAL(12,2) DEFAULT NULL COMMENT '最低售价',
  `member_price1` DECIMAL(12,2) DEFAULT NULL COMMENT '会员价一',
  `member_price2` DECIMAL(12,2) DEFAULT NULL COMMENT '会员价二',
  `purchase_tax_rate` DECIMAL(10,4) DEFAULT 0 COMMENT '进货税率',
  `sales_tax_rate` DECIMAL(10,4) DEFAULT 0 COMMENT '销项税率',
  `enable_expiry` TINYINT DEFAULT 0 COMMENT '启用有效期管理',
  `expiry_alert_days` INT DEFAULT NULL COMMENT '失效预警天数',
  `daily_delivery` TINYINT DEFAULT 0 COMMENT '日配商品',
  `allow_points` TINYINT DEFAULT 1 COMMENT '允许商品积分',
  `points_per_item` DECIMAL(10,2) DEFAULT NULL COMMENT '一件商品积分',
  `tax_code` VARCHAR(100) DEFAULT NULL COMMENT '税收编码',
  `allow_gift` TINYINT DEFAULT 1 COMMENT '允许前台赠送',
  `commission_mode` TINYINT DEFAULT 1 COMMENT '营业员提成方式 1按比例 2按金额',
  `allow_manual_discount` TINYINT DEFAULT 0 COMMENT '允许前台手工折扣',
  `allow_member_discount` TINYINT DEFAULT 1 COMMENT '允许前台会员折扣',
  `commission_amount` DECIMAL(10,2) DEFAULT NULL COMMENT '营业员提成金额',
  `allow_manual_bargain` TINYINT DEFAULT 1 COMMENT '允许前台手工议价',
  `commission_ratio` DECIMAL(10,4) DEFAULT NULL COMMENT '营业员提成比例',
  `allow_return` TINYINT DEFAULT 1 COMMENT '允许前台退换货',
  `print_label` TINYINT DEFAULT 0 COMMENT '打印贴纸',
  `allow_sale` TINYINT DEFAULT 1 COMMENT '允许前台销售',
  `allow_change_price` TINYINT DEFAULT 1 COMMENT '允许前台调单价',
  `ingredients` TEXT COMMENT '商品成分',
  `remark1` VARCHAR(500) DEFAULT NULL COMMENT '备注一',
  `remark2` VARCHAR(500) DEFAULT NULL COMMENT '备注二',
  `remark3` VARCHAR(500) DEFAULT NULL COMMENT '备注三',
  `shelf_life_days` INT DEFAULT NULL COMMENT '保质期(天)，用于效期预警',
  `status` TINYINT DEFAULT 1 COMMENT '1上架 0下架',
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `created_by` BIGINT DEFAULT NULL,
  `updated_by` BIGINT DEFAULT NULL,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_sku` (`store_id`, `sku`),
  KEY `idx_barcode` (`barcode`),
  KEY `idx_name` (`name`),
  KEY `idx_store_cat` (`store_id`, `category_id`)
) ENGINE=InnoDB COMMENT='商品档案';

CREATE TABLE `product_barcode` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `product_id` BIGINT NOT NULL,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `barcode` VARCHAR(64) NOT NULL COMMENT '副条码/称重码',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_barcode` (`store_id`, `barcode`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB COMMENT='商品条码（一码多品/一品多码）';

CREATE TABLE `product_price` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `price_type` TINYINT NOT NULL COMMENT '1零售价 2会员价 3等级价 4促销价',
  `level_id` BIGINT DEFAULT NULL COMMENT '会员等级ID（等级价时）',
  `price` DECIMAL(12,2) NOT NULL,
  `effective_from` DATETIME DEFAULT NULL,
  `effective_to` DATETIME DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `idx_store_product_type` (`store_id`, `product_id`, `price_type`)
) ENGINE=InnoDB COMMENT='商品价格方案';

CREATE TABLE `product_combo` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `name` VARCHAR(100) NOT NULL COMMENT '组合商品/套餐名称',
  `combo_price` DECIMAL(12,2) NOT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB COMMENT='组合商品主表';

CREATE TABLE `product_combo_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `combo_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `qty` INT NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `idx_combo` (`combo_id`)
) ENGINE=InnoDB COMMENT='组合商品明细';

CREATE TABLE `product_practice` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `name` VARCHAR(100) NOT NULL COMMENT '做法分类/做法（餐饮场景）',
  `parent_id` BIGINT DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB COMMENT='商品做法分类';

-- =============================================================
-- 四、交易 / 收银
-- =============================================================

CREATE TABLE `cashier_shift` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `shift_no` VARCHAR(50) NOT NULL COMMENT '班次号',
  `cashier_id` BIGINT NOT NULL COMMENT '收银员',
  `open_time` DATETIME NOT NULL COMMENT '开班时间',
  `close_time` DATETIME DEFAULT NULL COMMENT '交班时间',
  `open_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '开班备用金',
  `close_amount` DECIMAL(12,2) DEFAULT NULL COMMENT '交班现金',
  `order_count` INT DEFAULT 0 COMMENT '班次订单数',
  `total_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '班次营业额',
  `status` TINYINT DEFAULT 1 COMMENT '1营业中 2已交班',
  `remark` VARCHAR(200) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_shift_no` (`shift_no`),
  KEY `idx_store_cashier` (`store_id`, `cashier_id`)
) ENGINE=InnoDB COMMENT='收银交班';

CREATE TABLE `sales_order` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `order_no` VARCHAR(50) NOT NULL COMMENT '订单号',
  `external_no` VARCHAR(64) DEFAULT NULL COMMENT 'Win exe 本地单号（离线幂等键）',
  `shift_id` BIGINT DEFAULT NULL COMMENT '所属班次',
  `cashier_id` BIGINT NOT NULL COMMENT '收银员',
  `member_id` BIGINT DEFAULT NULL COMMENT '会员ID，散客为NULL',
  `order_type` TINYINT DEFAULT 1 COMMENT '1门店零售 2网店订单 3外卖 4批发',
  `source` VARCHAR(50) DEFAULT NULL COMMENT '来源：POS/小程序/美团',
  `total_qty` INT DEFAULT 0 COMMENT '商品总件数',
  `original_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '原价金额',
  `discount_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '优惠金额',
  `rounding_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '抹零金额',
  `payable_amount` DECIMAL(12,2) NOT NULL COMMENT '应收金额',
  `paid_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '实收金额',
  `change_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '找零',
  `refunded_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '累计已退金额',
  `points_used` INT DEFAULT 0 COMMENT '使用积分',
  `status` TINYINT NOT NULL DEFAULT 1 COMMENT '1待支付 2已支付 3已退款 4已取消 5挂单',
  `payment_method` VARCHAR(30) DEFAULT NULL COMMENT '微信/支付宝/现金/银行卡/储值',
  `paid_at` DATETIME DEFAULT NULL,
  `refunded_at` DATETIME DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  `sync_status` TINYINT DEFAULT 1 COMMENT '1已同步 0离线待同步',
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_no` (`order_no`),
  UNIQUE KEY `uk_store_external` (`store_id`, `external_no`),
  KEY `idx_store_time` (`store_id`, `created_at`),
  KEY `idx_member` (`member_id`),
  KEY `idx_shift` (`shift_id`)
) ENGINE=InnoDB COMMENT='销售订单主表';

CREATE TABLE `sales_order_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `order_id` BIGINT NOT NULL,
  `store_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `product_name` VARCHAR(200) NOT NULL COMMENT '商品名称快照',
  `barcode` VARCHAR(64) DEFAULT NULL,
  `qty` DECIMAL(12,3) NOT NULL COMMENT '数量（支持称重小数）',
  `unit_price` DECIMAL(12,2) NOT NULL COMMENT '成交单价',
  `discount_rate` DECIMAL(5,2) DEFAULT 100 COMMENT '折扣率%',
  `subtotal` DECIMAL(12,2) NOT NULL COMMENT '小计',
  `cost_price` DECIMAL(12,2) DEFAULT NULL COMMENT '成本价快照（毛利统计）',
  `is_presale` TINYINT DEFAULT 0 COMMENT '预售标记',
  `refund_qty` DECIMAL(12,3) DEFAULT 0 COMMENT '已退数量',
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_id`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB COMMENT='销售订单明细';

CREATE TABLE `sales_payment` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `order_id` BIGINT NOT NULL,
  `pay_no` VARCHAR(64) NOT NULL COMMENT '支付流水号',
  `channel` VARCHAR(30) NOT NULL COMMENT '支付通道 wechat/alipay/cash/card/balance',
  `channel_trade_no` VARCHAR(100) DEFAULT NULL COMMENT '第三方交易号',
  `amount` DECIMAL(12,2) NOT NULL COMMENT '支付金额',
  `refunded_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '累计已退金额',
  `status` TINYINT DEFAULT 1 COMMENT '1成功 2失败 3已全额退款 4部分退款',
  `paid_at` DATETIME DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pay_no` (`pay_no`),
  KEY `idx_order` (`order_id`),
  KEY `idx_channel_trade` (`channel_trade_no`)
) ENGINE=InnoDB COMMENT='支付流水';

CREATE TABLE `sales_refund` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `refund_no` VARCHAR(50) NOT NULL COMMENT '退款单号',
  `external_refund_no` VARCHAR(64) DEFAULT NULL COMMENT 'Win端本地退款单号（幂等键）',
  `order_id` BIGINT NOT NULL,
  `payment_id` BIGINT DEFAULT NULL COMMENT '关联支付流水ID',
  `refund_type` TINYINT DEFAULT 1 COMMENT '1整单退 2部分退(按明细)',
  `amount` DECIMAL(12,2) NOT NULL COMMENT '退款金额',
  `reason` VARCHAR(200) DEFAULT NULL COMMENT '退款原因',
  `channel` VARCHAR(30) DEFAULT NULL COMMENT '退款通道（原路退回）',
  `channel_refund_no` VARCHAR(100) DEFAULT NULL COMMENT '通道退款交易号',
  `points_refund` INT DEFAULT 0 COMMENT '退回积分',
  `status` TINYINT DEFAULT 1 COMMENT '1申请中 2已通过 3已拒绝 4退款中 5已退款 6退款失败',
  `fail_reason` VARCHAR(300) DEFAULT NULL COMMENT '退款失败原因',
  `audit_by` BIGINT DEFAULT NULL COMMENT '审核人',
  `audit_time` DATETIME DEFAULT NULL COMMENT '审核时间',
  `operator_id` BIGINT DEFAULT NULL COMMENT '申请人/操作员',
  `refunded_at` DATETIME DEFAULT NULL COMMENT '退款完成时间',
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_refund_no` (`refund_no`),
  UNIQUE KEY `uk_store_external_refund` (`store_id`, `external_refund_no`),
  KEY `idx_order` (`order_id`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB COMMENT='退款单';

CREATE TABLE `sales_refund_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `refund_id` BIGINT NOT NULL,
  `refund_no` VARCHAR(50) NOT NULL,
  `order_item_id` BIGINT NOT NULL COMMENT '原订单明细ID',
  `product_id` BIGINT NOT NULL,
  `product_name` VARCHAR(200) DEFAULT NULL,
  `refund_qty` DECIMAL(12,3) NOT NULL COMMENT '退货数量',
  `unit_price` DECIMAL(12,2) DEFAULT NULL COMMENT '退货单价',
  `amount` DECIMAL(12,2) NOT NULL COMMENT '该明细退款金额',
  PRIMARY KEY (`id`),
  KEY `idx_refund` (`refund_id`),
  KEY `idx_order_item` (`order_item_id`)
) ENGINE=InnoDB COMMENT='退款单明细（部分退按商品逐项退）';

CREATE TABLE `sales_hold_order` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `hold_no` VARCHAR(50) NOT NULL,
  `cashier_id` BIGINT NOT NULL,
  `items_json` JSON NOT NULL COMMENT '挂单商品JSON',
  `total_amount` DECIMAL(12,2) NOT NULL,
  `status` TINYINT DEFAULT 1 COMMENT '1挂单中 2已恢复 3已取消',
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_hold_no` (`hold_no`),
  KEY `idx_store_cashier` (`store_id`, `cashier_id`)
) ENGINE=InnoDB COMMENT='挂单';

CREATE TABLE `sales_deposit` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `deposit_no` VARCHAR(50) NOT NULL,
  `customer_name` VARCHAR(50) DEFAULT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `items_json` JSON NOT NULL COMMENT '寄存商品JSON',
  `pickup_code` VARCHAR(20) DEFAULT NULL COMMENT '取货码',
  `status` TINYINT DEFAULT 1 COMMENT '1寄存中 2已取货',
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `pickup_at` DATETIME DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_deposit_no` (`deposit_no`)
) ENGINE=InnoDB COMMENT='商品寄存';

-- =============================================================
-- 五、会员
-- =============================================================

CREATE TABLE `member_level` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `name` VARCHAR(50) NOT NULL COMMENT '如 普通/银卡/金卡/钻石',
  `discount` DECIMAL(5,2) DEFAULT 100 COMMENT '等级折扣%',
  `point_rate` DECIMAL(5,2) DEFAULT 1 COMMENT '积分倍率',
  `upgrade_amount` DECIMAL(12,2) DEFAULT NULL COMMENT '升级门槛累计消费',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB COMMENT='会员等级';

CREATE TABLE `member_tag` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `name` VARCHAR(50) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB COMMENT='会员标签';

CREATE TABLE `member` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL COMMENT '开卡门店',
  `member_no` VARCHAR(50) NOT NULL COMMENT '会员编号',
  `name` VARCHAR(50) NOT NULL,
  `phone` VARCHAR(20) NOT NULL COMMENT '手机号（唯一识别）',
  `gender` TINYINT DEFAULT NULL,
  `birthday` DATE DEFAULT NULL,
  `level_id` BIGINT DEFAULT NULL,
  `card_no` VARCHAR(50) DEFAULT NULL COMMENT '会员卡号',
  `card_type` TINYINT DEFAULT 1 COMMENT '1电子卡 2实体卡 3ID卡',
  `tag_ids` VARCHAR(200) DEFAULT NULL COMMENT '标签ID，逗号分隔',
  `balance` DECIMAL(12,2) DEFAULT 0 COMMENT '储值余额',
  `points` INT DEFAULT 0 COMMENT '积分',
  `total_consumption` DECIMAL(12,2) DEFAULT 0 COMMENT '累计消费',
  `status` TINYINT DEFAULT 1 COMMENT '1正常 2冻结 3挂失',
  `open_store_id` BIGINT DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_member_no` (`store_id`, `member_no`),
  UNIQUE KEY `uk_store_phone` (`store_id`, `phone`),
  KEY `idx_card_no` (`card_no`),
  KEY `idx_phone` (`phone`)
) ENGINE=InnoDB COMMENT='会员档案';

CREATE TABLE `member_account_log` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `account_type` TINYINT NOT NULL COMMENT '1储值 2积分 3计次',
  `change_type` TINYINT NOT NULL COMMENT '1充值 2消费扣减 3调整增加 4调整减少 5退款',
  `amount` DECIMAL(12,2) DEFAULT NULL COMMENT '储值变动金额',
  `points` INT DEFAULT NULL COMMENT '积分变动',
  `times` INT DEFAULT NULL COMMENT '计次变动',
  `balance_after` DECIMAL(12,2) DEFAULT NULL,
  `points_after` INT DEFAULT NULL,
  `related_no` VARCHAR(50) DEFAULT NULL COMMENT '关联单号',
  `remark` VARCHAR(200) DEFAULT NULL,
  `operator_id` BIGINT DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_member` (`member_id`, `created_at`)
) ENGINE=InnoDB COMMENT='会员账户流水（储值/积分/计次）';

CREATE TABLE `member_recharge_rule` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `name` VARCHAR(100) NOT NULL COMMENT '如 充500送50',
  `recharge_amount` DECIMAL(12,2) NOT NULL,
  `gift_amount` DECIMAL(12,2) DEFAULT 0,
  `gift_points` INT DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB COMMENT='会员充值方案';

CREATE TABLE `member_count_plan` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `name` VARCHAR(100) NOT NULL COMMENT '计次项目 如 洗车10次卡',
  `total_times` INT NOT NULL,
  `price` DECIMAL(12,2) NOT NULL,
  `valid_days` INT DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB COMMENT='计次项目/方案';

CREATE TABLE `member_count_card` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `plan_id` BIGINT NOT NULL,
  `total_times` INT NOT NULL,
  `used_times` INT DEFAULT 0,
  `expire_date` DATE DEFAULT NULL,
  `status` TINYINT DEFAULT 1 COMMENT '1正常 2用完 3过期 4退卡',
  PRIMARY KEY (`id`),
  KEY `idx_member` (`member_id`)
) ENGINE=InnoDB COMMENT='会员计次卡';

CREATE TABLE `coupon` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `name` VARCHAR(100) NOT NULL COMMENT '电子券/优惠券名称',
  `type` TINYINT DEFAULT 1 COMMENT '1代金券 2折扣券 3兑换券',
  `face_value` DECIMAL(12,2) DEFAULT NULL,
  `discount` DECIMAL(5,2) DEFAULT NULL,
  `min_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '使用门槛',
  `valid_days` INT DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB COMMENT='优惠券方案';

CREATE TABLE `member_coupon` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `coupon_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `code` VARCHAR(50) DEFAULT NULL COMMENT '券码',
  `status` TINYINT DEFAULT 1 COMMENT '1未使用 2已使用 3已过期',
  `used_at` DATETIME DEFAULT NULL,
  `related_no` VARCHAR(50) DEFAULT NULL COMMENT '核销单号',
  `expire_date` DATE DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_member` (`member_id`)
) ENGINE=InnoDB COMMENT='会员持有优惠券/发放核销记录';

CREATE TABLE `gift_card` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `card_no` VARCHAR(50) NOT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  `balance` DECIMAL(12,2) NOT NULL,
  `status` TINYINT DEFAULT 1 COMMENT '1未售 2已售 3已用完',
  `sale_order_no` VARCHAR(50) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_card_no` (`card_no`)
) ENGINE=InnoDB COMMENT='礼品卡';

CREATE TABLE `plus_member` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `start_date` DATE NOT NULL,
  `expire_date` DATE NOT NULL,
  `status` TINYINT DEFAULT 1 COMMENT '1有效 2过期',
  PRIMARY KEY (`id`),
  KEY `idx_member` (`member_id`)
) ENGINE=InnoDB COMMENT='PLUS会员';

SET FOREIGN_KEY_CHECKS = 1;
