-- ============================================================
-- 1.23.0 门店要货重做：按销量算建议量 + 节假日备货提醒
-- 1) store 加要货周期 / 到货延迟 / 安全天数（覆盖天数 = 三者相加）
-- 2) store_product_param：门店×商品的可选参数（起订量、整箱步进、是否参与建议）
-- 3) holiday_calendar：节日档案（备货提前天数、系数、适用分类）
-- 4) holiday_feedback：备货期每天的建议量快照 + 节后实际销量，用于明年自动修正系数
-- 5) inventory_daily_snapshot：每日可用库存快照，用来算「有货天数」（缺货日不进分母）
-- 6) distribution_request 加来源；明细加建议量/销量/库存/算量说明快照
-- 说明（重要）：
--   MySQL 5.7 不支持 ADD COLUMN IF NOT EXISTS，而升级器是逐条执行、失败即整包回退，
--   所以本文件**刻意不放任何 ALTER TABLE**，只放天然幂等的建表 + 节日数据。
--   9 个新增列（store 3 个、distribution_request 1 个、distribution_request_item 5 个）
--   全部由服务启动时的自迁移 migrate1230() 逐列判断补齐，重复执行无副作用。
--   这样即使升级中途失败重试、或先启动过新版本再补跑 SQL，都不会撞 Duplicate column。
-- ============================================================

CREATE TABLE IF NOT EXISTS `store_product_param` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `min_order_qty` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '起订量，0=不限制',
  `order_step` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '订货步进，0=用商品采购换算系数',
  `suggest_on` tinyint(4) NOT NULL DEFAULT 1 COMMENT '1=参与建议 0=不在建议里出现',
  `must_order` tinyint(4) NOT NULL DEFAULT 0 COMMENT '1=常备必订，算出来 0 也列出来',
  `stock_min` decimal(12,3) DEFAULT NULL COMMENT '可选：库存下限（填了按上下限算）',
  `stock_max` decimal(12,3) DEFAULT NULL COMMENT '可选：库存上限',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_product` (`store_id`,`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='门店商品要货参数';

CREATE TABLE IF NOT EXISTS `holiday_calendar` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `name` varchar(50) NOT NULL COMMENT '节日名，如 中秋',
  `start_date` date NOT NULL COMMENT '节日档期开始（备货高峰起点）',
  `end_date` date NOT NULL COMMENT '节日档期结束',
  `lead_days` int(11) NOT NULL DEFAULT 10 COMMENT '提前多少天开始备货',
  `factor` decimal(5,2) NOT NULL DEFAULT '1.30' COMMENT '备货系数，1.3=按 130% 备',
  `category_ids` varchar(255) NOT NULL DEFAULT '' COMMENT '适用商品分类，空=全店',
  `cat_factors` varchar(500) NOT NULL DEFAULT '' COMMENT '按分类的单品系数，如 12:3.0,15:2.5',
  `remind_on` tinyint(4) NOT NULL DEFAULT 1 COMMENT '1=生成备货提醒',
  `enabled` tinyint(4) NOT NULL DEFAULT 1,
  `note` varchar(200) NOT NULL DEFAULT '',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_date` (`start_date`,`end_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='节日备货档案';

