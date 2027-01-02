-- 1.34.1 批发「一客一价」+ 客户赊账（额度 / 挂账 / 还款 / 对账）
--
-- 一客一价：
--   批发客户有客户等级，等级自带一套价（product_price.price_type=2 + level_id，即「等级价」）；
--   开单时人工改过的单价，落到 wholesale_customer_price 记成这个客户的专属价，
--   下次给同一客户开单直接带出（不用再手工改一遍）。
--   取价优先级：客户专属价 > 等级价 > 零售价×等级折扣率 > 零售价。
--
-- 客户赊账：
--   wholesale_customer.credit_limit   赊账额度（0 = 不允许赊账）
--   wholesale_customer.credit_balance 当前应收（客户欠款，正数=欠我）
--   wholesale_order.pay_type          1=现结 2=赊账
--   wholesale_credit_ledger           应收台账（每笔挂账/还款/退货冲减一条，带结余）
--   wholesale_credit_repay            还款登记单
--
-- 本脚本只放「单条、可重复执行」的语句（CREATE TABLE IF NOT EXISTS）。
-- 加列（credit_limit / credit_balance / pay_type）不在脚本里做，理由是：
--   1) MySQL 5.7 不支持 ADD COLUMN IF NOT EXISTS，MariaDB 支持，两套库写法不通用；
--   2) 用 SET @sql + PREPARE 动态拼 DDL 需要「同一条连接」，而升级器跑在连接池上
--      （每条 query 可能换连接，变量会在换连接后丢），1.34.0 就是栽在这里：
--      三条会话级语句被并成一条发出去，MariaDB 报 near 'EXECUTE ...'，整包回滚。
--   所以三个新列改由启动自迁移 self-migrate.migrate1341() 补齐（information_schema
--   先查后加，天然幂等，而且老升级器不认 sql/ 目录时也能补上）。
--
-- 全部语句可重复执行（升级器可能重跑）。

/* ---------- 一客一价：客户专属价 ---------- */
CREATE TABLE IF NOT EXISTS wholesale_customer_price (
  id bigint(20) NOT NULL AUTO_INCREMENT,
  store_id bigint(20) NOT NULL DEFAULT '0' COMMENT '归属门店，0=总部通用',
  customer_id bigint(20) NOT NULL COMMENT '批发客户',
  product_id bigint(20) NOT NULL COMMENT '商品',
  price decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '该客户专属单价',
  source tinyint(4) NOT NULL DEFAULT '1' COMMENT '来源 1=开单改价自动记住 2=客户档案手工维护',
  last_order_no varchar(50) DEFAULT '' COMMENT '最近一次按这个价成交的批发单号',
  updated_by varchar(50) DEFAULT '' COMMENT '最后修改人',
  created_at datetime DEFAULT CURRENT_TIMESTAMP,
  updated_at datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_wcp_cust_prod (customer_id, product_id),
  KEY idx_wcp_store (store_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发客户专属价（一客一价）';

/* ---------- 客户赊账：应收台账 ---------- */
CREATE TABLE IF NOT EXISTS wholesale_credit_ledger (
  id bigint(20) NOT NULL AUTO_INCREMENT,
  store_id bigint(20) NOT NULL DEFAULT '0',
  customer_id bigint(20) NOT NULL,
  biz_type tinyint(4) NOT NULL COMMENT '1=批发挂账(增) 2=还款(减) 3=退货冲减(减) 4=期初/手工调整',
  bill_no varchar(50) NOT NULL DEFAULT '' COMMENT '关联单号：批发单号 / 还款单号 / 退货单号',
  amount decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '发生额，正=增加应收，负=减少',
  balance decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '本笔之后的应收余额',
  remark varchar(200) DEFAULT '',
  operator varchar(50) DEFAULT '',
  created_at datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_wcl_cust (customer_id, id),
  KEY idx_wcl_bill (bill_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发客户应收台账（赊账对账用）';

/* ---------- 客户赊账：还款登记 ---------- */
CREATE TABLE IF NOT EXISTS wholesale_credit_repay (
  id bigint(20) NOT NULL AUTO_INCREMENT,
  store_id bigint(20) NOT NULL DEFAULT '0',
  repay_no varchar(50) NOT NULL COMMENT '还款单号',
  customer_id bigint(20) NOT NULL,
  amount decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '还款金额',
  pay_method varchar(30) NOT NULL DEFAULT '现金' COMMENT '收款方式',
  before_balance decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '还款前应收',
  after_balance decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '还款后应收',
  remark varchar(200) DEFAULT '',
  operator varchar(50) DEFAULT '',
  status tinyint(4) NOT NULL DEFAULT '1' COMMENT '1=已登记 9=已作废',
  created_at datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_wcr_no (repay_no),
  KEY idx_wcr_cust (customer_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发客户还款登记';
