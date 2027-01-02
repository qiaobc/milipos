-- =============================================================
-- 聚商荟零售收银系统 - 供应链与报表域建表脚本（MySQL 8.0）
-- 覆盖：库存 / 采购 / 连锁配送 / 批发 / 结算 / 营销 / 报表预警
-- 依赖：01-schema-core.sql
-- =============================================================

SET NAMES utf8mb4;
USE `jsh_pos`;
SET FOREIGN_KEY_CHECKS = 0;

-- =============================================================
-- 六、库存
-- =============================================================

CREATE TABLE `inventory` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `warehouse_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL DEFAULT 0 COMMENT '在库数量',
  `locked_quantity` DECIMAL(12,3) DEFAULT 0 COMMENT '锁定数量',
  `available_quantity` DECIMAL(12,3) DEFAULT 0 COMMENT '可用数量',
  `cost_price` DECIMAL(12,2) DEFAULT 0 COMMENT '移动加权成本价',
  `safety_stock` DECIMAL(12,3) DEFAULT 0 COMMENT '安全库存下限',
  `max_stock` DECIMAL(12,3) DEFAULT NULL COMMENT '库存上限',
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wh_product` (`warehouse_id`, `product_id`),
  KEY `idx_store_product` (`store_id`, `product_id`)
) ENGINE=InnoDB COMMENT='库存台账';

CREATE TABLE `inventory_batch` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `warehouse_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `batch_no` VARCHAR(50) NOT NULL COMMENT '批次号',
  `quantity` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `production_date` DATE DEFAULT NULL,
  `expire_date` DATE DEFAULT NULL COMMENT '保质期到期日',
  `cost_price` DECIMAL(12,2) DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wh_batch` (`warehouse_id`, `product_id`, `batch_no`),
  KEY `idx_expire` (`expire_date`)
) ENGINE=InnoDB COMMENT='库存批次（效期管理）';

CREATE TABLE `stock_change_order` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `change_no` VARCHAR(50) NOT NULL COMMENT '单据号',
  `type` TINYINT NOT NULL COMMENT '1采购入库 2采购退货 3销售出库 4销售退单 5其他入库 6其他出库 7报损 8转仓出 9转仓入 10调价',
  `warehouse_id` BIGINT NOT NULL,
  `to_warehouse_id` BIGINT DEFAULT NULL COMMENT '转仓目标仓',
  `related_no` VARCHAR(50) DEFAULT NULL COMMENT '关联业务单号',
  `total_qty` DECIMAL(12,3) DEFAULT 0,
  `total_amount` DECIMAL(12,2) DEFAULT 0,
  `status` TINYINT DEFAULT 2 COMMENT '1待审核 2已完成 3已作废',
  `operator_id` BIGINT DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_change_no` (`change_no`),
  KEY `idx_store_type_time` (`store_id`, `type`, `created_at`)
) ENGINE=InnoDB COMMENT='库存变动单主表（出入库统一）';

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
  KEY `idx_change` (`change_id`)
) ENGINE=InnoDB COMMENT='库存变动单明细';

CREATE TABLE `stock_check` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `check_no` VARCHAR(50) NOT NULL COMMENT '盘点单号',
  `check_type` TINYINT DEFAULT 1 COMMENT '1快速盘点 2全盘 3抽盘',
  `warehouse_id` BIGINT NOT NULL,
  `check_date` DATETIME NOT NULL,
  `status` TINYINT DEFAULT 1 COMMENT '1盘点中 2已生成差异 3已处理 4已作废',
  `operator_id` BIGINT DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_check_no` (`check_no`)
) ENGINE=InnoDB COMMENT='盘点单主表';

CREATE TABLE `stock_check_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `check_id` BIGINT NOT NULL,
  `store_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `book_qty` DECIMAL(12,3) DEFAULT 0 COMMENT '账面数量',
  `actual_qty` DECIMAL(12,3) DEFAULT 0 COMMENT '实盘数量',
  `diff_qty` DECIMAL(12,3) DEFAULT 0 COMMENT '差异数量',
  PRIMARY KEY (`id`),
  KEY `idx_check` (`check_id`)
) ENGINE=InnoDB COMMENT='盘点单明细';

