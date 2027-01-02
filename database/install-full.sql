-- =====================================================================
--  米粒零售系统 · 全量安装脚本（一次装完，不用再逐个打升级包）
--  ---------------------------------------------------------------------
--  生成时间：2026-12-29 16:42    对应版本：V1.44.13
--  由 backend-nestjs\tools\build-install-full.ps1 自动生成，不要手改
--
--  用法一（命令行，宝塔终端 / SSH）：
--      mysql -uroot -p < install-full.sql
--  用法二（图形工具）：
--      phpMyAdmin / Navicat / DBeaver 打开本文件 → 全选 → 执行一次
--
--  内容：
--    1. 建库 jsh_pos（utf8mb4）
--    2. 全部表结构（与开发库逐字段一致，含所有历史增量）
--    3. 基础数据：管理员账号占位、角色与权限、系统参数、付款方式、打印模板、
--       会员等级与类别、商品单位与状态规则、节假日备货档期、主仓
--
--  装完打开后台：http://服务器IP/index.html
--  第一次打开是「初始化向导」，自己填软件名称、管理员账号、密码，填完直接进后台。
--  预置的 admin / 123456 只是占位：向导一提交就会被改名改密，不能用它登录。
--
--  注意：
--    · 要装到别的库名：把本文件里的 `jsh_pos` 全部替换成你的库名（共 3 处），
--      同时把后端 .env 里的 DB_NAME 设成同一个名字
--    · 门店名称与管理员手机号一律留空，由客户自己在后台填写
--    · 支付通道参数（太米 / 鲸有米 / 巨彩付等）为空，需要门店自己填密钥
--    · 脚本可重复执行：CREATE TABLE IF NOT EXISTS / INSERT IGNORE
--    · 老库升级不要用本文件，仍走后台「系统升级」逐版本升
-- =====================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE DATABASE IF NOT EXISTS `jsh_pos`
  DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