CREATE TABLE IF NOT EXISTS `holiday_feedback` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `holiday_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `category_id` bigint(20) NOT NULL DEFAULT 0 COMMENT '0=全店汇总',
  `snap_date` date NOT NULL COMMENT '备货期内哪一天出的建议',
  `suggest_qty` decimal(14,3) NOT NULL DEFAULT '0.000' COMMENT '当天给出的建议量合计',
  `actual_qty` decimal(14,3) DEFAULT NULL COMMENT '节后回填：档期内实际销量',
  `ratio` decimal(8,4) DEFAULT NULL COMMENT '实际/建议，用于明年修正系数',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_holiday_store_snap` (`holiday_id`,`store_id`,`category_id`,`snap_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='节日备货建议与实际销量对账';

CREATE TABLE IF NOT EXISTS `inventory_daily_snapshot` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `snap_date` date NOT NULL,
  `available` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '当天可用库存',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_product_date` (`store_id`,`product_id`,`snap_date`),
  KEY `idx_date` (`snap_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='每日可用库存快照（算有货天数用）';

-- distribution_request.source、distribution_request_item 的 5 个算量快照列：
-- 同样由自迁移补齐（见文件头说明），此处不再写 ALTER。

-- 内置节日（2026-2027 档期；农历节日按当年公历日期填好，避免换算出错）
-- 每条都带 WHERE NOT EXISTS：重复执行不会插重，也不依赖唯一键。
INSERT INTO `holiday_calendar` (`name`,`start_date`,`end_date`,`lead_days`,`factor`,`category_ids`,`cat_factors`,`remind_on`,`enabled`,`note`)
SELECT '元旦','2026-12-30','2027-01-01',10,1.30,'','',1,1,'跨年三天，礼盒/酒水加量' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `holiday_calendar` WHERE `name`='元旦' AND `start_date`='2026-12-30');

INSERT INTO `holiday_calendar` (`name`,`start_date`,`end_date`,`lead_days`,`factor`,`category_ids`,`cat_factors`,`remind_on`,`enabled`,`note`)
SELECT '春节','2027-02-01','2027-02-06',30,2.00,'','',1,1,'一年最大档，提前一个月备货' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `holiday_calendar` WHERE `name`='春节' AND `start_date`='2027-02-01');

INSERT INTO `holiday_calendar` (`name`,`start_date`,`end_date`,`lead_days`,`factor`,`category_ids`,`cat_factors`,`remind_on`,`enabled`,`note`)
SELECT '元宵','2027-02-10','2027-02-11',7,1.30,'','',1,1,'汤圆/元宵' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `holiday_calendar` WHERE `name`='元宵' AND `start_date`='2027-02-10');

INSERT INTO `holiday_calendar` (`name`,`start_date`,`end_date`,`lead_days`,`factor`,`category_ids`,`cat_factors`,`remind_on`,`enabled`,`note`)
SELECT '清明','2027-04-03','2027-04-05',7,1.20,'','',1,1,'' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `holiday_calendar` WHERE `name`='清明' AND `start_date`='2027-04-03');

INSERT INTO `holiday_calendar` (`name`,`start_date`,`end_date`,`lead_days`,`factor`,`category_ids`,`cat_factors`,`remind_on`,`enabled`,`note`)
SELECT '劳动节','2027-05-01','2027-05-03',10,1.30,'','',1,1,'' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `holiday_calendar` WHERE `name`='劳动节' AND `start_date`='2027-05-01');

INSERT INTO `holiday_calendar` (`name`,`start_date`,`end_date`,`lead_days`,`factor`,`category_ids`,`cat_factors`,`remind_on`,`enabled`,`note`)
SELECT '端午','2027-06-07','2027-06-09',15,1.50,'','',1,1,'粽子/咸鸭蛋' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `holiday_calendar` WHERE `name`='端午' AND `start_date`='2027-06-07');

INSERT INTO `holiday_calendar` (`name`,`start_date`,`end_date`,`lead_days`,`factor`,`category_ids`,`cat_factors`,`remind_on`,`enabled`,`note`)
SELECT '中秋','2027-09-13','2027-09-15',25,2.00,'','',1,1,'月饼按品类单独加系数' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `holiday_calendar` WHERE `name`='中秋' AND `start_date`='2027-09-13');

INSERT INTO `holiday_calendar` (`name`,`start_date`,`end_date`,`lead_days`,`factor`,`category_ids`,`cat_factors`,`remind_on`,`enabled`,`note`)
SELECT '国庆','2027-10-01','2027-10-07',15,1.50,'','',1,1,'' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `holiday_calendar` WHERE `name`='国庆' AND `start_date`='2027-10-01');
