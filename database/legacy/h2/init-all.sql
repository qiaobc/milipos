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

-- =============================================================
-- 聚商荟零售收银系统 - 供应链与报表域建表脚本（MySQL 8.0）
-- 覆盖：库存 / 采购 / 连锁配送 / 批发 / 结算 / 营销 / 报表预警
-- 依赖：01-schema-core.sql
-- =============================================================


-- =============================================================
-- 六、库存
-- =============================================================

CREATE TABLE `inventory` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `warehouse_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `locked_quantity` DECIMAL(12,3) DEFAULT 0,
  `available_quantity` DECIMAL(12,3) DEFAULT 0,
  `cost_price` DECIMAL(12,2) DEFAULT 0,
  `safety_stock` DECIMAL(12,3) DEFAULT 0,
  `max_stock` DECIMAL(12,3) DEFAULT NULL,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `inventory_uk_wh_product` (`warehouse_id`, `product_id`),
  KEY `inventory_idx_store_product` (`store_id`, `product_id`)
);

CREATE TABLE `inventory_batch` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `warehouse_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `batch_no` VARCHAR(50) NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `production_date` DATE DEFAULT NULL,
  `expire_date` DATE DEFAULT NULL,
  `cost_price` DECIMAL(12,2) DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `inventory_batch_uk_wh_batch` (`warehouse_id`, `product_id`, `batch_no`),
  KEY `inventory_batch_idx_expire` (`expire_date`)
);

CREATE TABLE `stock_change_order` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `change_no` VARCHAR(50) NOT NULL,
  `type` TINYINT NOT NULL,
  `warehouse_id` BIGINT NOT NULL,
  `to_warehouse_id` BIGINT DEFAULT NULL,
  `related_no` VARCHAR(50) DEFAULT NULL,
  `total_qty` DECIMAL(12,3) DEFAULT 0,
  `total_amount` DECIMAL(12,2) DEFAULT 0,
  `status` TINYINT DEFAULT 2,
  `operator_id` BIGINT DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `stock_change_order_uk_change_no` (`change_no`),
  KEY `stock_change_order_idx_store_type_time` (`store_id`, `type`, `created_at`)
);

CREATE TABLE `stock_change_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `change_id` BIGINT NOT NULL,
  `store_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `batch_no` VARCHAR(50) DEFAULT NULL,
  `qty` DECIMAL(12,3) NOT NULL,
  `cost_price` DECIMAL(12,2) DEFAULT 0,
  `amount` DECIMAL(12,2) DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `stock_change_item_idx_change` (`change_id`)
);

CREATE TABLE `stock_check` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `check_no` VARCHAR(50) NOT NULL,
  `check_type` TINYINT DEFAULT 1,
  `warehouse_id` BIGINT NOT NULL,
  `check_date` DATETIME NOT NULL,
  `status` TINYINT DEFAULT 1,
  `audited` TINYINT DEFAULT 0 COMMENT '是否审核 0未审核 1已审核 审核后禁止删改',
  `operator_id` BIGINT DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `stock_check_uk_check_no` (`check_no`)
);

CREATE TABLE `stock_check_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `check_id` BIGINT NOT NULL,
  `store_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `book_qty` DECIMAL(12,3) DEFAULT 0,
  `actual_qty` DECIMAL(12,3) DEFAULT 0,
  `diff_qty` DECIMAL(12,3) DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `stock_check_item_idx_check` (`check_id`)
);

