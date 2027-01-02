-- =============================================================
-- 兑奖商品 P1：兑奖台账 + 交班瓶盖 + 员工扣款台账
-- 日期：2026-12-20    适用：MySQL 5.6+
-- 注意：ALTER 语句只能执行一次，重复执行会报 Duplicate column
-- =============================================================

-- 1) 兑奖台账：每一次兑奖出库一行，瓶盖按 1:1 记数
CREATE TABLE IF NOT EXISTS prize_record (
  id BIGINT NOT NULL AUTO_INCREMENT,
  store_id BIGINT NOT NULL,
  shift_id BIGINT DEFAULT NULL COMMENT '所属班次（兑奖时的进行中班次，可能为空）',
  order_id BIGINT NOT NULL,
  order_no VARCHAR(40) NOT NULL DEFAULT '',
  cashier_id BIGINT DEFAULT NULL,
  product_id BIGINT NOT NULL,
  product_name VARCHAR(120) NOT NULL DEFAULT '',
  barcode VARCHAR(40) NOT NULL DEFAULT '',
  prize_rule VARCHAR(16) NOT NULL DEFAULT '' COMMENT 'bogo/plusbuy/amount/halfbuy/add',
  qty DECIMAL(12,3) NOT NULL DEFAULT 0,
  unit_price DECIMAL(12,2) NOT NULL DEFAULT 0 COMMENT '顾客实付单价（免费兑换 0）',
  amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  keep_cap TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1=需要留存瓶盖',
  cap_qty DECIMAL(12,3) NOT NULL DEFAULT 0 COMMENT '应收瓶盖数',
  unit_cost DECIMAL(12,2) NOT NULL DEFAULT 0 COMMENT '进价快照，瓶盖差额折款用',
  supplier_id BIGINT DEFAULT NULL COMMENT '返利供应商（商品兑奖设置优先，其次商品主供应商）',
  cap_status TINYINT NOT NULL DEFAULT 1 COMMENT '1待上交 2已交供应商 3损耗',
  cap_settled_at DATETIME DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_prize_store_time (store_id, created_at),
  KEY idx_prize_shift (shift_id),
  KEY idx_prize_supplier (supplier_id, cap_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='兑奖台账';

-- 2) 交班单：兑奖汇总与瓶盖上交
ALTER TABLE cashier_shift
  ADD COLUMN prize_qty DECIMAL(12,3) NOT NULL DEFAULT 0 COMMENT '本班兑奖瓶数',
  ADD COLUMN prize_amount DECIMAL(12,2) NOT NULL DEFAULT 0 COMMENT '本班兑奖收入（加价购金额）',
  ADD COLUMN cap_expect DECIMAL(12,3) NOT NULL DEFAULT 0 COMMENT '应交瓶盖数',
  ADD COLUMN cap_actual DECIMAL(12,3) NOT NULL DEFAULT 0 COMMENT '实交瓶盖数',
  ADD COLUMN cap_diff DECIMAL(12,3) NOT NULL DEFAULT 0 COMMENT '少交瓶盖数（正数=少交）',
  ADD COLUMN cap_diff_amount DECIMAL(12,2) NOT NULL DEFAULT 0 COMMENT '少交瓶盖折款',
  ADD COLUMN cap_diff_reason VARCHAR(20) NOT NULL DEFAULT '' COMMENT '破损/顾客未给/遗失/其他',
  ADD COLUMN cap_diff_note VARCHAR(200) NOT NULL DEFAULT '',
  ADD COLUMN cap_diff_mode TINYINT NOT NULL DEFAULT 1 COMMENT '1挂账扣款 2当场补现金';

-- 3) 员工扣款台账：瓶盖差额等折款挂到收银员，钱扣到才算收入
CREATE TABLE IF NOT EXISTS staff_deduction (
  id BIGINT NOT NULL AUTO_INCREMENT,
  store_id BIGINT NOT NULL,
  staff_id BIGINT NOT NULL,
  shift_id BIGINT DEFAULT NULL,
  source TINYINT NOT NULL DEFAULT 1 COMMENT '1瓶盖差异 2其他',
  product_id BIGINT DEFAULT NULL,
  ref_qty DECIMAL(12,3) NOT NULL DEFAULT 0,
  unit_price DECIMAL(12,2) NOT NULL DEFAULT 0,
  amount DECIMAL(12,2) NOT NULL,
  reason VARCHAR(20) NOT NULL DEFAULT '',
  note VARCHAR(200) NOT NULL DEFAULT '',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '1待扣 2已扣 3已免除',
  settled_at DATETIME DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ded_staff (staff_id, status),
  KEY idx_ded_store (store_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='员工扣款台账';