CREATE TABLE `stock_alert` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `alert_type` TINYINT NOT NULL COMMENT '1库存下限 2库存上限 3保质期',
  `current_value` VARCHAR(50) DEFAULT NULL COMMENT '当前值',
  `threshold_value` VARCHAR(50) DEFAULT NULL COMMENT '阈值',
  `status` TINYINT DEFAULT 1 COMMENT '1未处理 2已处理',
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_store_type` (`store_id`, `alert_type`)
) ENGINE=InnoDB COMMENT='库存/效期预警';

-- =============================================================
-- 七、采购
-- =============================================================

CREATE TABLE `supplier` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL DEFAULT 0,
  `name` VARCHAR(100) NOT NULL,
  `code` VARCHAR(50) DEFAULT NULL,
  `region` VARCHAR(100) DEFAULT NULL COMMENT '供应商区域',
  `mnemonic` VARCHAR(50) DEFAULT NULL COMMENT '助记码',
  `contact` VARCHAR(50) DEFAULT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `address` VARCHAR(200) DEFAULT NULL,
  `bank_account` VARCHAR(100) DEFAULT NULL,
  `settlement_type` TINYINT DEFAULT 1 COMMENT '1现结 2月结 3代销',
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB COMMENT='供应商档案';

CREATE TABLE `purchase_order` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `order_no` VARCHAR(50) NOT NULL,
  `supplier_id` BIGINT NOT NULL,
  `order_date` DATE NOT NULL,
  `total_qty` DECIMAL(12,3) DEFAULT 0,
  `total_amount` DECIMAL(12,2) DEFAULT 0,
  `received_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '已入库金额',
  `status` TINYINT DEFAULT 1 COMMENT '1待入库 2部分入库 3已入库 4已取消',
  `audited` TINYINT DEFAULT 0 COMMENT '是否审核 0未审核 1已审核（审核后禁止删改）',
  `operator_id` BIGINT DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_no` (`order_no`),
  KEY `idx_store_supplier` (`store_id`, `supplier_id`)
) ENGINE=InnoDB COMMENT='采购订单主表';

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
  KEY `idx_order` (`order_id`)
) ENGINE=InnoDB COMMENT='采购订单明细';

CREATE TABLE `purchase_return` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `return_no` VARCHAR(50) NOT NULL,
  `supplier_id` BIGINT NOT NULL,
  `related_no` VARCHAR(50) DEFAULT NULL COMMENT '关联采购入库单',
  `total_amount` DECIMAL(12,2) DEFAULT 0,
  `status` TINYINT DEFAULT 2,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_return_no` (`return_no`)
) ENGINE=InnoDB COMMENT='采购退货主表';

CREATE TABLE `purchase_return_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `return_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `qty` DECIMAL(12,3) NOT NULL,
  `price` DECIMAL(12,2) NOT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_return` (`return_id`)
) ENGINE=InnoDB COMMENT='采购退货明细';

-- =============================================================
-- 八、连锁配送
-- =============================================================

CREATE TABLE `distribution_request` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL COMMENT '要货门店',
  `request_no` VARCHAR(50) NOT NULL,
  `from_store_id` BIGINT DEFAULT NULL COMMENT '供货方（总部/配送中心）',
  `total_qty` DECIMAL(12,3) DEFAULT 0,
  `status` TINYINT DEFAULT 1 COMMENT '1待处理 2已发货 3已完成 4已取消',
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_request_no` (`request_no`)
) ENGINE=InnoDB COMMENT='门店要货申请主表';

CREATE TABLE `distribution_request_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `request_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `qty` DECIMAL(12,3) NOT NULL,
  `approved_qty` DECIMAL(12,3) DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_request` (`request_id`)
) ENGINE=InnoDB COMMENT='要货申请明细';

CREATE TABLE `distribution_order` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL COMMENT '调出门店',
  `to_store_id` BIGINT NOT NULL COMMENT '调入门店',
  `distribution_no` VARCHAR(50) NOT NULL,
  `type` TINYINT DEFAULT 1 COMMENT '1配送 2调拨 3退货',
  `related_request_no` VARCHAR(50) DEFAULT NULL,
  `total_qty` DECIMAL(12,3) DEFAULT 0,
  `total_amount` DECIMAL(12,2) DEFAULT 0,
  `status` TINYINT DEFAULT 1 COMMENT '1待发货 2在途 3已收货 4有差异 5已完成',
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `received_at` DATETIME DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_distribution_no` (`distribution_no`)
) ENGINE=InnoDB COMMENT='配送/调拨单主表';