CREATE TABLE `stock_alert` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `alert_type` TINYINT NOT NULL,
  `current_value` VARCHAR(50) DEFAULT NULL,
  `threshold_value` VARCHAR(50) DEFAULT NULL,
  `status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `stock_alert_idx_store_type` (`store_id`, `alert_type`)
);

-- =============================================================
-- 七、采购
-- =============================================================

CREATE TABLE `supplier` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `name` VARCHAR(100) NOT NULL,
  `code` VARCHAR(50) DEFAULT NULL,
  `region` VARCHAR(100) DEFAULT NULL,
  `mnemonic` VARCHAR(50) DEFAULT NULL,
  `contact` VARCHAR(50) DEFAULT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `address` VARCHAR(200) DEFAULT NULL,
  `bank_account` VARCHAR(100) DEFAULT NULL,
  `settlement_type` TINYINT DEFAULT 1,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
);

CREATE TABLE `purchase_order` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `order_no` VARCHAR(50) NOT NULL,
  `supplier_id` BIGINT NOT NULL,
  `order_date` DATE NOT NULL,
  `total_qty` DECIMAL(12,3) DEFAULT 0,
  `total_amount` DECIMAL(12,2) DEFAULT 0,
  `received_amount` DECIMAL(12,2) DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  `operator_id` BIGINT DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `purchase_order_uk_order_no` (`order_no`),
  KEY `purchase_order_idx_store_supplier` (`store_id`, `supplier_id`)
);

CREATE TABLE `purchase_order_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `order_id` BIGINT NOT NULL,
  `store_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `qty` DECIMAL(12,3) NOT NULL,
  `received_qty` DECIMAL(12,3) DEFAULT 0,
  `price` DECIMAL(12,2) NOT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `purchase_order_item_idx_order` (`order_id`)
);

CREATE TABLE `purchase_return` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `return_no` VARCHAR(50) NOT NULL,
  `supplier_id` BIGINT NOT NULL,
  `related_no` VARCHAR(50) DEFAULT NULL,
  `total_amount` DECIMAL(12,2) DEFAULT 0,
  `status` TINYINT DEFAULT 2,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `purchase_return_uk_return_no` (`return_no`)
);

CREATE TABLE `purchase_return_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `return_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `qty` DECIMAL(12,3) NOT NULL,
  `price` DECIMAL(12,2) NOT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `purchase_return_item_idx_return` (`return_id`)
);

-- =============================================================
-- 八、连锁配送
-- =============================================================

CREATE TABLE `distribution_request` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `request_no` VARCHAR(50) NOT NULL,
  `from_store_id` BIGINT DEFAULT NULL,
  `total_qty` DECIMAL(12,3) DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `distribution_request_uk_request_no` (`request_no`)
);

CREATE TABLE `distribution_request_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `request_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `qty` DECIMAL(12,3) NOT NULL,
  `approved_qty` DECIMAL(12,3) DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `distribution_request_item_idx_request` (`request_id`)
);

CREATE TABLE `distribution_order` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `to_store_id` BIGINT NOT NULL,
  `distribution_no` VARCHAR(50) NOT NULL,
  `type` TINYINT DEFAULT 1,
  `related_request_no` VARCHAR(50) DEFAULT NULL,
  `total_qty` DECIMAL(12,3) DEFAULT 0,
  `total_amount` DECIMAL(12,2) DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `received_at` DATETIME DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `distribution_order_uk_distribution_no` (`distribution_no`)
);

CREATE TABLE `distribution_order_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `distribution_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `send_qty` DECIMAL(12,3) NOT NULL,
  `receive_qty` DECIMAL(12,3) DEFAULT 0,
  `diff_qty` DECIMAL(12,3) DEFAULT 0,
  `cost_price` DECIMAL(12,2) DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `distribution_order_item_idx_distribution` (`distribution_id`)
);

-- =============================================================
-- 九、批发
-- =============================================================

CREATE TABLE `wholesale_customer` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `code` VARCHAR(50) DEFAULT NULL,
  `area` VARCHAR(100) DEFAULT NULL,
  `level` VARCHAR(50) DEFAULT NULL,
  `contact` VARCHAR(50) DEFAULT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `balance` DECIMAL(12,2) DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
);

CREATE TABLE `wholesale_order` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `order_no` VARCHAR(50) NOT NULL,
  `customer_id` BIGINT NOT NULL,
  `total_qty` DECIMAL(12,3) DEFAULT 0,
  `total_amount` DECIMAL(12,2) DEFAULT 0,
  `cost_amount` DECIMAL(12,2) DEFAULT 0,
  `profit_amount` DECIMAL(12,2) DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  `operator_id` BIGINT DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `wholesale_order_uk_wholesale_no` (`order_no`),
  KEY `wholesale_order_idx_store_customer` (`store_id`, `customer_id`)
);

CREATE TABLE `wholesale_order_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `order_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `product_name` VARCHAR(200) DEFAULT NULL,
  `qty` DECIMAL(12,3) NOT NULL,
  `price` DECIMAL(12,2) NOT NULL,
  `cost_price` DECIMAL(12,2) DEFAULT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `wholesale_order_item_idx_order` (`order_id`)
);

CREATE TABLE `wholesale_return` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `return_no` VARCHAR(50) NOT NULL,
  `customer_id` BIGINT NOT NULL,
  `related_no` VARCHAR(50) DEFAULT NULL,
  `total_amount` DECIMAL(12,2) DEFAULT 0,
  `status` TINYINT DEFAULT 2,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `wholesale_return_uk_ws_return_no` (`return_no`)
);

CREATE TABLE `wholesale_return_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `return_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `qty` DECIMAL(12,3) NOT NULL,
  `price` DECIMAL(12,2) NOT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `wholesale_return_item_idx_return` (`return_id`)
);

-- =============================================================
-- 十、结算
-- =============================================================

CREATE TABLE `settle_prepayment` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `party_type` TINYINT NOT NULL,
  `party_id` BIGINT NOT NULL,
  `change_type` TINYINT NOT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  `balance_after` DECIMAL(12,2) NOT NULL,
  `related_no` VARCHAR(50) DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `settle_prepayment_idx_party` (`store_id`, `party_type`, `party_id`)
);

CREATE TABLE `settle_statement` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `statement_no` VARCHAR(50) NOT NULL,
  `party_type` TINYINT NOT NULL,
  `party_id` BIGINT NOT NULL,
  `period_start` DATE NOT NULL,
  `period_end` DATE NOT NULL,
  `total_amount` DECIMAL(12,2) DEFAULT 0,
  `deduct_amount` DECIMAL(12,2) DEFAULT 0,
  `settle_amount` DECIMAL(12,2) DEFAULT 0,
  `status` TINYINT DEFAULT 1,
  `settled_at` DATETIME DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `settle_statement_uk_statement_no` (`statement_no`)
);

CREATE TABLE `settle_statement_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `statement_id` BIGINT NOT NULL,
  `related_no` VARCHAR(50) NOT NULL,
  `biz_date` DATE DEFAULT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `settle_statement_item_idx_statement` (`statement_id`)
);

