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



-- =============================================================
-- 一、组织与门店
-- =============================================================

CREATE TABLE `company` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(100) NOT NULL,
  `code` VARCHAR(50) NOT NULL,
  `contact` VARCHAR(50) DEFAULT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `company_uk_code` (`code`)
);

CREATE TABLE `store` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `company_id` BIGINT NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `code` VARCHAR(50) NOT NULL,
  `mnemonic` VARCHAR(50) DEFAULT NULL,
  `region` VARCHAR(100) DEFAULT NULL,
  `type` TINYINT DEFAULT 2,
  `property` VARCHAR(50) DEFAULT NULL,
  `parent_id` BIGINT DEFAULT NULL,
  `supervisor` VARCHAR(50) DEFAULT NULL,
  `distribution_center` VARCHAR(100) DEFAULT NULL,
  `delivery_cycle` VARCHAR(50) DEFAULT NULL,
  `delivery_days` INT DEFAULT 0,
  `phone` VARCHAR(20) DEFAULT NULL,
  `address` VARCHAR(200) DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  `use_flag` TINYINT DEFAULT 1,
  `allow_inout` TINYINT DEFAULT 0,
  `allow_retail` TINYINT DEFAULT 0,
  `allow_delivery` TINYINT DEFAULT 0,
  `negative_stock_mode` VARCHAR(50) DEFAULT '同系统设置',
  `document_prefix` VARCHAR(50) DEFAULT NULL,
  `rounding_mode` VARCHAR(50) DEFAULT '同系统设置',
  `request_time_start` VARCHAR(20) DEFAULT NULL,
  `request_time_end` VARCHAR(20) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `store_uk_company_code` (`company_id`, `code`)
);

CREATE TABLE `warehouse` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `name` VARCHAR(100) NOT NULL,
  `code` VARCHAR(50) NOT NULL,
  `type` TINYINT DEFAULT 1,
  `category` VARCHAR(50) DEFAULT '常温仓',
  `area` DECIMAL(10,2) DEFAULT NULL,
  `manager` VARCHAR(50) DEFAULT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `address` VARCHAR(200) DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `warehouse_uk_store_code` (`store_id`, `code`)
);

CREATE TABLE `payment_method` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(50) NOT NULL,
  `name` VARCHAR(50) NOT NULL,
  `system_default` TINYINT DEFAULT 0,
  `allow_recharge` TINYINT DEFAULT 0,
  `show_pos` TINYINT DEFAULT 1,
  `status` TINYINT DEFAULT 1,
  `sort` INT DEFAULT 99,
  `remark` VARCHAR(200) DEFAULT NULL,
  `config_json` TEXT DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `payment_method_uk_code` (`code`)
);

CREATE TABLE `warehouse_location` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `warehouse_id` BIGINT NOT NULL,
  `code` VARCHAR(50) NOT NULL,
  `name` VARCHAR(100) DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `warehouse_location_uk_wh_code` (`warehouse_id`, `code`)
);

-- =============================================================
-- 二、系统与权限（RBAC）
-- =============================================================

CREATE TABLE `sys_user` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(50) NOT NULL,
  `password` VARCHAR(100) NOT NULL,
  `real_name` VARCHAR(50) NOT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `store_id` BIGINT DEFAULT NULL,
  `user_type` TINYINT DEFAULT 2,
  `status` TINYINT DEFAULT 1,
  `last_login_at` DATETIME DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `created_by` BIGINT DEFAULT NULL,
  `updated_by` BIGINT DEFAULT NULL,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `sys_user_uk_username` (`username`),
  KEY `sys_user_idx_store` (`store_id`)
);

CREATE TABLE `sys_role` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(50) NOT NULL,
  `code` VARCHAR(50) NOT NULL,
  `scope` TINYINT DEFAULT 2,
  `store_id` BIGINT DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `sys_role_uk_code` (`code`)
);

CREATE TABLE `sys_permission` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `parent_id` BIGINT DEFAULT 0,
  `name` VARCHAR(100) NOT NULL,
  `code` VARCHAR(100) DEFAULT NULL,
  `type` TINYINT DEFAULT 1,
  `path` VARCHAR(200) DEFAULT NULL,
  `icon` VARCHAR(100) DEFAULT NULL,
  `sort` INT DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
);

CREATE TABLE `sys_user_role` (
  `user_id` BIGINT NOT NULL,
  `role_id` BIGINT NOT NULL,
  PRIMARY KEY (`user_id`, `role_id`)
);

