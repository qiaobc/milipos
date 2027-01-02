-- 1.34.5 配送价：配送单明细加「配送价」，默认等于成本价，未发货前可调
--
-- 口径（老板 2026-12-27 定）：
--   直营内部配送的配送价默认就取成本价，不默认加价；但允许人工调整
--   （总部按内部结算价走、或给门店摊一点配送服务费）。
--   所以 cost_price 与 price 是两列，不能互相覆盖：
--     cost_price  库存成本与总部毛利口径，任何界面都不许改；
--     price       单据金额与门店往来对账口径，默认 = cost_price，待发货状态可改。
--
-- 本脚本只做一件「在加列之前就能安全执行」的事：把以前恒为 0 的单据金额按成本价补上。
--   历史原因：手工建单（createDistribution）本来就算金额，但「要货单审核生成」那条路径
--   把 total_amount 写死成 '0.00'，同一张表里两种口径并存，门店对账时看不出金额。
--   这条语句只依赖老列 cost_price / send_qty，幂等（WHERE total_amount=0 把自己排除）。
--
-- 加列与「配送价回填成成本价」不写在脚本里，交给启动自迁移（src/infra/migrate-1345.ddl.ts）：
--   1) MySQL 5.7 没有 ADD COLUMN IF NOT EXISTS（MariaDB 有），两套库写法不通用；
--   2) SET @sql + PREPARE 动态拼 DDL 在连接池上不可靠（1.34.0 就栽在这里，整包回滚）。
--   3) 升级器先覆盖代码、再跑 SQL、最后重启服务；SQL 跑的时候新代码还没起来，
--      price 列还不存在，所以这里绝不能出现 price。
--
-- 幂等性说明：升级器按 (version, file_name) 记账，同一版本同一脚本只跑一次；
-- 即使升级失败回滚后重试、重跑本条 UPDATE，结果也一样（0 金额的单据重算后就不再是 0）。

UPDATE distribution_order d
  JOIN (SELECT distribution_id, SUM(cost_price * send_qty) s
          FROM distribution_order_item GROUP BY distribution_id) x
    ON x.distribution_id = d.id
   SET d.total_amount = ROUND(x.s, 2)
 WHERE d.total_amount = 0 AND x.s > 0;