USE `jsh_pos`;

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `biz_scope` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `name` varchar(50) NOT NULL DEFAULT '' COMMENT '模板名称，如 校园店 / 社区店 / 生鲜店',
  `memo` varchar(200) NOT NULL DEFAULT '' COMMENT '说明',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1启用 0停用',
  `rule_json` longtext COMMENT '规则 {categories,brands,suppliers,excludeCategories,excludeBrands,excludeSuppliers,excludeProducts}',
  `product_count` int(11) NOT NULL DEFAULT '0' COMMENT '当前生效商品数',
  `store_count` int(11) NOT NULL DEFAULT '0' COMMENT '挂接门店数',
  `created_at` datetime DEFAULT NULL,
  `updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='门店经营范围模板';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `biz_scope` WRITE;
/*!40000 ALTER TABLE `biz_scope` DISABLE KEYS */;
/*!40000 ALTER TABLE `biz_scope` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `biz_scope_manual` (
  `scope_id` int(11) NOT NULL,
  `product_id` int(11) NOT NULL,
  `kind` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1强制加入 2强制排除',
  `created_at` datetime DEFAULT NULL,
  PRIMARY KEY (`scope_id`,`product_id`),
  KEY `idx_pm` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品档案里对模板的手工加入/排除';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `biz_scope_manual` WRITE;
/*!40000 ALTER TABLE `biz_scope_manual` DISABLE KEYS */;
/*!40000 ALTER TABLE `biz_scope_manual` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `biz_scope_product` (
  `scope_id` int(11) NOT NULL,
  `product_id` int(11) NOT NULL,
  `source` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1按规则算出 2手工加入',
  PRIMARY KEY (`scope_id`,`product_id`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='模板生效商品（物化表，保存模板时重算）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `biz_scope_product` WRITE;
/*!40000 ALTER TABLE `biz_scope_product` DISABLE KEYS */;
/*!40000 ALTER TABLE `biz_scope_product` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `biz_scope_store` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `scope_id` int(11) NOT NULL,
  `store_id` int(11) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store` (`store_id`),
  KEY `idx_scope` (`scope_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='模板适用门店（一个门店只挂一个模板）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `biz_scope_store` WRITE;
/*!40000 ALTER TABLE `biz_scope_store` DISABLE KEYS */;
/*!40000 ALTER TABLE `biz_scope_store` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `brand` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL,
  `code` varchar(50) DEFAULT NULL,
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品品牌';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `brand` WRITE;
/*!40000 ALTER TABLE `brand` DISABLE KEYS */;
/*!40000 ALTER TABLE `brand` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `cashier_shift` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `shift_no` varchar(50) NOT NULL COMMENT '班次号',
  `cashier_id` bigint(20) NOT NULL COMMENT '收银员',
  `open_time` datetime NOT NULL COMMENT '开班时间',
  `close_time` datetime DEFAULT NULL COMMENT '交班时间',
  `open_amount` decimal(12,2) DEFAULT '0.00' COMMENT '开班备用金',
  `close_amount` decimal(12,2) DEFAULT NULL COMMENT '交班现金',
  `order_count` int(11) DEFAULT '0' COMMENT '班次订单数',
  `total_amount` decimal(12,2) DEFAULT '0.00' COMMENT '班次营业额',
  `status` tinyint(4) DEFAULT '1' COMMENT '1营业中 2已交班',
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `prize_qty` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '本班兑奖瓶数',
  `prize_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '本班兑奖收入（加价购金额）',
  `cap_expect` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '应交瓶盖数',
  `cap_actual` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '实交瓶盖数',
  `cap_diff` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '少交瓶盖数（正数=少交）',
  `cap_diff_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '少交瓶盖折款',
  `cap_diff_reason` varchar(20) NOT NULL DEFAULT '' COMMENT '破损/顾客未给/遗失/其他',
  `cap_diff_note` varchar(200) NOT NULL DEFAULT '',
  `cap_diff_mode` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1挂账扣款 2当场补现金',
  `cash_amount` decimal(14,2) DEFAULT NULL COMMENT '关班时的当班现金快照',
  `recharge_cash` decimal(14,2) DEFAULT NULL COMMENT '关班时的当班充值现金快照',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_shift_no` (`shift_no`),
  KEY `idx_store_cashier` (`store_id`,`cashier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='收银交班';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `cashier_shift` WRITE;
/*!40000 ALTER TABLE `cashier_shift` DISABLE KEYS */;
/*!40000 ALTER TABLE `cashier_shift` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `company` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT COMMENT '主键',
  `name` varchar(100) NOT NULL COMMENT '企业名称',
  `code` varchar(50) NOT NULL COMMENT '企业编码',
  `contact` varchar(50) DEFAULT NULL COMMENT '联系人',
  `phone` varchar(20) DEFAULT NULL COMMENT '联系电话',
  `status` tinyint(4) DEFAULT '1' COMMENT '1启用 0停用',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='企业/总部';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `company` WRITE;
/*!40000 ALTER TABLE `company` DISABLE KEYS */;
/*!40000 ALTER TABLE `company` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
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
  `code_mode` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1会员领取 2券码制（打印券）',
  `need_password` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1核销需输入密码',
  `code_prefix` varchar(8) NOT NULL DEFAULT '' COMMENT '券号前缀',
  `code_len` int(11) NOT NULL DEFAULT '10' COMMENT '券号随机位数',
  `password_len` int(11) NOT NULL DEFAULT '4' COMMENT '密码位数',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_coupon_code` (`code`),
  KEY `idx_coupon_name` (`name`),
  KEY `idx_coupon_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='优惠券模板（系统内置券）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `coupon` WRITE;
/*!40000 ALTER TABLE `coupon` DISABLE KEYS */;
/*!40000 ALTER TABLE `coupon` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `coupon_code` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `coupon_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=全部门店',
  `batch_no` varchar(32) NOT NULL DEFAULT '' COMMENT '生成批次号',
  `code` varchar(32) NOT NULL COMMENT '券号',
  `password` varchar(16) DEFAULT NULL COMMENT '核销密码（可选）',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1未核销 2已核销 3已作废 4已过期',
  `member_id` bigint(20) DEFAULT NULL COMMENT '核销时绑定的会员',
  `start_at` datetime DEFAULT NULL,
  `expire_at` datetime DEFAULT NULL,
  `used_at` datetime DEFAULT NULL,
  `order_id` bigint(20) DEFAULT NULL,
  `order_no` varchar(40) DEFAULT NULL,
  `used_store_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_coupon_code_code` (`code`),
  KEY `idx_coupon_code_coupon` (`coupon_id`),
  KEY `idx_coupon_code_batch` (`batch_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='优惠券券码池（打印券）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `coupon_code` WRITE;
/*!40000 ALTER TABLE `coupon_code` DISABLE KEYS */;
/*!40000 ALTER TABLE `coupon_code` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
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
  KEY `idx_ci_member` (`member_id`,`status`),
  KEY `idx_ci_expire` (`expire_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员持有券实例（发出去的一张券）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `coupon_instance` WRITE;
/*!40000 ALTER TABLE `coupon_instance` DISABLE KEYS */;
/*!40000 ALTER TABLE `coupon_instance` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `distribution_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL COMMENT '调出门店',
  `to_store_id` bigint(20) NOT NULL COMMENT '调入门店',
  `from_warehouse_id` bigint(20) DEFAULT NULL COMMENT '调出仓库',
  `to_warehouse_id` bigint(20) DEFAULT NULL COMMENT '调入仓库（默认对方主仓）',
  `from_store_name` varchar(100) DEFAULT NULL COMMENT '调出门店名称快照',
  `to_store_name` varchar(100) DEFAULT NULL COMMENT '调入门店名称快照',
  `distribution_no` varchar(50) NOT NULL,
  `type` tinyint(4) DEFAULT '1' COMMENT '1配送 2调拨 3退货',
  `related_request_no` varchar(50) DEFAULT NULL,
  `total_qty` decimal(12,3) DEFAULT '0.000',
  `total_amount` decimal(12,2) DEFAULT '0.00',
  `status` tinyint(4) DEFAULT '1' COMMENT '1待发货 2在途 3已收货 4有差异 5已完成',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `received_at` datetime DEFAULT NULL,
  `operator_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `out_change_no` varchar(50) DEFAULT NULL COMMENT '调出流水单号(type=8)',
  `in_change_no` varchar(50) DEFAULT NULL COMMENT '调入流水单号(type=9)',
  `resolve_type` tinyint(4) DEFAULT NULL COMMENT '1 确认损耗 2 差异补收',
  `resolve_remark` varchar(200) DEFAULT NULL COMMENT '结案说明',
  `resolved_at` datetime DEFAULT NULL COMMENT '结案时间',
  `resolved_by` varchar(64) DEFAULT NULL COMMENT '结案人',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_distribution_no` (`distribution_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='配送/调拨单主表';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `distribution_order` WRITE;
/*!40000 ALTER TABLE `distribution_order` DISABLE KEYS */;
/*!40000 ALTER TABLE `distribution_order` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `distribution_order_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `distribution_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `product_name` varchar(150) DEFAULT NULL,
  `sku` varchar(50) DEFAULT NULL,
  `send_qty` decimal(12,3) NOT NULL COMMENT '发货数量',
  `receive_qty` decimal(12,3) DEFAULT '0.000' COMMENT '实收数量',
  `diff_qty` decimal(12,3) DEFAULT '0.000' COMMENT '差异数量',
  `cost_price` decimal(12,2) DEFAULT '0.00',
  `price` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '配送价（默认=成本价，未发货前可调）',
  PRIMARY KEY (`id`),
  KEY `idx_distribution` (`distribution_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='配送单明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `distribution_order_item` WRITE;
/*!40000 ALTER TABLE `distribution_order_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `distribution_order_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `distribution_request` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL COMMENT '要货门店',
  `request_no` varchar(50) NOT NULL,
  `from_store_id` bigint(20) DEFAULT NULL COMMENT '供货方（总部/配送中心）',
  `distribution_no` varchar(50) DEFAULT NULL COMMENT '审核后生成的配送单号',
  `expect_date` date DEFAULT NULL COMMENT '期望到货日',
  `total_qty` decimal(12,3) DEFAULT '0.000',
  `status` tinyint(4) DEFAULT '1' COMMENT '1待处理 2已发货 3已完成 4已取消',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `operator_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `audited_at` datetime DEFAULT NULL COMMENT '审核时间',
  `source` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1手工 2建议补货 3常购清单 4节日备货',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_request_no` (`request_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='门店要货申请主表';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `distribution_request` WRITE;
/*!40000 ALTER TABLE `distribution_request` DISABLE KEYS */;
/*!40000 ALTER TABLE `distribution_request` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `distribution_request_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `request_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `product_name` varchar(150) DEFAULT NULL,
  `sku` varchar(50) DEFAULT NULL,
  `qty` decimal(12,3) NOT NULL,
  `approved_qty` decimal(12,3) DEFAULT '0.000',
  `suggest_qty` decimal(12,3) DEFAULT NULL COMMENT '系统建议量',
  `sale_qty` decimal(12,3) DEFAULT NULL COMMENT '区间净销量',
  `stock_qty` decimal(12,3) DEFAULT NULL COMMENT '门店库存',
  `calc_note` varchar(255) NOT NULL DEFAULT '' COMMENT '算量说明',
  `manual_adjusted` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1=手动改过',
  `short_qty` decimal(14,3) DEFAULT NULL COMMENT '供不应求的缺口数量',
  `audit_note` varchar(200) DEFAULT NULL COMMENT '审核说明（为什么少发）',
  PRIMARY KEY (`id`),
  KEY `idx_request` (`request_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='要货申请明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `distribution_request_item` WRITE;
/*!40000 ALTER TABLE `distribution_request_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `distribution_request_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `doc_flow_log` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `kind` varchar(40) NOT NULL COMMENT '单据类型 key',
  `doc_no` varchar(64) NOT NULL COMMENT '业务单号',
  `doc_id` bigint(20) DEFAULT NULL,
  `action` varchar(20) NOT NULL COMMENT '动作 submit/approve/void...',
  `from_status` varchar(20) DEFAULT NULL COMMENT '源状态（DocFlow 口径）',
  `to_status` varchar(20) DEFAULT NULL COMMENT '目标状态',
  `reason` varchar(200) DEFAULT NULL,
  `operator_id` bigint(20) DEFAULT NULL,
  `operator_name` varchar(64) DEFAULT NULL,
  `store_id` bigint(20) DEFAULT NULL,
  `source` varchar(20) NOT NULL DEFAULT 'legacy' COMMENT 'api=统一入口 legacy=业务模块回写',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_kind_no` (`kind`,`doc_no`),
  KEY `idx_time` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='单据流转轨迹';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `doc_flow_log` WRITE;
/*!40000 ALTER TABLE `doc_flow_log` DISABLE KEYS */;
/*!40000 ALTER TABLE `doc_flow_log` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `fin_ledger` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `biz_type` varchar(32) NOT NULL COMMENT '来源类型',
  `biz_no` varchar(64) NOT NULL COMMENT '业务单号',
  `biz_id` bigint(20) NOT NULL DEFAULT '0',
  `line_no` int(11) NOT NULL DEFAULT '1' COMMENT '同一单号下的分录序号',
  `account` varchar(32) NOT NULL COMMENT '账套账户 CASH/BANK/WECHAT/.../MEMBER_BALANCE',
  `direction` tinyint(4) NOT NULL COMMENT '1 流入 2 流出',
  `amount` decimal(14,2) NOT NULL DEFAULT '0.00',
  `member_id` bigint(20) DEFAULT NULL,
  `channel` varchar(30) NOT NULL DEFAULT '',
  `period` char(7) NOT NULL COMMENT '会计期间 YYYY-MM',
  `occurred_at` datetime NOT NULL,
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1 有效 2 已冲红',
  `reverse_id` bigint(20) DEFAULT NULL COMMENT '冲销它的那条流水id',
  `remark` varchar(200) NOT NULL DEFAULT '',
  `operator_id` bigint(20) DEFAULT NULL,
  `operator_name` varchar(64) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_biz_line` (`biz_type`,`biz_no`,`line_no`),
  KEY `idx_period` (`period`),
  KEY `idx_store_time` (`store_id`,`occurred_at`),
  KEY `idx_account` (`account`),
  KEY `idx_member` (`member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='统一账务流水';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `fin_ledger` WRITE;
/*!40000 ALTER TABLE `fin_ledger` DISABLE KEYS */;
/*!40000 ALTER TABLE `fin_ledger` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `fin_period` (
  `period` char(7) NOT NULL COMMENT 'YYYY-MM',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1 打开 2 已月结',
  `inflow` decimal(16,2) NOT NULL DEFAULT '0.00',
  `outflow` decimal(16,2) NOT NULL DEFAULT '0.00',
  `entry_count` int(11) NOT NULL DEFAULT '0',
  `diff_amount` decimal(16,2) NOT NULL DEFAULT '0.00' COMMENT '结账时对账差额',
  `closed_by` varchar(64) DEFAULT NULL,
  `closed_at` datetime DEFAULT NULL,
  `reopen_count` int(11) NOT NULL DEFAULT '0',
  `note` varchar(200) NOT NULL DEFAULT '',
  PRIMARY KEY (`period`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会计期间（月结）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `fin_period` WRITE;
/*!40000 ALTER TABLE `fin_period` DISABLE KEYS */;
/*!40000 ALTER TABLE `fin_period` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `fin_post_fail` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `biz_type` varchar(32) NOT NULL COMMENT '来源类型',
  `biz_no` varchar(64) NOT NULL COMMENT '业务单号',
  `biz_id` bigint(20) NOT NULL DEFAULT '0',
  `line_no` int(11) NOT NULL DEFAULT '1',
  `account` varchar(32) NOT NULL DEFAULT '',
  `direction` tinyint(4) NOT NULL DEFAULT '1',
  `amount` decimal(14,2) NOT NULL DEFAULT '0.00',
  `member_id` bigint(20) DEFAULT NULL,
  `channel` varchar(30) NOT NULL DEFAULT '',
  `period` char(7) NOT NULL DEFAULT '' COMMENT '记账期间',
  `occurred_at` datetime NOT NULL COMMENT '业务发生时间',
  `remark` varchar(200) NOT NULL DEFAULT '',
  `reason_type` varchar(12) NOT NULL DEFAULT 'error' COMMENT 'error=写库异常 period_closed=期间已月结',
  `reason` varchar(300) NOT NULL DEFAULT '',
  `status` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0 待补记 1 已补记 2 已忽略',
  `retry_count` int(11) NOT NULL DEFAULT '0',
  `handled_by` varchar(64) DEFAULT NULL,
  `handled_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_biz_line` (`biz_type`,`biz_no`,`line_no`),
  KEY `idx_status` (`status`,`id`),
  KEY `idx_period` (`period`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='记账失败待补';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `fin_post_fail` WRITE;
/*!40000 ALTER TABLE `fin_post_fail` DISABLE KEYS */;
/*!40000 ALTER TABLE `fin_post_fail` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `fin_reconcile_run` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `period` char(7) NOT NULL,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=全部门店',
  `row_count` int(11) NOT NULL DEFAULT '0',
  `diff_count` int(11) NOT NULL DEFAULT '0',
  `diff_amount` decimal(16,2) NOT NULL DEFAULT '0.00',
  `detail` text COMMENT '差异明细(JSON)',
  `operator_id` bigint(20) DEFAULT NULL,
  `operator_name` varchar(64) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_period` (`period`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='对账结果快照';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `fin_reconcile_run` WRITE;
/*!40000 ALTER TABLE `fin_reconcile_run` DISABLE KEYS */;
/*!40000 ALTER TABLE `fin_reconcile_run` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `fusion_config` (
  `id` tinyint(4) NOT NULL DEFAULT '1',
  `program_id` varchar(64) NOT NULL DEFAULT '' COMMENT '应用ID（客户经理分配）',
  `app_secret` varchar(128) NOT NULL DEFAULT '' COMMENT '应用密钥',
  `agent_id` varchar(64) NOT NULL DEFAULT '' COMMENT '合作商ID',
  `brand_id` varchar(32) NOT NULL DEFAULT 'FusionPOS' COMMENT '设备类型ID',
  `api_base` varchar(128) NOT NULL DEFAULT 'https://api.congmingpay.com' COMMENT '平台域名',
  `pay_channel` varchar(32) NOT NULL DEFAULT 'jucai' COMMENT '实际出款通道：jucai/congmingpay',
  `mode` varchar(16) NOT NULL DEFAULT 'demo' COMMENT 'demo/production',
  `enabled` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1=对外接口启用',
  `updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='融合POS 接口配置（单行 id=1）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `fusion_config` WRITE;
/*!40000 ALTER TABLE `fusion_config` DISABLE KEYS */;
/*!40000 ALTER TABLE `fusion_config` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `fusion_event` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `type` varchar(32) NOT NULL DEFAULT '' COMMENT 'auth_callback 等',
  `payload` mediumtext,
  `created_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_type_time` (`type`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='融合POS 平台事件（授权回调等）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `fusion_event` WRITE;
/*!40000 ALTER TABLE `fusion_event` DISABLE KEYS */;
/*!40000 ALTER TABLE `fusion_event` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `fusion_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `order_id` varchar(64) NOT NULL COMMENT '平台订单号',
  `shop_id` varchar(64) NOT NULL DEFAULT '' COMMENT '平台门店号',
  `short_key` varchar(64) NOT NULL DEFAULT '' COMMENT '款台/终端号',
  `sn` varchar(64) NOT NULL DEFAULT '' COMMENT '设备序列号',
  `money` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '订单金额（元）',
  `body` varchar(128) NOT NULL DEFAULT '' COMMENT '商品说明',
  `auth_code_tail` varchar(8) NOT NULL DEFAULT '' COMMENT '付款码后 4 位（不存全码）',
  `pay_status` varchar(16) NOT NULL DEFAULT 'paying' COMMENT 'success/paying/fail',
  `pay_fail_msg` varchar(255) NOT NULL DEFAULT '',
  `transaction_id` varchar(64) DEFAULT NULL COMMENT '商户订单号（返回给平台）',
  `channel_trade_no` varchar(64) DEFAULT NULL COMMENT '渠道交易号',
  `time_end` varchar(20) DEFAULT NULL COMMENT 'yyyyMMddHHmmss',
  `upstream_channel` varchar(32) NOT NULL DEFAULT '' COMMENT '上游通道码',
  `upstream_trade_no` varchar(64) DEFAULT NULL COMMENT '上游交易号',
  `raw` mediumtext COMMENT '原始请求',
  `created_at` datetime DEFAULT NULL,
  `updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_id` (`order_id`),
  KEY `idx_txn` (`transaction_id`),
  KEY `idx_channel_trade` (`channel_trade_no`),
  KEY `idx_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='融合POS 收款台账（不写销售单）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `fusion_order` WRITE;
/*!40000 ALTER TABLE `fusion_order` DISABLE KEYS */;
/*!40000 ALTER TABLE `fusion_order` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `fusion_refund` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `refund_order_id` varchar(64) NOT NULL COMMENT '平台退款单号',
  `order_id` varchar(64) NOT NULL COMMENT '原订单号',
  `money` decimal(12,2) NOT NULL DEFAULT '0.00',
  `refund_status` varchar(16) NOT NULL DEFAULT 'refunding' COMMENT 'success/refunding/fail',
  `refund_fail_msg` varchar(255) NOT NULL DEFAULT '',
  `refund_transaction_id` varchar(64) DEFAULT NULL COMMENT '退款流水号（返回给平台）',
  `refund_time` varchar(20) DEFAULT NULL,
  `raw` mediumtext,
  `created_at` datetime DEFAULT NULL,
  `updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_refund_no` (`refund_order_id`),
  KEY `idx_order` (`order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='融合POS 退款台账';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `fusion_refund` WRITE;
/*!40000 ALTER TABLE `fusion_refund` DISABLE KEYS */;
/*!40000 ALTER TABLE `fusion_refund` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `gift_card` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `card_no` varchar(50) NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  `balance` decimal(12,2) NOT NULL,
  `status` tinyint(4) DEFAULT '1' COMMENT '1未售 2已售 3已用完',
  `sale_order_no` varchar(50) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_card_no` (`card_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='礼品卡';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `gift_card` WRITE;
/*!40000 ALTER TABLE `gift_card` DISABLE KEYS */;
/*!40000 ALTER TABLE `gift_card` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `holiday_calendar` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `name` varchar(50) NOT NULL COMMENT '节日名',
  `start_date` date NOT NULL COMMENT '档期开始',
  `end_date` date NOT NULL COMMENT '档期结束',
  `lead_days` int(11) NOT NULL DEFAULT '10' COMMENT '提前备货天数',
  `factor` decimal(5,2) NOT NULL DEFAULT '1.30' COMMENT '备货系数',
  `category_ids` varchar(255) NOT NULL DEFAULT '' COMMENT '适用分类，空=全店',
  `cat_factors` varchar(500) NOT NULL DEFAULT '' COMMENT '分类单独系数 12:3.0,15:2.5',
  `remind_on` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1=生成提醒',
  `enabled` tinyint(4) NOT NULL DEFAULT '1',
  `note` varchar(200) NOT NULL DEFAULT '',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_date` (`start_date`,`end_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='节日备货档案';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `holiday_calendar` WRITE;
/*!40000 ALTER TABLE `holiday_calendar` DISABLE KEYS */;
INSERT IGNORE INTO `holiday_calendar` (`id`, `name`, `start_date`, `end_date`, `lead_days`, `factor`, `category_ids`, `cat_factors`, `remind_on`, `enabled`, `note`, `created_at`, `updated_at`) VALUES (1,'元旦','2026-12-30','2027-01-01',10,1.30,'','',1,1,'跨年三天，礼盒/酒水加量','2026-12-25 18:14:59','2026-12-25 18:14:59'),(2,'春节','2027-02-01','2027-02-06',30,2.00,'','',1,1,'一年最大档，提前一个月备货','2026-12-25 18:14:59','2026-12-25 18:14:59'),(3,'元宵','2027-02-10','2027-02-11',7,1.30,'','',1,1,'汤圆/元宵','2026-12-25 18:14:59','2026-12-25 18:14:59'),(4,'清明','2027-04-03','2027-04-05',7,1.20,'','',1,1,'','2026-12-25 18:14:59','2026-12-25 18:14:59'),(5,'劳动节','2027-05-01','2027-05-03',10,1.30,'','',1,1,'','2026-12-25 18:14:59','2026-12-25 18:14:59'),(6,'端午','2027-06-07','2027-06-09',15,1.50,'','',1,1,'粽子/咸鸭蛋','2026-12-25 18:14:59','2026-12-25 18:14:59'),(7,'中秋','2027-09-13','2027-09-15',25,2.00,'','',1,1,'月饼按品类单独加系数','2026-12-25 18:14:59','2026-12-25 18:14:59'),(8,'国庆','2027-10-01','2027-10-07',15,1.50,'','',1,1,'','2026-12-25 18:14:59','2026-12-25 18:14:59');
/*!40000 ALTER TABLE `holiday_calendar` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `holiday_feedback` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `holiday_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `category_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=全店汇总',
  `snap_date` date NOT NULL,
  `suggest_qty` decimal(14,3) NOT NULL DEFAULT '0.000',
  `actual_qty` decimal(14,3) DEFAULT NULL,
  `ratio` decimal(8,4) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_holiday_store_snap` (`holiday_id`,`store_id`,`category_id`,`snap_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='节日建议与实际销量对账';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `holiday_feedback` WRITE;
/*!40000 ALTER TABLE `holiday_feedback` DISABLE KEYS */;
/*!40000 ALTER TABLE `holiday_feedback` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `inventory` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `warehouse_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `quantity` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '在库数量',
  `locked_quantity` decimal(12,3) DEFAULT '0.000' COMMENT '锁定数量',
  `available_quantity` decimal(12,3) DEFAULT '0.000' COMMENT '可用数量',
  `cost_price` decimal(12,2) DEFAULT '0.00' COMMENT '移动加权成本价',
  `safety_stock` decimal(12,3) DEFAULT '0.000' COMMENT '安全库存下限',
  `max_stock` decimal(12,3) DEFAULT NULL COMMENT '库存上限',
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wh_product` (`warehouse_id`,`product_id`),
  KEY `idx_store_product` (`store_id`,`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='库存台账';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `inventory` WRITE;
/*!40000 ALTER TABLE `inventory` DISABLE KEYS */;
/*!40000 ALTER TABLE `inventory` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `inventory_batch` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `warehouse_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `batch_no` varchar(50) NOT NULL COMMENT '批次号',
  `quantity` decimal(12,3) NOT NULL DEFAULT '0.000',
  `production_date` date DEFAULT NULL,
  `expire_date` date DEFAULT NULL COMMENT '保质期到期日',
  `cost_price` decimal(12,2) DEFAULT '0.00',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wh_batch` (`warehouse_id`,`product_id`,`batch_no`),
  KEY `idx_expire` (`expire_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='库存批次（效期管理）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `inventory_batch` WRITE;
/*!40000 ALTER TABLE `inventory_batch` DISABLE KEYS */;
/*!40000 ALTER TABLE `inventory_batch` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `inventory_daily_snapshot` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `snap_date` date NOT NULL,
  `available` decimal(12,3) NOT NULL DEFAULT '0.000',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_product_date` (`store_id`,`product_id`,`snap_date`),
  KEY `idx_date` (`snap_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='每日可用库存快照';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `inventory_daily_snapshot` WRITE;
/*!40000 ALTER TABLE `inventory_daily_snapshot` DISABLE KEYS */;
/*!40000 ALTER TABLE `inventory_daily_snapshot` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `marketing_flash_sale` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `sale_price` decimal(12,2) NOT NULL,
  `stock_limit` int(11) DEFAULT NULL,
  `start_time` datetime NOT NULL,
  `end_time` datetime NOT NULL,
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='秒杀活动';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `marketing_flash_sale` WRITE;
/*!40000 ALTER TABLE `marketing_flash_sale` DISABLE KEYS */;
/*!40000 ALTER TABLE `marketing_flash_sale` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `marketing_group_buy` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `group_price` decimal(12,2) NOT NULL,
  `group_size` int(11) NOT NULL DEFAULT '2' COMMENT '成团人数',
  `start_time` datetime NOT NULL,
  `end_time` datetime NOT NULL,
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='拼团活动';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `marketing_group_buy` WRITE;
/*!40000 ALTER TABLE `marketing_group_buy` DISABLE KEYS */;
/*!40000 ALTER TABLE `marketing_group_buy` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `marketing_signin` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `member_id` bigint(20) NOT NULL,
  `signin_date` date NOT NULL,
  `points` int(11) DEFAULT '0' COMMENT '签到赠送积分',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_member_date` (`member_id`,`signin_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='签到有礼';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `marketing_signin` WRITE;
/*!40000 ALTER TABLE `marketing_signin` DISABLE KEYS */;
/*!40000 ALTER TABLE `marketing_signin` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL COMMENT '开卡门店',
  `member_no` varchar(50) NOT NULL COMMENT '会员编号',
  `name` varchar(50) NOT NULL,
  `avatar` varchar(255) DEFAULT NULL COMMENT '会员照片（站内 /uploads/member/ 路径）',
  `phone` varchar(20) DEFAULT NULL COMMENT '手机号（唯一识别，可为空：储值卡可不登记）',
  `gender` tinyint(4) DEFAULT NULL,
  `birthday` date DEFAULT NULL,
  `level_id` bigint(20) DEFAULT NULL,
  `member_category_id` bigint(20) DEFAULT NULL COMMENT '会员类别ID',
  `card_no` varchar(50) DEFAULT NULL COMMENT '会员卡号',
  `card_type` tinyint(4) DEFAULT '1' COMMENT '1电子卡 2实体卡 3ID卡',
  `tag_ids` varchar(200) DEFAULT NULL COMMENT '标签ID，逗号分隔',
  `balance` decimal(12,2) DEFAULT '0.00' COMMENT '储值余额',
  `points` int(11) DEFAULT '0' COMMENT '积分',
  `total_consumption` decimal(12,2) DEFAULT '0.00' COMMENT '累计消费',
  `status` tinyint(4) DEFAULT '1' COMMENT '1正常 2冻结 3挂失',
  `open_store_id` bigint(20) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) DEFAULT '0',
  `orig_card_no` varchar(50) DEFAULT NULL COMMENT '原始卡号',
  `register_source` varchar(50) DEFAULT NULL COMMENT '注册来源',
  `join_date` date DEFAULT NULL COMMENT '入会日期',
  `expire_date` date DEFAULT NULL COMMENT '失效日期',
  `issue_date` date DEFAULT NULL COMMENT '发卡日期',
  `issue_org` varchar(100) DEFAULT NULL COMMENT '发卡机构',
  `deposit` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '押金',
  `remark` varchar(200) DEFAULT NULL COMMENT '备注',
  `wechat_nick` varchar(100) DEFAULT NULL COMMENT '微信昵称',
  `lunar_birthday` varchar(20) DEFAULT NULL COMMENT '阴历生日',
  `id_card` varchar(30) DEFAULT NULL COMMENT '身份证号',
  `tel` varchar(30) DEFAULT NULL COMMENT '座机号码',
  `email` varchar(100) DEFAULT NULL COMMENT '电子邮箱',
  `consumption_count` int(11) NOT NULL DEFAULT '0' COMMENT '累计消费次数',
  `total_recharge` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '充值总额',
  `gift_balance` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '赠送余额',
  `electronic_change` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '电子零钱',
  `taimi_points` int(11) NOT NULL DEFAULT '0' COMMENT '太米积分（快照）',
  `taimi_balance` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '太米余额（快照，元）',
  `taimi_sync_status` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0=未同步 1=成功 2=失败',
  `taimi_sync_msg` varchar(200) NOT NULL DEFAULT '' COMMENT '上次同步失败原因',
  `taimi_synced_at` datetime DEFAULT NULL COMMENT '上次同步时间',
  `ext_json` text COMMENT '自定义字段值(JSON)',
  `phone_rev` varchar(32) GENERATED ALWAYS AS (reverse(`phone`)) STORED COMMENT '手机号倒序(支持按尾号搜索)',
  `birthday_md` char(4) GENERATED ALWAYS AS (date_format(`birthday`,'%m%d')) VIRTUAL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_member_no` (`member_no`),
  UNIQUE KEY `uk_store_phone` (`store_id`,`phone`),
  KEY `idx_card_no` (`card_no`),
  KEY `idx_phone` (`phone`),
  KEY `idx_member_category` (`member_category_id`),
  KEY `idx_member_del_id` (`is_deleted`,`id`),
  KEY `idx_member_del_created` (`is_deleted`,`created_at`),
  KEY `idx_member_del_name` (`is_deleted`,`name`),
  KEY `idx_member_phone_rev` (`phone_rev`),
  KEY `idx_member_del_balance` (`is_deleted`,`balance`),
  KEY `idx_member_del_phone` (`is_deleted`,`phone`),
  KEY `idx_member_del_birthday` (`is_deleted`,`status`,`birthday_md`),
  FULLTEXT KEY `ft_member_name` (`name`) /*!50100 WITH PARSER `ngram` */ 
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员档案';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member` WRITE;
/*!40000 ALTER TABLE `member` DISABLE KEYS */;
/*!40000 ALTER TABLE `member` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_account` (
  `member_id` bigint(20) NOT NULL COMMENT '会员ID（member.id）',
  `pwd_hash` varchar(100) NOT NULL COMMENT 'bcrypt 密码哈希',
  `must_change` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1=首次登录必须改密',
  `pwd_updated_at` datetime DEFAULT NULL COMMENT '最近一次改密时间',
  `last_login_at` datetime DEFAULT NULL COMMENT '最近登录时间',
  `fail_count` int(11) NOT NULL DEFAULT '0' COMMENT '连续密码错误次数',
  `locked_until` datetime DEFAULT NULL COMMENT '锁定到期时间（错 5 次锁 10 分钟）',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员登录账号';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_account` WRITE;
/*!40000 ALTER TABLE `member_account` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_account` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_account_log` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `member_id` bigint(20) NOT NULL,
  `account_type` tinyint(4) NOT NULL COMMENT '1储值 2积分 3计次',
  `change_type` tinyint(4) NOT NULL COMMENT '1充值 2消费扣减 3调整增加 4调整减少 5退款',
  `amount` decimal(12,2) DEFAULT NULL COMMENT '储值变动金额',
  `points` int(11) DEFAULT NULL COMMENT '积分变动',
  `times` int(11) DEFAULT NULL COMMENT '计次变动',
  `balance_after` decimal(12,2) DEFAULT NULL,
  `points_after` int(11) DEFAULT NULL,
  `related_no` varchar(50) DEFAULT NULL COMMENT '关联单号',
  `reverse_of` bigint(20) DEFAULT NULL COMMENT '冲正指向的原流水ID',
  `remark` varchar(200) DEFAULT NULL,
  `operator_id` bigint(20) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_member` (`member_id`,`created_at`),
  KEY `idx_reverse_of` (`reverse_of`),
  KEY `idx_mal_member_type_id` (`member_id`,`account_type`,`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员账户流水（储值/积分/计次）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_account_log` WRITE;
/*!40000 ALTER TABLE `member_account_log` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_account_log` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_category` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=总部通用，门店可建自己的',
  `code` varchar(20) NOT NULL COMMENT '类别编码，如 MC001',
  `name` varchar(50) NOT NULL COMMENT '类别名称，如 储值会员',
  `member_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1普通会员 2超级会员 3礼品卡',
  `allow_discount` tinyint(4) NOT NULL DEFAULT '1' COMMENT '是否参与优惠（折扣/促销）1是 0否',
  `allow_points` tinyint(4) NOT NULL DEFAULT '1' COMMENT '是否累计积分 1是 0否',
  `points_threshold` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '消费达到多少元才积分，0=不限',
  `monthly_coupon_ids` varchar(300) NOT NULL DEFAULT '' COMMENT '每月赠券的券模板ID，逗号分隔',
  `allow_stored_value` tinyint(4) NOT NULL DEFAULT '1' COMMENT '是否支持储值 1是 0否',
  `discount_type` tinyint(4) NOT NULL DEFAULT '0' COMMENT '优惠方式：0无 1价格优惠 2折扣优惠',
  `price_level` tinyint(4) NOT NULL DEFAULT '1' COMMENT '价格优惠档位：1会员价一 2会员价二 3会员价三',
  `discount_rate` decimal(5,2) NOT NULL DEFAULT '100.00' COMMENT '折扣率（百分数，85=8.5折）',
  `scope_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '适用范围：1所有机构 2指定机构',
  `scope_store_ids` varchar(500) NOT NULL DEFAULT '' COMMENT '指定机构ID，逗号分隔',
  `card_types` varchar(100) NOT NULL DEFAULT 'barcode' COMMENT '支持的卡类型：barcode 条码卡 / ic IC卡 / id ID卡 / mag 磁条卡 / qr 二维码卡，逗号分隔',
  `remark` varchar(200) DEFAULT NULL COMMENT '备注',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1启用 0停用',
  `sort` int(11) NOT NULL DEFAULT '0' COMMENT '排序，小的在前',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  `member_day_enabled` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1=有会员日 0=没有',
  `member_day_weekdays` varchar(20) NOT NULL DEFAULT '' COMMENT '每周会员日 1=周一…7=周日',
  `member_day_monthdays` varchar(64) NOT NULL DEFAULT '' COMMENT '每月会员日 1,15,28',
  `member_day_discount` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT '会员日折扣率 85=8.5折',
  `member_day_price_level` tinyint(4) NOT NULL DEFAULT '0' COMMENT '会员日会员价档位 0=沿用日常',
  `member_day_points_multiple` decimal(6,2) NOT NULL DEFAULT '1.00' COMMENT '会员日积分倍数',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_member_category_code` (`code`),
  KEY `idx_member_category_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员类别（一套会员权益规则）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_category` WRITE;
/*!40000 ALTER TABLE `member_category` DISABLE KEYS */;
INSERT IGNORE INTO `member_category` (`id`, `store_id`, `code`, `name`, `member_type`, `allow_discount`, `allow_points`, `points_threshold`, `monthly_coupon_ids`, `allow_stored_value`, `discount_type`, `price_level`, `discount_rate`, `scope_type`, `scope_store_ids`, `card_types`, `remark`, `status`, `sort`, `created_at`, `updated_at`, `is_deleted`, `member_day_enabled`, `member_day_weekdays`, `member_day_monthdays`, `member_day_discount`, `member_day_price_level`, `member_day_points_multiple`) VALUES (1,0,'MC001','普通会员',1,1,1,0.00,'',0,1,1,100.00,1,'','barcode','只做消费与积分，不充值',1,1,'2026-12-16 11:55:15','2026-12-16 12:03:44',0,0,'','',0.00,0,1.00),(2,0,'MC002','储值会员',1,1,1,0.00,'',1,2,1,85.00,1,'','barcode,ic',NULL,1,2,'2026-12-16 11:55:15','2026-12-16 12:09:14',0,0,'','',0.00,0,1.00),(3,0,'MC003','金卡会员',1,1,1,0.00,'',0,0,1,100.00,1,'','barcode,ic,id',NULL,0,0,'2026-12-16 11:58:15','2026-12-16 11:58:55',1,0,'','',0.00,0,1.00),(6,0,'GIFT','礼品卡',3,0,0,0.00,'',1,0,1,100.00,1,'','barcode,id','礼品卡专用类别：不积分、不打折、卡内余额可消费',1,99,'2026-12-25 14:05:46','2026-12-25 14:05:46',0,0,'','',0.00,0,1.00);
/*!40000 ALTER TABLE `member_category` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_channel_snapshot` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `member_id` int(11) NOT NULL COMMENT '会员 id（member.id）',
  `channel_code` varchar(32) NOT NULL COMMENT '渠道编码：TAIMI / JINGYOUMI / 以后 MEITUAN 等',
  `ext_member_id` varchar(64) DEFAULT NULL COMMENT '对方平台的会员 id',
  `ext_name` varchar(64) DEFAULT NULL COMMENT '对方平台上的会员名',
  `points` int(11) NOT NULL DEFAULT '0' COMMENT '对方平台剩余积分',
  `balance` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '对方平台余额（元）',
  `sync_status` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0 未同步 1 成功 2 失败',
  `sync_msg` varchar(255) DEFAULT NULL COMMENT '失败原因（成功时置空）',
  `synced_at` datetime DEFAULT NULL COMMENT '最近一次同步时间',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_member_channel` (`member_id`,`channel_code`),
  KEY `idx_channel` (`channel_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员在各第三方积分渠道的快照（手动同步写入）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_channel_snapshot` WRITE;
/*!40000 ALTER TABLE `member_channel_snapshot` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_channel_snapshot` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_count_card` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `member_id` bigint(20) NOT NULL,
  `plan_id` bigint(20) NOT NULL,
  `total_times` int(11) NOT NULL,
  `used_times` int(11) DEFAULT '0',
  `expire_date` date DEFAULT NULL,
  `status` tinyint(4) DEFAULT '1' COMMENT '1正常 2用完 3过期 4退卡',
  PRIMARY KEY (`id`),
  KEY `idx_member` (`member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员计次卡';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_count_card` WRITE;
/*!40000 ALTER TABLE `member_count_card` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_count_card` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_count_plan` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `name` varchar(100) NOT NULL COMMENT '计次项目 如 洗车10次卡',
  `total_times` int(11) NOT NULL,
  `price` decimal(12,2) NOT NULL,
  `valid_days` int(11) DEFAULT NULL,
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='计次项目/方案';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_count_plan` WRITE;
/*!40000 ALTER TABLE `member_count_plan` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_count_plan` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_coupon` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `coupon_id` bigint(20) NOT NULL,
  `member_id` bigint(20) NOT NULL,
  `code` varchar(50) DEFAULT NULL COMMENT '券码',
  `status` tinyint(4) DEFAULT '1' COMMENT '1未使用 2已使用 3已过期',
  `used_at` datetime DEFAULT NULL,
  `related_no` varchar(50) DEFAULT NULL COMMENT '核销单号',
  `expire_date` date DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_member` (`member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员持有优惠券/发放核销记录';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_coupon` WRITE;
/*!40000 ALTER TABLE `member_coupon` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_coupon` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_external_account` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `member_id` bigint(20) NOT NULL COMMENT '本地会员ID',
  `channel_code` varchar(30) NOT NULL COMMENT 'TAIMI/JINGYOUMI/MEITUAN/DOUYIN/MEITUAN_GROUP/OTHER',
  `channel_name` varchar(50) NOT NULL DEFAULT '' COMMENT '渠道显示名（自定义渠道填这里）',
  `external_name` varchar(100) NOT NULL DEFAULT '' COMMENT '第三方会员名/昵称',
  `external_no` varchar(100) DEFAULT NULL COMMENT '第三方会员号/ID（可空）',
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_member_channel` (`member_id`,`channel_code`),
  KEY `idx_channel_ext` (`channel_code`,`external_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员第三方平台账号（美团/抖音/太米等）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_external_account` WRITE;
/*!40000 ALTER TABLE `member_external_account` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_external_account` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_level` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `name` varchar(50) NOT NULL COMMENT '如 普通/银卡/金卡/钻石',
  `discount` decimal(5,2) DEFAULT '100.00' COMMENT '等级折扣%',
  `point_rate` decimal(5,2) DEFAULT '1.00' COMMENT '积分倍率',
  `upgrade_amount` decimal(12,2) DEFAULT NULL COMMENT '升级门槛累计消费',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员等级';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_level` WRITE;
/*!40000 ALTER TABLE `member_level` DISABLE KEYS */;
INSERT IGNORE INTO `member_level` (`id`, `store_id`, `name`, `discount`, `point_rate`, `upgrade_amount`) VALUES (1,0,'普通',100.00,1.00,0.00),(2,0,'银卡',95.00,1.20,1000.00),(3,0,'金卡',90.00,1.50,5000.00),(4,0,'钻石',85.00,2.00,20000.00);
/*!40000 ALTER TABLE `member_level` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_recharge` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT COMMENT '主键',
  `recharge_no` varchar(50) NOT NULL COMMENT '充值单号',
  `external_recharge_no` varchar(64) DEFAULT NULL COMMENT '外部充值单号（幂等键）',
  `store_id` bigint(20) NOT NULL COMMENT '门店',
  `member_id` bigint(20) NOT NULL COMMENT '会员',
  `member_name` varchar(100) DEFAULT NULL COMMENT '会员姓名快照',
  `member_card_no` varchar(50) DEFAULT NULL COMMENT '会员卡号快照',
  `amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '实收金额',
  `gift_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '赠送金额',
  `gift_points` int(11) NOT NULL DEFAULT '0' COMMENT '赠送积分',
  `channel` varchar(20) NOT NULL DEFAULT 'cash' COMMENT '收款方式 cash/wechat/alipay/bank/other',
  `shift_id` bigint(20) DEFAULT NULL COMMENT '所属班次（交班归集用）',
  `operator_id` bigint(20) DEFAULT NULL COMMENT '操作人',
  `operator_name` varchar(50) DEFAULT NULL COMMENT '操作人姓名快照',
  `remark` varchar(200) DEFAULT NULL COMMENT '备注',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1正常 2已撤销',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `rule_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '充值方案ID，0=手工充值',
  `tier_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '储值阶梯ID',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_recharge_no` (`recharge_no`),
  UNIQUE KEY `uk_external_recharge` (`external_recharge_no`),
  KEY `idx_store_time` (`store_id`,`created_at`),
  KEY `idx_member` (`member_id`),
  KEY `idx_shift` (`shift_id`),
  KEY `idx_channel` (`channel`),
  KEY `idx_mr_rule_member` (`member_id`,`rule_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员充值收款单';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_recharge` WRITE;
/*!40000 ALTER TABLE `member_recharge` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_recharge` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_recharge_rule` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `name` varchar(100) NOT NULL COMMENT '如 充500送50',
  `recharge_amount` decimal(12,2) NOT NULL,
  `gift_amount` decimal(12,2) DEFAULT '0.00',
  `gift_points` int(11) DEFAULT '0',
  `status` tinyint(4) DEFAULT '1',
  `sort` int(11) NOT NULL DEFAULT '0' COMMENT '排序，小的在前',
  `remark` varchar(200) DEFAULT NULL COMMENT '备注',
  `valid_type` tinyint(4) NOT NULL DEFAULT '0' COMMENT '有效时间 0长期 1指定时间',
  `valid_start` date DEFAULT NULL COMMENT '生效日期（valid_type=1）',
  `valid_end` date DEFAULT NULL COMMENT '失效日期（valid_type=1）',
  `scope_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '适用门店 1全部门店 2指定门店',
  `scope_store_ids` varchar(500) NOT NULL DEFAULT '' COMMENT '指定门店ID，逗号分隔',
  `scope_category_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '适用会员分类 1全部分类 2指定分类',
  `scope_category_ids` varchar(500) NOT NULL DEFAULT '' COMMENT '指定会员类别ID，逗号分隔',
  `month_limit` int(11) NOT NULL DEFAULT '0' COMMENT '每会员每月最多储值次数，0=不限',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员充值方案';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_recharge_rule` WRITE;
/*!40000 ALTER TABLE `member_recharge_rule` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_recharge_rule` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_recharge_rule_tier` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `rule_id` bigint(20) NOT NULL,
  `recharge_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '这一档充多少（实收）',
  `gift_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '送多少金额',
  `gift_points` int(11) NOT NULL DEFAULT '0' COMMENT '送多少积分',
  `sort` int(11) NOT NULL DEFAULT '0' COMMENT '排序，小的在前',
  PRIMARY KEY (`id`),
  KEY `idx_mrrt_rule` (`rule_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员充值方案-储值阶梯';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_recharge_rule_tier` WRITE;
/*!40000 ALTER TABLE `member_recharge_rule_tier` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_recharge_rule_tier` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_tag` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `name` varchar(50) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员标签';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_tag` WRITE;
/*!40000 ALTER TABLE `member_tag` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_tag` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_times_card` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `card_no` varchar(32) NOT NULL COMMENT '卡号',
  `store_id` bigint(20) NOT NULL COMMENT '发售门店',
  `member_id` bigint(20) NOT NULL,
  `member_name` varchar(50) DEFAULT NULL,
  `member_phone` varchar(20) DEFAULT NULL,
  `template_id` bigint(20) NOT NULL,
  `template_name` varchar(50) DEFAULT NULL,
  `card_type` tinyint(4) NOT NULL DEFAULT '1',
  `total_times` int(11) NOT NULL DEFAULT '0',
  `used_times` int(11) NOT NULL DEFAULT '0',
  `remain_times` int(11) NOT NULL DEFAULT '0',
  `sale_price` decimal(12,2) NOT NULL DEFAULT '0.00',
  `unit_price` decimal(12,4) NOT NULL DEFAULT '0.0000',
  `valid_from` date DEFAULT NULL,
  `valid_to` date DEFAULT NULL COMMENT 'NULL=永久有效',
  `daily_limit` int(11) NOT NULL DEFAULT '0',
  `use_interval` int(11) NOT NULL DEFAULT '0',
  `store_scope` tinyint(4) NOT NULL DEFAULT '1',
  `store_ids` varchar(200) DEFAULT NULL,
  `buy_order_no` varchar(40) DEFAULT NULL COMMENT '售卡销售单号',
  `buy_shift_id` bigint(20) DEFAULT NULL,
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1正常 2冻结 3已用完 4已过期 5已退款 6已作废',
  `freeze_reason` varchar(200) DEFAULT NULL,
  `freeze_by` varchar(50) DEFAULT NULL,
  `freeze_at` datetime DEFAULT NULL,
  `last_verify_date` date DEFAULT NULL,
  `today_used` int(11) NOT NULL DEFAULT '0' COMMENT '今日已核销次数缓存',
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_card_no` (`card_no`),
  KEY `idx_member` (`member_id`),
  KEY `idx_store_status` (`store_id`,`status`),
  KEY `idx_valid_to` (`valid_to`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员次卡';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_times_card` WRITE;
/*!40000 ALTER TABLE `member_times_card` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_times_card` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_times_card_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `card_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL DEFAULT '0',
  `product_name` varchar(200) DEFAULT NULL,
  `total_times` int(11) NOT NULL DEFAULT '0',
  `used_times` int(11) NOT NULL DEFAULT '0',
  `remain_times` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_card` (`card_id`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='次卡项目余量';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_times_card_item` WRITE;
/*!40000 ALTER TABLE `member_times_card_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_times_card_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_times_card_log` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `card_id` bigint(20) NOT NULL,
  `card_no` varchar(32) DEFAULT NULL,
  `member_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `change_type` tinyint(4) NOT NULL COMMENT '1发卡 2核销 3撤销 4退款清零 5延期 6冻结 7解冻 8转出 9转入 10续卡 11调整 12作废',
  `times_delta` int(11) NOT NULL DEFAULT '0',
  `times_after` int(11) NOT NULL DEFAULT '0',
  `product_id` bigint(20) DEFAULT NULL,
  `order_no` varchar(40) DEFAULT NULL,
  `shift_id` bigint(20) DEFAULT NULL,
  `operator_id` bigint(20) DEFAULT NULL,
  `operator_name` varchar(50) DEFAULT NULL,
  `reverse_of` bigint(20) DEFAULT NULL COMMENT '冲正指向的原流水ID',
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_card` (`card_id`),
  KEY `idx_member` (`member_id`),
  KEY `idx_time` (`created_at`),
  KEY `idx_reverse_of` (`reverse_of`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='次卡流水';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_times_card_log` WRITE;
/*!40000 ALTER TABLE `member_times_card_log` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_times_card_log` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_times_card_template` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=连锁通用，>0=建卡门店',
  `card_name` varchar(50) NOT NULL COMMENT '次卡名称',
  `card_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1单项 2套餐 3通用 4计时(预留)',
  `total_times` int(11) NOT NULL DEFAULT '0' COMMENT '总次数',
  `sale_price` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '售价',
  `unit_price` decimal(12,4) NOT NULL DEFAULT '0.0000' COMMENT '单次折算价',
  `expiry_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1购买后N天 2固定区间 3永久',
  `expiry_days` int(11) DEFAULT NULL COMMENT '有效期天数',
  `valid_from` date DEFAULT NULL COMMENT '固定开始日',
  `valid_to` date DEFAULT NULL COMMENT '固定结束日',
  `daily_limit` int(11) NOT NULL DEFAULT '0' COMMENT '每日上限，0不限',
  `use_interval` int(11) NOT NULL DEFAULT '0' COMMENT '每N天1次，0不限',
  `store_scope` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1全部门店 2指定门店',
  `store_ids` varchar(200) DEFAULT NULL COMMENT '指定门店ID，逗号分隔',
  `level_scope` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1全部等级 2指定等级',
  `level_ids` varchar(200) DEFAULT NULL COMMENT '指定等级ID，逗号分隔',
  `is_renewable` tinyint(4) NOT NULL DEFAULT '1' COMMENT '可续卡',
  `is_refundable` tinyint(4) NOT NULL DEFAULT '1' COMMENT '可退款',
  `is_transferable` tinyint(4) NOT NULL DEFAULT '0' COMMENT '可转让',
  `card_image` varchar(255) DEFAULT NULL COMMENT '封面图',
  `description` varchar(500) DEFAULT NULL COMMENT '使用说明',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '0停用 1启用',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  `sale_product_id` bigint(20) DEFAULT NULL COMMENT '关联的卡商品ID（收银台卖卡用）',
  PRIMARY KEY (`id`),
  KEY `idx_store_status` (`store_id`,`status`),
  KEY `idx_name` (`card_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='次卡模板';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_times_card_template` WRITE;
/*!40000 ALTER TABLE `member_times_card_template` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_times_card_template` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_times_card_template_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `template_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=通用卡不限项目',
  `product_name` varchar(200) DEFAULT NULL,
  `times` int(11) NOT NULL DEFAULT '1' COMMENT '该项目次数',
  `sort` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_template` (`template_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='次卡模板项目';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_times_card_template_item` WRITE;
/*!40000 ALTER TABLE `member_times_card_template_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_times_card_template_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `member_times_card_verify` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `verify_no` varchar(40) NOT NULL,
  `card_id` bigint(20) NOT NULL,
  `card_no` varchar(32) DEFAULT NULL,
  `member_id` bigint(20) NOT NULL,
  `member_name` varchar(50) DEFAULT NULL,
  `store_id` bigint(20) NOT NULL COMMENT '核销门店（业绩算这里）',
  `shift_id` bigint(20) DEFAULT NULL,
  `product_id` bigint(20) NOT NULL DEFAULT '0',
  `product_name` varchar(200) DEFAULT NULL,
  `times` int(11) NOT NULL DEFAULT '1',
  `unit_price` decimal(12,4) NOT NULL DEFAULT '0.0000',
  `amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '折算金额，仅业绩统计',
  `staff_id` bigint(20) DEFAULT NULL,
  `staff_name` varchar(50) DEFAULT NULL,
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1正常 2已撤销',
  `operator_id` bigint(20) DEFAULT NULL,
  `operator_name` varchar(50) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_verify_no` (`verify_no`),
  KEY `idx_card` (`card_id`),
  KEY `idx_store_time` (`store_id`,`created_at`),
  KEY `idx_member` (`member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='次卡核销单';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `member_times_card_verify` WRITE;
/*!40000 ALTER TABLE `member_times_card_verify` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_times_card_verify` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `open_app` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `app_id` varchar(32) NOT NULL COMMENT '应用标识 opl_xxx，对接方写死在自己代码里',
  `app_name` varchar(64) NOT NULL DEFAULT '' COMMENT '应用名称（美团/抖音/自建连接器等）',
  `secret_enc` varchar(255) NOT NULL DEFAULT '' COMMENT '签名密钥（AES 加密存储，明文只在新增/重置时回一次）',
  `stores` varchar(255) NOT NULL DEFAULT '' COMMENT '授权门店ID，逗号分隔；空=授权全部门店',
  `scopes` varchar(255) NOT NULL DEFAULT '' COMMENT '授权能力，逗号分隔；空=全部',
  `notify_url` varchar(255) NOT NULL DEFAULT '' COMMENT '回调地址（登记用，收单回调在第二步接）',
  `ip_whitelist` varchar(255) NOT NULL DEFAULT '' COMMENT '来源IP白名单，逗号分隔，支持 10.0.0.* 前缀通配；空=不限',
  `rate_per_min` int(11) NOT NULL DEFAULT '120' COMMENT '每分钟调用上限',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1 启用 0 停用',
  `remark` varchar(200) NOT NULL DEFAULT '',
  `last_used_at` datetime DEFAULT NULL COMMENT '最近一次调用时间',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `rate_per_sec` decimal(6,2) NOT NULL DEFAULT '1.20' COMMENT '每秒调用上限（令牌桶平均速率），0=不限',
  `rows_per_hour` int(11) NOT NULL DEFAULT '30000' COMMENT '每小时累计取数行数上限，0=不限',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_app_id` (`app_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='开放接口应用登记';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `open_app` WRITE;
/*!40000 ALTER TABLE `open_app` DISABLE KEYS */;
/*!40000 ALTER TABLE `open_app` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `open_call_log` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `app_id` varchar(32) NOT NULL DEFAULT '' COMMENT '调用方应用',
  `method` varchar(10) NOT NULL DEFAULT '',
  `path` varchar(200) NOT NULL DEFAULT '' COMMENT '接口路径（不含查询串）',
  `query` varchar(500) NOT NULL DEFAULT '' COMMENT '查询串原文',
  `body_hash` char(64) NOT NULL DEFAULT '' COMMENT '报文摘要（GET 记空串的 SHA256）',
  `biz_code` int(11) NOT NULL DEFAULT '0' COMMENT '业务返回码：0 成功，其余见 common/result.ts',
  `http_status` int(11) NOT NULL DEFAULT '200' COMMENT '真实 HTTP 状态（业务失败恒 200，仅 401/403 例外）',
  `cost_ms` int(11) NOT NULL DEFAULT '0',
  `ip` varchar(64) NOT NULL DEFAULT '',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_app_time` (`app_id`,`created_at`),
  KEY `idx_time` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='开放接口调用留痕';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `open_call_log` WRITE;
/*!40000 ALTER TABLE `open_call_log` DISABLE KEYS */;
/*!40000 ALTER TABLE `open_call_log` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `open_takeaway_item_map` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `platform` varchar(20) NOT NULL DEFAULT '' COMMENT '平台代码；空=所有平台通用',
  `ext_item_code` varchar(64) NOT NULL DEFAULT '' COMMENT '平台菜品码或平台条码',
  `ext_item_name` varchar(100) NOT NULL DEFAULT '' COMMENT '平台菜品名（配的时候好认）',
  `local_product_id` int(11) NOT NULL DEFAULT '0' COMMENT '本地商品 id',
  `remark` varchar(200) NOT NULL DEFAULT '',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1 启用 0 停用',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_platform_item` (`platform`,`ext_item_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='外卖菜品映射';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `open_takeaway_item_map` WRITE;
/*!40000 ALTER TABLE `open_takeaway_item_map` DISABLE KEYS */;
/*!40000 ALTER TABLE `open_takeaway_item_map` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `open_takeaway_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `app_id` varchar(32) NOT NULL DEFAULT '' COMMENT '推单的开放应用',
  `platform` varchar(20) NOT NULL DEFAULT '' COMMENT '平台代码 MEITUAN/DOUYIN/ELEME/TAKEAWAY',
  `ext_order_no` varchar(64) NOT NULL DEFAULT '' COMMENT '平台单号（幂等键之一）',
  `store_code` varchar(50) NOT NULL DEFAULT '' COMMENT '平台传的门店编码（对我们 store.code）',
  `store_id` int(11) NOT NULL DEFAULT '0' COMMENT '落定的本地门店',
  `goods_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '商品实收金额（入账口径）',
  `pay_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '顾客实付（含配送费包装费，仅留档对账）',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1 已落单 2 待处理（菜品对不上） 3 失败',
  `local_order_id` bigint(20) DEFAULT NULL COMMENT '落成的本地订单 id',
  `local_order_no` varchar(32) NOT NULL DEFAULT '' COMMENT '本地销售单号',
  `result_msg` varchar(255) NOT NULL DEFAULT '' COMMENT '结果说明（失败原因 / 哪个菜品对不上）',
  `raw_body` mediumtext COMMENT '平台原始报文，原样留档',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_platform_order` (`platform`,`ext_order_no`),
  KEY `idx_app_time` (`app_id`,`created_at`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='外卖收单记录';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `open_takeaway_order` WRITE;
/*!40000 ALTER TABLE `open_takeaway_order` DISABLE KEYS */;
/*!40000 ALTER TABLE `open_takeaway_order` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `payment_method` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `code` varchar(50) NOT NULL,
  `name` varchar(50) NOT NULL,
  `channel_type` varchar(30) NOT NULL DEFAULT '' COMMENT '通道类型',
  `system_default` tinyint(4) DEFAULT '0',
  `allow_recharge` tinyint(4) DEFAULT '0',
  `show_pos` tinyint(4) DEFAULT '1',
  `status` tinyint(4) DEFAULT '1',
  `sort` int(11) DEFAULT '99',
  `remark` varchar(200) DEFAULT NULL,
  `config_json` text COMMENT '支付通道配置(商户号/密钥/环境等)',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) DEFAULT '0',
  `fx_enabled` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1=外币收款方式',
  `fx_currency` varchar(20) DEFAULT NULL COMMENT '货币单位',
  `fx_rate` decimal(14,4) DEFAULT NULL COMMENT '1 外币 = ? 人民币',
  `fx_decimals` tinyint(4) NOT NULL DEFAULT '2' COMMENT '外币录入小数位',
  `fx_change_mode` tinyint(4) NOT NULL DEFAULT '1' COMMENT '找零方式 1人民币 2外币',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pay_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `payment_method` WRITE;
/*!40000 ALTER TABLE `payment_method` DISABLE KEYS */;
INSERT IGNORE INTO `payment_method` (`id`, `code`, `name`, `channel_type`, `system_default`, `allow_recharge`, `show_pos`, `status`, `sort`, `remark`, `config_json`, `created_at`, `updated_at`, `is_deleted`, `fx_enabled`, `fx_currency`, `fx_rate`, `fx_decimals`, `fx_change_mode`) VALUES (1,'CASH','现金','cash',1,0,1,1,1,NULL,NULL,'2026-12-14 15:50:20','2026-12-25 16:04:07',0,0,NULL,NULL,2,1),(2,'MEMBER_CARD','会员卡','member',1,1,1,1,2,NULL,NULL,'2026-12-14 15:50:20','2026-12-25 16:04:07',0,0,NULL,NULL,2,1),(3,'COUPON','优惠券','coupon',1,0,1,1,3,NULL,NULL,'2026-12-14 15:50:20','2026-12-25 16:04:07',0,0,NULL,NULL,2,1),(4,'POINTS','积分','points',1,0,1,1,4,NULL,NULL,'2026-12-14 15:50:20','2026-12-25 16:04:07',0,0,NULL,NULL,2,1),(5,'WECHAT','微信','wechat',1,1,1,1,5,NULL,NULL,'2026-12-14 15:50:20','2026-12-25 16:04:07',0,0,NULL,NULL,2,1),(6,'ALIPAY','支付宝','alipay',1,1,1,1,6,NULL,NULL,'2026-12-14 15:50:20','2026-12-25 16:04:08',0,0,NULL,NULL,2,1),(8,'JUCAI','巨彩付','jucai',1,0,1,1,7,NULL,'{\"mode\":\"demo\",\"api_url\":\"https://dev.jucaishangfu.com\",\"mch_no\":\"\",\"app_id\":\"\",\"secret\":\"\",\"term_id\":\"88888888\",\"business_source\":\"A007\",\"notify_url\":\"\",\"prod_api_url\":\"https://api.jucaishangfu.com\",\"key\":\"\"}','2026-12-14 16:19:56','2026-12-27 19:53:48',0,0,NULL,NULL,2,1),(9,'CONGMINGPAY','萤火虫','congmingpay',1,0,1,1,8,NULL,'{\"env\": \"sandbox\", \"key\": \"\", \"mode\": \"demo\", \"device\": \"100101\", \"api_url\": \"http://pay.congmingpay.com\", \"shop_id\": \"\", \"notify_url\": \"\"}','2026-12-14 16:19:56','2026-12-28 06:36:23',0,0,NULL,NULL,2,1),(10,'TAIMI','太米积分','taimi',1,0,1,1,9,NULL,'{\"mode\":\"demo\",\"base_url\":\"https://gas.taimi100.com\",\"shop_no\":\"\",\"username\":\"\",\"password\":\"\",\"ratio\":1,\"api_url\":\"\",\"prod_api_url\":\"\",\"mch_no\":\"\",\"app_id\":\"\",\"secret\":\"\",\"term_id\":\"88888888\",\"business_source\":\"A007\",\"shop_id\":\"\",\"key\":\"\",\"device\":\"100101\",\"env\":\"sandbox\",\"notify_url\":\"\"}','2026-12-17 16:34:44','2026-12-25 16:04:08',0,0,NULL,NULL,2,1),(12,'JINGYOUMI','鲸有米','jingyoumi',1,0,1,1,10,NULL,'{\"logo\": \"https://gas-img.taimi100.com/FnHuXt-cQFwWc_ILg6aYuOttRSZm\", \"mode\": \"demo\", \"ratio\": 1, \"shop_no\": \"\", \"base_url\": \"http://zhyz.jucaishangfu.com\", \"password\": \"\", \"username\": \"\", \"alert_webhook\": \"\"}','2026-12-24 16:11:15','2026-12-28 06:38:57',0,0,NULL,NULL,2,1);
/*!40000 ALTER TABLE `payment_method` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `payment_method_store` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `payment_method_id` bigint(20) NOT NULL COMMENT '付款方式ID',
  `store_id` bigint(20) NOT NULL COMMENT '门店ID',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1可用 0该门店不可用',
  `name` varchar(50) DEFAULT NULL COMMENT '门店别名，空则用付款方式名称',
  `config_json` text COMMENT '门店专属通道参数，空则用总部参数',
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pm_store` (`payment_method_id`,`store_id`),
  KEY `idx_store` (`store_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='付款方式-门店分配/参数';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `payment_method_store` WRITE;
/*!40000 ALTER TABLE `payment_method_store` DISABLE KEYS */;
/*!40000 ALTER TABLE `payment_method_store` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `payment_pending` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `order_id` bigint(20) NOT NULL,
  `order_no` varchar(40) NOT NULL,
  `channel` varchar(30) NOT NULL COMMENT '支付通道',
  `channel_trade_no` varchar(100) NOT NULL COMMENT '通道交易号（对账凭证）',
  `amount` decimal(12,2) NOT NULL COMMENT '本笔金额',
  `status` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0预登记 1已记账 2记账失败待核对',
  `fail_reason` varchar(200) DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_trade` (`channel`,`channel_trade_no`),
  KEY `idx_order` (`order_id`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='支付预登记（通道已扣款、本地记账失败待核对）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `payment_pending` WRITE;
/*!40000 ALTER TABLE `payment_pending` DISABLE KEYS */;
/*!40000 ALTER TABLE `payment_pending` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `plus_member` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `member_id` bigint(20) NOT NULL,
  `start_date` date NOT NULL,
  `expire_date` date NOT NULL,
  `status` tinyint(4) DEFAULT '1' COMMENT '1有效 2过期',
  PRIMARY KEY (`id`),
  KEY `idx_member` (`member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='PLUS会员';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `plus_member` WRITE;
/*!40000 ALTER TABLE `plus_member` DISABLE KEYS */;
/*!40000 ALTER TABLE `plus_member` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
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
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `points_deduct_rule` WRITE;
/*!40000 ALTER TABLE `points_deduct_rule` DISABLE KEYS */;
/*!40000 ALTER TABLE `points_deduct_rule` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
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
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `points_rule` WRITE;
/*!40000 ALTER TABLE `points_rule` DISABLE KEYS */;
INSERT IGNORE INTO `points_rule` (`id`, `store_scope`, `store_ids`, `name`, `member_category_ids`, `scope_type`, `scope_ids`, `earn_mode`, `earn_rate`, `earn_multiple`, `day_type`, `weekdays`, `start_date`, `end_date`, `min_amount`, `no_points`, `priority`, `status`, `is_deleted`, `remark`, `created_at`, `updated_at`) VALUES (1,1,'','全场每元 1 分','',1,'',1,1.0000,1.00,0,'',NULL,NULL,0.00,0,100,1,0,'','2026-12-16 13:19:21','2026-12-16 13:21:54');
/*!40000 ALTER TABLE `points_rule` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `pos_cashier_log` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `log_no` varchar(40) NOT NULL COMMENT '客户端日志号（幂等键）',
  `store_id` int(11) NOT NULL DEFAULT '0' COMMENT '门店（收银台令牌所属门店）',
  `device_no` varchar(40) NOT NULL DEFAULT '' COMMENT '收银机设备号',
  `cashier_code` varchar(40) NOT NULL DEFAULT '' COMMENT '收银员账号',
  `cashier_name` varchar(60) NOT NULL DEFAULT '' COMMENT '收银员姓名',
  `ticket_no` varchar(40) NOT NULL DEFAULT '' COMMENT '小票号',
  `order_no` varchar(40) NOT NULL DEFAULT '' COMMENT '单号',
  `type` varchar(16) NOT NULL DEFAULT '' COMMENT '大类 hold/pay/member/user/shift/auth/bill',
  `action` varchar(40) NOT NULL DEFAULT '' COMMENT '动作码 line.price 等',
  `action_name` varchar(60) NOT NULL DEFAULT '' COMMENT '动作中文名',
  `risk` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0 正常 1 关注 2 高危',
  `sku` varchar(40) NOT NULL DEFAULT '' COMMENT '商品编码',
  `barcode` varchar(60) NOT NULL DEFAULT '' COMMENT '条码',
  `goods_name` varchar(120) NOT NULL DEFAULT '' COMMENT '商品名称',
  `qty_before` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '变更前数量',
  `qty_after` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '变更后数量',
  `price_before_cents` int(11) NOT NULL DEFAULT '0' COMMENT '变更前单价（分）',
  `price_after_cents` int(11) NOT NULL DEFAULT '0' COMMENT '变更后单价（分）',
  `total_before_cents` int(11) NOT NULL DEFAULT '0' COMMENT '变更前本单合计（分）',
  `total_after_cents` int(11) NOT NULL DEFAULT '0' COMMENT '变更后本单合计（分）',
  `diff_cents` int(11) NOT NULL DEFAULT '0' COMMENT '影响金额（分）：正数=少收/让利',
  `detail` varchar(500) NOT NULL DEFAULT '' COMMENT '一句话说明',
  `extra` mediumtext COMMENT '原始明细 JSON（整单快照等）',
  `log_at` datetime DEFAULT NULL COMMENT '动作发生时间',
  `ip` varchar(45) NOT NULL DEFAULT '' COMMENT '上报来源 IP',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '入库时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_log_no` (`log_no`),
  KEY `idx_store_at` (`store_id`,`log_at`),
  KEY `idx_at` (`log_at`),
  KEY `idx_action` (`action`),
  KEY `idx_risk` (`risk`),
  KEY `idx_order` (`order_no`),
  KEY `idx_cashier` (`cashier_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='收银台操作日志（挂单/取单/删行/改价/折扣等）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `pos_cashier_log` WRITE;
/*!40000 ALTER TABLE `pos_cashier_log` DISABLE KEYS */;
/*!40000 ALTER TABLE `pos_cashier_log` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `pos_login_log` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) DEFAULT NULL COMMENT '登录门店，NULL总部',
  `user_id` bigint(20) NOT NULL,
  `username` varchar(50) DEFAULT NULL,
  `real_name` varchar(50) DEFAULT NULL,
  `client_id` varchar(100) DEFAULT NULL COMMENT '收银台终端标识',
  `login_at` datetime NOT NULL,
  `logout_at` datetime DEFAULT NULL,
  `online_minutes` int(11) DEFAULT '0' COMMENT '在线时长(分钟)',
  `user_type` tinyint(4) DEFAULT '2',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_login_at` (`login_at`),
  KEY `idx_store` (`store_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='收银台登录日志';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `pos_login_log` WRITE;
/*!40000 ALTER TABLE `pos_login_log` DISABLE KEYS */;
/*!40000 ALTER TABLE `pos_login_log` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `price_change` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `bill_no` varchar(40) NOT NULL COMMENT '单据号',
  `bill_date` date NOT NULL COMMENT '单据日期',
  `price_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1零售价 2会员价 3会员价1 4会员价2 5会员价3 6进价',
  `status` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0待审核 1已审核 2已作废',
  `item_count` int(11) NOT NULL DEFAULT '0',
  `operator_id` bigint(20) DEFAULT NULL,
  `operator_name` varchar(50) DEFAULT NULL,
  `audit_user_id` bigint(20) DEFAULT NULL,
  `audit_user_name` varchar(50) DEFAULT NULL,
  `audit_time` datetime DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `price_flags` varchar(64) NOT NULL DEFAULT '',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pc_bill_no` (`bill_no`),
  KEY `idx_pc_store_date` (`store_id`,`bill_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品调价单';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `price_change` WRITE;
/*!40000 ALTER TABLE `price_change` DISABLE KEYS */;
/*!40000 ALTER TABLE `price_change` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `price_change_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `change_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `product_id` bigint(20) NOT NULL,
  `product_name` varchar(200) DEFAULT NULL,
  `barcode` varchar(64) DEFAULT NULL,
  `spec` varchar(100) DEFAULT NULL,
  `unit_name` varchar(50) DEFAULT NULL,
  `old_price` decimal(12,2) NOT NULL DEFAULT '0.00',
  `new_price` decimal(12,2) NOT NULL DEFAULT '0.00',
  `diff_amount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `remark` varchar(200) DEFAULT NULL,
  `new_member` decimal(12,2) DEFAULT NULL,
  `old_retail` decimal(12,2) DEFAULT NULL,
  `new_cost` decimal(12,2) DEFAULT NULL,
  `old_min` decimal(12,2) DEFAULT NULL,
  `old_cost` decimal(12,2) DEFAULT NULL,
  `new_min` decimal(12,2) DEFAULT NULL,
  `new_retail` decimal(12,2) DEFAULT NULL,
  `old_member` decimal(12,2) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_pci_change` (`change_id`),
  KEY `idx_pci_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品调价单明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `price_change_item` WRITE;
/*!40000 ALTER TABLE `price_change_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `price_change_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `price_change_store` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `change_id` bigint(20) NOT NULL COMMENT '调价单ID',
  `store_id` bigint(20) NOT NULL COMMENT '适用门店ID',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pcs_change_store` (`change_id`,`store_id`),
  KEY `idx_pcs_store` (`store_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='调价单适用门店（多选）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `price_change_store` WRITE;
/*!40000 ALTER TABLE `price_change_store` DISABLE KEYS */;
/*!40000 ALTER TABLE `price_change_store` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `print_template` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=全公司通用',
  `code` varchar(40) NOT NULL COMMENT '单据类型：receipt 采购入库 / return 采购退货 / order 采购订单 / ticket 小票',
  `name` varchar(60) NOT NULL COMMENT '模板名称',
  `title` varchar(60) DEFAULT NULL COMMENT '打印标题',
  `content` mediumtext COMMENT '单据头部 HTML，支持 {{字段}} 占位符',
  `config` text COMMENT 'JSON：纸张/字体/字号/明细列/签字栏/印章',
  `is_default` tinyint(4) DEFAULT '0' COMMENT '是否默认模板',
  `status` tinyint(4) DEFAULT '1' COMMENT '1启用 0停用',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `updated_by` bigint(20) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_code` (`store_id`,`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='单据打印模板';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `print_template` WRITE;
/*!40000 ALTER TABLE `print_template` DISABLE KEYS */;
INSERT IGNORE INTO `print_template` (`id`, `store_id`, `code`, `name`, `title`, `content`, `config`, `is_default`, `status`, `created_at`, `updated_at`, `updated_by`) VALUES (1,0,'receipt','入库单-A4标准版','采 购 入 库 单','<div class=\"meta\"><div>单据号：{{receiptNo}}</div><div>收货日期：{{receiveDate}}</div><div>供应商：{{supplierName}} {{supplierCode}}</div><div>收货仓库：{{warehouseName}}</div><div>来源订单：{{orderNo}}</div><div>业务员：{{buyer}}</div><div>{{weightMeta}}</div><div>打印次数：{{printCount}}</div><div>制单人：{{operatorCode}} {{operatorName}}</div><div>审核人：{{auditByCode}} {{auditBy}}</div><div>审核时间：{{auditAt}}</div><div>备注：{{remark}}</div></div>','{\"paper\":\"A4\",\"fontFamily\":\"sans-serif\",\"fontSize\":12,\"titleSize\":18,\"columns\":[\"idx\",\"barcode\",\"productName\",\"spec\",\"unitName\",\"qty\",\"price\",\"amount\",\"productionDate\",\"expireDate\"],\"signatures\":[\"operator\",\"auditor\",\"receiver\",\"warehouse\",\"supplier\"],\"showStamp\":true,\"stampText\":\"审 核 通 过\",\"header\":[{\"uid\":\"pb13\",\"label\":\"单据号\",\"keys\":[\"receiptNo\"],\"text\":\"\",\"show\":true,\"span\":1,\"bold\":false,\"align\":\"left\",\"size\":0},{\"uid\":\"pb14\",\"label\":\"收货日期\",\"keys\":[\"receiveDate\"],\"text\":\"\",\"show\":true,\"span\":1,\"bold\":false,\"align\":\"left\",\"size\":0},{\"uid\":\"pb15\",\"label\":\"供应商\",\"keys\":[\"supplierName\",\"supplierCode\"],\"text\":\"\",\"show\":true,\"span\":1,\"bold\":false,\"align\":\"left\",\"size\":0},{\"uid\":\"pb16\",\"label\":\"收货仓库\",\"keys\":[\"warehouseName\"],\"text\":\"\",\"show\":true,\"span\":1,\"bold\":false,\"align\":\"left\",\"size\":0},{\"uid\":\"pb17\",\"label\":\"来源订单\",\"keys\":[\"orderNo\"],\"text\":\"\",\"show\":true,\"span\":1,\"bold\":false,\"align\":\"left\",\"size\":0},{\"uid\":\"pb18\",\"label\":\"业务员\",\"keys\":[\"buyer\"],\"text\":\"\",\"show\":true,\"span\":1,\"bold\":false,\"align\":\"left\",\"size\":0},{\"uid\":\"pb19\",\"label\":\"\",\"keys\":[\"weightMeta\"],\"text\":\"\",\"show\":true,\"span\":1,\"bold\":false,\"align\":\"left\",\"size\":0},{\"uid\":\"pb23\",\"label\":\"打印次数\",\"keys\":[\"printCount\"],\"text\":\"\",\"show\":true,\"span\":1,\"bold\":false,\"align\":\"left\",\"size\":0},{\"uid\":\"pb20\",\"label\":\"制单人\",\"keys\":[\"operatorCode\",\"operatorName\"],\"text\":\"\",\"show\":true,\"span\":1,\"bold\":false,\"align\":\"left\",\"size\":0},{\"uid\":\"pb21\",\"label\":\"审核人\",\"keys\":[\"auditByCode\",\"auditBy\"],\"text\":\"\",\"show\":true,\"span\":1,\"bold\":false,\"align\":\"left\",\"size\":0},{\"uid\":\"pb22\",\"label\":\"审核时间\",\"keys\":[\"auditAt\"],\"text\":\"\",\"show\":true,\"span\":1,\"bold\":false,\"align\":\"left\",\"size\":0},{\"uid\":\"pb24\",\"label\":\"备注\",\"keys\":[\"remark\"],\"text\":\"\",\"show\":true,\"span\":1,\"bold\":false,\"align\":\"left\",\"size\":0}]}',1,1,'2026-12-15 17:16:31','2026-12-29 16:42:16',1),(2,0,'return','退货单-A4标准版','采 购 退 货 单','<div class=\"meta\"><div>单据号：{{returnNo}}</div><div>收货日期：{{receiveDate}}</div><div>供应商：{{supplierName}}（{{supplierCode}}）</div><div>收货仓库：{{warehouseName}}</div><div>来源订单：{{orderNo}}</div><div>业务员：{{buyer}}</div>{{weightMeta}}<div>制单人：{{operatorCode}} {{operatorName}}</div><div>审核人：{{auditByCode}} {{auditBy}}</div><div>审核时间：{{auditAt}}</div><div>打印次数：{{printCount}}</div><div>备注：{{remark}}</div></div>','{\"showStamp\":true,\"titleSize\":18,\"fontFamily\":\"sans-serif\",\"columns\":[\"idx\",\"barcode\",\"productName\",\"spec\",\"unitName\",\"qty\",\"price\",\"amount\",\"productionDate\",\"expireDate\"],\"signatures\":[\"operator\",\"auditor\",\"receiver\",\"warehouse\",\"supplier\"],\"paper\":\"A4\",\"stampText\":\"审 核 通 过\",\"fontSize\":12}',1,1,'2026-12-15 17:17:49','2026-12-29 16:42:16',1);
/*!40000 ALTER TABLE `print_template` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `prize_record` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `shift_id` bigint(20) DEFAULT NULL COMMENT '所属班次（兑奖时的进行中班次，可能为空）',
  `order_id` bigint(20) NOT NULL,
  `order_no` varchar(40) NOT NULL DEFAULT '',
  `cashier_id` bigint(20) DEFAULT NULL,
  `product_id` bigint(20) NOT NULL,
  `product_name` varchar(120) NOT NULL DEFAULT '',
  `barcode` varchar(40) NOT NULL DEFAULT '',
  `prize_rule` varchar(16) NOT NULL DEFAULT '' COMMENT 'bogo/plusbuy/amount/halfbuy/add',
  `qty` decimal(12,3) NOT NULL DEFAULT '0.000',
  `unit_price` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '顾客实付单价（免费兑换 0）',
  `amount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `keep_cap` tinyint(1) NOT NULL DEFAULT '0' COMMENT '1=需要留存瓶盖',
  `cap_qty` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '应收瓶盖数',
  `unit_cost` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '进价快照，瓶盖差额折款用',
  `supplier_id` bigint(20) DEFAULT NULL COMMENT '返利供应商（商品兑奖设置优先，其次商品主供应商）',
  `cap_status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1待上交 2已交供应商 3损耗',
  `cap_settled_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_prize_store_time` (`store_id`,`created_at`),
  KEY `idx_prize_shift` (`shift_id`),
  KEY `idx_prize_supplier` (`supplier_id`,`cap_status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='兑奖台账';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `prize_record` WRITE;
/*!40000 ALTER TABLE `prize_record` DISABLE KEYS */;
/*!40000 ALTER TABLE `prize_record` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `process_bom` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=总部通用，>0=门店专属',
  `finished_product_id` bigint(20) NOT NULL COMMENT '成品/主商品',
  `bom_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1组合 2拆分 3BOM加工',
  `name` varchar(100) DEFAULT NULL COMMENT '配方名称，空则用商品名',
  `output_qty` decimal(12,3) NOT NULL DEFAULT '1.000' COMMENT '标准产出数量',
  `output_unit` varchar(20) DEFAULT NULL COMMENT '产出单位',
  `cost_mode` tinyint(4) NOT NULL DEFAULT '2' COMMENT '1按数量 2按售价 3手工比例',
  `loss_rate` decimal(8,4) NOT NULL DEFAULT '0.0000' COMMENT '标准损耗率%',
  `version_no` int(11) NOT NULL DEFAULT '1' COMMENT '版本号',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1启用 2停用',
  `effective_from` date DEFAULT NULL COMMENT '生效日期',
  `remark` varchar(200) DEFAULT NULL,
  `created_by` bigint(20) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_store_finished` (`store_id`,`finished_product_id`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='生产加工BOM配方';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `process_bom` WRITE;
/*!40000 ALTER TABLE `process_bom` DISABLE KEYS */;
/*!40000 ALTER TABLE `process_bom` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `process_bom_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `bom_id` bigint(20) NOT NULL,
  `direction` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1投入 2产出',
  `material_product_id` bigint(20) NOT NULL COMMENT '原料/成分/产出件',
  `qty` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '相对 output_qty 的用量',
  `unit` varchar(20) DEFAULT NULL,
  `ratio` decimal(8,4) NOT NULL DEFAULT '0.0000' COMMENT '手工分摊比例%',
  `loss_rate` decimal(8,4) NOT NULL DEFAULT '0.0000' COMMENT '单项损耗%',
  `sort` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_bom` (`bom_id`),
  KEY `idx_material` (`material_product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='BOM配方明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `process_bom_item` WRITE;
/*!40000 ALTER TABLE `process_bom_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `process_bom_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `process_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `order_no` varchar(50) NOT NULL COMMENT '单号 JG开头',
  `type` tinyint(4) NOT NULL COMMENT '1组合 2拆分 3BOM加工',
  `warehouse_id` bigint(20) NOT NULL COMMENT '作业仓',
  `bom_id` bigint(20) DEFAULT NULL,
  `finished_product_id` bigint(20) DEFAULT NULL COMMENT '成品(组合/加工)或原料(拆分)',
  `plan_qty` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '计划数量',
  `actual_qty` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '实际产出/投入数量',
  `total_cost` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '投入成本合计',
  `cost_mode` tinyint(4) NOT NULL DEFAULT '2' COMMENT '1数量 2售价 3手工',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1待审核 2已审核 3已作废',
  `bom_snapshot` text COMMENT '配方快照JSON',
  `operator_id` bigint(20) DEFAULT NULL,
  `audit_by` bigint(20) DEFAULT NULL,
  `audit_at` datetime DEFAULT NULL,
  `void_by` bigint(20) DEFAULT NULL,
  `void_at` datetime DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_no` (`order_no`),
  KEY `idx_store_status` (`store_id`,`status`,`created_at`),
  KEY `idx_type` (`type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='生产加工单';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `process_order` WRITE;
/*!40000 ALTER TABLE `process_order` DISABLE KEYS */;
/*!40000 ALTER TABLE `process_order` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `process_order_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `order_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `direction` tinyint(4) NOT NULL COMMENT '1投入(出库) 2产出(入库)',
  `product_id` bigint(20) NOT NULL,
  `qty` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '标准数量',
  `actual_qty` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '实际数量',
  `diff_qty` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '差异',
  `cost_price` decimal(12,2) NOT NULL DEFAULT '0.00',
  `amount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `share_ratio` decimal(8,4) NOT NULL DEFAULT '0.0000',
  `batch_no` varchar(50) DEFAULT NULL,
  `expire_date` date DEFAULT NULL,
  `stock_change_item_id` bigint(20) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_id`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='生产加工单明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `process_order_item` WRITE;
/*!40000 ALTER TABLE `process_order_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `process_order_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `product` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=总部商品，>0=门店专属商品',
  `sku` varchar(64) NOT NULL COMMENT '商品编码',
  `name` varchar(200) NOT NULL COMMENT '商品名称',
  `tags` varchar(100) DEFAULT NULL COMMENT '名称标签，逗号分隔',
  `short_name` varchar(100) DEFAULT NULL,
  `category_id` bigint(20) DEFAULT NULL,
  `brand_id` bigint(20) DEFAULT NULL,
  `supplier_id` bigint(20) DEFAULT NULL COMMENT '供应商',
  `unit_id` bigint(20) DEFAULT NULL,
  `spec` varchar(100) DEFAULT NULL COMMENT '规格',
  `image` varchar(255) DEFAULT NULL,
  `barcode` varchar(64) DEFAULT NULL COMMENT '主条码',
  `mnemonic` varchar(100) DEFAULT NULL COMMENT '助记码',
  `sale_price` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '零售价',
  `member_price` decimal(12,2) DEFAULT NULL COMMENT '会员价',
  `cost_price` decimal(12,2) DEFAULT NULL COMMENT '成本价',
  `purchase_factor` decimal(10,4) DEFAULT '1.0000' COMMENT '采购因子',
  `delivery_factor` decimal(10,4) DEFAULT '1.0000' COMMENT '配送因子',
  `wholesale_factor` decimal(10,4) DEFAULT '1.0000' COMMENT '批发因子',
  `is_presale` tinyint(4) DEFAULT '0' COMMENT '是否预售 1是',
  `is_weigh` tinyint(4) DEFAULT '0' COMMENT '是否称重商品 1是',
  `business_type` tinyint(4) DEFAULT '1' COMMENT '经营方式 1购销 2代销 3联营 4租赁',
  `price_type` tinyint(4) DEFAULT '1' COMMENT '计价方式 1普通 2计件 3称重',
  `display_flag` tinyint(4) DEFAULT '1' COMMENT '显示标识 1显示 0隐藏',
  `points_flag` tinyint(4) DEFAULT '1' COMMENT '积分标识 1积分 0不积分',
  `attr_fresh` tinyint(4) DEFAULT '0' COMMENT '生鲜商品',
  `attr_daily` tinyint(4) DEFAULT '0' COMMENT '日清商品',
  `attr_hot` tinyint(4) DEFAULT '0' COMMENT '爆款商品',
  `shelf_life_days` int(11) DEFAULT NULL COMMENT '保质期(天)，用于效期预警',
  `status` tinyint(4) DEFAULT '1' COMMENT '1上架 0下架',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `created_by` bigint(20) DEFAULT NULL,
  `updated_by` bigint(20) DEFAULT NULL,
  `is_deleted` tinyint(4) DEFAULT '0',
  `english_name` varchar(100) DEFAULT NULL COMMENT '英文名称',
  `packing_unit` varchar(50) DEFAULT NULL COMMENT '包装单位',
  `stock_manage` tinyint(4) DEFAULT '0' COMMENT '库存管理',
  `joint_deduct` decimal(10,2) DEFAULT '0.00' COMMENT '联营扣点%',
  `joint_promo_deduct` decimal(10,2) DEFAULT '0.00' COMMENT '联营促销扣点%',
  `picking_group` varchar(100) DEFAULT NULL COMMENT '拣货组',
  `origin` varchar(100) DEFAULT NULL COMMENT '产地',
  `grade_flag` tinyint(4) DEFAULT '0' COMMENT '等级商品',
  `front_pricing` tinyint(4) DEFAULT '0' COMMENT '前台定价',
  `package_box` tinyint(4) DEFAULT '0' COMMENT '包装盒',
  `hidden_flag` tinyint(4) DEFAULT '0' COMMENT '商品隐藏',
  `bulk_flag` tinyint(4) DEFAULT '0' COMMENT '散装商品',
  `fixed_supplier` tinyint(4) DEFAULT '0' COMMENT '固定供应商',
  `processing_goods` tinyint(4) DEFAULT '0' COMMENT '加工商品',
  `combo_type` tinyint(4) NOT NULL DEFAULT '0' COMMENT '加工类型 0普通 1组合商品 2拆分商品 3BOM加工成品',
  `min_sale_price` decimal(12,2) DEFAULT NULL COMMENT '最低售价',
  `member_price1` decimal(12,2) DEFAULT NULL COMMENT '会员价一',
  `member_price2` decimal(12,2) DEFAULT NULL COMMENT '会员价二',
  `member_price3` decimal(12,2) DEFAULT NULL COMMENT '会员价三',
  `purchase_tax_rate` decimal(10,4) DEFAULT '0.0000' COMMENT '进货税率',
  `sales_tax_rate` decimal(10,4) DEFAULT '0.0000' COMMENT '销项税率',
  `enable_expiry` tinyint(4) DEFAULT '0' COMMENT '启用有效期管理',
  `expiry_alert_days` int(11) DEFAULT NULL COMMENT '失效预警天数',
  `daily_delivery` tinyint(4) DEFAULT '0' COMMENT '日配商品',
  `allow_points` tinyint(4) DEFAULT '1' COMMENT '允许商品积分',
  `points_per_item` decimal(10,2) DEFAULT NULL COMMENT '一件商品积分',
  `tax_code` varchar(100) DEFAULT NULL COMMENT '税收编码',
  `allow_gift` tinyint(4) DEFAULT '1' COMMENT '允许前台赠送',
  `commission_mode` tinyint(4) DEFAULT '1' COMMENT '营业员提成方式 1按比例 2按金额',
  `allow_manual_discount` tinyint(4) DEFAULT '0' COMMENT '允许前台手工折扣',
  `allow_member_discount` tinyint(4) DEFAULT '1' COMMENT '允许前台会员折扣',
  `commission_amount` decimal(10,2) DEFAULT NULL COMMENT '营业员提成金额',
  `allow_manual_bargain` tinyint(4) DEFAULT '1' COMMENT '允许前台手工议价',
  `commission_ratio` decimal(10,4) DEFAULT NULL COMMENT '营业员提成比例',
  `allow_return` tinyint(4) DEFAULT '1' COMMENT '允许前台退换货',
  `print_label` tinyint(4) DEFAULT '0' COMMENT '打印贴纸',
  `allow_sale` tinyint(4) DEFAULT '1' COMMENT '允许前台销售',
  `allow_decimal_qty` tinyint(4) NOT NULL DEFAULT '0' COMMENT '允许小数销售 1允许 0只允许整数',
  `allow_change_price` tinyint(4) DEFAULT '1' COMMENT '允许前台调单价',
  `ingredients` text COMMENT '商品成分',
  `remark1` varchar(500) DEFAULT NULL COMMENT '备注一',
  `remark2` varchar(500) DEFAULT NULL COMMENT '备注二',
  `remark3` varchar(500) DEFAULT NULL COMMENT '备注三',
  `is_prize` tinyint(1) NOT NULL DEFAULT '0' COMMENT '是否兑奖商品',
  `prize_rule` varchar(16) NOT NULL DEFAULT '' COMMENT '兑奖规则 bogo免费/plusbuy加价/amount固定兑价/halfbuy第二瓶半价/add原价加价',
  `prize_param` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '加价兑换/固定兑价的应收金额',
  `prize_keep_cap` tinyint(1) NOT NULL DEFAULT '0' COMMENT '兑奖是否留存瓶盖：1=兑奖自动记1个应收瓶盖，交班要上交',
  `prize_supplier_id` bigint(20) DEFAULT NULL COMMENT '返利归属供应商（空=取商品主供应商）',
  `prize_note` varchar(200) NOT NULL DEFAULT '' COMMENT '兑奖说明，显示在兑奖窗与小票',
  `prize_daily_limit` int(11) NOT NULL DEFAULT '0' COMMENT '每店每日兑奖上限（瓶，0=不限）',
  `ext_json` text COMMENT '自定义字段值(JSON)',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_sku` (`store_id`,`sku`),
  KEY `idx_barcode` (`barcode`),
  KEY `idx_name` (`name`),
  KEY `idx_store_cat` (`store_id`,`category_id`),
  KEY `idx_is_prize` (`is_prize`),
  KEY `idx_product_del_id` (`is_deleted`,`id`),
  KEY `idx_product_del_name` (`is_deleted`,`name`),
  KEY `idx_product_del_sku` (`is_deleted`,`sku`),
  KEY `idx_product_del_barcode` (`is_deleted`,`barcode`),
  KEY `idx_product_del_mnemonic` (`is_deleted`,`mnemonic`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品档案';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `product` WRITE;
/*!40000 ALTER TABLE `product` DISABLE KEYS */;
/*!40000 ALTER TABLE `product` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `product_barcode` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `product_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `barcode` varchar(64) NOT NULL COMMENT '副条码/称重码',
  `remark` varchar(100) NOT NULL DEFAULT '' COMMENT '备注：旧包装 / 供应商条码 / 外箱码',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1启用 0停用',
  PRIMARY KEY (`id`),
  KEY `idx_product` (`product_id`),
  KEY `idx_store_barcode` (`store_id`,`barcode`),
  KEY `idx_pb_barcode` (`barcode`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品条码（一码多品/一品多码）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `product_barcode` WRITE;
/*!40000 ALTER TABLE `product_barcode` DISABLE KEYS */;
/*!40000 ALTER TABLE `product_barcode` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `product_category` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `name` varchar(100) NOT NULL,
  `code` varchar(20) DEFAULT NULL COMMENT '类别编码',
  `parent_id` bigint(20) DEFAULT '0',
  `sort` int(11) DEFAULT '0',
  `status` tinyint(4) DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_store_parent` (`store_id`,`parent_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品类别';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `product_category` WRITE;
/*!40000 ALTER TABLE `product_category` DISABLE KEYS */;
/*!40000 ALTER TABLE `product_category` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `product_combo` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `name` varchar(100) NOT NULL COMMENT '组合商品/套餐名称',
  `combo_price` decimal(12,2) NOT NULL,
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='组合商品主表';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `product_combo` WRITE;
/*!40000 ALTER TABLE `product_combo` DISABLE KEYS */;
/*!40000 ALTER TABLE `product_combo` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `product_combo_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `combo_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `qty` int(11) NOT NULL DEFAULT '1',
  PRIMARY KEY (`id`),
  KEY `idx_combo` (`combo_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='组合商品明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `product_combo_item` WRITE;
/*!40000 ALTER TABLE `product_combo_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `product_combo_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `product_grade` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `product_id` bigint(20) NOT NULL COMMENT '主商品 id（库存与成本核算主体）',
  `level_no` int(11) NOT NULL DEFAULT '1' COMMENT '等级序号 1..N',
  `name` varchar(100) NOT NULL COMMENT '等级名称：一级果 / 破壳蛋',
  `barcode` varchar(64) NOT NULL COMMENT '等级条码（收银台扫这个条码）',
  `sale_price` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '等级售价',
  `plu_no` int(11) DEFAULT NULL COMMENT '电子秤 PLU 序号（主商品占 1）',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1 启用 0 停用',
  `sort` int(11) NOT NULL DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_grade_barcode` (`barcode`),
  KEY `idx_grade_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='生鲜分级 / 等级商品条码表';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `product_grade` WRITE;
/*!40000 ALTER TABLE `product_grade` DISABLE KEYS */;
INSERT IGNORE INTO `product_grade` (`id`, `store_id`, `product_id`, `level_no`, `name`, `barcode`, `sale_price`, `plu_no`, `status`, `sort`, `created_at`, `updated_at`) VALUES (4,1,3006,1,'破壳蛋','12411',2.00,2,1,1,'2026-12-16 16:25:29','2026-12-16 16:25:29'),(10,1,341,1,'一级苹果','12301',10.00,2,1,1,'2026-12-16 16:35:35','2026-12-16 16:35:35'),(11,1,341,2,'二级苹果','12302',8.00,3,1,2,'2026-12-16 16:35:35','2026-12-16 16:35:35'),(12,1,341,3,'三级苹果','12303',5.00,4,1,3,'2026-12-16 16:35:35','2026-12-16 16:35:35'),(15,1,1,1,'精品小白菜','0170191',6.98,1,1,1,'2026-12-28 11:29:02','2026-12-28 11:29:02'),(16,1,1,2,'普通小白菜','0170192',5.28,2,1,2,'2026-12-28 11:29:02','2026-12-28 11:29:02');
/*!40000 ALTER TABLE `product_grade` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `product_package` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `product_id` bigint(20) NOT NULL,
  `name` varchar(50) NOT NULL COMMENT '包装名：瓶/盒/提/箱',
  `factor` decimal(12,4) NOT NULL DEFAULT '1.0000' COMMENT '相对最小包装的换算系数',
  `barcode` varchar(64) DEFAULT NULL COMMENT '该包装独立条码',
  `sale_price` decimal(12,2) DEFAULT NULL COMMENT '该包装售价，空=最小包装价*系数',
  `is_base` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1=最小包装（库存口径）',
  `sort` int(11) NOT NULL DEFAULT '0',
  `status` tinyint(4) NOT NULL DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_product_name` (`product_id`,`name`),
  KEY `idx_product` (`product_id`),
  KEY `idx_barcode` (`barcode`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品多包装（库存按最小包装计）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `product_package` WRITE;
/*!40000 ALTER TABLE `product_package` DISABLE KEYS */;
/*!40000 ALTER TABLE `product_package` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `product_practice` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `name` varchar(100) NOT NULL COMMENT '做法分类/做法（餐饮场景）',
  `parent_id` bigint(20) DEFAULT '0',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品做法分类';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `product_practice` WRITE;
/*!40000 ALTER TABLE `product_practice` DISABLE KEYS */;
/*!40000 ALTER TABLE `product_practice` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `product_price` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `price_type` tinyint(4) NOT NULL COMMENT '1零售价 2会员价 3等级价 4促销价',
  `level_id` bigint(20) DEFAULT NULL COMMENT '会员等级ID（等级价时）',
  `price` decimal(12,2) NOT NULL,
  `effective_from` datetime DEFAULT NULL,
  `effective_to` datetime DEFAULT NULL,
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`),
  KEY `idx_store_product_type` (`store_id`,`product_id`,`price_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品价格方案';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `product_price` WRITE;
/*!40000 ALTER TABLE `product_price` DISABLE KEYS */;
/*!40000 ALTER TABLE `product_price` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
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
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `product_status_pending` WRITE;
/*!40000 ALTER TABLE `product_status_pending` DISABLE KEYS */;
/*!40000 ALTER TABLE `product_status_pending` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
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
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `product_status_rule` WRITE;
/*!40000 ALTER TABLE `product_status_rule` DISABLE KEYS */;
INSERT IGNORE INTO `product_status_rule` (`id`, `status`, `enabled`, `auto_tip`, `keep_days`, `next_status`, `ahead_days`, `remark`, `updated_at`) VALUES (1,1,1,1,30,2,2,'试销期，可按商品销售表现决定是否转正','2026-12-15 16:13:41'),(2,2,0,1,30,3,5,'必经阶段，不可关闭；可正常采购、配送、销售','2026-12-15 15:49:24'),(3,3,1,1,30,4,30,'会停止采购订货，但可以继续销售清仓','2026-12-15 15:56:47'),(4,4,1,1,30,5,5,'停止销售，只出不进','2026-12-15 15:49:24'),(5,5,0,0,30,NULL,0,'必经阶段，生命周期完结，不可再销售','2026-12-15 15:49:24');
/*!40000 ALTER TABLE `product_status_rule` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `product_store_supplier` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `product_id` int(11) NOT NULL COMMENT '商品ID',
  `store_id` int(11) NOT NULL COMMENT '门店ID',
  `supplier_id` int(11) NOT NULL DEFAULT '0' COMMENT '该门店使用的供应商ID',
  `manual` tinyint(1) NOT NULL DEFAULT '0' COMMENT '1=后台手工指定，0=入库自动记录',
  `last_receipt_no` varchar(40) DEFAULT NULL COMMENT '最近一张入库单号',
  `last_receipt_at` datetime DEFAULT NULL COMMENT '最近一次入库时间',
  `in_times` int(11) NOT NULL DEFAULT '0' COMMENT '累计入库次数（未作废单据）',
  `in_qty` decimal(14,3) NOT NULL DEFAULT '0.000' COMMENT '累计入库数量',
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_product_store` (`product_id`,`store_id`),
  KEY `idx_store` (`store_id`),
  KEY `idx_supplier` (`supplier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品门店供应商（入库自动记录 + 手工指定）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `product_store_supplier` WRITE;
/*!40000 ALTER TABLE `product_store_supplier` DISABLE KEYS */;
/*!40000 ALTER TABLE `product_store_supplier` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `product_supplier_transfer` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `store_id` int(11) NOT NULL DEFAULT '0',
  `transfer_no` varchar(40) NOT NULL,
  `from_supplier_id` int(11) NOT NULL DEFAULT '0',
  `to_supplier_id` int(11) NOT NULL DEFAULT '0',
  `item_count` int(11) NOT NULL DEFAULT '0',
  `total_stock` decimal(14,3) NOT NULL DEFAULT '0.000',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1 待审核 2 已生效 3 已作废',
  `remark` varchar(255) DEFAULT NULL,
  `created_by` int(11) DEFAULT NULL,
  `created_by_name` varchar(64) DEFAULT NULL,
  `created_at` datetime DEFAULT NULL,
  `audited_by` int(11) DEFAULT NULL,
  `audited_by_name` varchar(64) DEFAULT NULL,
  `audited_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pst_no` (`transfer_no`),
  KEY `idx_pst_status` (`status`),
  KEY `idx_pst_from` (`from_supplier_id`),
  KEY `idx_pst_to` (`to_supplier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品转供应商单';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `product_supplier_transfer` WRITE;
/*!40000 ALTER TABLE `product_supplier_transfer` DISABLE KEYS */;
/*!40000 ALTER TABLE `product_supplier_transfer` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `product_supplier_transfer_item` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `transfer_id` int(11) NOT NULL,
  `transfer_no` varchar(40) DEFAULT NULL,
  `product_id` int(11) NOT NULL,
  `product_name` varchar(160) DEFAULT NULL,
  `sku` varchar(64) DEFAULT NULL,
  `barcode` varchar(64) DEFAULT NULL,
  `from_supplier_id` int(11) NOT NULL DEFAULT '0',
  `to_supplier_id` int(11) NOT NULL DEFAULT '0',
  `stock` decimal(14,3) NOT NULL DEFAULT '0.000',
  `created_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_psti_tid` (`transfer_id`),
  KEY `idx_psti_pid` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品转供应商单明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `product_supplier_transfer_item` WRITE;
/*!40000 ALTER TABLE `product_supplier_transfer_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `product_supplier_transfer_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `product_unit` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `name` varchar(50) NOT NULL COMMENT '如 瓶/盒/袋/册',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品单位';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `product_unit` WRITE;
/*!40000 ALTER TABLE `product_unit` DISABLE KEYS */;
INSERT IGNORE INTO `product_unit` (`id`, `name`) VALUES (1,'瓶'),(2,'盒'),(3,'袋'),(4,'册'),(5,'个'),(6,'千克'),(7,'件');
/*!40000 ALTER TABLE `product_unit` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `promotion` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `code` varchar(32) NOT NULL COMMENT '单据编号 PX0001+日期+流水',
  `mode` varchar(20) NOT NULL COMMENT '促销模式 special/discount/cutoff/gift/exchange/coupon/merge',
  `scheme` varchar(32) NOT NULL COMMENT '促销方式 item_special / order_amount_cutoff ...',
  `scope` varchar(16) NOT NULL DEFAULT '' COMMENT '适用范围 all/category/brand/item',
  `store_id` int(11) NOT NULL DEFAULT '0' COMMENT '门店 0=全场门店',
  `cust_group` varchar(64) NOT NULL DEFAULT '' COMMENT '消费群体',
  `remark` varchar(255) NOT NULL DEFAULT '' COMMENT '备注',
  `start_date` date DEFAULT NULL,
  `end_date` date DEFAULT NULL,
  `day_type` varchar(10) NOT NULL DEFAULT 'weekly' COMMENT 'weekly=按周 monthly=按月',
  `weekdays` varchar(20) NOT NULL DEFAULT '1,2,3,4,5,6,7' COMMENT '促销日 1=周一 … 7=周日',
  `monthdays` varchar(64) NOT NULL DEFAULT '' COMMENT '按月时的日期 1,15,28',
  `time_start` varchar(8) NOT NULL DEFAULT '00:00',
  `time_end` varchar(8) NOT NULL DEFAULT '23:59',
  `member_stack` tinyint(4) NOT NULL DEFAULT '0' COMMENT '会员折上折',
  `member_day_limit` int(11) NOT NULL DEFAULT '0' COMMENT '会员日限次 0=不限',
  `member_month_limit` int(11) NOT NULL DEFAULT '0' COMMENT '会员月限次 0=不限',
  `join_subsidy` tinyint(4) NOT NULL DEFAULT '0' COMMENT '参与促销补差',
  `join_coupon` tinyint(4) NOT NULL DEFAULT '1' COMMENT '参与用券',
  `threshold_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '门槛金额',
  `threshold_qty` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '门槛件数/数量',
  `discount_rate` decimal(6,2) NOT NULL DEFAULT '0.00' COMMENT '折扣率 70=7折',
  `reduce_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '减现金额',
  `gift_desc` varchar(255) NOT NULL DEFAULT '' COMMENT '赠品说明',
  `gift_qty` int(11) NOT NULL DEFAULT '0' COMMENT '赠送件数/买N送M的M',
  `coupon_desc` varchar(255) NOT NULL DEFAULT '' COMMENT '赠券说明',
  `exchange_price` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '换购价',
  `exchange_desc` varchar(255) NOT NULL DEFAULT '' COMMENT '换购商品说明',
  `multiple` int(11) NOT NULL DEFAULT '1' COMMENT '逢倍数',
  `params` text COMMENT '扩展参数 JSON',
  `status` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0未审核 1已审核',
  `audit_by` int(11) DEFAULT '0',
  `audit_name` varchar(50) NOT NULL DEFAULT '',
  `audit_at` datetime DEFAULT NULL,
  `creator_id` int(11) NOT NULL DEFAULT '0',
  `creator` varchar(50) NOT NULL DEFAULT '',
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_promotion_code` (`code`),
  KEY `idx_promotion_store` (`store_id`,`start_date`,`end_date`),
  KEY `idx_promotion_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='促销单';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `promotion` WRITE;
/*!40000 ALTER TABLE `promotion` DISABLE KEYS */;
/*!40000 ALTER TABLE `promotion` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `promotion_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `promotion_id` bigint(20) NOT NULL,
  `product_id` int(11) NOT NULL DEFAULT '0',
  `product_code` varchar(64) NOT NULL DEFAULT '' COMMENT '商品编码',
  `barcode` varchar(64) NOT NULL DEFAULT '' COMMENT '国际条码',
  `name` varchar(160) NOT NULL DEFAULT '' COMMENT '商品名称',
  `unit` varchar(20) NOT NULL DEFAULT '' COMMENT '单位',
  `spec` varchar(60) NOT NULL DEFAULT '' COMMENT '规格',
  `ref_in_price` decimal(12,4) NOT NULL DEFAULT '0.0000' COMMENT '参考原进价',
  `ref_gross` decimal(12,4) NOT NULL DEFAULT '0.0000' COMMENT '参考毛利',
  `sale_price` decimal(12,4) NOT NULL DEFAULT '0.0000' COMMENT '零售价',
  `promo_price` decimal(12,4) NOT NULL DEFAULT '0.0000' COMMENT '特价/促销价',
  `exchange_points` int(11) NOT NULL DEFAULT '0' COMMENT '换购积分',
  `limit_qty` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '单笔限购 0=不限',
  `fee_rate` decimal(6,2) NOT NULL DEFAULT '0.00' COMMENT '联费扣点(%)',
  `sort` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_pi_promotion` (`promotion_id`),
  KEY `idx_pi_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='促销单商品明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `promotion_item` WRITE;
/*!40000 ALTER TABLE `promotion_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `promotion_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `purchase_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `order_no` varchar(50) NOT NULL,
  `supplier_id` bigint(20) NOT NULL,
  `order_date` date NOT NULL,
  `total_qty` decimal(12,3) DEFAULT '0.000',
  `total_amount` decimal(12,2) DEFAULT '0.00',
  `received_amount` decimal(12,2) DEFAULT '0.00' COMMENT '已入库金额',
  `status` tinyint(4) DEFAULT '1' COMMENT '1待入库 2部分入库 3已入库 4已取消',
  `audited` tinyint(4) DEFAULT '0' COMMENT '是否审核 0未审核 1已审核',
  `operator_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_no` (`order_no`),
  KEY `idx_store_supplier` (`store_id`,`supplier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='采购订单主表';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `purchase_order` WRITE;
/*!40000 ALTER TABLE `purchase_order` DISABLE KEYS */;
/*!40000 ALTER TABLE `purchase_order` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `purchase_order_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `order_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `qty` decimal(12,3) NOT NULL,
  `received_qty` decimal(12,3) DEFAULT '0.000',
  `price` decimal(12,2) NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  `package_id` bigint(20) DEFAULT NULL,
  `package_name` varchar(50) DEFAULT NULL,
  `package_factor` decimal(12,4) NOT NULL DEFAULT '1.0000',
  `qty_pkg` decimal(12,3) DEFAULT NULL COMMENT '按包装录入的数量',
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='采购订单明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `purchase_order_item` WRITE;
/*!40000 ALTER TABLE `purchase_order_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `purchase_order_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `purchase_receipt` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `receipt_no` varchar(50) NOT NULL,
  `supplier_id` bigint(20) DEFAULT NULL,
  `warehouse_id` bigint(20) NOT NULL,
  `order_no` varchar(50) DEFAULT NULL,
  `receive_date` date DEFAULT NULL,
  `total_qty` decimal(12,3) DEFAULT '0.000',
  `total_amount` decimal(12,2) DEFAULT '0.00',
  `gross_weight` decimal(12,3) DEFAULT '0.000',
  `tare_weight` decimal(12,3) DEFAULT '0.000',
  `net_weight` decimal(12,3) DEFAULT '0.000',
  `status` tinyint(4) DEFAULT '2',
  `operator_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `fee_share_mode` tinyint(4) DEFAULT '0' COMMENT '0不分摊 1按金额 2按数量',
  `purchase_fee` decimal(12,2) DEFAULT '0.00' COMMENT '采购费用',
  `round_off` decimal(12,2) NOT NULL DEFAULT '0.00',
  `buyer` varchar(50) DEFAULT NULL COMMENT '业务员',
  `pay_date` date DEFAULT NULL COMMENT '付款日期',
  `validity_no` varchar(50) DEFAULT NULL COMMENT '有效期号',
  `audit_by` varchar(50) DEFAULT NULL COMMENT '审核人',
  `audit_at` datetime DEFAULT NULL COMMENT '审核时间',
  `print_count` int(11) DEFAULT '0' COMMENT '打印次数',
  `settle_status` tinyint(4) DEFAULT '0' COMMENT '0未结算 1部分结算 2已结算',
  `reconcile_status` tinyint(4) DEFAULT '0' COMMENT '0未对账 1已对账',
  `void_status` tinyint(4) DEFAULT '0' COMMENT '0未作废 1已作废',
  `audit_by_id` bigint(20) DEFAULT NULL COMMENT '审核人ID',
  `stock_posted` tinyint(4) NOT NULL DEFAULT '1' COMMENT '库存/应付是否已记账：1 已记 0 未记（待审核记账）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_receipt_no` (`receipt_no`),
  KEY `idx_store_date` (`store_id`,`receive_date`),
  KEY `idx_supplier` (`supplier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='采购入库单';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `purchase_receipt` WRITE;
/*!40000 ALTER TABLE `purchase_receipt` DISABLE KEYS */;
/*!40000 ALTER TABLE `purchase_receipt` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `purchase_receipt_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `receipt_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `qty` decimal(12,3) NOT NULL,
  `gross_qty` decimal(12,3) DEFAULT NULL,
  `price` decimal(12,2) DEFAULT '0.00',
  `amount` decimal(12,2) DEFAULT '0.00',
  `package_id` bigint(20) DEFAULT NULL,
  `package_name` varchar(50) DEFAULT NULL,
  `package_factor` int(11) DEFAULT '1',
  `qty_pkg` decimal(12,3) DEFAULT NULL,
  `tare_weight` decimal(12,3) NOT NULL DEFAULT '0.000',
  `net_weight` decimal(12,3) DEFAULT NULL,
  `batch_no` varchar(50) DEFAULT NULL,
  `production_date` date DEFAULT NULL,
  `expire_date` date DEFAULT NULL,
  `fee_amount` decimal(12,2) DEFAULT '0.00' COMMENT '分摊采购费用',
  `tax_rate` decimal(6,2) DEFAULT '0.00' COMMENT '税率%',
  `cost_price` decimal(12,2) DEFAULT '0.00' COMMENT '含费用单价',
  `retail_price` decimal(12,2) DEFAULT '0.00',
  `member_price` decimal(12,2) DEFAULT '0.00',
  `special_price` decimal(12,2) DEFAULT '0.00',
  PRIMARY KEY (`id`),
  KEY `idx_receipt` (`receipt_id`),
  KEY `idx_expire` (`expire_date`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='采购入库单明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `purchase_receipt_item` WRITE;
/*!40000 ALTER TABLE `purchase_receipt_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `purchase_receipt_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `purchase_return` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `return_no` varchar(50) NOT NULL,
  `supplier_id` bigint(20) NOT NULL,
  `related_no` varchar(50) DEFAULT NULL COMMENT '关联采购入库单',
  `total_amount` decimal(12,2) DEFAULT '0.00',
  `status` tinyint(4) DEFAULT '2',
  `void_status` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0正常 1已作废',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `operator_id` bigint(20) DEFAULT NULL COMMENT '制单人ID',
  `print_count` int(11) DEFAULT '0' COMMENT '打印次数',
  `audit_by` varchar(50) DEFAULT NULL COMMENT '审核/生效人',
  `audit_at` datetime DEFAULT NULL COMMENT '审核/生效时间',
  `audit_by_id` bigint(20) DEFAULT NULL COMMENT '审核人ID',
  `warehouse_id` bigint(20) DEFAULT NULL COMMENT '退货仓库',
  `remark` varchar(200) DEFAULT NULL COMMENT '备注',
  `buyer` varchar(50) DEFAULT NULL COMMENT '业务员',
  `validity_no` varchar(50) DEFAULT NULL COMMENT '有效期号',
  `gross_weight` decimal(12,3) DEFAULT '0.000' COMMENT '毛重',
  `tare_weight` decimal(12,3) DEFAULT '0.000' COMMENT '皮重',
  `return_date` date DEFAULT NULL COMMENT '退货日期',
  `total_qty` decimal(12,3) DEFAULT '0.000' COMMENT '数量合计（最小单位）',
  `stock_posted` tinyint(4) NOT NULL DEFAULT '1' COMMENT '库存/应付是否已冲减：1 已冲 0 未冲（待审核冲减）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_return_no` (`return_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='采购退货主表';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `purchase_return` WRITE;
/*!40000 ALTER TABLE `purchase_return` DISABLE KEYS */;
/*!40000 ALTER TABLE `purchase_return` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `purchase_return_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `return_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `qty` decimal(12,3) NOT NULL,
  `gross_qty` decimal(12,3) DEFAULT NULL,
  `price` decimal(12,2) NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  `store_id` bigint(20) DEFAULT NULL,
  `package_id` bigint(20) DEFAULT NULL,
  `package_name` varchar(50) DEFAULT NULL,
  `package_factor` int(11) DEFAULT '1',
  `qty_pkg` decimal(12,3) DEFAULT NULL COMMENT '按包装计的退货数量',
  `tare_weight` decimal(12,3) NOT NULL DEFAULT '0.000',
  `net_weight` decimal(12,3) DEFAULT NULL,
  `tax_rate` decimal(6,2) DEFAULT '0.00',
  `cost_price` decimal(12,2) DEFAULT '0.00' COMMENT '进价（最小单位）',
  `retail_price` decimal(12,2) DEFAULT '0.00',
  `member_price` decimal(12,2) DEFAULT '0.00',
  `special_price` decimal(12,2) DEFAULT '0.00',
  PRIMARY KEY (`id`),
  KEY `idx_return` (`return_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='采购退货明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `purchase_return_item` WRITE;
/*!40000 ALTER TABLE `purchase_return_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `purchase_return_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `receipt_review` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '门店',
  `order_no` varchar(50) NOT NULL COMMENT '销售单号（一单一评）',
  `score` tinyint(4) NOT NULL DEFAULT '5' COMMENT '评分 1-5',
  `tags` varchar(255) NOT NULL DEFAULT '' COMMENT '标签，逗号分隔',
  `content` varchar(1000) NOT NULL DEFAULT '' COMMENT '文字评价',
  `contact` varchar(64) NOT NULL DEFAULT '' COMMENT '联系方式（选填，不回显）',
  `cashier` varchar(64) NOT NULL DEFAULT '' COMMENT '收银员（提交时快照）',
  `amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '本单实付',
  `ip` varchar(64) NOT NULL DEFAULT '',
  `ua` varchar(255) NOT NULL DEFAULT '',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1正常 0隐藏（差评刷屏/无效单）',
  `reply` varchar(500) NOT NULL DEFAULT '' COMMENT '商家回复',
  `reply_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_no` (`order_no`),
  KEY `idx_store_time` (`store_id`,`created_at`),
  KEY `idx_score` (`score`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='顾客评价（扫码评价）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `receipt_review` WRITE;
/*!40000 ALTER TABLE `receipt_review` DISABLE KEYS */;
/*!40000 ALTER TABLE `receipt_review` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `receipt_template` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=全公司通用',
  `name` varchar(60) NOT NULL COMMENT '模板名称',
  `paper` varchar(8) NOT NULL DEFAULT '58' COMMENT '纸宽：58 / 80',
  `cols` int(11) NOT NULL DEFAULT '32' COMMENT '一行半角字符数（58mm=32，80mm=48）',
  `layout` mediumtext COMMENT 'JSON：{ blocks:[{t,on,align,size,bold,pad,text,char,items,...}] }',
  `remark` varchar(200) DEFAULT NULL COMMENT '备注',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1启用 0停用',
  `is_default` tinyint(4) NOT NULL DEFAULT '0' COMMENT '本店默认模板',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `updated_by` bigint(20) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_store` (`store_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='销售小票模板';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `receipt_template` WRITE;
/*!40000 ALTER TABLE `receipt_template` DISABLE KEYS */;
/*!40000 ALTER TABLE `receipt_template` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `rpt_daily_store` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `stat_date` date NOT NULL,
  `order_count` int(11) DEFAULT '0' COMMENT '订单数',
  `sale_qty` decimal(12,3) DEFAULT '0.000' COMMENT '销售件数',
  `sale_amount` decimal(12,2) DEFAULT '0.00' COMMENT '营业额',
  `refund_amount` decimal(12,2) DEFAULT '0.00',
  `discount_amount` decimal(12,2) DEFAULT '0.00',
  `cost_amount` decimal(12,2) DEFAULT '0.00',
  `profit_amount` decimal(12,2) DEFAULT '0.00' COMMENT '毛利',
  `member_amount` decimal(12,2) DEFAULT '0.00' COMMENT '会员消费额',
  `new_members` int(11) DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_date` (`store_id`,`stat_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='门店营业日报';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `rpt_daily_store` WRITE;
/*!40000 ALTER TABLE `rpt_daily_store` DISABLE KEYS */;
/*!40000 ALTER TABLE `rpt_daily_store` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `rpt_inventory_summary` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `stat_date` date NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `begin_qty` decimal(12,3) DEFAULT '0.000',
  `in_qty` decimal(12,3) DEFAULT '0.000',
  `out_qty` decimal(12,3) DEFAULT '0.000',
  `end_qty` decimal(12,3) DEFAULT '0.000',
  `cost_amount` decimal(12,2) DEFAULT '0.00',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_date_product` (`store_id`,`stat_date`,`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='进销存汇总宽表';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `rpt_inventory_summary` WRITE;
/*!40000 ALTER TABLE `rpt_inventory_summary` DISABLE KEYS */;
/*!40000 ALTER TABLE `rpt_inventory_summary` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `rpt_sales_flow` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `flow_date` date NOT NULL,
  `order_no` varchar(50) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `product_name` varchar(200) DEFAULT NULL,
  `category_id` bigint(20) DEFAULT NULL,
  `brand_id` bigint(20) DEFAULT NULL,
  `qty` decimal(12,3) DEFAULT '0.000',
  `amount` decimal(12,2) DEFAULT '0.00',
  `cost_amount` decimal(12,2) DEFAULT '0.00',
  `profit_amount` decimal(12,2) DEFAULT '0.00',
  `member_id` bigint(20) DEFAULT NULL,
  `source` varchar(30) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_store_date` (`store_id`,`flow_date`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='销售流水宽表（分析用）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `rpt_sales_flow` WRITE;
/*!40000 ALTER TABLE `rpt_sales_flow` DISABLE KEYS */;
/*!40000 ALTER TABLE `rpt_sales_flow` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sales_deposit` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `deposit_no` varchar(50) NOT NULL,
  `customer_name` varchar(50) DEFAULT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `items_json` json NOT NULL COMMENT '寄存商品JSON',
  `pickup_code` varchar(20) DEFAULT NULL COMMENT '取货码',
  `status` tinyint(4) DEFAULT '1' COMMENT '1寄存中 2已取货',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `pickup_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_deposit_no` (`deposit_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品寄存';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sales_deposit` WRITE;
/*!40000 ALTER TABLE `sales_deposit` DISABLE KEYS */;
/*!40000 ALTER TABLE `sales_deposit` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sales_hold_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `hold_no` varchar(50) NOT NULL,
  `cashier_id` bigint(20) NOT NULL,
  `items_json` json NOT NULL COMMENT '挂单商品JSON',
  `total_amount` decimal(12,2) NOT NULL,
  `status` tinyint(4) DEFAULT '1' COMMENT '1挂单中 2已恢复 3已取消',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_hold_no` (`hold_no`),
  KEY `idx_store_cashier` (`store_id`,`cashier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='挂单';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sales_hold_order` WRITE;
/*!40000 ALTER TABLE `sales_hold_order` DISABLE KEYS */;
/*!40000 ALTER TABLE `sales_hold_order` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sales_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `order_no` varchar(50) NOT NULL COMMENT '订单号',
  `external_no` varchar(64) DEFAULT NULL COMMENT 'Win exe 本地单号（离线幂等键）',
  `shift_id` bigint(20) DEFAULT NULL COMMENT '所属班次',
  `cashier_id` bigint(20) NOT NULL COMMENT '收银员',
  `member_id` bigint(20) DEFAULT NULL COMMENT '会员ID，散客为NULL',
  `order_type` tinyint(4) DEFAULT '1' COMMENT '1门店零售 2网店订单 3外卖 4批发',
  `source` varchar(50) DEFAULT NULL COMMENT '来源：POS/小程序/美团',
  `total_qty` decimal(14,3) NOT NULL DEFAULT '0.000' COMMENT '销售总数量（支持小数，生鲜称重）',
  `original_amount` decimal(12,2) DEFAULT '0.00' COMMENT '原价金额',
  `discount_amount` decimal(12,2) DEFAULT '0.00' COMMENT '优惠金额',
  `promotion_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '促销优惠金额',
  `promotion_id` bigint(20) DEFAULT NULL COMMENT '整单促销单ID',
  `promotion_code` varchar(32) NOT NULL DEFAULT '' COMMENT '整单促销单号',
  `coupon_instance_id` bigint(20) DEFAULT NULL COMMENT '核销的会员券',
  `coupon_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '券抵扣金额',
  `rounding_amount` decimal(12,2) DEFAULT '0.00' COMMENT '抹零金额',
  `payable_amount` decimal(12,2) NOT NULL COMMENT '应收金额',
  `paid_amount` decimal(12,2) DEFAULT '0.00' COMMENT '实收金额',
  `change_amount` decimal(12,2) DEFAULT '0.00' COMMENT '找零',
  `refunded_amount` decimal(12,2) DEFAULT '0.00' COMMENT '累计已退金额',
  `points_used` int(11) DEFAULT '0' COMMENT '使用积分',
  `points_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '积分抵扣金额',
  `points_rate` decimal(10,4) NOT NULL DEFAULT '0.0100' COMMENT '积分抵扣比例（元/分）',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1待支付 2已支付 3已退款 4已取消 5挂单',
  `payment_method` varchar(30) DEFAULT NULL COMMENT '微信/支付宝/现金/银行卡/储值',
  `paid_at` datetime DEFAULT NULL,
  `refunded_at` datetime DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `sync_status` tinyint(4) DEFAULT '1' COMMENT '1已同步 0离线待同步',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `coupon_code_id` bigint(20) DEFAULT NULL COMMENT '核销的券码ID（打印券）',
  `member_day_tag` varchar(50) NOT NULL DEFAULT '' COMMENT '命中的会员日标记',
  `member_day_points_multiple` decimal(6,2) NOT NULL DEFAULT '1.00' COMMENT '本单积分倍数快照',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_no` (`order_no`),
  UNIQUE KEY `uk_store_external` (`store_id`,`external_no`),
  KEY `idx_store_time` (`store_id`,`created_at`),
  KEY `idx_member` (`member_id`),
  KEY `idx_shift` (`shift_id`),
  KEY `idx_so_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='销售订单主表';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sales_order` WRITE;
/*!40000 ALTER TABLE `sales_order` DISABLE KEYS */;
/*!40000 ALTER TABLE `sales_order` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sales_order_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `order_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `grade_id` bigint(20) DEFAULT NULL COMMENT '等级商品 id',
  `grade_name` varchar(100) DEFAULT NULL COMMENT '等级名称快照',
  `product_name` varchar(200) NOT NULL COMMENT '商品名称快照',
  `barcode` varchar(64) DEFAULT NULL,
  `qty` decimal(12,3) NOT NULL COMMENT '数量（支持称重小数）',
  `unit_price` decimal(12,2) NOT NULL COMMENT '成交单价',
  `discount_rate` decimal(5,2) DEFAULT '100.00' COMMENT '折扣率%',
  `promotion_id` bigint(20) DEFAULT NULL COMMENT '行促销单ID',
  `promotion_code` varchar(32) NOT NULL DEFAULT '' COMMENT '行促销单号',
  `promotion_name` varchar(64) NOT NULL DEFAULT '' COMMENT '行促销方式',
  `promo_saving` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '行促销优惠',
  `subtotal` decimal(12,2) NOT NULL COMMENT '小计',
  `cost_price` decimal(12,2) DEFAULT NULL COMMENT '成本价快照（毛利统计）',
  `is_presale` tinyint(4) DEFAULT '0' COMMENT '预售标记',
  `refund_qty` decimal(12,3) DEFAULT '0.000' COMMENT '已退数量',
  `is_prize` tinyint(1) NOT NULL DEFAULT '0' COMMENT '是否兑奖行',
  `prize_rule` varchar(16) NOT NULL DEFAULT '' COMMENT '兑奖规则快照',
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_id`),
  KEY `idx_product` (`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='销售订单明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sales_order_item` WRITE;
/*!40000 ALTER TABLE `sales_order_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `sales_order_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sales_payment` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `order_id` bigint(20) NOT NULL,
  `pay_no` varchar(64) NOT NULL COMMENT '支付流水号',
  `channel` varchar(30) NOT NULL COMMENT '支付通道 wechat/alipay/cash/card/balance',
  `channel_trade_no` varchar(100) DEFAULT NULL COMMENT '第三方交易号',
  `amount` decimal(12,2) NOT NULL COMMENT '支付金额',
  `refunded_amount` decimal(12,2) DEFAULT '0.00' COMMENT '累计已退金额',
  `status` tinyint(4) DEFAULT '1' COMMENT '1成功 2失败 3已全额退款 4部分退款',
  `paid_at` datetime DEFAULT NULL,
  `fx_currency` varchar(20) DEFAULT NULL COMMENT '外币币种快照',
  `fx_rate` decimal(14,4) DEFAULT NULL COMMENT '汇率快照',
  `fx_amount` decimal(14,2) DEFAULT NULL COMMENT '实付外币金额',
  `wallet` varchar(20) DEFAULT NULL COMMENT '钱包类型：WECHAT 微信 / ALIPAY 支付宝 / UNIONPAY 云闪付',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pay_no` (`pay_no`),
  KEY `idx_order` (`order_id`),
  KEY `idx_channel_trade` (`channel_trade_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='支付流水';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sales_payment` WRITE;
/*!40000 ALTER TABLE `sales_payment` DISABLE KEYS */;
/*!40000 ALTER TABLE `sales_payment` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sales_refund` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `refund_no` varchar(50) NOT NULL COMMENT '退款单号',
  `external_refund_no` varchar(64) DEFAULT NULL COMMENT 'Win端本地退款单号（幂等键）',
  `order_id` bigint(20) NOT NULL,
  `payment_id` bigint(20) DEFAULT NULL COMMENT '关联支付流水ID',
  `refund_type` tinyint(4) DEFAULT '1' COMMENT '1整单退 2部分退(按明细)',
  `amount` decimal(12,2) NOT NULL COMMENT '退款金额',
  `reason` varchar(200) DEFAULT NULL COMMENT '退款原因',
  `channel` varchar(30) DEFAULT NULL COMMENT '退款通道（原路退回）',
  `channel_refund_no` varchar(100) DEFAULT NULL COMMENT '通道退款交易号',
  `points_refund` int(11) DEFAULT '0' COMMENT '退回积分',
  `status` tinyint(4) DEFAULT '1' COMMENT '1申请中 2已通过 3已拒绝 4退款中 5已退款 6退款失败',
  `fail_reason` varchar(300) DEFAULT NULL COMMENT '退款失败原因',
  `audit_by` bigint(20) DEFAULT NULL COMMENT '审核人',
  `audit_time` datetime DEFAULT NULL COMMENT '审核时间',
  `operator_id` bigint(20) DEFAULT NULL COMMENT '申请人/操作员',
  `refunded_at` datetime DEFAULT NULL COMMENT '退款完成时间',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `shift_id` int(11) DEFAULT NULL COMMENT '退款执行时所属班次（后台退款可为空）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_refund_no` (`refund_no`),
  UNIQUE KEY `uk_store_external_refund` (`store_id`,`external_refund_no`),
  KEY `idx_order` (`order_id`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='退款单';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sales_refund` WRITE;
/*!40000 ALTER TABLE `sales_refund` DISABLE KEYS */;
/*!40000 ALTER TABLE `sales_refund` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sales_refund_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `refund_id` bigint(20) NOT NULL,
  `refund_no` varchar(50) NOT NULL,
  `order_item_id` bigint(20) NOT NULL COMMENT '原订单明细ID',
  `product_id` bigint(20) NOT NULL,
  `product_name` varchar(200) DEFAULT NULL,
  `refund_qty` decimal(12,3) NOT NULL COMMENT '退货数量',
  `unit_price` decimal(12,2) DEFAULT NULL COMMENT '退货单价',
  `amount` decimal(12,2) NOT NULL COMMENT '该明细退款金额',
  PRIMARY KEY (`id`),
  KEY `idx_refund` (`refund_id`),
  KEY `idx_order_item` (`order_item_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='退款单明细（部分退按商品逐项退）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sales_refund_item` WRITE;
/*!40000 ALTER TABLE `sales_refund_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `sales_refund_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sales_refund_payment` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `refund_id` bigint(20) NOT NULL,
  `refund_no` varchar(50) NOT NULL,
  `payment_id` bigint(20) NOT NULL COMMENT '对应 sales_payment.id',
  `channel` varchar(30) NOT NULL,
  `channel_trade_no` varchar(64) DEFAULT NULL COMMENT '原支付通道流水号',
  `amount` decimal(12,2) NOT NULL COMMENT '本渠道分摊退款金额',
  `status` tinyint(4) NOT NULL DEFAULT '0' COMMENT '0待退 1已退 2失败 3通道处理中',
  `channel_refund_no` varchar(64) DEFAULT NULL,
  `fail_reason` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_refund_payment` (`refund_id`,`payment_id`),
  KEY `idx_payment` (`payment_id`),
  KEY `idx_refund` (`refund_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='退款渠道分摊';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sales_refund_payment` WRITE;
/*!40000 ALTER TABLE `sales_refund_payment` DISABLE KEYS */;
/*!40000 ALTER TABLE `sales_refund_payment` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `settle_account` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `party_type` tinyint(4) NOT NULL COMMENT '1供应商 2门店 3批发客户',
  `party_id` bigint(20) NOT NULL,
  `balance` decimal(14,2) NOT NULL DEFAULT '0.00' COMMENT '往来余额（与 settle_ledger.balance_after 同口径）',
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_party` (`store_id`,`party_type`,`party_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='往来账余额';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `settle_account` WRITE;
/*!40000 ALTER TABLE `settle_account` DISABLE KEYS */;
/*!40000 ALTER TABLE `settle_account` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `settle_ledger` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `party_type` tinyint(4) NOT NULL,
  `party_id` bigint(20) NOT NULL,
  `change_type` tinyint(4) NOT NULL COMMENT '1增加往来 2结算核销',
  `amount` decimal(12,2) NOT NULL,
  `balance_after` decimal(12,2) NOT NULL,
  `related_no` varchar(50) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `remark` varchar(200) DEFAULT NULL,
  `statement_no` varchar(50) DEFAULT NULL COMMENT '核销时关联的结算单号',
  PRIMARY KEY (`id`),
  KEY `idx_party` (`store_id`,`party_type`,`party_id`),
  KEY `idx_statement_no` (`statement_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='往来账';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `settle_ledger` WRITE;
/*!40000 ALTER TABLE `settle_ledger` DISABLE KEYS */;
/*!40000 ALTER TABLE `settle_ledger` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `settle_prepayment` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `party_type` tinyint(4) NOT NULL COMMENT '1供应商 2门店 3批发客户',
  `party_id` bigint(20) NOT NULL,
  `change_type` tinyint(4) NOT NULL COMMENT '1预收/预付 2扣减 3退回',
  `amount` decimal(12,2) NOT NULL,
  `balance_after` decimal(12,2) NOT NULL,
  `related_no` varchar(50) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_party` (`store_id`,`party_type`,`party_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='预收预付款变动';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `settle_prepayment` WRITE;
/*!40000 ALTER TABLE `settle_prepayment` DISABLE KEYS */;
/*!40000 ALTER TABLE `settle_prepayment` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `settle_statement` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `statement_no` varchar(50) NOT NULL,
  `party_type` tinyint(4) NOT NULL COMMENT '1供应商 2门店 3批发客户',
  `party_id` bigint(20) NOT NULL,
  `period_start` date NOT NULL,
  `period_end` date NOT NULL,
  `total_amount` decimal(12,2) DEFAULT '0.00' COMMENT '应付/应收金额',
  `deduct_amount` decimal(12,2) DEFAULT '0.00' COMMENT '扣款/返利',
  `settle_amount` decimal(12,2) DEFAULT '0.00' COMMENT '实际结算金额',
  `status` tinyint(4) DEFAULT '1' COMMENT '1待结算 2已结算',
  `settled_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_statement_no` (`statement_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='结算单主表（供应商/门店/批发）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `settle_statement` WRITE;
/*!40000 ALTER TABLE `settle_statement` DISABLE KEYS */;
/*!40000 ALTER TABLE `settle_statement` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `settle_statement_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `statement_id` bigint(20) NOT NULL,
  `related_no` varchar(50) NOT NULL COMMENT '关联业务单号',
  `biz_date` date DEFAULT NULL,
  `amount` decimal(12,2) NOT NULL,
  `remark` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_statement` (`statement_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='结算单明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `settle_statement_item` WRITE;
/*!40000 ALTER TABLE `settle_statement_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `settle_statement_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `staff_deduction` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `staff_id` bigint(20) NOT NULL,
  `shift_id` bigint(20) DEFAULT NULL,
  `source` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1瓶盖差异 2其他',
  `product_id` bigint(20) DEFAULT NULL,
  `ref_qty` decimal(12,3) NOT NULL DEFAULT '0.000',
  `unit_price` decimal(12,2) NOT NULL DEFAULT '0.00',
  `amount` decimal(12,2) NOT NULL,
  `reason` varchar(20) NOT NULL DEFAULT '',
  `note` varchar(200) NOT NULL DEFAULT '',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1待扣 2已扣 3已免除',
  `settled_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ded_staff` (`staff_id`,`status`),
  KEY `idx_ded_store` (`store_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='员工扣款台账';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `staff_deduction` WRITE;
/*!40000 ALTER TABLE `staff_deduction` DISABLE KEYS */;
/*!40000 ALTER TABLE `staff_deduction` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `stock_alert` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `alert_type` tinyint(4) NOT NULL COMMENT '1库存下限 2库存上限 3保质期',
  `current_value` varchar(50) DEFAULT NULL COMMENT '当前值',
  `threshold_value` varchar(50) DEFAULT NULL COMMENT '阈值',
  `status` tinyint(4) DEFAULT '1' COMMENT '1未处理 2已处理',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_store_type` (`store_id`,`alert_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='库存/效期预警';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `stock_alert` WRITE;
/*!40000 ALTER TABLE `stock_alert` DISABLE KEYS */;
/*!40000 ALTER TABLE `stock_alert` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `stock_change_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `change_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `batch_no` varchar(50) DEFAULT NULL,
  `qty` decimal(12,3) NOT NULL,
  `cost_price` decimal(12,2) DEFAULT '0.00',
  `amount` decimal(12,2) DEFAULT '0.00',
  `package_name` varchar(50) DEFAULT NULL,
  `qty_pkg` decimal(12,3) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_change` (`change_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='库存变动单明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `stock_change_item` WRITE;
/*!40000 ALTER TABLE `stock_change_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `stock_change_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `stock_change_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `change_no` varchar(50) NOT NULL COMMENT '单据号',
  `type` tinyint(4) NOT NULL COMMENT '1采购入库 2采购退货 3销售出库 4销售退单 5其他入库 6其他出库 7报损 8转仓出 9转仓入 10调价',
  `warehouse_id` bigint(20) NOT NULL,
  `to_warehouse_id` bigint(20) DEFAULT NULL COMMENT '转仓目标仓',
  `related_no` varchar(50) DEFAULT NULL COMMENT '关联业务单号',
  `total_qty` decimal(12,3) DEFAULT '0.000',
  `total_amount` decimal(12,2) DEFAULT '0.00',
  `status` tinyint(4) DEFAULT '2' COMMENT '1待审核 2已完成 3已作废',
  `operator_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_change_no` (`change_no`),
  KEY `idx_store_type_time` (`store_id`,`type`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='库存变动单主表（出入库统一）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `stock_change_order` WRITE;
/*!40000 ALTER TABLE `stock_change_order` DISABLE KEYS */;
/*!40000 ALTER TABLE `stock_change_order` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `stock_check` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `check_no` varchar(50) NOT NULL COMMENT '盘点单号',
  `check_type` tinyint(4) DEFAULT '1' COMMENT '1快速盘点 2全盘 3抽盘',
  `warehouse_id` bigint(20) NOT NULL,
  `check_date` datetime NOT NULL,
  `status` tinyint(4) DEFAULT '1' COMMENT '1盘点中 2已生成差异 3已处理 4已作废',
  `operator_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `check_date_only` date DEFAULT NULL COMMENT '盘点日期',
  `check_scope` tinyint(4) DEFAULT '1' COMMENT '1全店 2类别 3品牌 4供应商 5指定商品',
  `scope_id` bigint(20) DEFAULT NULL COMMENT '范围对象ID',
  `scope_name` varchar(100) DEFAULT NULL COMMENT '范围对象名称',
  `lock_stock` tinyint(4) DEFAULT '0' COMMENT '1盘点期间锁库',
  `biz_mode` tinyint(4) DEFAULT '1' COMMENT '1停业盘点 2营业中盘点',
  `item_count` int(11) DEFAULT '0' COMMENT '明细数',
  `total_book_qty` decimal(14,3) DEFAULT '0.000' COMMENT '账面数量合计',
  `total_actual_qty` decimal(14,3) DEFAULT '0.000' COMMENT '实盘数量合计',
  `diff_qty` decimal(14,3) DEFAULT '0.000' COMMENT '差异数量合计',
  `diff_amount` decimal(14,2) DEFAULT '0.00' COMMENT '盈亏金额',
  `operator_name` varchar(50) DEFAULT NULL COMMENT '制单人',
  `audit_by` varchar(50) DEFAULT NULL COMMENT '审核人',
  `audit_by_id` bigint(20) DEFAULT NULL,
  `audit_at` datetime DEFAULT NULL,
  `updated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_check_no` (`check_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='盘点单主表';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `stock_check` WRITE;
/*!40000 ALTER TABLE `stock_check` DISABLE KEYS */;
/*!40000 ALTER TABLE `stock_check` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `stock_check_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `check_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `book_qty` decimal(12,3) DEFAULT '0.000' COMMENT '账面数量',
  `actual_qty` decimal(12,3) DEFAULT '0.000' COMMENT '实盘数量',
  `diff_qty` decimal(12,3) DEFAULT '0.000' COMMENT '差异数量',
  `product_code` varchar(64) DEFAULT NULL,
  `barcode` varchar(64) DEFAULT NULL,
  `product_name` varchar(200) DEFAULT NULL,
  `spec` varchar(100) DEFAULT NULL,
  `unit_name` varchar(20) DEFAULT NULL,
  `cost_price` decimal(12,2) DEFAULT '0.00',
  `diff_amount` decimal(14,2) DEFAULT '0.00',
  `remark` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_check` (`check_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='盘点单明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `stock_check_item` WRITE;
/*!40000 ALTER TABLE `stock_check_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `stock_check_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `store` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT COMMENT '主键',
  `company_id` bigint(20) NOT NULL COMMENT '所属企业',
  `name` varchar(100) NOT NULL COMMENT '门店名称',
  `code` varchar(50) NOT NULL COMMENT '门店编码',
  `type` tinyint(4) DEFAULT '2' COMMENT '1总部 2直营店 3加盟店 4配送中心',
  `phone` varchar(20) DEFAULT NULL,
  `address` varchar(200) DEFAULT NULL,
  `status` tinyint(4) DEFAULT '1' COMMENT '1营业中 0停业',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` int(11) NOT NULL DEFAULT '0' COMMENT '0=正常；删除时写入自身id（>0 即已删除）',
  `mnemonic` varchar(50) DEFAULT NULL,
  `region` varchar(100) DEFAULT NULL,
  `category` varchar(50) DEFAULT NULL COMMENT '机构类别',
  `property` varchar(50) DEFAULT NULL,
  `parent_id` bigint(20) DEFAULT NULL,
  `supervisor` varchar(50) DEFAULT NULL,
  `distribution_center` varchar(100) DEFAULT NULL,
  `delivery_cycle` varchar(50) DEFAULT NULL,
  `delivery_days` int(11) DEFAULT '0',
  `use_flag` tinyint(4) DEFAULT '1',
  `allow_inout` tinyint(4) DEFAULT '0',
  `allow_retail` tinyint(4) DEFAULT '0',
  `allow_delivery` tinyint(4) DEFAULT '0',
  `negative_stock_mode` varchar(50) DEFAULT '同系统设置',
  `document_prefix` varchar(50) DEFAULT NULL,
  `rounding_mode` varchar(50) DEFAULT '同系统设置',
  `request_time_start` varchar(20) DEFAULT NULL,
  `request_time_end` varchar(20) DEFAULT NULL,
  `request_cycle_days` int(11) NOT NULL DEFAULT '7' COMMENT '要货周期（天）',
  `arrive_delay_days` int(11) NOT NULL DEFAULT '1' COMMENT '到货延迟（天）',
  `safe_days` int(11) NOT NULL DEFAULT '2' COMMENT '安全天数',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_company_code` (`company_id`,`code`,`is_deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='门店档案';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `store` WRITE;
/*!40000 ALTER TABLE `store` DISABLE KEYS */;
INSERT IGNORE INTO `store` (`id`, `company_id`, `name`, `code`, `type`, `phone`, `address`, `status`, `created_at`, `updated_at`, `is_deleted`, `mnemonic`, `region`, `category`, `property`, `parent_id`, `supervisor`, `distribution_center`, `delivery_cycle`, `delivery_days`, `use_flag`, `allow_inout`, `allow_retail`, `allow_delivery`, `negative_stock_mode`, `document_prefix`, `rounding_mode`, `request_time_start`, `request_time_end`, `request_cycle_days`, `arrive_delay_days`, `safe_days`) VALUES (1,1,'','000',1,NULL,NULL,1,'2026-12-14 12:41:27','2026-12-29 16:42:16',0,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,0,1,1,1,1,'同系统设置',NULL,'同系统设置',NULL,NULL,7,1,2);
/*!40000 ALTER TABLE `store` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `store_product_param` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `min_order_qty` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '起订量，0=不限制',
  `order_step` decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '订货步进，0=用商品采购换算系数',
  `suggest_on` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1=参与建议',
  `must_order` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1=常备必订',
  `stock_min` decimal(12,3) DEFAULT NULL COMMENT '可选库存下限',
  `stock_max` decimal(12,3) DEFAULT NULL COMMENT '可选库存上限',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_product` (`store_id`,`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='门店商品要货参数';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `store_product_param` WRITE;
/*!40000 ALTER TABLE `store_product_param` DISABLE KEYS */;
/*!40000 ALTER TABLE `store_product_param` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `store_product_price` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL COMMENT '门店ID',
  `product_id` bigint(20) NOT NULL COMMENT '商品ID',
  `sale_price` decimal(12,2) DEFAULT NULL COMMENT '门店零售价',
  `member_price` decimal(12,2) DEFAULT NULL COMMENT '门店会员价',
  `member_price1` decimal(12,2) DEFAULT NULL COMMENT '门店会员价档1',
  `member_price2` decimal(12,2) DEFAULT NULL COMMENT '门店会员价档2',
  `member_price3` decimal(12,2) DEFAULT NULL COMMENT '门店会员价档3',
  `min_sale_price` decimal(12,2) DEFAULT NULL COMMENT '门店最低售价',
  `cost_price` decimal(12,2) DEFAULT NULL COMMENT '门店进价',
  `source_bill_id` bigint(20) DEFAULT NULL COMMENT '生效来源调价单ID',
  `updated_by` bigint(20) DEFAULT NULL,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_product` (`store_id`,`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='门店商品价格（调价单按门店生效）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `store_product_price` WRITE;
/*!40000 ALTER TABLE `store_product_price` DISABLE KEYS */;
/*!40000 ALTER TABLE `store_product_price` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `supplier` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `name` varchar(100) NOT NULL,
  `code` varchar(50) DEFAULT NULL,
  `supplier_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '供应商类型 1经销 2代销 3联营 4租赁',
  `joint_deduct` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT '联营扣点%',
  `contact` varchar(50) DEFAULT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `address` varchar(200) DEFAULT NULL,
  `bank_account` varchar(100) DEFAULT NULL,
  `settlement_type` tinyint(4) DEFAULT '1' COMMENT '1现结 2月结 3代销',
  `status` tinyint(4) DEFAULT '1',
  `region` varchar(100) DEFAULT NULL,
  `mnemonic` varchar(50) DEFAULT NULL,
  `mobile` varchar(20) DEFAULT NULL COMMENT '手机号码',
  `email` varchar(100) DEFAULT NULL COMMENT '邮件',
  `fax` varchar(30) DEFAULT NULL COMMENT '传真',
  `zipcode` varchar(10) DEFAULT NULL COMMENT '邮编',
  `purchase_cycle` int(11) NOT NULL DEFAULT '0' COMMENT '采购周期(天)',
  `delivery_days` int(11) NOT NULL DEFAULT '0' COMMENT '送货天数',
  `settle_day` int(11) NOT NULL DEFAULT '0' COMMENT '结账日(每月几号)',
  `settle_days` int(11) NOT NULL DEFAULT '0' COMMENT '结算天数',
  `joint_promo_deduct` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT '联营促销扣点%',
  `bank_name` varchar(100) DEFAULT NULL COMMENT '开户行',
  `bank_owner` varchar(50) DEFAULT NULL COMMENT '开户人',
  `cash_bank_name` varchar(100) DEFAULT NULL COMMENT '现金开户行',
  `cash_bank_account` varchar(100) DEFAULT NULL COMMENT '现金银行账号',
  `tax_no` varchar(50) DEFAULT NULL COMMENT '税务登记号',
  `license_no` varchar(50) DEFAULT NULL COMMENT '营业执照号',
  PRIMARY KEY (`id`),
  KEY `idx_supplier_type` (`supplier_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='供应商档案';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `supplier` WRITE;
/*!40000 ALTER TABLE `supplier` DISABLE KEYS */;
/*!40000 ALTER TABLE `supplier` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `supplier_license` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `supplier_id` bigint(20) NOT NULL,
  `lic_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1营业执照 2生产许可 3食品经营许可 4税务登记 5质检报告 6其他',
  `title` varchar(100) DEFAULT NULL COMMENT '自定义名称，如 2026年营业执照',
  `file_path` varchar(255) NOT NULL COMMENT '相对 uploads/ 的路径',
  `mime` varchar(50) DEFAULT 'image/jpeg',
  `file_size` int(11) NOT NULL DEFAULT '0' COMMENT '压缩后字节',
  `raw_size` int(11) NOT NULL DEFAULT '0' COMMENT '压缩前字节',
  `width` int(11) DEFAULT '0',
  `height` int(11) DEFAULT '0',
  `uploaded_by` varchar(50) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_supplier` (`supplier_id`),
  KEY `idx_type` (`lic_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='供应商证照资料（图片，压缩后存服务器）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `supplier_license` WRITE;
/*!40000 ALTER TABLE `supplier_license` DISABLE KEYS */;
/*!40000 ALTER TABLE `supplier_license` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `supplier_log` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `supplier_id` bigint(20) NOT NULL,
  `action` varchar(30) NOT NULL COMMENT '新增/修改/变更经营方式/上传证照/删除证照',
  `detail` varchar(500) DEFAULT NULL,
  `operator` varchar(50) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_supplier` (`supplier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='供应商档案维护记录';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `supplier_log` WRITE;
/*!40000 ALTER TABLE `supplier_log` DISABLE KEYS */;
/*!40000 ALTER TABLE `supplier_log` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sync_offline_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `external_no` varchar(64) NOT NULL COMMENT 'Win端本地单号',
  `payload` json NOT NULL COMMENT '离线订单完整JSON',
  `sync_status` tinyint(4) DEFAULT '0' COMMENT '0待同步 1已同步 2冲突 3失败',
  `fail_reason` varchar(300) DEFAULT NULL,
  `synced_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `retry_count` int(11) NOT NULL DEFAULT '0' COMMENT '重投/重试次数',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_external` (`store_id`,`external_no`),
  KEY `idx_status` (`sync_status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Win exe 离线订单同步队列';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sync_offline_order` WRITE;
/*!40000 ALTER TABLE `sync_offline_order` DISABLE KEYS */;
/*!40000 ALTER TABLE `sync_offline_order` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sync_push_log` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `client_id` varchar(100) DEFAULT NULL COMMENT 'Win客户端标识',
  `sync_type` varchar(50) DEFAULT NULL COMMENT 'products/members/prices/inventory',
  `version` varchar(50) DEFAULT NULL COMMENT '数据版本号',
  `push_status` tinyint(4) DEFAULT '1' COMMENT '1成功 0失败',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_store_type` (`store_id`,`sync_type`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='服务端向Win端下发基础数据记录';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sync_push_log` WRITE;
/*!40000 ALTER TABLE `sync_push_log` DISABLE KEYS */;
/*!40000 ALTER TABLE `sync_push_log` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sys_code_seq` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `kind` varchar(32) NOT NULL COMMENT 'product/category/supplier/customer/member_no/member_card',
  `scope_key` varchar(64) NOT NULL DEFAULT 'global' COMMENT '发号段：global / cat:01 / store:3 等',
  `current` bigint(20) NOT NULL DEFAULT '0' COMMENT '该段已发出的最大序号',
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_kind_scope` (`kind`,`scope_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='编码发号流水';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sys_code_seq` WRITE;
/*!40000 ALTER TABLE `sys_code_seq` DISABLE KEYS */;
/*!40000 ALTER TABLE `sys_code_seq` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sys_config` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=全局配置',
  `config_key` varchar(100) NOT NULL,
  `config_value` varchar(500) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_key` (`store_id`,`config_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='系统参数配置（抹零/小票/离线/支付即会员等）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sys_config` WRITE;
/*!40000 ALTER TABLE `sys_config` DISABLE KEYS */;
INSERT IGNORE INTO `sys_config` (`id`, `store_id`, `config_key`, `config_value`, `remark`) VALUES (1,0,'auto_rounding','true','自动抹零'),(2,0,'rounding_mode','1','抹零方式'),(3,0,'auto_print_receipt','true','支付后自动打印小票'),(4,0,'pay_as_member','false','支付即会员'),(5,0,'offline_pos_enabled','true','离线收银'),(6,0,'currency','CNY','币种'),(7,0,'payment_channels','wechat,alipay,cash,card,balance','启用的支付通道'),(8,0,'order_no_prefix','XS','销售单号前缀'),(10,0,'productNameDuplicate','true','商品名称允许重复'),(11,0,'productSkuDuplicate','false','商品编码允许重复'),(12,0,'productBarcodeDuplicate','true','条码允许重复（2.22 起唯一性由商品编码保证）'),(13,0,'productBarcodeRequired','false','条码必须录入'),(14,0,'productCategoryRequired','false','商品类别必填'),(15,0,'productLeafCategoryRequired','false','必须选择末级类别'),(16,0,'productBrandRequired','false','品牌必填'),(17,0,'productUnitRequired','false','单位必填'),(18,0,'productCategoryMaxLevel','3','商品类别最大级数'),(19,0,'productCategoryNameDuplicate','false','同级类别名称允许重复'),(20,0,'productPriceGeCost','false','零售价不得低于进价'),(21,0,'productDefaultStatus','1','新增商品默认状态'),(43,0,'fresh_barcode_seq','01710','生鲜商品5位条码自增序号'),(44,0,'productAllowNegativeStock','true','允许负库存销售'),(45,0,'points_deduct_rate','0.01','积分抵扣比例：1 积分抵扣多少元'),(46,0,'points_earn_rate','1','消费积分比例：每 1 元得多少积分'),(48,0,'scale_barcode_prefix','22','电子秤店内码前缀（2位，常见20~29）'),(49,0,'scale_barcode_plu_len','5','电子秤店内码里商品码位数'),(50,0,'scale_barcode_mode','weight','电子秤数值段含义：weight=克重 / amount=金额(分)'),(54,0,'productScaleBarcodeRule','13_weight','称重条码规则'),(55,0,'productScaleBarcodePrefix','22','店内码前缀'),(56,0,'productScaleWeightUnit','kg','秤上重量单位'),(57,0,'productScaleBarcodeCheck','false','校验条码校验位'),(111,0,'productFreshBarcodeAuto','true','生鲜商品自动生成 5 位码'),(120,0,'productStatusConfirmMode','manual','商品状态待确认数据处理方式 manual/auto'),(121,0,'member_required_fields','name,phone,memberCategoryId','会员必填字段'),(122,0,'member_card_no_auto','true','卡号留空自动生成'),(123,0,'member_default_category_id','0','新增会员默认会员类别（0 表示不预选）'),(124,0,'timescard.revenue_mode','sale','次卡收入口径：sale=售卡当期确认，verify=核销确认'),(125,0,'timescard.refund_fee_rate','0','次卡退款手续费比例(%)'),(126,0,'timescard.expire_void_days','0','过期N天后自动作废，0=不作废'),(127,0,'timescard.alert_days','7','到期前N天提醒'),(128,0,'timescard.points_enabled','0','次卡核销是否计积分'),(129,0,'timescard.upgrade_enabled','0','次卡核销是否参与会员升级'),(130,0,'timescard.need_staff','0','核销是否必选技师'),(131,0,'timescard.verify_staff_required','0','核销技师必选开关（同 need_staff，前端读取）'),(142,0,'code.category.auto','1','类别编码自动生成'),(143,0,'code.category.concat','1','子类编码拼接父类编码'),(144,0,'code.category.seg_len','2,2,2','每级位数，逗号分隔'),(145,0,'code.product.auto','1','商品编码自动生成'),(146,0,'code.product.prefix_type','category','前缀来源：none/fixed/category/supplier'),(147,0,'code.product.prefix','','固定前缀值'),(148,0,'code.product.prefix_len','2','取类别/供应商编码前N位'),(149,0,'code.product.seq_len','4','流水位数'),(150,0,'code.product.start','1','起始序号'),(151,0,'code.supplier.auto','1','供应商编码自动生成'),(152,0,'code.supplier.prefix','GYS','供应商编码固定前缀'),(153,0,'code.supplier.seq_len','4','供应商编码流水位数'),(154,0,'code.customer.auto','1','批发客户编码自动生成'),(155,0,'code.customer.prefix_type','fixed','前缀来源：fixed/area'),(156,0,'code.customer.prefix','KH','批发客户编码固定前缀'),(157,0,'code.customer.prefix_len','2','取区域编码前N位'),(158,0,'code.customer.seq_len','4','批发客户编码流水位数'),(159,0,'code.member.auto','1','会员号自动生成'),(160,0,'code.member.mode','seq','生成方式：seq/random'),(161,0,'code.member.prefix','','会员号前缀（纯数字）'),(162,0,'code.member.store_code','0','会员号是否带门店码'),(163,0,'code.member.seq_len','6','会员号数字位数'),(164,0,'code.membercard.mode','random','卡号生成方式：seq/random'),(165,0,'code.membercard.seq_len','12','卡号位数'),(276,0,'init.locked','1','编码规则是否已锁定'),(277,0,'init.locked_at','2026-12-17 11:34:25','锁定时间'),(278,0,'init.locked_by','系统管理员','锁定人'),(279,0,'init.snapshot','{\"initLocked\":false,\"initLockedAt\":\"\",\"initLockedBy\":\"\",\"category\":{\"auto\":true,\"concat\":true,\"segLen\":[2,2,2]},\"product\":{\"auto\":true,\"prefixType\":\"category\",\"prefix\":\"\",\"prefixLen\":2,\"seqLen\":4,\"start\":1},\"supplier\":{\"auto\":true,\"prefix\":\"GYS\",\"seqLen\":4},\"customer\":{\"auto\":true,\"prefixType\":\"fixed\",\"prefix\":\"KH\",\"prefixLen\":2,\"seqLen\":4},\"member\":{\"auto\":true,\"mode\":\"seq\",\"prefix\":\"\",\"storeCode\":false,\"seqLen\":6},\"memberCard\":{\"mode\":\"random\",\"seqLen\":12},\"categoryMaxLevel\":3}','锁定时的规则快照'),(402,0,'instore_barcode_seq','16','无码商品店内码自增序号（20 开头 13 位）'),(422,0,'pos_ticket_default','b:9001',NULL),(423,0,'pos_qr_mode','review',NULL),(424,0,'pos_qr_review_url','/review.html',NULL),(425,0,'pos_review_secret','81dda8c9d08c68e3f98cfe5bc3ae61da',NULL),(428,0,'pos_store_hours','8:00-23:00',NULL),(429,0,'pos_service_hotline','400-010-7777',NULL),(432,0,'rounding_free_yuan','0','零头阈值-元'),(433,0,'rounding_free_jiao','5','零头阈值-角'),(434,0,'rounding_free_fen','0','零头阈值-分'),(513,0,'rounding_apply_methods','cash','参与抹零的付款方式'),(514,0,'corsOrigins','','允许的来源');
/*!40000 ALTER TABLE `sys_config` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sys_custom_field` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `entity` varchar(20) NOT NULL COMMENT '主体 product/member',
  `code` varchar(40) NOT NULL COMMENT '字段编码（ext_json 的 key）',
  `name` varchar(60) NOT NULL COMMENT '显示名称',
  `field_type` varchar(12) NOT NULL DEFAULT 'text' COMMENT 'text/number/date/select/switch',
  `options` varchar(500) NOT NULL DEFAULT '' COMMENT '下拉选项，逗号分隔',
  `required` tinyint(4) NOT NULL DEFAULT '0',
  `enabled` tinyint(4) NOT NULL DEFAULT '1',
  `show_in_list` tinyint(4) NOT NULL DEFAULT '0' COMMENT '列表展示',
  `show_in_print` tinyint(4) NOT NULL DEFAULT '0' COMMENT '打印带出',
  `sort_no` int(11) NOT NULL DEFAULT '0',
  `default_value` varchar(200) NOT NULL DEFAULT '',
  `remark` varchar(200) NOT NULL DEFAULT '',
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_entity_code` (`entity`,`code`),
  KEY `idx_entity_sort` (`entity`,`sort_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='自定义字段定义';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sys_custom_field` WRITE;
/*!40000 ALTER TABLE `sys_custom_field` DISABLE KEYS */;
/*!40000 ALTER TABLE `sys_custom_field` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sys_operation_log` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) DEFAULT NULL,
  `user_id` bigint(20) DEFAULT NULL,
  `module` varchar(50) DEFAULT NULL,
  `operation` varchar(200) DEFAULT NULL,
  `method` varchar(200) DEFAULT NULL,
  `url` varchar(300) DEFAULT NULL,
  `ip` varchar(50) DEFAULT NULL,
  `params` text,
  `result` text,
  `success` tinyint(4) DEFAULT '1',
  `cost_ms` int(11) DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_store_time` (`store_id`,`created_at`),
  KEY `idx_user_time` (`user_id`,`created_at`),
  KEY `idx_module_time` (`module`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='操作日志';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sys_operation_log` WRITE;
/*!40000 ALTER TABLE `sys_operation_log` DISABLE KEYS */;
/*!40000 ALTER TABLE `sys_operation_log` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sys_permission` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `parent_id` bigint(20) DEFAULT '0',
  `name` varchar(100) NOT NULL COMMENT '权限/菜单名称（对齐功能清单）',
  `code` varchar(100) DEFAULT NULL COMMENT '权限标识 如 product:list',
  `type` tinyint(4) DEFAULT '1' COMMENT '1目录 2菜单 3按钮',
  `path` varchar(200) DEFAULT NULL COMMENT '前端路由/API路径',
  `icon` varchar(100) DEFAULT NULL,
  `sort` int(11) DEFAULT '0',
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='权限/菜单';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sys_permission` WRITE;
/*!40000 ALTER TABLE `sys_permission` DISABLE KEYS */;
INSERT IGNORE INTO `sys_permission` (`id`, `parent_id`, `name`, `code`, `type`, `path`, `icon`, `sort`, `status`) VALUES (10,0,'前台收银',NULL,1,NULL,NULL,1,1),(20,0,'商品档案',NULL,1,NULL,NULL,2,1),(30,0,'档案管理',NULL,1,NULL,NULL,3,1),(40,0,'零售管理',NULL,1,NULL,NULL,4,1),(50,0,'采购管理',NULL,1,NULL,NULL,5,1),(60,0,'库存管理',NULL,1,NULL,NULL,6,1),(70,0,'连锁配送',NULL,1,NULL,NULL,7,1),(80,0,'会员管理',NULL,1,NULL,NULL,8,1),(90,0,'结算管理',NULL,1,NULL,NULL,9,1),(100,0,'决策分析',NULL,1,NULL,NULL,10,1),(101,10,'收银界面','pos:cashier',2,'pos',NULL,1,1),(102,10,'交易查询','order:list',2,'orders',NULL,2,1),(103,10,'交班管理','shift:list',2,NULL,NULL,3,1),(110,0,'系统管理',NULL,1,NULL,NULL,11,1),(120,0,'批发管理',NULL,1,NULL,NULL,12,1),(200,0,'商品与会员',NULL,1,NULL,NULL,2,1),(201,20,'商品档案','product:list',2,'products',NULL,1,1),(202,20,'商品类别','product:category',2,'categories',NULL,2,1),(203,20,'商品品牌','product:brand',2,'brands',NULL,3,1),(204,20,'商品单位','product:unit',2,'units',NULL,4,1),(205,20,'商品设置','product:setting',2,'productSettings',NULL,5,1),(206,20,'商品维护（新增/修改/删除）','product:edit',3,NULL,NULL,6,1),(300,0,'供应链',NULL,1,NULL,NULL,3,1),(301,30,'门店档案','store:list',2,'stores',NULL,1,1),(302,30,'仓库信息','warehouse:list',2,'warehouses',NULL,2,1),(303,30,'付款方式','payment:method',2,'paymentMethods',NULL,3,1),(304,30,'POS 管理','pos:manage',2,'posManagement',NULL,4,1),(400,0,'分析与设置',NULL,1,NULL,NULL,4,1),(401,40,'退单/退款管理','refund:list',2,'refunds',NULL,1,1),(402,40,'促销方案','promotion:list',2,NULL,NULL,2,1),(403,40,'销售汇总','report:sales',2,NULL,NULL,3,1),(501,50,'供应商档案','supplier:list',2,'suppliers',NULL,1,1),(502,50,'采购订单','purchase:order',2,'purchaseOrders',NULL,2,1),(503,50,'采购入库单','purchase:receive',2,'purchaseReceive',NULL,3,1),(504,50,'采购退货单','purchase:return',2,'purchaseReturns',NULL,4,1),(601,60,'库存台账','inventory:list',2,'inventory',NULL,1,1),(602,60,'库存流水','inventory:flow',2,'stockFlows',NULL,2,1),(603,60,'库存预警','inventory:alert',2,'stockAlerts',NULL,3,1),(604,60,'库存盘点单','inventory:check',2,'stockChecks',NULL,4,1),(605,60,'其他出入库单','inventory:other',2,'otherIn',NULL,5,1),(701,70,'门店要货申请单','distribution:request',2,'distributionRequests',NULL,1,1),(702,70,'配送单','distribution:deliver',2,'distributions',NULL,2,1),(703,70,'调拨单','distribution:transfer',2,'transfers',NULL,3,1),(704,70,'配送差异','distribution:diff',2,'distributionDiffs',NULL,4,1),(801,80,'会员资料','member:list',2,'members',NULL,1,1),(802,80,'卡充值','member:recharge',2,'memberRecharge',NULL,6,1),(803,80,'积分管理','member:points',3,NULL,NULL,3,1),(804,80,'礼品卡','member:gift',2,'giftCards',NULL,9,1),(805,80,'会员类别','member:category',2,'memberCategories',NULL,5,1),(806,80,'优惠券','member:coupon',2,'coupons',NULL,6,1),(807,80,'会员设置','member:setting',2,'memberSettings',NULL,7,1),(808,40,'调价单','retail:price',2,'priceChange',NULL,4,1),(901,90,'供应商结算单','settlement:supplier',2,'supplierStatements',NULL,1,1),(902,90,'门店结算单','settlement:store',2,'storeStatements',NULL,2,1),(903,90,'往来账查询','settlement:ledger',2,'settleLedger',NULL,3,1),(1001,100,'进销存日报','report:daily',2,'inventorySummary',NULL,1,1),(1002,100,'进销存月报','report:monthly',2,NULL,NULL,2,1),(1003,100,'销售分析','report:analysis',2,NULL,NULL,3,1),(1004,100,'会员分析','report:member',2,NULL,NULL,4,1),(1101,110,'用户管理','system:user',2,'users',NULL,1,1),(1102,110,'角色权限','system:role',2,'users',NULL,2,1),(1103,110,'操作日志','system:log',2,'users',NULL,3,1),(1104,110,'基础设置','system:config',2,NULL,NULL,4,1),(1105,110,'移动支付设置','system:payment',2,NULL,NULL,5,1),(1106,110,'初始化设置','system:init',2,'initSetting',NULL,6,1),(1107,110,'保存编码规则','system:init:save',3,NULL,NULL,6,1),(1108,110,'解锁编码规则','system:init:unlock',3,NULL,NULL,7,1),(1201,120,'客户资料','wholesale:customer',2,NULL,NULL,1,1),(1202,120,'批发订单','wholesale:order',2,NULL,NULL,2,1),(1203,120,'发货出库','wholesale:ship',2,NULL,NULL,3,1),(1204,120,'批发退货','wholesale:return',2,NULL,NULL,4,1),(10101,101,'开单收款','pos:sell',3,NULL,NULL,1,1),(10102,101,'修改数量','pos:qty',3,NULL,NULL,2,1),(10103,101,'删除商品行','pos:item:delete',3,NULL,NULL,3,1),(10104,101,'清空购物车','pos:cart:clear',3,NULL,NULL,4,1),(10105,101,'改价','pos:price',3,NULL,NULL,5,1),(10106,101,'整单/单品打折','pos:discount',3,NULL,NULL,6,1),(10107,101,'抹零','pos:rounding',3,NULL,NULL,7,1),(10108,101,'挂单/取单','pos:hold',3,NULL,NULL,8,1),(10109,101,'整单作废','pos:void',3,NULL,NULL,9,1),(10110,101,'退款','pos:refund',3,NULL,NULL,10,1),(10111,101,'积分抵扣','pos:points',3,NULL,NULL,11,1),(10112,101,'低于成本价销售','pos:price:below-cost',3,NULL,NULL,12,1),(10113,101,'查看成本毛利','pos:cost:view',3,NULL,NULL,13,1),(10114,101,'审核退款','pos:refund:audit',3,NULL,NULL,14,1),(10115,101,'单品折扣','pos:discount:item',3,NULL,NULL,115,1),(10116,101,'整单折扣','pos:discount:order',3,NULL,NULL,116,1),(10117,101,'赠品/手工赠送','pos:gift',3,NULL,NULL,117,1),(10118,101,'会员识别查询','pos:member:query',3,NULL,NULL,118,1),(10119,101,'会员充值发卡','pos:member:recharge',3,NULL,NULL,119,1),(10120,101,'积分抵现','pos:points:redeem',3,NULL,NULL,120,1),(10121,101,'优惠券核销','pos:coupon',3,NULL,NULL,121,1),(10122,101,'单据查询/查单','pos:order:lookup',3,NULL,NULL,122,1),(10123,101,'已收款撤销/撤单','pos:order:revoke',3,NULL,NULL,123,1),(10124,101,'交班/日结对账','pos:shift',3,NULL,NULL,124,1),(10125,101,'营业报表查看','pos:report',3,NULL,NULL,125,1),(10126,101,'收银台快速建档','pos:goods:create',3,NULL,NULL,126,1),(10127,101,'商品/档案同步','pos:sync',3,NULL,NULL,127,1),(10128,101,'收银设置','pos:settings',3,NULL,NULL,128,1),(10129,101,'库存查询','pos:stock:view',3,NULL,NULL,129,1),(10301,402,'促销单新增','promotion:add',3,NULL,NULL,1,1),(10302,402,'促销单修改','promotion:edit',3,NULL,NULL,2,1),(10303,402,'促销单审核','promotion:audit',3,NULL,NULL,3,1),(10304,402,'促销单删除','promotion:del',3,NULL,NULL,4,1),(10305,50,'入库单反审核','purchase:receive:unaudit',3,NULL,NULL,5,1),(10306,50,'退货单反审核','purchase:return:unaudit',3,NULL,NULL,6,1),(10310,60,'盘点反审核','stock:check:unaudit',3,NULL,NULL,10,1),(10311,60,'快速盘点','stock:quick',2,'/?page=stockQuickCheck',NULL,11,1),(10312,800,'储值冲正','member:balance:reverse',2,'','',90,1),(10313,50,'入库单作废','purchase:receive:void',3,NULL,NULL,7,1),(10314,50,'退货单作废','purchase:return:void',3,NULL,NULL,8,1),(10320,80,'次卡模板','member:timescard:template',2,'timesCardTemplates',NULL,7,1),(10321,80,'会员次卡','member:timescard:view',2,'timesCards',NULL,8,1),(10322,80,'维护次卡模板','member:timescard:manage',3,NULL,NULL,7,1),(10323,80,'售卡发卡','member:timescard:sale',3,NULL,NULL,8,1),(10324,80,'次卡核销','member:timescard:verify',3,NULL,NULL,9,1),(10325,80,'撤销核销','member:timescard:reverse',3,NULL,NULL,10,1),(10326,80,'次卡退款','member:timescard:refund',3,NULL,NULL,11,1),(10327,80,'次卡延期','member:timescard:delay',3,NULL,NULL,12,1),(10328,80,'冻结解冻','member:timescard:freeze',3,NULL,NULL,13,1),(10329,80,'调整次数','member:timescard:adjust',3,NULL,NULL,14,1),(10330,80,'次卡转让','member:timescard:transfer',3,NULL,NULL,15,1),(10331,20,'生产加工','process:list',2,'/processOrders',NULL,30,1),(10332,10331,'加工单：新增/修改/作废','process:edit',3,NULL,NULL,1,1),(10333,10331,'加工单：审核','process:audit',3,NULL,NULL,2,1),(10334,10331,'BOM配方维护','process:bom',3,NULL,NULL,3,1),(10335,20,'商品转供应商单','product:transfer',2,'productTransfers',NULL,31,1),(10336,10335,'转供应商单：新增/修改/删除','product:transfer:edit',3,NULL,NULL,1,1),(10337,10335,'转供应商单：审核生效','product:transfer:audit',3,NULL,NULL,2,1),(10341,20,'小票模板','receipt:template',2,'/receipt-templates',NULL,60,1),(10342,10341,'编辑小票模板','receipt:template:edit',3,NULL,NULL,1,1),(10343,20,'顾客评价','receipt:review',2,'/receipt-reviews',NULL,61,1),(10344,10343,'回复/隐藏评价','receipt:review:edit',3,NULL,NULL,1,1),(10345,40,'兑奖台账','prize:record',2,'/prize-records',NULL,70,1),(10346,90,'员工扣款','prize:deduction',2,'/staff-deductions',NULL,90,1),(10347,10346,'扣款结案（已扣/已免除）','prize:deduction:edit',3,NULL,NULL,1,1),(11051,1105,'太米台账核对','taimi:audit',2,NULL,NULL,6,1),(11058,80,'维护充值方案','member:recharge:rule',3,NULL,NULL,61,1),(11059,80,'发卡/售卡','member:gift:issue',3,NULL,NULL,62,1),(11060,80,'礼品卡作废','member:gift:void',3,NULL,NULL,63,1),(11061,0,'财务中心',NULL,1,NULL,NULL,95,1),(11062,11061,'账务中心','finance:ledger',2,'financeCenter',NULL,1,1),(11063,11062,'台账回填','finance:ledger:post',3,NULL,NULL,1,1),(11064,11062,'流水冲红','finance:ledger:reverse',3,NULL,NULL,2,1),(11065,11062,'月结/反月结','finance:period:close',3,NULL,NULL,3,1);
/*!40000 ALTER TABLE `sys_permission` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sys_role` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `name` varchar(50) NOT NULL COMMENT '角色名称',
  `code` varchar(50) NOT NULL COMMENT '角色编码',
  `scope` tinyint(4) DEFAULT '2' COMMENT '1后台角色 2前台角色 3老板角色',
  `store_id` bigint(20) DEFAULT NULL,
  `is_super` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1=超级管理员，拥有全部权限',
  `max_discount_rate` decimal(5,2) NOT NULL DEFAULT '100.00' COMMENT '允许的最低折扣率(%)，100=只允许原价，0=不限',
  `max_price_change_rate` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT '允许的改价幅度(%)，0=不允许改价，100=不限',
  `allow_below_cost` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1=允许低于成本价销售',
  `remark` varchar(200) DEFAULT NULL,
  `status` tinyint(4) DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) DEFAULT '0',
  `builtin` tinyint(4) NOT NULL DEFAULT '0' COMMENT '1=系统内置角色，不可删除',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='角色';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sys_role` WRITE;
/*!40000 ALTER TABLE `sys_role` DISABLE KEYS */;
INSERT IGNORE INTO `sys_role` (`id`, `name`, `code`, `scope`, `store_id`, `is_super`, `max_discount_rate`, `max_price_change_rate`, `allow_below_cost`, `remark`, `status`, `created_at`, `updated_at`, `is_deleted`, `builtin`) VALUES (1,'超级管理员','ADMIN',3,NULL,1,0.00,100.00,1,'系统内置 · 拥有全部权限',1,'2026-12-14 12:41:27','2026-12-15 09:24:36',0,1),(2,'老板','BOSS',3,1,0,100.00,0.00,0,'老板角色，可查看报表',1,'2026-12-14 12:41:27','2026-12-14 12:41:27',0,0),(3,'店长','STORE_MANAGER',1,NULL,0,70.00,30.00,1,'门店全业务管理，可管理本店用户与授权',1,'2026-12-14 12:41:27','2026-12-15 09:24:36',0,1),(4,'收银员','CASHIER',2,NULL,0,100.00,0.00,0,'前台收银，默认不允许改价、打折、删除商品行',1,'2026-12-14 12:41:27','2026-12-15 09:24:36',0,1),(5,'库管','STOCK_KEEPER',1,1,0,100.00,0.00,0,'库存盘点采购',1,'2026-12-14 12:41:27','2026-12-14 12:41:27',0,0);
/*!40000 ALTER TABLE `sys_role` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sys_role_permission` (
  `role_id` bigint(20) NOT NULL,
  `permission_id` bigint(20) NOT NULL,
  PRIMARY KEY (`role_id`,`permission_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='角色权限关联';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sys_role_permission` WRITE;
/*!40000 ALTER TABLE `sys_role_permission` DISABLE KEYS */;
INSERT IGNORE INTO `sys_role_permission` (`role_id`, `permission_id`) VALUES (1,10),(1,20),(1,30),(1,40),(1,50),(1,60),(1,70),(1,80),(1,90),(1,100),(1,101),(1,102),(1,103),(1,110),(1,120),(1,200),(1,201),(1,202),(1,203),(1,204),(1,205),(1,206),(1,300),(1,301),(1,302),(1,303),(1,304),(1,400),(1,401),(1,402),(1,403),(1,501),(1,502),(1,503),(1,504),(1,601),(1,602),(1,603),(1,604),(1,605),(1,701),(1,702),(1,703),(1,704),(1,801),(1,802),(1,803),(1,804),(1,805),(1,806),(1,807),(1,808),(1,901),(1,902),(1,903),(1,1001),(1,1002),(1,1003),(1,1004),(1,1101),(1,1102),(1,1103),(1,1104),(1,1105),(1,1106),(1,1107),(1,1108),(1,1201),(1,1202),(1,1203),(1,1204),(1,10101),(1,10102),(1,10103),(1,10104),(1,10105),(1,10106),(1,10107),(1,10108),(1,10109),(1,10110),(1,10111),(1,10112),(1,10113),(1,10114),(1,10115),(1,10116),(1,10117),(1,10118),(1,10119),(1,10120),(1,10121),(1,10122),(1,10123),(1,10124),(1,10125),(1,10126),(1,10127),(1,10128),(1,10129),(1,10301),(1,10302),(1,10303),(1,10304),(1,10310),(1,10311),(1,10312),(1,10313),(1,10314),(1,10320),(1,10321),(1,10322),(1,10323),(1,10324),(1,10325),(1,10326),(1,10327),(1,10328),(1,10329),(1,10330),(1,10345),(1,10346),(1,10347),(1,11051),(2,100),(2,102),(2,200),(2,202),(2,400),(2,401),(3,10),(3,20),(3,30),(3,40),(3,50),(3,60),(3,70),(3,80),(3,90),(3,100),(3,101),(3,102),(3,103),(3,110),(3,120),(3,200),(3,201),(3,202),(3,203),(3,204),(3,205),(3,206),(3,300),(3,301),(3,302),(3,303),(3,304),(3,400),(3,401),(3,402),(3,403),(3,501),(3,502),(3,503),(3,504),(3,601),(3,602),(3,603),(3,604),(3,605),(3,701),(3,702),(3,703),(3,704),(3,801),(3,802),(3,803),(3,804),(3,805),(3,806),(3,807),(3,808),(3,901),(3,902),(3,903),(3,1001),(3,1002),(3,1003),(3,1004),(3,1101),(3,1102),(3,1103),(3,1104),(3,1106),(3,1201),(3,1202),(3,1203),(3,1204),(3,10101),(3,10102),(3,10103),(3,10104),(3,10105),(3,10106),(3,10107),(3,10108),(3,10109),(3,10110),(3,10111),(3,10112),(3,10113),(3,10114),(3,10115),(3,10116),(3,10117),(3,10118),(3,10119),(3,10120),(3,10121),(3,10122),(3,10123),(3,10124),(3,10125),(3,10126),(3,10127),(3,10128),(3,10129),(3,10301),(3,10302),(3,10303),(3,10305),(3,10306),(3,10310),(3,10311),(3,10312),(3,10313),(3,10314),(3,10320),(3,10321),(3,10322),(3,10323),(3,10324),(3,10325),(3,10326),(3,10327),(3,10328),(3,10329),(3,10330),(3,10345),(3,10346),(3,10347),(3,11051),(4,10),(4,100),(4,101),(4,102),(4,103),(4,200),(4,201),(4,202),(4,301),(4,402),(4,10101),(4,10102),(4,10103),(4,10104),(4,10108),(4,10109),(4,10118),(4,10121),(4,10122),(4,10124),(4,10126),(4,10129),(4,10321),(4,10323),(4,10324),(5,100),(5,102),(5,200),(5,201),(5,300),(5,301),(5,302),(5,303);
/*!40000 ALTER TABLE `sys_role_permission` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sys_upgrade_log` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `from_version` varchar(32) DEFAULT NULL,
  `to_version` varchar(32) DEFAULT NULL,
  `build` varchar(32) DEFAULT NULL,
  `mode` varchar(16) NOT NULL DEFAULT 'apply',
  `status` varchar(16) NOT NULL DEFAULT 'running',
  `step` varchar(64) DEFAULT NULL,
  `message` varchar(500) DEFAULT NULL,
  `detail` mediumtext,
  `backup_dir` varchar(255) DEFAULT NULL,
  `package_url` varchar(500) DEFAULT NULL,
  `package_sha256` char(64) DEFAULT NULL,
  `operator_id` bigint(20) DEFAULT NULL,
  `operator_name` varchar(64) DEFAULT NULL,
  `started_at` datetime DEFAULT NULL,
  `finished_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `logged` tinyint(4) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sys_upgrade_log` WRITE;
/*!40000 ALTER TABLE `sys_upgrade_log` DISABLE KEYS */;
/*!40000 ALTER TABLE `sys_upgrade_log` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sys_upgrade_sql` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `version` varchar(32) NOT NULL,
  `file_name` varchar(190) NOT NULL,
  `sha256` char(64) DEFAULT NULL,
  `executed_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_ver_file` (`version`,`file_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sys_upgrade_sql` WRITE;
/*!40000 ALTER TABLE `sys_upgrade_sql` DISABLE KEYS */;
/*!40000 ALTER TABLE `sys_upgrade_sql` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sys_user` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `username` varchar(50) NOT NULL COMMENT '登录账号',
  `password` varchar(100) NOT NULL COMMENT 'BCrypt 密码',
  `real_name` varchar(50) NOT NULL COMMENT '姓名',
  `phone` varchar(20) DEFAULT NULL,
  `store_id` bigint(20) DEFAULT NULL COMMENT '所属门店，NULL=总部用户',
  `user_type` tinyint(4) DEFAULT '2' COMMENT '1老板 2店员/收银员 3管理员',
  `status` tinyint(4) DEFAULT '1' COMMENT '1启用 0禁用',
  `token_version` int(11) NOT NULL DEFAULT '0' COMMENT '令牌版本，改密/改角色时+1，旧令牌立即失效',
  `last_login_at` datetime DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `created_by` bigint(20) DEFAULT NULL,
  `updated_by` bigint(20) DEFAULT NULL,
  `is_deleted` tinyint(4) DEFAULT '0',
  `user_code` varchar(20) DEFAULT NULL COMMENT '用户编码',
  `department` varchar(50) DEFAULT NULL COMMENT '所属部门',
  `duty` varchar(50) DEFAULT NULL COMMENT '职务',
  `contact_phone` varchar(20) DEFAULT NULL COMMENT '联系电话',
  `address` varchar(120) DEFAULT NULL COMMENT '地址',
  `person_types` varchar(100) DEFAULT NULL COMMENT '人员类型，逗号分隔：operator,salesman,cashier,supervisor,picker,delivery,buyer',
  `hide_prices` varchar(50) DEFAULT NULL COMMENT '屏蔽价格：cost,wholesale,delivery',
  `col_public` tinyint(4) NOT NULL DEFAULT '0' COMMENT '列设置权限：1允许公共列设置',
  `data_scope` tinyint(4) NOT NULL DEFAULT '2' COMMENT '数据权限机构范围：1全部机构 2本机构及下级 3指定机构',
  `scope_store_ids` mediumtext COMMENT '机构数据范围指定机构id csv（data_scope=3 生效）',
  `salesman_scope` tinyint(4) NOT NULL DEFAULT '1' COMMENT '数据权限业务员范围：1全部业务员 2指定业务员',
  `scope_salesman_ids` mediumtext COMMENT '指定业务员id csv（salesman_scope=2 生效）',
  `scope_supplier_ids` mediumtext COMMENT '指定供应商id csv（空=不限）',
  `scope_category_ids` mediumtext COMMENT '指定商品类别id csv（空=不限）',
  `purchase_price_up_limit` int(11) NOT NULL DEFAULT '0' COMMENT '标品采购单据进价调高上限%，0-999，0=不允许调高',
  `fresh_price_up_limit` int(11) NOT NULL DEFAULT '0' COMMENT '生鲜采购单据进价调高上限%，0-999，0=不允许调高',
  `wholesale_price_down_limit` int(11) NOT NULL DEFAULT '0' COMMENT '批发单据单价调低上限%，0-99，0=不允许调低',
  `cashier_perms` text COMMENT '收银员权限勾选（csv，NULL=沿用角色权限）',
  `delivery_store_ids` text COMMENT '配送门店受理范围（csv 门店id，NULL=全部门店）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_username` (`username`),
  UNIQUE KEY `uk_user_code` (`user_code`),
  KEY `idx_store` (`store_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户/员工';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sys_user` WRITE;
/*!40000 ALTER TABLE `sys_user` DISABLE KEYS */;
INSERT IGNORE INTO `sys_user` (`id`, `username`, `password`, `real_name`, `phone`, `store_id`, `user_type`, `status`, `token_version`, `last_login_at`, `created_at`, `updated_at`, `created_by`, `updated_by`, `is_deleted`, `user_code`, `department`, `duty`, `contact_phone`, `address`, `person_types`, `hide_prices`, `col_public`, `data_scope`, `scope_store_ids`, `salesman_scope`, `scope_salesman_ids`, `scope_supplier_ids`, `scope_category_ids`, `purchase_price_up_limit`, `fresh_price_up_limit`, `wholesale_price_down_limit`, `cashier_perms`, `delivery_store_ids`) VALUES (1,'admin','$2a$10$IgHWTlKFkcwJVoY.HdOXV.Ub3hbY0GKswWz5ugPugssS/ubghiuCm','管理员',NULL,NULL,3,1,1,'2026-12-29 16:40:51','2026-12-14 12:41:27','2026-12-29 16:42:16',NULL,NULL,0,'01001',NULL,NULL,NULL,NULL,'operator,cashier',NULL,0,2,NULL,1,NULL,NULL,NULL,0,0,0,NULL,NULL);
/*!40000 ALTER TABLE `sys_user` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sys_user_role` (
  `user_id` bigint(20) NOT NULL,
  `role_id` bigint(20) NOT NULL,
  PRIMARY KEY (`user_id`,`role_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户角色关联';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sys_user_role` WRITE;
/*!40000 ALTER TABLE `sys_user_role` DISABLE KEYS */;
INSERT IGNORE INTO `sys_user_role` (`user_id`, `role_id`) VALUES (1,1);
/*!40000 ALTER TABLE `sys_user_role` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sys_web_session` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL COMMENT '账号ID（sys_user.id）',
  `sid` varchar(48) NOT NULL COMMENT '会话号，写进 JWT 的 sid 字段',
  `username` varchar(64) DEFAULT NULL COMMENT '登录账号',
  `real_name` varchar(64) DEFAULT NULL COMMENT '姓名',
  `ip` varchar(64) DEFAULT NULL COMMENT '登录 IP',
  `ua` varchar(255) DEFAULT NULL COMMENT '浏览器 User-Agent',
  `login_at` datetime NOT NULL COMMENT '登录时间',
  `last_active_at` datetime NOT NULL COMMENT '最后活动时间',
  `logout_at` datetime DEFAULT NULL COMMENT '退出时间，NULL=未正常退出',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_sid` (`sid`),
  KEY `idx_user_login` (`user_id`,`login_at`),
  KEY `idx_user_open` (`user_id`,`logout_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='后台网页登录会话（重复登录提示用，收银台不写）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `sys_web_session` WRITE;
/*!40000 ALTER TABLE `sys_web_session` DISABLE KEYS */;
/*!40000 ALTER TABLE `sys_web_session` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `taimi_point_log` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `order_no` varchar(40) NOT NULL DEFAULT '' COMMENT '我方订单号',
  `phone` varchar(20) NOT NULL DEFAULT '' COMMENT '会员手机号',
  `member_id` varchar(32) NOT NULL DEFAULT '' COMMENT '太米会员ID',
  `member_name` varchar(50) NOT NULL DEFAULT '' COMMENT '会员名称',
  `member_card_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '本地会员卡ID',
  `payment_id` int(11) NOT NULL DEFAULT '0' COMMENT '付款方式副本ID',
  `direction` varchar(10) NOT NULL DEFAULT '' COMMENT 'reduce 扣减 / add 退回',
  `points` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '积分（金额×比例）',
  `amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '对应现金金额',
  `ratio` decimal(10,4) NOT NULL DEFAULT '0.0000' COMMENT '1元=N积分',
  `used_before` decimal(12,2) DEFAULT NULL COMMENT '扣减前已使用积分（未知态核对锚点）',
  `biz_no` varchar(64) NOT NULL DEFAULT '' COMMENT '业务号（收款 TM+订单号 / 退款 退款单号）',
  `remark` varchar(200) NOT NULL DEFAULT '',
  `status` varchar(16) NOT NULL DEFAULT 'pending' COMMENT 'pending/success/failed/unknown/not_charged/skipped',
  `checked_at` datetime DEFAULT NULL COMMENT '未知态核对时间',
  `checked_by` bigint(20) NOT NULL DEFAULT '0' COMMENT '核对/处置人ID',
  `checked_by_name` varchar(50) NOT NULL DEFAULT '' COMMENT '核对/处置人姓名',
  `resp_msg` varchar(255) NOT NULL DEFAULT '',
  `operator_id` bigint(20) DEFAULT '0',
  `operator_name` varchar(50) DEFAULT '',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_biz_dir` (`biz_no`,`direction`),
  KEY `idx_order` (`order_no`),
  KEY `idx_phone` (`phone`),
  KEY `idx_status` (`status`),
  KEY `idx_biz` (`biz_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='太米积分抵扣台账';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `taimi_point_log` WRITE;
/*!40000 ALTER TABLE `taimi_point_log` DISABLE KEYS */;
/*!40000 ALTER TABLE `taimi_point_log` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `taimi_session` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `payment_id` int(11) NOT NULL,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '门店ID，0=总部',
  `cookies` text,
  `token` varchar(255) NOT NULL DEFAULT '',
  `public_key` text,
  `shop_name` varchar(100) NOT NULL DEFAULT '',
  `login_at` datetime DEFAULT NULL,
  `last_active` int(11) NOT NULL DEFAULT '0',
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pid_store` (`payment_id`,`store_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='太米后台登录会话（按付款方式隔离）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `taimi_session` WRITE;
/*!40000 ALTER TABLE `taimi_session` DISABLE KEYS */;
/*!40000 ALTER TABLE `taimi_session` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `warehouse` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '所属门店，0=总部仓',
  `name` varchar(100) NOT NULL COMMENT '仓库名称',
  `code` varchar(50) NOT NULL,
  `type` tinyint(4) DEFAULT '1' COMMENT '1普通仓 2门店仓',
  `is_default` tinyint(4) NOT NULL DEFAULT '0' COMMENT '是否门店主仓 1是 0否',
  `status` tinyint(4) DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) DEFAULT '0',
  `category` varchar(50) DEFAULT '常温仓',
  `area` decimal(10,2) DEFAULT NULL,
  `manager` varchar(50) DEFAULT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `address` varchar(200) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_store_code` (`store_id`,`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='仓库档案';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `warehouse` WRITE;
/*!40000 ALTER TABLE `warehouse` DISABLE KEYS */;
INSERT IGNORE INTO `warehouse` (`id`, `store_id`, `name`, `code`, `type`, `is_default`, `status`, `created_at`, `updated_at`, `is_deleted`, `category`, `area`, `manager`, `phone`, `address`, `remark`) VALUES (1,1,'主仓','WH000',1,1,1,'2026-12-14 12:41:27','2026-12-29 16:42:16',0,'常温仓',NULL,NULL,NULL,NULL,NULL);
/*!40000 ALTER TABLE `warehouse` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `warehouse_location` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `warehouse_id` bigint(20) NOT NULL,
  `code` varchar(50) NOT NULL COMMENT '库位号',
  `name` varchar(100) DEFAULT NULL,
  `status` tinyint(4) DEFAULT '1',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wh_code` (`warehouse_id`,`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='库位';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `warehouse_location` WRITE;
/*!40000 ALTER TABLE `warehouse_location` DISABLE KEYS */;
/*!40000 ALTER TABLE `warehouse_location` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `wholesale_credit_ledger` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `customer_id` bigint(20) NOT NULL,
  `biz_type` tinyint(4) NOT NULL COMMENT '1=批发挂账(增) 2=还款(减) 3=退货冲减(减) 4=期初/手工调整',
  `bill_no` varchar(50) NOT NULL DEFAULT '' COMMENT '关联单号：批发单号 / 还款单号 / 退货单号',
  `amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '发生额，正=增加应收，负=减少',
  `balance` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '本笔之后的应收余额',
  `remark` varchar(200) DEFAULT '',
  `operator` varchar(50) DEFAULT '',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_wcl_cust` (`customer_id`,`id`),
  KEY `idx_wcl_bill` (`bill_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发客户应收台账（赊账对账用）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `wholesale_credit_ledger` WRITE;
/*!40000 ALTER TABLE `wholesale_credit_ledger` DISABLE KEYS */;
/*!40000 ALTER TABLE `wholesale_credit_ledger` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `wholesale_credit_repay` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0',
  `repay_no` varchar(50) NOT NULL COMMENT '还款单号',
  `customer_id` bigint(20) NOT NULL,
  `amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '还款金额',
  `pay_method` varchar(30) NOT NULL DEFAULT '现金' COMMENT '收款方式',
  `before_balance` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '还款前应收',
  `after_balance` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '还款后应收',
  `remark` varchar(200) DEFAULT '',
  `operator` varchar(50) DEFAULT '',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1=已登记 9=已作废',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wcr_no` (`repay_no`),
  KEY `idx_wcr_cust` (`customer_id`,`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发客户还款登记';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `wholesale_credit_repay` WRITE;
/*!40000 ALTER TABLE `wholesale_credit_repay` DISABLE KEYS */;
/*!40000 ALTER TABLE `wholesale_credit_repay` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `wholesale_customer` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `name` varchar(100) NOT NULL,
  `code` varchar(50) DEFAULT NULL,
  `area` varchar(100) DEFAULT NULL COMMENT '客户区域',
  `level` varchar(50) DEFAULT NULL COMMENT '客户等级',
  `level_id` bigint(20) DEFAULT NULL COMMENT '客户等级 id',
  `contact` varchar(50) DEFAULT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `address` varchar(200) DEFAULT '',
  `remark` varchar(200) DEFAULT '',
  `balance` decimal(12,2) DEFAULT '0.00' COMMENT '预收款余额',
  `credit_limit` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '赊账额度，0=不允许赊账',
  `credit_balance` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '当前应收（客户欠款，正数=欠我）',
  `status` tinyint(4) DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `is_deleted` tinyint(4) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发客户档案';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `wholesale_customer` WRITE;
/*!40000 ALTER TABLE `wholesale_customer` DISABLE KEYS */;
/*!40000 ALTER TABLE `wholesale_customer` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `wholesale_customer_price` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '归属门店，0=总部通用',
  `customer_id` bigint(20) NOT NULL COMMENT '批发客户',
  `product_id` bigint(20) NOT NULL COMMENT '商品',
  `price` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '该客户专属单价',
  `source` tinyint(4) NOT NULL DEFAULT '1' COMMENT '来源 1=开单改价自动记住 2=客户档案手工维护',
  `last_order_no` varchar(50) DEFAULT '' COMMENT '最近一次按这个价成交的批发单号',
  `updated_by` varchar(50) DEFAULT '' COMMENT '最后修改人',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wcp_cust_prod` (`customer_id`,`product_id`),
  KEY `idx_wcp_store` (`store_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发客户专属价（一客一价）';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `wholesale_customer_price` WRITE;
/*!40000 ALTER TABLE `wholesale_customer_price` DISABLE KEYS */;
/*!40000 ALTER TABLE `wholesale_customer_price` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `wholesale_level` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=全部门店通用',
  `name` varchar(50) NOT NULL COMMENT '等级名称',
  `discount_rate` decimal(5,2) NOT NULL DEFAULT '100.00' COMMENT '折扣率%，100=不打折',
  `is_default` tinyint(4) NOT NULL DEFAULT '0' COMMENT '新客户默认等级',
  `remark` varchar(200) DEFAULT '',
  `status` tinyint(4) NOT NULL DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_wl_store` (`store_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发客户等级';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `wholesale_level` WRITE;
/*!40000 ALTER TABLE `wholesale_level` DISABLE KEYS */;
/*!40000 ALTER TABLE `wholesale_level` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `wholesale_order` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `order_no` varchar(50) NOT NULL,
  `customer_id` bigint(20) NOT NULL,
  `level_id` bigint(20) DEFAULT NULL,
  `level_name` varchar(50) NOT NULL DEFAULT '' COMMENT '开单时的等级快照',
  `total_qty` decimal(12,3) DEFAULT '0.000',
  `total_amount` decimal(12,2) DEFAULT '0.00',
  `pay_type` tinyint(4) NOT NULL DEFAULT '1' COMMENT '结算方式 1=现结 2=赊账',
  `cost_amount` decimal(12,2) DEFAULT '0.00',
  `profit_amount` decimal(12,2) DEFAULT '0.00' COMMENT '毛利',
  `return_amount` decimal(12,2) NOT NULL DEFAULT '0.00',
  `status` tinyint(4) DEFAULT '1' COMMENT '1待发货 2已发货 3已完成 4已退货 5已取消',
  `remark` varchar(200) DEFAULT '',
  `shipped_at` datetime DEFAULT NULL,
  `operator_id` bigint(20) DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wholesale_no` (`order_no`),
  KEY `idx_store_customer` (`store_id`,`customer_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发订单主表';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `wholesale_order` WRITE;
/*!40000 ALTER TABLE `wholesale_order` DISABLE KEYS */;
/*!40000 ALTER TABLE `wholesale_order` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `wholesale_order_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `order_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `product_name` varchar(200) DEFAULT NULL,
  `qty` decimal(12,3) NOT NULL,
  `price` decimal(12,2) NOT NULL,
  `cost_price` decimal(12,2) DEFAULT NULL,
  `amount` decimal(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发订单明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `wholesale_order_item` WRITE;
/*!40000 ALTER TABLE `wholesale_order_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `wholesale_order_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `wholesale_return` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `store_id` bigint(20) NOT NULL,
  `return_no` varchar(50) NOT NULL,
  `customer_id` bigint(20) NOT NULL,
  `order_id` bigint(20) DEFAULT NULL COMMENT '引用的批发单 id',
  `related_no` varchar(50) DEFAULT NULL,
  `total_amount` decimal(12,2) DEFAULT '0.00',
  `status` tinyint(4) DEFAULT '2',
  `operator_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT '',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_ws_return_no` (`return_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发退货主表';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `wholesale_return` WRITE;
/*!40000 ALTER TABLE `wholesale_return` DISABLE KEYS */;
/*!40000 ALTER TABLE `wholesale_return` ENABLE KEYS */;
UNLOCK TABLES;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `wholesale_return_item` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `return_id` bigint(20) NOT NULL,
  `product_id` bigint(20) NOT NULL,
  `product_name` varchar(200) DEFAULT '',
  `qty` decimal(12,3) NOT NULL,
  `price` decimal(12,2) NOT NULL,
  `amount` decimal(12,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_return` (`return_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发退货明细';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES `wholesale_return_item` WRITE;
/*!40000 ALTER TABLE `wholesale_return_item` DISABLE KEYS */;
/*!40000 ALTER TABLE `wholesale_return_item` ENABLE KEYS */;
UNLOCK TABLES;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

SET FOREIGN_KEY_CHECKS = 1;
-- ============================ 安装结束 ============================