CREATE TABLE `sys_role_permission` (
  `role_id` BIGINT NOT NULL,
  `permission_id` BIGINT NOT NULL,
  PRIMARY KEY (`role_id`, `permission_id`)
);

CREATE TABLE `sys_config` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `config_key` VARCHAR(100) NOT NULL,
  `config_value` VARCHAR(500) DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `sys_config_uk_store_key` (`store_id`, `config_key`)
);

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
  KEY `sys_operation_log_idx_store_time` (`store_id`, `created_at`)
);

-- =============================================================
-- 三、商品档案
-- =============================================================

CREATE TABLE `product_category` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `name` VARCHAR(100) NOT NULL,
  `parent_id` BIGINT DEFAULT 0,
  `sort` INT DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `product_category_idx_store_parent` (`store_id`, `parent_id`)
);

CREATE TABLE `brand` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(100) NOT NULL,
  `code` VARCHAR(50) DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
);

CREATE TABLE `product_unit` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(50) NOT NULL,
  PRIMARY KEY (`id`)
);

CREATE TABLE `product` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `sku` VARCHAR(64) NOT NULL,
  `name` VARCHAR(200) NOT NULL,
  `short_name` VARCHAR(100) DEFAULT NULL,
  `category_id` BIGINT DEFAULT NULL,
  `brand_id` BIGINT DEFAULT NULL,
  `unit_id` BIGINT DEFAULT NULL,
  `spec` VARCHAR(100) DEFAULT NULL,
  `image` VARCHAR(255) DEFAULT NULL,
  `barcode` VARCHAR(64) DEFAULT NULL,
  `sale_price` DECIMAL(12,2) NOT NULL DEFAULT 0,
  `member_price` DECIMAL(12,2) DEFAULT NULL,
  `cost_price` DECIMAL(12,2) DEFAULT NULL,
  `is_presale` TINYINT DEFAULT 0,
  `is_weigh` TINYINT DEFAULT 0,
  `shelf_life_days` INT DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `created_by` BIGINT DEFAULT NULL,
  `updated_by` BIGINT DEFAULT NULL,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `product_uk_store_sku` (`store_id`, `sku`),
  KEY `product_idx_barcode` (`barcode`),
  KEY `product_idx_name` (`name`),
  KEY `product_idx_store_cat` (`store_id`, `category_id`)
);

CREATE TABLE `product_barcode` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `product_id` BIGINT NOT NULL,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `barcode` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `product_barcode_uk_store_barcode` (`store_id`, `barcode`),
  KEY `product_barcode_idx_product` (`product_id`)
);

CREATE TABLE `product_price` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `price_type` TINYINT NOT NULL,
  `level_id` BIGINT DEFAULT NULL,
  `price` DECIMAL(12,2) NOT NULL,
  `effective_from` DATETIME DEFAULT NULL,
  `effective_to` DATETIME DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `product_price_idx_store_product_type` (`store_id`, `product_id`, `price_type`)
);

CREATE TABLE `product_combo` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `name` VARCHAR(100) NOT NULL,
  `combo_price` DECIMAL(12,2) NOT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
);

CREATE TABLE `product_combo_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `combo_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `qty` INT NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `product_combo_item_idx_combo` (`combo_id`)
);

CREATE TABLE `product_practice` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `name` VARCHAR(100) NOT NULL,
  `parent_id` BIGINT DEFAULT 0,
  PRIMARY KEY (`id`)
);

-- =============================================================
-- 四、交易 / 收银
-- =============================================================

CREATE TABLE `cashier_shift` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `shift_no` VARCHAR(50) NOT NULL,
  `cashier_id` BIGINT NOT NULL,
  `open_time` DATETIME NOT NULL,
  `close_time` DATETIME DEFAULT NULL,
  `open_amount` DECIMAL(12,2) DEFAULT 0,
  `close_amount` DECIMAL(12,2) DEFAULT NULL,
  `order_count` INT DEFAULT 0,
  `total_amount` DECIMAL(12,2) DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  `remark` VARCHAR(200) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `cashier_shift_uk_shift_no` (`shift_no`),
  KEY `cashier_shift_idx_store_cashier` (`store_id`, `cashier_id`)
);

