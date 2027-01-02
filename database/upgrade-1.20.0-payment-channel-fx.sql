-- ============================================================
-- 1.20.0 收付款方式：通道类型 + 外币折算汇率
-- 1) payment_method 加 channel_type（决定收款走什么逻辑）与外币折算参数
-- 2) sales_payment 存外币收款快照（币种 / 汇率 / 外币金额），人民币金额仍记 amount
-- 说明：MySQL 5.7 没有 ADD COLUMN IF NOT EXISTS，本文件按「全新执行一次」写；
--       服务端自迁移 migrate1200() 会先查 information_schema 再逐条执行，可重复跑。
-- ============================================================

ALTER TABLE `payment_method`
  ADD COLUMN `channel_type` varchar(30) NOT NULL DEFAULT '' COMMENT '通道类型：cash/member/coupon/points/bank/wechat/alipay/jucai/congmingpay/taimi/jingyoumi/other' AFTER `name`,
  ADD COLUMN `fx_enabled` tinyint(4) NOT NULL DEFAULT 0 COMMENT '1=外币收款方式',
  ADD COLUMN `fx_currency` varchar(20) DEFAULT NULL COMMENT '货币单位，如 美元 / USD',
  ADD COLUMN `fx_rate` decimal(14,4) DEFAULT NULL COMMENT '1 外币 = ? 人民币',
  ADD COLUMN `fx_decimals` tinyint(4) NOT NULL DEFAULT 2 COMMENT '外币录入小数位',
  ADD COLUMN `fx_change_mode` tinyint(4) NOT NULL DEFAULT 1 COMMENT '找零方式：1=人民币找零 2=外币找零';

-- 老数据按 code 补通道类型，保证收银台/报表口径不变
UPDATE `payment_method` SET `channel_type`='cash'        WHERE `channel_type`='' AND `code`='CASH';
UPDATE `payment_method` SET `channel_type`='member'      WHERE `channel_type`='' AND `code`='MEMBER_CARD';
UPDATE `payment_method` SET `channel_type`='coupon'      WHERE `channel_type`='' AND `code`='COUPON';
UPDATE `payment_method` SET `channel_type`='points'      WHERE `channel_type`='' AND `code`='POINTS';
UPDATE `payment_method` SET `channel_type`='wechat'      WHERE `channel_type`='' AND `code`='WECHAT';
UPDATE `payment_method` SET `channel_type`='alipay'      WHERE `channel_type`='' AND `code`='ALIPAY';
UPDATE `payment_method` SET `channel_type`='jucai'       WHERE `channel_type`='' AND `code`='JUCAI';
UPDATE `payment_method` SET `channel_type`='congmingpay' WHERE `channel_type`='' AND `code`='CONGMINGPAY';
UPDATE `payment_method` SET `channel_type`='taimi'       WHERE `channel_type`='' AND `code`='TAIMI';
UPDATE `payment_method` SET `channel_type`='jingyoumi'   WHERE `channel_type`='' AND `code`='JINGYOUMI';
-- 兜底：仍然空的按「其他（线下收款）」处理，不让它变成空串
UPDATE `payment_method` SET `channel_type`='other'       WHERE `channel_type`='';

ALTER TABLE `sales_payment`
  ADD COLUMN `fx_currency` varchar(20) DEFAULT NULL COMMENT '外币币种（外币收款时存快照）',
  ADD COLUMN `fx_rate` decimal(14,4) DEFAULT NULL COMMENT '收款时汇率快照：1 外币 = ? 人民币',
  ADD COLUMN `fx_amount` decimal(14,2) DEFAULT NULL COMMENT '顾客实付外币金额';
