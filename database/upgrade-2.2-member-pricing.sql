-- 升级 2.2：会员优惠（价格优惠 / 折扣优惠 / 适用范围）+ 商品会员价三档
-- 背景：会员类别原来只有「是否优惠」一个开关，现在按参考系统拆成：
--       优惠方式 = 价格（会员价一/二/三）或 折扣（如 85 折），并支持限定适用机构。
-- 影响表：member_category（加列）、product（加 member_price3）
-- 执行：mysql --host=127.0.0.1 --port=3307 --user=root --password=admin -D jsh_pos < upgrade-2.2-member-pricing.sql

ALTER TABLE `member_category`
  ADD COLUMN `member_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1普通会员 2超级会员 3礼品卡' AFTER `name`,
  ADD COLUMN `discount_type` tinyint(4) NOT NULL DEFAULT '0' COMMENT '优惠方式：0无 1价格优惠 2折扣优惠' AFTER `allow_stored_value`,
  ADD COLUMN `price_level` tinyint(4) NOT NULL DEFAULT '1' COMMENT '价格优惠档位：1会员价一 2会员价二 3会员价三' AFTER `discount_type`,
  ADD COLUMN `discount_rate` decimal(5,2) NOT NULL DEFAULT '100.00' COMMENT '折扣率（百分数，85=8.5折）' AFTER `price_level`,
  ADD COLUMN `scope_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '适用范围：1所有机构 2指定机构' AFTER `discount_rate`,
  ADD COLUMN `scope_store_ids` varchar(500) NOT NULL DEFAULT '' COMMENT '指定机构ID，逗号分隔' AFTER `scope_type`,
  ADD COLUMN `points_threshold` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '消费达到多少元才积分，0=不限' AFTER `allow_points`;

-- 商品：补第三档会员价（会员价一/二已有 member_price1、member_price2）
ALTER TABLE `product`
  ADD COLUMN `member_price3` decimal(12,2) DEFAULT NULL COMMENT '会员价三' AFTER `member_price2`;

-- 演示数据：普通会员走会员价一，储值会员走 95 折（可在页面上随时改）
UPDATE `member_category` SET `discount_type`=1, `price_level`=1 WHERE `id`=1;
UPDATE `member_category` SET `discount_type`=2, `discount_rate`=95.00 WHERE `id`=2;
