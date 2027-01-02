-- ============================================================
-- 门店经营范围模板（所属经营模板）v1.6.4 / 构建 20261222.10
-- 作用：总部按「类别 / 品牌 / 供应商 / 单个商品」圈定一个模板卖什么，
--       再把门店挂到模板上。门店的收银台只看得到、也只卖得了范围内的商品。
-- 幂等：可重复执行。
-- ============================================================

CREATE TABLE IF NOT EXISTS `biz_scope` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `name` varchar(50) NOT NULL DEFAULT '' COMMENT '模板名称，如 校园店 / 社区店 / 生鲜店',
  `memo` varchar(200) NOT NULL DEFAULT '' COMMENT '说明',
  `status` tinyint(4) NOT NULL DEFAULT 1 COMMENT '1启用 0停用',
  `rule_json` longtext COMMENT '规则 {categories,brands,suppliers,excludeCategories,excludeBrands,excludeSuppliers,excludeProducts}',
  `product_count` int(11) NOT NULL DEFAULT 0 COMMENT '当前生效商品数',
  `store_count` int(11) NOT NULL DEFAULT 0 COMMENT '挂接门店数',
  `created_at` datetime DEFAULT NULL,
  `updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='门店经营范围模板';

CREATE TABLE IF NOT EXISTS `biz_scope_store` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `scope_id` int(11) NOT NULL,
  `store_id` int(11) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store` (`store_id`),
  KEY `idx_scope` (`scope_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='模板适用门店（一个门店只挂一个模板）';

CREATE TABLE IF NOT EXISTS `biz_scope_product` (
  `scope_id` int(11) NOT NULL,
  `product_id` int(11) NOT NULL,
  `source` tinyint(4) NOT NULL DEFAULT 1 COMMENT '1按规则算出 2手工加入',
  PRIMARY KEY (`scope_id`,`product_id`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='模板生效商品（物化表，保存模板时重算）';

CREATE TABLE IF NOT EXISTS `biz_scope_manual` (
  `scope_id` int(11) NOT NULL,
  `product_id` int(11) NOT NULL,
  `kind` tinyint(4) NOT NULL DEFAULT 1 COMMENT '1强制加入 2强制排除',
  `created_at` datetime DEFAULT NULL,
  PRIMARY KEY (`scope_id`,`product_id`),
  KEY `idx_pm` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品档案里对模板的手工加入/排除';
