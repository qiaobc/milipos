-- ============================================================
-- 清空本地测试数据（保留组织 / 用户 / 权限 / 参数 / 字典 / 规则）
-- 用途：2.22 初始化设置从零跑一遍，验证建码规则
-- 注意：仅用于本地开发库 jsh_pos，勿在生产执行
-- ============================================================
SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- 商品与档案
TRUNCATE TABLE product;
TRUNCATE TABLE product_barcode;
TRUNCATE TABLE product_category;
TRUNCATE TABLE product_combo;
TRUNCATE TABLE product_combo_item;
TRUNCATE TABLE product_package;
TRUNCATE TABLE product_practice;
TRUNCATE TABLE product_price;
TRUNCATE TABLE product_status_pending;
TRUNCATE TABLE store_product_price;

-- 库存
TRUNCATE TABLE inventory;
TRUNCATE TABLE inventory_batch;
TRUNCATE TABLE stock_alert;
TRUNCATE TABLE stock_change_order;
TRUNCATE TABLE stock_change_item;
TRUNCATE TABLE stock_check;
TRUNCATE TABLE stock_check_item;

-- 采购
TRUNCATE TABLE purchase_order;
TRUNCATE TABLE purchase_order_item;
TRUNCATE TABLE purchase_receipt;
TRUNCATE TABLE purchase_receipt_item;
TRUNCATE TABLE purchase_return;
TRUNCATE TABLE purchase_return_item;

-- 销售 / 收银
TRUNCATE TABLE sales_order;
TRUNCATE TABLE sales_order_item;
TRUNCATE TABLE sales_payment;
TRUNCATE TABLE sales_refund;
TRUNCATE TABLE sales_refund_item;
TRUNCATE TABLE sales_deposit;
TRUNCATE TABLE sales_hold_order;
TRUNCATE TABLE cashier_shift;
TRUNCATE TABLE pos_login_log;

-- 结算 / 报表
TRUNCATE TABLE settle_ledger;
TRUNCATE TABLE settle_prepayment;
TRUNCATE TABLE settle_statement;
TRUNCATE TABLE settle_statement_item;
TRUNCATE TABLE rpt_daily_store;
TRUNCATE TABLE rpt_inventory_summary;
TRUNCATE TABLE rpt_sales_flow;

-- 批发 / 配送
TRUNCATE TABLE wholesale_customer;
TRUNCATE TABLE wholesale_order;
TRUNCATE TABLE wholesale_order_item;
TRUNCATE TABLE wholesale_return;
TRUNCATE TABLE wholesale_return_item;
TRUNCATE TABLE distribution_order;
TRUNCATE TABLE distribution_order_item;
TRUNCATE TABLE distribution_request;
TRUNCATE TABLE distribution_request_item;

-- 会员
TRUNCATE TABLE member;
TRUNCATE TABLE member_account_log;
TRUNCATE TABLE member_coupon;
TRUNCATE TABLE member_recharge;
TRUNCATE TABLE member_tag;
TRUNCATE TABLE plus_member;
TRUNCATE TABLE member_times_card;
TRUNCATE TABLE member_times_card_item;
TRUNCATE TABLE member_times_card_log;
TRUNCATE TABLE member_times_card_template;
TRUNCATE TABLE member_times_card_template_item;
TRUNCATE TABLE member_times_card_verify;
TRUNCATE TABLE member_count_card;
TRUNCATE TABLE member_count_plan;

-- 营销 / 优惠
TRUNCATE TABLE coupon;
TRUNCATE TABLE coupon_code;
TRUNCATE TABLE coupon_instance;
TRUNCATE TABLE gift_card;
TRUNCATE TABLE promotion;
TRUNCATE TABLE promotion_item;
TRUNCATE TABLE marketing_flash_sale;
TRUNCATE TABLE marketing_group_buy;
TRUNCATE TABLE marketing_signin;

-- 调价
TRUNCATE TABLE price_change;
TRUNCATE TABLE price_change_item;
TRUNCATE TABLE price_change_store;

-- 供应商
TRUNCATE TABLE supplier;
TRUNCATE TABLE supplier_license;
TRUNCATE TABLE supplier_log;

-- 同步 / 日志 / 发号流水
TRUNCATE TABLE sync_offline_order;
TRUNCATE TABLE sync_push_log;
TRUNCATE TABLE sys_operation_log;
TRUNCATE TABLE sys_code_seq;

-- 初始化锁复位（规则值保留，锁状态清掉，方便重跑初始化）
DELETE FROM sys_config WHERE config_key IN ('init.locked','init.locked_at','init.locked_by','init.snapshot');

SET FOREIGN_KEY_CHECKS = 1;
