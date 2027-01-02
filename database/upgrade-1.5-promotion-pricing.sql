-- 促销算价接入销售单（1.5）：记录促销优惠与来源，便于对账与统计
ALTER TABLE `sales_order`
  ADD COLUMN `promotion_amount` decimal(12,2) NOT NULL DEFAULT 0.00 COMMENT '促销优惠金额' AFTER `discount_amount`,
  ADD COLUMN `promotion_id` bigint(20) DEFAULT NULL COMMENT '整单促销单ID' AFTER `promotion_amount`,
  ADD COLUMN `promotion_code` varchar(32) NOT NULL DEFAULT '' COMMENT '整单促销单号' AFTER `promotion_id`;

ALTER TABLE `sales_order_item`
  ADD COLUMN `promotion_id` bigint(20) DEFAULT NULL COMMENT '行促销单ID' AFTER `discount_rate`,
  ADD COLUMN `promotion_code` varchar(32) NOT NULL DEFAULT '' COMMENT '行促销单号' AFTER `promotion_id`,
  ADD COLUMN `promotion_name` varchar(64) NOT NULL DEFAULT '' COMMENT '行促销方式' AFTER `promotion_code`,
  ADD COLUMN `promo_saving` decimal(12,2) NOT NULL DEFAULT 0.00 COMMENT '行促销优惠' AFTER `promotion_name`;
