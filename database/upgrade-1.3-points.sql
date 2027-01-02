-- 升级 1.3：补 sales_order 的积分抵扣字段
-- 背景：后端 OrderService.insert 会写 points_amount / points_rate（积分抵扣金额与抵扣比例），
--       但 install.sql 的 sales_order 一直没建这两列，导致 POST /api/orders 报
--       Unknown column 'points_amount' in 'field list'，前端只看到「系统繁忙，请稍后重试」。
-- 影响表：sales_order
-- 执行：mysql --host=127.0.0.1 --port=3307 --user=root --password=admin -D jsh_pos < upgrade-1.3-points.sql

ALTER TABLE `sales_order`
  ADD COLUMN `points_amount` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '积分抵扣金额' AFTER `points_used`,
  ADD COLUMN `points_rate` decimal(10,4) NOT NULL DEFAULT '0.0100' COMMENT '积分抵扣比例（元/分）' AFTER `points_amount`;
