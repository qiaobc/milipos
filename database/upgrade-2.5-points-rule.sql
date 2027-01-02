-- =============================================================
-- 升级 2.5 · 积分规则（获取规则 + 抵现规则）
-- 幂等：可重复执行
-- =============================================================

-- 积分获取规则：按会员卡 / 商品范围 / 会员日 配置怎么给积分
CREATE TABLE IF NOT EXISTS `points_rule` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `store_scope` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1 所有门店 2 指定门店',
  `store_ids` varchar(255) NOT NULL DEFAULT '' COMMENT '指定门店ID，逗号分隔',
  `name` varchar(64) NOT NULL COMMENT '规则名称',
  `member_category_ids` varchar(255) NOT NULL DEFAULT '' COMMENT '适用会员卡类别，空=全部',
  `scope_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1 全部商品 2 按品类 3 按品牌 4 指定商品 5 按供应商',
  `scope_ids` varchar(1000) NOT NULL DEFAULT '' COMMENT '范围ID，逗号分隔',
  `earn_mode` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1 每元X分 2 每件X分',
  `earn_rate` decimal(10,4) NOT NULL DEFAULT '0.0000' COMMENT '每元/每件给多少分',
  `earn_multiple` decimal(6,2) NOT NULL DEFAULT '1.00' COMMENT '积分倍数，会员日 2 倍填 2',
  `day_type` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0 不限 1 每周固定日 2 日期段',
  `weekdays` varchar(20) NOT NULL DEFAULT '' COMMENT '星期，1=周一 … 7=周日，逗号分隔',
  `start_date` date DEFAULT NULL,
  `end_date` date DEFAULT NULL,
  `min_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '单笔满多少才给积分，0=不限',
  `no_points` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1=命中该范围不给积分（排除项）',
  `priority` int(11) NOT NULL DEFAULT '100' COMMENT '优先级，数字大的先匹配',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1 启用 0 停用',
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  `remark` varchar(255) NOT NULL DEFAULT '',
  `created_at` datetime DEFAULT NULL,
  `updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_status` (`status`,`is_deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='积分获取规则';

-- 积分抵现规则：多少积分当 1 元花，起兑门槛、单笔上限
CREATE TABLE IF NOT EXISTS `points_deduct_rule` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `store_scope` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1 所有门店 2 指定门店',
  `store_ids` varchar(255) NOT NULL DEFAULT '',
  `name` varchar(64) NOT NULL COMMENT '规则名称',
  `member_category_ids` varchar(255) NOT NULL DEFAULT '' COMMENT '适用会员卡类别，空=全部',
  `points_per_yuan` int(11) NOT NULL DEFAULT '100' COMMENT '多少积分抵 1 元',
  `min_points` int(11) NOT NULL DEFAULT '0' COMMENT '起兑积分，0=不限',
  `max_ratio` decimal(5,2) NOT NULL DEFAULT '100.00' COMMENT '单笔最多抵应收的百分比',
  `max_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '单笔封顶金额，0=不限',
  `priority` int(11) NOT NULL DEFAULT '100',
  `status` tinyint(4) NOT NULL DEFAULT '1',
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  `remark` varchar(255) NOT NULL DEFAULT '',
  `created_at` datetime DEFAULT NULL,
  `updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_status` (`status`,`is_deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='积分抵现规则';
