"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MIGRATE_1345_BACKFILL = exports.MIGRATE_1345_COLUMNS = void 0;
exports.MIGRATE_1345_COLUMNS = [
    [
        'distribution_order_item',
        'price',
        "ADD COLUMN `price` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '配送价（默认=成本价，未发货前可调）' AFTER `cost_price`",
    ],
];
exports.MIGRATE_1345_BACKFILL = [
    'UPDATE distribution_order_item SET price = cost_price WHERE price = 0 AND cost_price > 0',
    `UPDATE distribution_order d
      JOIN (SELECT distribution_id, SUM(price * send_qty) s
              FROM distribution_order_item GROUP BY distribution_id) x
        ON x.distribution_id = d.id
       SET d.total_amount = ROUND(x.s, 2)
     WHERE d.total_amount = 0 AND x.s > 0`,
];
//# sourceMappingURL=migrate-1345.ddl.js.map