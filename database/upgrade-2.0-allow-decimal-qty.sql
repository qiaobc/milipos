-- 商品档案：允许小数销售（2026-12-16）
-- 规则：生鲜 / 称重 / 计件商品允许小数数量；普通标品只允许整数，
--       防止「一箱牛奶被卖 0.01 箱」。字段与商品属性在商品档案里自动同步。
ALTER TABLE product ADD COLUMN allow_decimal_qty tinyint(4) NOT NULL DEFAULT 0
  COMMENT '允许小数销售 1允许 0只允许整数' AFTER allow_sale;

-- 存量数据同步：生鲜、称重、称重计价(2)、计件计价(3) 自动放行小数
UPDATE product SET allow_decimal_qty = 1
 WHERE is_weigh = 1 OR attr_fresh = 1 OR price_type IN (2,3);

-- 销售单总数量改为小数：原来 int 会把 0.5 斤截成 0，报表销售数量失真
ALTER TABLE sales_order MODIFY COLUMN total_qty decimal(14,3) NOT NULL DEFAULT 0.000
  COMMENT '销售总数量（支持小数，生鲜称重）';