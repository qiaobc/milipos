-- 1.17.0 卡充值 + 礼品卡
-- 目标库：jsh_pos（老机）/ mili_pos（新机）
-- 说明：升级器按「版本 + 文件名」记 sys_upgrade_sql，同一版本同一脚本只执行一次；
--       所以这里直接 ALTER，不做 IF NOT EXISTS 判断（MySQL 5.7 的 DDL 也没有这个语法）。
-- 1) 充值单补「赠送金额 / 赠送积分」：实收记 amount，赠送另记，余额 = 实收 + 赠送
ALTER TABLE `member_recharge`
  ADD COLUMN `gift_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '赠送金额' AFTER `amount`,
  ADD COLUMN `gift_points` int(11) NOT NULL DEFAULT '0' COMMENT '赠送积分' AFTER `gift_amount`;

-- 2) 充值方案补排序、备注
ALTER TABLE `member_recharge_rule`
  ADD COLUMN `sort` int(11) NOT NULL DEFAULT '0' COMMENT '排序，小的在前' AFTER `status`,
  ADD COLUMN `remark` varchar(200) DEFAULT NULL COMMENT '备注' AFTER `sort`;

-- 3) 礼品卡会员类别（member_type=3：不积分、不参与优惠、支持储值）
INSERT INTO `member_category`
  (`store_id`, `code`, `name`, `member_type`, `allow_discount`, `allow_points`, `points_threshold`,
   `monthly_coupon_ids`, `allow_stored_value`, `discount_type`, `price_level`, `discount_rate`,
   `scope_type`, `scope_store_ids`, `card_types`, `remark`, `status`, `sort`, `is_deleted`)
SELECT 0, 'GIFT', '礼品卡', 3, 0, 0, 0.00,
       '', 1, 0, 1, 100.00,
       1, '', 'barcode,id', '礼品卡专用类别：不积分、不打折、卡内余额可消费', 1, 99, 0
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `member_category` WHERE `code` = 'GIFT');

-- 4) 菜单权限：卡充值 / 礼品卡 从按钮级改为菜单级（path 指向前端页面）
UPDATE `sys_permission` SET `type` = 2, `path` = 'memberRecharge', `sort` = 6 WHERE `code` = 'member:recharge';

UPDATE `sys_permission` SET `type` = 2, `path` = 'giftCards', `sort` = 9 WHERE `code` = 'member:gift';

-- 5) 按钮权限（parent_id 80 = 会员管理）
INSERT IGNORE INTO `sys_permission` (`parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES
  (80, '维护充值方案', 'member:recharge:rule', 3, NULL, NULL, 61, 1),
  (80, '发卡/售卡', 'member:gift:issue', 3, NULL, NULL, 62, 1),
  (80, '礼品卡作废', 'member:gift:void', 3, NULL, NULL, 63, 1);