CREATE TABLE `distribution_order_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `distribution_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `send_qty` DECIMAL(12,3) NOT NULL COMMENT '发货数量',
  `receive_qty` DECIMAL(12,3) DEFAULT 0 COMMENT '实收数量',
  `diff_qty` DECIMAL(12,3) DEFAULT 0 COMMENT '差异数量',
  `cost_price` DECIMAL(12,2) DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_distribution` (`distribution_id`)
) ENGINE=InnoDB COMMENT='配送单明细';

-- =============================================================
-- 九、批发
-- =============================================================

CREATE TABLE `wholesale_customer` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `code` VARCHAR(50) DEFAULT NULL,
  `area` VARCHAR(100) DEFAULT NULL COMMENT '客户区域',
  `level` VARCHAR(50) DEFAULT NULL COMMENT '客户等级',
  `contact` VARCHAR(50) DEFAULT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `balance` DECIMAL(12,2) DEFAULT 0 COMMENT '预收款余额',
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB COMMENT='批发客户档案';

CREATE TABLE `wholesale_order` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `order_no` VARCHAR(50) NOT NULL,
  `customer_id` BIGINT NOT NULL,
  `total_qty` DECIMAL(12,3) DEFAULT 0,
  `total_amount` DECIMAL(12,2) DEFAULT 0,
  `cost_amount` DECIMAL(12,2) DEFAULT 0,
  `profit_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '毛利',
  `status` TINYINT DEFAULT 1 COMMENT '1待发货 2已发货 3已完成 4已退货 5已取消',
  `operator_id` BIGINT DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wholesale_no` (`order_no`),
  KEY `idx_store_customer` (`store_id`, `customer_id`)
) ENGINE=InnoDB COMMENT='批发订单主表';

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
  KEY `idx_order` (`order_id`)
) ENGINE=InnoDB COMMENT='批发订单明细';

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
  UNIQUE KEY `uk_ws_return_no` (`return_no`)
) ENGINE=InnoDB COMMENT='批发退货主表';

CREATE TABLE `wholesale_return_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `return_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `qty` DECIMAL(12,3) NOT NULL,
  `price` DECIMAL(12,2) NOT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_return` (`return_id`)
) ENGINE=InnoDB COMMENT='批发退货明细';

-- =============================================================
-- 十、结算
-- =============================================================

CREATE TABLE `settle_prepayment` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `party_type` TINYINT NOT NULL COMMENT '1供应商 2门店 3批发客户',
  `party_id` BIGINT NOT NULL,
  `change_type` TINYINT NOT NULL COMMENT '1预收/预付 2扣减 3退回',
  `amount` DECIMAL(12,2) NOT NULL,
  `balance_after` DECIMAL(12,2) NOT NULL,
  `related_no` VARCHAR(50) DEFAULT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_party` (`store_id`, `party_type`, `party_id`)
) ENGINE=InnoDB COMMENT='预收预付款变动';

CREATE TABLE `settle_statement` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `statement_no` VARCHAR(50) NOT NULL,
  `party_type` TINYINT NOT NULL COMMENT '1供应商 2门店 3批发客户',
  `party_id` BIGINT NOT NULL,
  `period_start` DATE NOT NULL,
  `period_end` DATE NOT NULL,
  `total_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '应付/应收金额',
  `deduct_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '扣款/返利',
  `settle_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '实际结算金额',
  `status` TINYINT DEFAULT 1 COMMENT '1待结算 2已结算',
  `settled_at` DATETIME DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_statement_no` (`statement_no`)
) ENGINE=InnoDB COMMENT='结算单主表（供应商/门店/批发）';

CREATE TABLE `settle_statement_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `statement_id` BIGINT NOT NULL,
  `related_no` VARCHAR(50) NOT NULL COMMENT '关联业务单号',
  `biz_date` DATE DEFAULT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  `remark` VARCHAR(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_statement` (`statement_id`)
) ENGINE=InnoDB COMMENT='结算单明细';

CREATE TABLE `settle_ledger` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `party_type` TINYINT NOT NULL,
  `party_id` BIGINT NOT NULL,
  `change_type` TINYINT NOT NULL COMMENT '1增加往来 2结算核销',
  `amount` DECIMAL(12,2) NOT NULL,
  `balance_after` DECIMAL(12,2) NOT NULL,
  `related_no` VARCHAR(50) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_party` (`store_id`, `party_type`, `party_id`)
) ENGINE=InnoDB COMMENT='往来账';

