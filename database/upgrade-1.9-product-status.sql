-- =============================================================
-- 升级包 1.9：商品状态（生命周期）设置
-- 五级生命周期：1新品 → 2正常 → 3停购 → 4停售 → 5淘汰
-- 兼容旧数据：原 status=1(上架) 统一视为 2(正常)，原 status=0(下架) 视为 4(停售)
-- =============================================================

CREATE TABLE IF NOT EXISTS `product_status_rule` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `status` tinyint(4) NOT NULL COMMENT '阶段：1新品 2正常 3停购 4停售 5淘汰',
  `enabled` tinyint(4) NOT NULL DEFAULT '0' COMMENT '是否启用自动流转 1启用 0关闭',
  `auto_tip` tinyint(4) NOT NULL DEFAULT '1' COMMENT '自动提示 1开启 0关闭',
  `keep_days` int(11) NOT NULL DEFAULT '30' COMMENT '连续 N 天未处理/无销售',
  `next_status` tinyint(4) DEFAULT NULL COMMENT '自动转换的目标阶段',
  `ahead_days` int(11) NOT NULL DEFAULT '2' COMMENT '提前 N 天进入待确认',
  `remark` varchar(200) DEFAULT NULL,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品状态流转规则';

INSERT INTO `product_status_rule` (`status`,`enabled`,`auto_tip`,`keep_days`,`next_status`,`ahead_days`,`remark`)
VALUES
  (1,0,1,30,2,2,'此阶段商品为试销期，可根据商品销售表现决定是否转正'),
  (2,0,1,30,3,5,'此阶段为必经阶段，无法关闭；可以正常采购、配送、销售'),
  (3,1,1,30,4,30,'此阶段商品受季节影响，会停止采购订货，但可以继续销售清仓'),
  (4,1,1,30,5,5,'此阶段商品会停止销售'),
  (5,0,0,30,NULL,0,'此阶段为必经阶段，无法关闭；商品生命周期完结，不可进行销售等业务')
ON DUPLICATE KEY UPDATE `remark`=VALUES(`remark`);

CREATE TABLE IF NOT EXISTS `product_status_pending` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `product_id` bigint(20) NOT NULL,
  `sku` varchar(64) DEFAULT NULL,
  `product_name` varchar(200) DEFAULT NULL,
  `from_status` tinyint(4) NOT NULL,
  `to_status` tinyint(4) NOT NULL,
  `base_date` date DEFAULT NULL COMMENT '起算日：最近动销日，无动销取建档日',
  `idle_days` int(11) NOT NULL DEFAULT '0' COMMENT '已闲置天数',
  `days_left` int(11) NOT NULL DEFAULT '0' COMMENT '距自动转换剩余天数，负数表示已超期',
  `state` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0待确认 1已确认 2已忽略',
  `confirmed_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_product_to` (`product_id`,`to_status`),
  KEY `idx_state` (`state`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品状态待确认数据';

-- 旧数据迁移：上架 → 正常(2)；下架 → 停售(4)
UPDATE `product` SET `status`=2 WHERE `status`=1;
UPDATE `product` SET `status`=4 WHERE `status`=0;

-- 待确认数据处理方式：manual=手动确认，auto=自动确认
INSERT INTO `sys_config` (`store_id`,`config_key`,`config_value`,`remark`)
VALUES (0,'productStatusConfirmMode','manual','商品状态待确认数据处理方式 manual/auto')
ON DUPLICATE KEY UPDATE `remark`=VALUES(`remark`);
