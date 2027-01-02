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

