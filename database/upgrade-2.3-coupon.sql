-- 升级 2.3：系统内置优惠券（代金券 / 单品券 / 折扣券 / 兑换券）
-- 券种口径（同类产品的通用做法）：
--   1) 券种决定优惠方式（代金/单品/折扣/兑换），适用范围决定能买什么用（全场/品类/品牌/单品）
--   2) 满减、折扣券结算时自动核销，一单只核一张；兑换券同样一单一张，核销后该商品免单
--   3) 有效期两种：固定日期；或领取后 N 天生效 + 有效 N 天
--   4) 发放总量、每人限领、适用门店、是否与会员优惠同享
-- 执行：mysql --host=127.0.0.1 --port=3307 --user=root --password=admin -D jsh_pos < upgrade-2.3-coupon.sql

CREATE TABLE IF NOT EXISTS `coupon` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=全部门店',
  `code` varchar(32) NOT NULL COMMENT '券编码',
  `name` varchar(80) NOT NULL COMMENT '券名称',
  `coupon_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1代金券 2单品券 3折扣券 4兑换券',
  `scope_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1全场 2按品类 3按品牌 4指定商品',
  `scope_ids` varchar(1000) NOT NULL DEFAULT '' COMMENT '适用范围ID，逗号分隔',
  `threshold_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '使用门槛：满多少元可用，0=无门槛',
  `face_value` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '抵扣金额（代金券/单品券）',
  `discount_rate` decimal(5,2) NOT NULL DEFAULT '100.00' COMMENT '折扣率，85=8.5折（折扣券）',
  `max_discount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '折扣券最高优惠金额，0=不限',
  `exchange_product_id` bigint(20) DEFAULT NULL COMMENT '兑换券：可兑换的商品ID',
  `exchange_qty` decimal(12,3) NOT NULL DEFAULT '1.000' COMMENT '兑换券：单张可兑换数量',
  `valid_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1固定日期 2领取后生效',
  `start_date` date DEFAULT NULL COMMENT '固定日期：生效日',
  `end_date` date DEFAULT NULL COMMENT '固定日期：失效日（含当天）',
  `delay_days` int(11) NOT NULL DEFAULT '0' COMMENT '领取后：几天后生效',
  `valid_days` int(11) NOT NULL DEFAULT '30' COMMENT '领取后：有效天数',
  `total_qty` int(11) NOT NULL DEFAULT '0' COMMENT '发放总量，0=不限',
  `per_member_limit` int(11) NOT NULL DEFAULT '1' COMMENT '每人限领张数，0=不限',
  `store_scope` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1所有机构 2指定机构',
  `store_ids` varchar(300) NOT NULL DEFAULT '' COMMENT '指定机构ID，逗号分隔',
  `member_only` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1仅会员可用',
  `stack_member` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1可与会员价/会员折扣同享',
  `remark` varchar(200) DEFAULT NULL,
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1启用 0停用',
  `created_at` datetime DEFAULT NULL,
  `updated_at` datetime DEFAULT NULL,
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_coupon_code` (`code`),
  KEY `idx_coupon_name` (`name`),
  KEY `idx_coupon_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='优惠券模板（系统内置券）';

CREATE TABLE IF NOT EXISTS `coupon_instance` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `coupon_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `member_id` bigint(20) DEFAULT NULL,
  `code` varchar(32) NOT NULL COMMENT '券码（可扫码/手输核销）',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1未使用 2已使用 3已过期 4已作废',
  `received_at` datetime DEFAULT NULL COMMENT '领取时间',
  `start_at` datetime DEFAULT NULL COMMENT '生效时间',
  `expire_at` datetime DEFAULT NULL COMMENT '失效时间',
  `used_at` datetime DEFAULT NULL COMMENT '核销时间',
  `order_id` bigint(20) DEFAULT NULL COMMENT '核销订单',
  `order_no` varchar(40) DEFAULT NULL COMMENT '核销订单号（冗余，明细好查）',
  `used_store_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_coupon_instance_code` (`code`),
  KEY `idx_ci_coupon` (`coupon_id`),
  KEY `idx_ci_member` (`member_id`, `status`),
  KEY `idx_ci_expire` (`expire_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员持有券实例（发出去的一张券）';

-- 订单上记录券抵扣，方便对账（老数据默认为 0 / NULL）
ALTER TABLE `sales_order`
  ADD COLUMN `coupon_instance_id` bigint(20) DEFAULT NULL COMMENT '核销的会员券' AFTER `promotion_code`,
  ADD COLUMN `coupon_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '券抵扣金额' AFTER `coupon_instance_id`;

-- 会员类别：每月赠券（存券模板ID，逗号分隔；发券时按此配置自动发）
ALTER TABLE `member_category`
  ADD COLUMN `monthly_coupon_ids` varchar(300) NOT NULL DEFAULT '' COMMENT '每月赠券的券模板ID，逗号分隔' AFTER `points_threshold`;

-- 菜单权限：会员管理 → 优惠券（挂在 80 会员管理 下）
INSERT IGNORE INTO `sys_permission` (`id`,`parent_id`,`name`,`code`,`type`,`path`,`sort`,`status`)
VALUES (806,80,'优惠券','member:coupon',2,'coupons',6,1);

-- 已有「会员资料」权限的角色，一并授予优惠券
INSERT IGNORE INTO `sys_role_permission` (`role_id`,`permission_id`)
SELECT rp.role_id, 806 FROM `sys_role_permission` rp
  JOIN `sys_permission` p ON p.id=rp.permission_id
 WHERE p.code='member:list';