CREATE TABLE `settle_ledger` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `party_type` TINYINT NOT NULL,
  `party_id` BIGINT NOT NULL,
  `change_type` TINYINT NOT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  `balance_after` DECIMAL(12,2) NOT NULL,
  `related_no` VARCHAR(50) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `settle_ledger_idx_party` (`store_id`, `party_type`, `party_id`)
);

-- =============================================================
-- 十一、营销
-- =============================================================

CREATE TABLE `promotion` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `type` TINYINT NOT NULL,
  `scope` TINYINT DEFAULT 1,
  `rule_json` JSON NOT NULL,
  `start_time` DATETIME NOT NULL,
  `end_time` DATETIME NOT NULL,
  `status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `promotion_idx_store_status_time` (`store_id`, `status`, `start_time`, `end_time`)
);

CREATE TABLE `promotion_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `promotion_id` BIGINT NOT NULL,
  `product_id` BIGINT DEFAULT NULL,
  `category_id` BIGINT DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `promotion_item_idx_promotion` (`promotion_id`)
);

CREATE TABLE `marketing_signin` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `signin_date` DATE NOT NULL,
  `points` INT DEFAULT 0,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `marketing_signin_uk_member_date` (`member_id`, `signin_date`)
);

CREATE TABLE `marketing_flash_sale` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `sale_price` DECIMAL(12,2) NOT NULL,
  `stock_limit` INT DEFAULT NULL,
  `start_time` DATETIME NOT NULL,
  `end_time` DATETIME NOT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
);

CREATE TABLE `marketing_group_buy` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `group_price` DECIMAL(12,2) NOT NULL,
  `group_size` INT NOT NULL DEFAULT 2,
  `start_time` DATETIME NOT NULL,
  `end_time` DATETIME NOT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
);

-- =============================================================
-- 十二、报表与统计宽表
-- =============================================================