CREATE TABLE `sales_order` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `order_no` VARCHAR(50) NOT NULL,
  `external_no` VARCHAR(64) DEFAULT NULL,
  `shift_id` BIGINT DEFAULT NULL,
  `cashier_id` BIGINT NOT NULL,
  `member_id` BIGINT DEFAULT NULL,
  `order_type` TINYINT DEFAULT 1,
  `source` VARCHAR(50) DEFAULT NULL,
  `total_qty` INT DEFAULT 0,
  `original_amount` DECIMAL(12,2) DEFAULT 0,
  `discount_amount` DECIMAL(12,2) DEFAULT 0,
  `rounding_amount` DECIMAL(12,2) DEFAULT 0,
  `payable_amount` DECIMAL(12,2) NOT NULL,
  `paid_amount` DECIMAL(12,2) DEFAULT 0,
  `change_amount` DECIMAL(12,2) DEFAULT 0,
  `refunded_amount` DECIMAL(12,2) DEFAULT 0,
  `points_used` INT DEFAULT 0,
  `status` TINYINT NOT NULL DEFAULT 1,
  `payment_method` VARCHAR(30) DEFAULT NULL,
  `paid_at` DATETIME DEFAULT NULL,
  `refunded_at` DATETIME DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  `sync_status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `sales_order_uk_order_no` (`order_no`),
  UNIQUE KEY `sales_order_uk_store_external` (`store_id`, `external_no`),
  KEY `sales_order_idx_store_time` (`store_id`, `created_at`),
  KEY `sales_order_idx_member` (`member_id`),
  KEY `sales_order_idx_shift` (`shift_id`)
);

CREATE TABLE `sales_order_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `order_id` BIGINT NOT NULL,
  `store_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `product_name` VARCHAR(200) NOT NULL,
  `barcode` VARCHAR(64) DEFAULT NULL,
  `qty` DECIMAL(12,3) NOT NULL,
  `unit_price` DECIMAL(12,2) NOT NULL,
  `discount_rate` DECIMAL(5,2) DEFAULT 100,
  `subtotal` DECIMAL(12,2) NOT NULL,
  `cost_price` DECIMAL(12,2) DEFAULT NULL,
  `is_presale` TINYINT DEFAULT 0,
  `refund_qty` DECIMAL(12,3) DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `sales_order_item_idx_order` (`order_id`),
  KEY `sales_order_item_idx_product` (`product_id`)
);

CREATE TABLE `sales_payment` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `order_id` BIGINT NOT NULL,
  `pay_no` VARCHAR(64) NOT NULL,
  `channel` VARCHAR(30) NOT NULL,
  `channel_trade_no` VARCHAR(100) DEFAULT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  `refunded_amount` DECIMAL(12,2) DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  `paid_at` DATETIME DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `sales_payment_uk_pay_no` (`pay_no`),
  KEY `sales_payment_idx_order` (`order_id`),
  KEY `sales_payment_idx_channel_trade` (`channel_trade_no`)
);

CREATE TABLE `sales_refund` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `refund_no` VARCHAR(50) NOT NULL,
  `external_refund_no` VARCHAR(64) DEFAULT NULL,
  `order_id` BIGINT NOT NULL,
  `payment_id` BIGINT DEFAULT NULL,
  `refund_type` TINYINT DEFAULT 1,
  `amount` DECIMAL(12,2) NOT NULL,
  `reason` VARCHAR(200) DEFAULT NULL,
  `channel` VARCHAR(30) DEFAULT NULL,
  `channel_refund_no` VARCHAR(100) DEFAULT NULL,
  `points_refund` INT DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  `fail_reason` VARCHAR(300) DEFAULT NULL,
  `audit_by` BIGINT DEFAULT NULL,
  `audit_time` DATETIME DEFAULT NULL,
  `operator_id` BIGINT DEFAULT NULL,
  `refunded_at` DATETIME DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `sales_refund_uk_refund_no` (`refund_no`),
  UNIQUE KEY `sales_refund_uk_store_external_refund` (`store_id`, `external_refund_no`),
  KEY `sales_refund_idx_order` (`order_id`),
  KEY `sales_refund_idx_status` (`status`)
);

CREATE TABLE `sales_refund_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `refund_id` BIGINT NOT NULL,
  `refund_no` VARCHAR(50) NOT NULL,
  `order_item_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `product_name` VARCHAR(200) DEFAULT NULL,
  `refund_qty` DECIMAL(12,3) NOT NULL,
  `unit_price` DECIMAL(12,2) DEFAULT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `sales_refund_item_idx_refund` (`refund_id`),
  KEY `sales_refund_item_idx_order_item` (`order_item_id`)
);

CREATE TABLE `sales_hold_order` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `hold_no` VARCHAR(50) NOT NULL,
  `cashier_id` BIGINT NOT NULL,
  `items_json` JSON NOT NULL,
  `total_amount` DECIMAL(12,2) NOT NULL,
  `status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `sales_hold_order_uk_hold_no` (`hold_no`),
  KEY `sales_hold_order_idx_store_cashier` (`store_id`, `cashier_id`)
);

