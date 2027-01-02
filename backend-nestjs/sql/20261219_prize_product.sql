-- 2026-12-19 兑奖商品 P0：商品档案挂兑奖属性 + 销售明细分摊标记
-- 依据《兑奖商品功能设计方案 v1.2》第 4.1 / 4.3 节
-- 注意：ALTER 语句不可重复执行（已存在列时会报错），升级前请先确认

-- 1) 商品档案：兑奖属性（字段名与 Windows 端 Product.IsPrize / PrizeRule / PrizeParam 对齐，客户端零改动即取到真值）
ALTER TABLE product
  ADD COLUMN is_prize TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否兑奖商品',
  ADD COLUMN prize_rule VARCHAR(16) NOT NULL DEFAULT '' COMMENT '兑奖规则 bogo免费/plusbuy加价/amount固定兑价/halfbuy第二瓶半价/add原价加价',
  ADD COLUMN prize_param DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '加价兑换/固定兑价的应收金额',
  ADD COLUMN prize_keep_cap TINYINT(1) NOT NULL DEFAULT 0 COMMENT '兑奖是否留存瓶盖：1=兑奖自动记1个应收瓶盖，交班要上交',
  ADD COLUMN prize_supplier_id BIGINT NULL COMMENT '返利归属供应商（空=取商品主供应商）',
  ADD COLUMN prize_note VARCHAR(200) NOT NULL DEFAULT '' COMMENT '兑奖说明，显示在兑奖窗与小票',
  ADD COLUMN prize_daily_limit INT NOT NULL DEFAULT 0 COMMENT '每店每日兑奖上限（瓶，0=不限）';

-- 2) 销售明细：兑奖行标记（小票、报表、退款识别用）
ALTER TABLE sales_order_item
  ADD COLUMN is_prize TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否兑奖行',
  ADD COLUMN prize_rule VARCHAR(16) NOT NULL DEFAULT '' COMMENT '兑奖规则快照';

-- 3) 商品档案列表按兑奖筛选用
ALTER TABLE product ADD INDEX idx_is_prize (is_prize);