CREATE TABLE `rpt_daily_store` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `stat_date` DATE NOT NULL,
  `order_count` INT DEFAULT 0,
  `sale_qty` DECIMAL(12,3) DEFAULT 0,
  `sale_amount` DECIMAL(12,2) DEFAULT 0,
  `refund_amount` DECIMAL(12,2) DEFAULT 0,
  `discount_amount` DECIMAL(12,2) DEFAULT 0,
  `cost_amount` DECIMAL(12,2) DEFAULT 0,
  `profit_amount` DECIMAL(12,2) DEFAULT 0,
  `member_amount` DECIMAL(12,2) DEFAULT 0,
  `new_members` INT DEFAULT 0,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `rpt_daily_store_uk_store_date` (`store_id`, `stat_date`)
);

CREATE TABLE `rpt_sales_flow` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `flow_date` DATE NOT NULL,
  `order_no` VARCHAR(50) NOT NULL,
  `product_id` BIGINT NOT NULL,
  `product_name` VARCHAR(200) DEFAULT NULL,
  `category_id` BIGINT DEFAULT NULL,
  `brand_id` BIGINT DEFAULT NULL,
  `qty` DECIMAL(12,3) DEFAULT 0,
  `amount` DECIMAL(12,2) DEFAULT 0,
  `cost_amount` DECIMAL(12,2) DEFAULT 0,
  `profit_amount` DECIMAL(12,2) DEFAULT 0,
  `member_id` BIGINT DEFAULT NULL,
  `source` VARCHAR(30) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `rpt_sales_flow_idx_store_date` (`store_id`, `flow_date`),
  KEY `rpt_sales_flow_idx_product` (`product_id`)
);

CREATE TABLE `rpt_inventory_summary` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `stat_date` DATE NOT NULL,
  `product_id` BIGINT NOT NULL,
  `begin_qty` DECIMAL(12,3) DEFAULT 0,
  `in_qty` DECIMAL(12,3) DEFAULT 0,
  `out_qty` DECIMAL(12,3) DEFAULT 0,
  `end_qty` DECIMAL(12,3) DEFAULT 0,
  `cost_amount` DECIMAL(12,2) DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `rpt_inventory_summary_uk_store_date_product` (`store_id`, `stat_date`, `product_id`)
);

-- =============================================================
-- 十三、Win exe 离线同步
-- =============================================================

CREATE TABLE `sync_offline_order` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `external_no` VARCHAR(64) NOT NULL,
  `payload` JSON NOT NULL,
  `sync_status` TINYINT DEFAULT 0,
  `fail_reason` VARCHAR(300) DEFAULT NULL,
  `synced_at` DATETIME DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `sync_offline_order_uk_store_external` (`store_id`, `external_no`),
  KEY `sync_offline_order_idx_status` (`sync_status`)
);

CREATE TABLE `sync_push_log` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `client_id` VARCHAR(100) DEFAULT NULL,
  `sync_type` VARCHAR(50) DEFAULT NULL,
  `version` VARCHAR(50) DEFAULT NULL,
  `push_status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `sync_push_log_idx_store_type` (`store_id`, `sync_type`, `created_at`)
);

-- =============================================================
-- 聚商荟零售收银系统 - 初始化数据（MySQL 8.0）
-- 依赖：01-schema-core.sql → 02-schema-supply.sql
-- 说明：默认账号密码均为 123456（BCrypt 哈希）
-- =============================================================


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
(0,'order_no_prefix','XS','销售单号前缀');

-- ---------- 商品基础档案 ----------
INSERT INTO `product_unit` (`id`,`name`) VALUES (1,'瓶'),(2,'盒'),(3,'袋'),(4,'册'),(5,'个'),(6,'千克');

INSERT INTO `product_category` (`id`,`store_id`,`name`,`parent_id`,`sort`) VALUES
(1,0,'饮料',0,1),(2,0,'零食',0,2),(3,0,'文具',0,3),(4,0,'图书',0,4),(5,0,'日用品',0,5);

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


-- =============================================================
-- 初始化完成校验
-- =============================================================
SELECT '门店' AS 项目, COUNT(*) AS 数量 FROM store
UNION ALL SELECT '用户', COUNT(*) FROM sys_user
UNION ALL SELECT '商品', COUNT(*) FROM product
UNION ALL SELECT '库存', COUNT(*) FROM inventory
UNION ALL SELECT '权限菜单', COUNT(*) FROM sys_permission;