CREATE TABLE `sales_deposit` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `deposit_no` VARCHAR(50) NOT NULL,
  `customer_name` VARCHAR(50) DEFAULT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `items_json` JSON NOT NULL,
  `pickup_code` VARCHAR(20) DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `pickup_at` DATETIME DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `sales_deposit_uk_deposit_no` (`deposit_no`)
);

-- =============================================================
-- 五、会员
-- =============================================================

CREATE TABLE `member_level` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `name` VARCHAR(50) NOT NULL,
  `discount` DECIMAL(5,2) DEFAULT 100,
  `point_rate` DECIMAL(5,2) DEFAULT 1,
  `upgrade_amount` DECIMAL(12,2) DEFAULT NULL,
  PRIMARY KEY (`id`)
);

CREATE TABLE `member_tag` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `name` VARCHAR(50) NOT NULL,
  PRIMARY KEY (`id`)
);

CREATE TABLE `member` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `member_no` VARCHAR(50) NOT NULL,
  `name` VARCHAR(50) NOT NULL,
  `phone` VARCHAR(20) NOT NULL,
  `gender` TINYINT DEFAULT NULL,
  `birthday` DATE DEFAULT NULL,
  `level_id` BIGINT DEFAULT NULL,
  `card_no` VARCHAR(50) DEFAULT NULL,
  `card_type` TINYINT DEFAULT 1,
  `tag_ids` VARCHAR(200) DEFAULT NULL,
  `balance` DECIMAL(12,2) DEFAULT 0,
  `points` INT DEFAULT 0,
  `total_consumption` DECIMAL(12,2) DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  `open_store_id` BIGINT DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `member_uk_store_member_no` (`store_id`, `member_no`),
  UNIQUE KEY `member_uk_store_phone` (`store_id`, `phone`),
  KEY `member_idx_card_no` (`card_no`),
  KEY `member_idx_phone` (`phone`)
);

CREATE TABLE `member_account_log` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `account_type` TINYINT NOT NULL,
  `change_type` TINYINT NOT NULL,
  `amount` DECIMAL(12,2) DEFAULT NULL,
  `points` INT DEFAULT NULL,
  `times` INT DEFAULT NULL,
  `balance_after` DECIMAL(12,2) DEFAULT NULL,
  `points_after` INT DEFAULT NULL,
  `related_no` VARCHAR(50) DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  `operator_id` BIGINT DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `member_account_log_idx_member` (`member_id`, `created_at`)
);

CREATE TABLE `member_recharge_rule` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `recharge_amount` DECIMAL(12,2) NOT NULL,
  `gift_amount` DECIMAL(12,2) DEFAULT 0,
  `gift_points` INT DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
);

CREATE TABLE `member_count_plan` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `total_times` INT NOT NULL,
  `price` DECIMAL(12,2) NOT NULL,
  `valid_days` INT DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
);

CREATE TABLE `member_count_card` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `plan_id` BIGINT NOT NULL,
  `total_times` INT NOT NULL,
  `used_times` INT DEFAULT 0,
  `expire_date` DATE DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `member_count_card_idx_member` (`member_id`)
);

CREATE TABLE `coupon` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `type` TINYINT DEFAULT 1,
  `face_value` DECIMAL(12,2) DEFAULT NULL,
  `discount` DECIMAL(5,2) DEFAULT NULL,
  `min_amount` DECIMAL(12,2) DEFAULT 0,
  `valid_days` INT DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
);

CREATE TABLE `member_coupon` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `coupon_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `code` VARCHAR(50) DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  `used_at` DATETIME DEFAULT NULL,
  `related_no` VARCHAR(50) DEFAULT NULL,
  `expire_date` DATE DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `member_coupon_idx_member` (`member_id`)
);

CREATE TABLE `gift_card` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `card_no` VARCHAR(50) NOT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  `balance` DECIMAL(12,2) NOT NULL,
  `status` TINYINT DEFAULT 1,
  `sale_order_no` VARCHAR(50) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `gift_card_uk_card_no` (`card_no`)
);

CREATE TABLE `plus_member` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `start_date` DATE NOT NULL,
  `expire_date` DATE NOT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `plus_member_idx_member` (`member_id`)
);

