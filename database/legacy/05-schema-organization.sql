-- 档案管理扩展：门店档案 / 仓库信息 / 付款方式
-- 适用于已有演示库升级；新库请同时参考 01-schema-core.sql 中的内嵌定义。

ALTER TABLE `store`
  ADD COLUMN `mnemonic` VARCHAR(50) DEFAULT NULL COMMENT '助记码' AFTER `code`,
  ADD COLUMN `region` VARCHAR(100) DEFAULT NULL COMMENT '机构区域' AFTER `mnemonic`,
  ADD COLUMN `category` VARCHAR(50) DEFAULT NULL COMMENT '机构类别' AFTER `region`,
  ADD COLUMN `property` VARCHAR(50) DEFAULT NULL COMMENT '机构属性' AFTER `type`,
  ADD COLUMN `parent_id` BIGINT DEFAULT NULL COMMENT '上级机构' AFTER `property`,
  ADD COLUMN `supervisor` VARCHAR(50) DEFAULT NULL COMMENT '督导' AFTER `parent_id`,
  ADD COLUMN `distribution_center` VARCHAR(100) DEFAULT NULL COMMENT '配送中心' AFTER `supervisor`,
  ADD COLUMN `delivery_cycle` VARCHAR(50) DEFAULT NULL COMMENT '配送周期' AFTER `distribution_center`,
  ADD COLUMN `delivery_days` INT DEFAULT 0 COMMENT '送货天数' AFTER `delivery_cycle`,
  ADD COLUMN `use_flag` TINYINT DEFAULT 1 COMMENT '使用标志' AFTER `status`,
  ADD COLUMN `allow_inout` TINYINT DEFAULT 0 COMMENT '允许出入库' AFTER `use_flag`,
  ADD COLUMN `allow_retail` TINYINT DEFAULT 0 COMMENT '允许零售' AFTER `allow_inout`,
  ADD COLUMN `allow_delivery` TINYINT DEFAULT 0 COMMENT '允许配送' AFTER `allow_retail`,
  ADD COLUMN `negative_stock_mode` VARCHAR(50) DEFAULT '同系统设置' COMMENT '负库存出库' AFTER `allow_delivery`,
  ADD COLUMN `document_prefix` VARCHAR(50) DEFAULT NULL COMMENT '单据标识' AFTER `negative_stock_mode`,
  ADD COLUMN `rounding_mode` VARCHAR(50) DEFAULT '同系统设置' COMMENT '零头处理方式' AFTER `document_prefix`,
  ADD COLUMN `request_time_start` VARCHAR(20) DEFAULT NULL COMMENT '要货时段起' AFTER `rounding_mode`,
  ADD COLUMN `request_time_end` VARCHAR(20) DEFAULT NULL COMMENT '要货时段止' AFTER `request_time_start`;

ALTER TABLE `store`
  MODIFY COLUMN `type` TINYINT DEFAULT 2 COMMENT '机构类型 1总部 2直营店 3加盟店 4配送中心';

ALTER TABLE `warehouse`
  ADD COLUMN `category` VARCHAR(50) DEFAULT '常温仓' COMMENT '仓库类型：常温仓/冷仓/素材仓等' AFTER `type`,
  ADD COLUMN `area` DECIMAL(10,2) DEFAULT NULL COMMENT '仓库面积(平方米)' AFTER `category`,
  ADD COLUMN `manager` VARCHAR(50) DEFAULT NULL COMMENT '负责人' AFTER `area`,
  ADD COLUMN `phone` VARCHAR(20) DEFAULT NULL COMMENT '联系电话' AFTER `manager`,
  ADD COLUMN `address` VARCHAR(200) DEFAULT NULL COMMENT '仓库地址' AFTER `phone`,
  ADD COLUMN `remark` VARCHAR(200) DEFAULT NULL COMMENT '备注' AFTER `address`;

CREATE TABLE IF NOT EXISTS `payment_method` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(50) NOT NULL COMMENT '付款方式编码',
  `name` VARCHAR(50) NOT NULL COMMENT '付款方式名称',
  `system_default` TINYINT DEFAULT 0 COMMENT '1系统默认，禁止修改编码名称和删除',
  `allow_recharge` TINYINT DEFAULT 0 COMMENT '是否允许充值使用',
  `show_pos` TINYINT DEFAULT 1 COMMENT '是否在收银台显示',
  `status` TINYINT DEFAULT 1 COMMENT '1启用 0停用',
  `sort` INT DEFAULT 99,
  `remark` VARCHAR(200) DEFAULT NULL,
  `config_json` TEXT DEFAULT NULL COMMENT '支付通道配置：巨彩付/聪明付款商户号、密钥、环境等',
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` TINYINT DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pay_code` (`code`)
) ENGINE=InnoDB COMMENT='付款方式档案';

INSERT INTO `payment_method` (`code`,`name`,`system_default`,`allow_recharge`,`show_pos`,`status`,`sort`)
SELECT * FROM (SELECT 'CASH' c,'现金' n,1 sd,0 ar,1 sp,1 st,1 so UNION ALL
  SELECT 'MEMBER_CARD','会员卡',1,1,1,1,2 UNION ALL
  SELECT 'COUPON','优惠券',1,0,1,1,3 UNION ALL
  SELECT 'POINTS','积分',1,0,1,1,4 UNION ALL
  SELECT 'WECHAT','微信',1,1,1,1,5 UNION ALL
  SELECT 'ALIPAY','支付宝',1,1,1,1,6 UNION ALL
  SELECT 'JUCAI','巨彩付',1,0,1,1,7 UNION ALL
  SELECT 'CONGMINGPAY','聪明付款',1,0,1,1,8) x
WHERE NOT EXISTS (SELECT 1 FROM `payment_method` p WHERE p.code=x.c);

-- 通道默认配置（演示用 demo 模式；正式将 mode 改 production 并填商户参数）
UPDATE `payment_method` SET `config_json`='{"mode":"demo","api_url":"https://dev.jucaishangfu.com","mch_no":"","app_id":"","secret":"","term_id":"88888888","business_source":"A007","notify_url":""}'
  WHERE `code`='JUCAI' AND `config_json` IS NULL;
UPDATE `payment_method` SET `config_json`='{"mode":"demo","api_url":"http://pay.congmingpay.com","shop_id":"","key":"","device":"100101","notify_url":"","env":"sandbox"}'
  WHERE `code`='CONGMINGPAY' AND `config_json` IS NULL;
