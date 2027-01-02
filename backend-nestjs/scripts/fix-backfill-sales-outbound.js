/**
 * 一次性数据修复脚本：补齐历史销售订单缺失的「销售出库」流水（主表 + 明细）。
 *
 * 背景：旧逻辑对 is_presale=1 的预售商品跳过库存扣减与出库流水，
 *      导致「有销售流水、库存不扣减」，进销存汇总也查不到出库。
 * 说明：库存数量已按实际销量补扣（见迁移记录），本脚本只补流水。
 *
 * 用法：node scripts/fix-backfill-sales-outbound.js
 */
const mysql = require('mysql2/promise');
const { randomBytes } = require('crypto');

const DB = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 21581),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || 'demo123456',
  database: process.env.DB_NAME || 'jsh_pos',
  timezone: '+08:00',
  decimalNumbers: false,
};

function changeNo(prefix = 'XS') {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `${prefix}${ymd}${String(Math.floor(Math.random() * 999999)).padStart(6, '0')}${randomBytes(2).toString('hex').toUpperCase()}`;
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

(async () => {
  const conn = await mysql.createConnection(DB);
  try {
    // 逐个已支付订单处理，避免 MySQL only_full_group_by 限制
    const [orders] = await conn.query(
      'SELECT id, store_id, order_no, created_at FROM sales_order WHERE status=2 ORDER BY id',
    );

    let createdOrders = 0;
    let createdItems = 0;
    let skipped = 0;

    for (const o of orders) {
      const [items] = await conn.query(
        `SELECT oi.product_id, oi.qty, oi.cost_price
         FROM sales_order_item oi
         WHERE oi.order_id = ?
           AND NOT EXISTS (
             SELECT 1 FROM stock_change_item ci
             JOIN stock_change_order co ON co.id = ci.change_id
             WHERE co.type = 3 AND co.related_no = ? AND ci.product_id = oi.product_id
           )`, [o.id, o.order_no],
      );
      if (!items.length) continue;

      // 该订单明细涉及的仓库：取第一个商品的库存行
      const [inv] = await conn.query(
        'SELECT warehouse_id FROM inventory WHERE store_id=? AND product_id=? ORDER BY available_quantity DESC, id ASC LIMIT 1',
        [o.store_id, items[0].product_id],
      );
      const warehouseId = inv.length ? inv[0].warehouse_id : 1;

      const totalQty = items.reduce((s, it) => s + num(it.qty), 0);
      const totalAmount = items.reduce((s, it) => s + num(it.qty) * num(it.cost_price), 0);

      const [ins] = await conn.query(
        `INSERT INTO stock_change_order
         (store_id, change_no, type, warehouse_id, related_no, total_qty, total_amount, status, operator_id, remark, created_at)
         VALUES (?,?,3,?,?,?,?,2,1,'销售出库',?)`,
        [o.store_id, changeNo('XS'), warehouseId, o.order_no,
          totalQty.toFixed(3), totalAmount.toFixed(2), o.created_at],
      );
      const changeId = ins.insertId;
      createdOrders++;

      for (const it of items) {
        const qty = num(it.qty);
        const cost = num(it.cost_price);
        await conn.query(
          `INSERT INTO stock_change_item (change_id, store_id, product_id, qty, cost_price, amount, batch_no)
           VALUES (?,?,?,?,?,?,NULL)`,
          [changeId, o.store_id, it.product_id, qty.toFixed(3), cost.toFixed(2), (qty * cost).toFixed(2)],
        );
        createdItems++;
      }
      if (!totalQty) skipped++;
    }
    console.log(`补写出库单 ${createdOrders} 张 / 明细 ${createdItems} 条`);
  } finally {
    await conn.end();
  }
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