-- =============================================================
-- 十一、营销
-- =============================================================

CREATE TABLE `promotion` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `name` VARCHAR(100) NOT NULL COMMENT '促销方案名称',
  `type` TINYINT NOT NULL COMMENT '1折扣 2满减 3满赠 4第二件半价 5特价',
  `scope` TINYINT DEFAULT 1 COMMENT '1全店 2指定商品 3指定类别',
  `rule_json` JSON NOT NULL COMMENT '促销规则JSON',
  `start_time` DATETIME NOT NULL,
  `end_time` DATETIME NOT NULL,
  `status` TINYINT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_store_status_time` (`store_id`, `status`, `start_time`, `end_time`)
) ENGINE=InnoDB COMMENT='促销方案主表';

CREATE TABLE `promotion_item` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `promotion_id` BIGINT NOT NULL,
  `product_id` BIGINT DEFAULT NULL,
  `category_id` BIGINT DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_promotion` (`promotion_id`)
) ENGINE=InnoDB COMMENT='促销适用商品/类别';

CREATE TABLE `marketing_signin` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `member_id` BIGINT NOT NULL,
  `signin_date` DATE NOT NULL,
  `points` INT DEFAULT 0 COMMENT '签到赠送积分',
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_member_date` (`member_id`, `signin_date`)
) ENGINE=InnoDB COMMENT='签到有礼';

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
) ENGINE=InnoDB COMMENT='秒杀活动';

CREATE TABLE `marketing_group_buy` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `product_id` BIGINT NOT NULL,
  `group_price` DECIMAL(12,2) NOT NULL,
  `group_size` INT NOT NULL DEFAULT 2 COMMENT '成团人数',
  `start_time` DATETIME NOT NULL,
  `end_time` DATETIME NOT NULL,
  `status` TINYINT DEFAULT 1,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB COMMENT='拼团活动';

-- =============================================================
-- 十二、报表与统计宽表
-- =============================================================

CREATE TABLE `rpt_daily_store` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `stat_date` DATE NOT NULL,
  `order_count` INT DEFAULT 0 COMMENT '订单数',
  `sale_qty` DECIMAL(12,3) DEFAULT 0 COMMENT '销售件数',
  `sale_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '营业额',
  `refund_amount` DECIMAL(12,2) DEFAULT 0,
  `discount_amount` DECIMAL(12,2) DEFAULT 0,
  `cost_amount` DECIMAL(12,2) DEFAULT 0,
  `profit_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '毛利',
  `member_amount` DECIMAL(12,2) DEFAULT 0 COMMENT '会员消费额',
  `new_members` INT DEFAULT 0,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_date` (`store_id`, `stat_date`)
) ENGINE=InnoDB COMMENT='门店营业日报';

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
  KEY `idx_store_date` (`store_id`, `flow_date`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB COMMENT='销售流水宽表（分析用）';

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
  UNIQUE KEY `uk_store_date_product` (`store_id`, `stat_date`, `product_id`)
) ENGINE=InnoDB COMMENT='进销存汇总宽表';

-- =============================================================
-- 十三、Win exe 离线同步
-- =============================================================

CREATE TABLE `sync_offline_order` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `external_no` VARCHAR(64) NOT NULL COMMENT 'Win端本地单号',
  `payload` JSON NOT NULL COMMENT '离线订单完整JSON',
  `sync_status` TINYINT DEFAULT 0 COMMENT '0待同步 1已同步 2冲突 3失败',
  `fail_reason` VARCHAR(300) DEFAULT NULL,
  `synced_at` DATETIME DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_external` (`store_id`, `external_no`),
  KEY `idx_status` (`sync_status`)
) ENGINE=InnoDB COMMENT='Win exe 离线订单同步队列';

CREATE TABLE `sync_push_log` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `store_id` BIGINT NOT NULL,
  `client_id` VARCHAR(100) DEFAULT NULL COMMENT 'Win客户端标识',
  `sync_type` VARCHAR(50) DEFAULT NULL COMMENT 'products/members/prices/inventory',
  `version` VARCHAR(50) DEFAULT NULL COMMENT '数据版本号',
  `push_status` TINYINT DEFAULT 1 COMMENT '1成功 0失败',
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_store_type` (`store_id`, `sync_type`, `created_at`)
) ENGINE=InnoDB COMMENT='服务端向Win端下发基础数据记录';

SET FOREIGN_KEY_CHECKS = 1;
