"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MIGRATE_1341_COLUMNS = exports.MIGRATE_1341_TABLES = void 0;
exports.MIGRATE_1341_TABLES = [
    `CREATE TABLE IF NOT EXISTS wholesale_customer_price (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发客户专属价（一客一价）'`,
    `CREATE TABLE IF NOT EXISTS wholesale_credit_ledger (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发客户应收台账（赊账对账用）'`,
    `CREATE TABLE IF NOT EXISTS wholesale_credit_repay (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批发客户还款登记'`,
];
exports.MIGRATE_1341_COLUMNS = [
    ['wholesale_customer', 'credit_limit',
        `ADD COLUMN credit_limit decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '赊账额度，0=不允许赊账'`],
    ['wholesale_customer', 'credit_balance',
        `ADD COLUMN credit_balance decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '当前应收（客户欠款，正数=欠我）'`],
    ['wholesale_order', 'pay_type',
        `ADD COLUMN pay_type tinyint(4) NOT NULL DEFAULT 1 COMMENT '结算方式 1=现结 2=赊账'`],
];
//# sourceMappingURL=migrate-1341.ddl.js.map