/**
 * 1.34.5 表结构定义：配送单明细加「配送价」。
 *
 * 口径（老板 2026-12-27 定）：
 *   直营内部配送的配送价默认就取**成本价**，不默认加价；但允许人工调整
 *   （比如总部要给某家店算一点内部服务费，或按月初议定的内部结算价走）。
 *   所以「成本价」和「配送价」是两个字段，不能互相覆盖：
 *     cost_price  用于总部毛利与库存成本结转，永远取库存成本，不允许人工改；
 *     price       用于单据金额与门店往来对账，默认等于 cost_price，未发货前可改。
 *
 * 这个文件只放纯字符串，不 import 任何 Nest/数据库模块，好处是：
 *   - self-migrate.service.ts 启动时拿它兜底执行（老升级器不认包内 sql/ 目录）；
 *   - test/upgrade-sql.spec.ts 能直接读它，跟 database/upgrade-1.34.5-*.sql 比对，
 *     防止脚本与自迁移两边改漂。
 *
 * 关键表：
 *   distribution_order_item  加 price（配送价，默认 0 → 回填为 cost_price）
 *   distribution_order       历史单 total_amount 为 0 的按明细重算（只影响显示，不动已挂账流水）
 */

/**
 * 需要补的列：[表名, 列名, ALTER 片段]。
 * self-migrate 用 information_schema 先查后加，重复启动只是空转，不会报错。
 */
export const MIGRATE_1345_COLUMNS: Array<[string, string, string]> = [
  [
    'distribution_order_item',
    'price',
    "ADD COLUMN `price` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '配送价（默认=成本价，未发货前可调）' AFTER `cost_price`",
  ],
];

/**
 * 回填语句（每条都必须幂等：靠 WHERE 条件把自己排除掉，重复执行等于空转）。
 *
 * 1) 老明细没有配送价 → 按成本价补上（这就是「默认成本价」的口径）；
 * 2) 老单据 total_amount 恒 0（要货审核生成那条路径以前写死 '0.00'）→ 按明细重算一次。
 *    只重算 0 金额的单据，已收过货的老单金额不动，避免把历史账翻出来改。
 */
export const MIGRATE_1345_BACKFILL: string[] = [
  'UPDATE distribution_order_item SET price = cost_price WHERE price = 0 AND cost_price > 0',
  `UPDATE distribution_order d
      JOIN (SELECT distribution_id, SUM(price * send_qty) s
              FROM distribution_order_item GROUP BY distribution_id) x
        ON x.distribution_id = d.id
       SET d.total_amount = ROUND(x.s, 2)
     WHERE d.total_amount = 0 AND x.s > 0`,
];
