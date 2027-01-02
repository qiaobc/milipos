/**
 * 生鲜商品条码 13 位 → 5 位（对接电子秤 PLU）
 *
 * 做什么：
 *   1. 把「生鲜/称重」商品（attr_fresh=1 OR is_weigh=1）的 product.barcode 改成 5 位：00001 起顺序编号；
 *      已经是 5 位纯数字的保持不动（仍占号）。
 *   2. 旧条码直接丢弃（需求方 2026-12-15 明确：别名表那套不用，旧价签作废重打）。
 *   3. 把 sys_config.fresh_barcode_seq 归位到已用的最大号，新增生鲜商品时从后面接着发号。
 *
 * 用法：
 *   node scripts/migrate-fresh-barcode.js            # 只看结果，不写库（dry-run）
 *   node scripts/migrate-fresh-barcode.js --apply     # 真写
 */
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const cfg = process.env;

const APPLY = process.argv.includes('--apply');

(async () => {
  const conn = await mysql.createConnection({
    host: cfg.DB_HOST, port: Number(cfg.DB_PORT), user: cfg.DB_USER,
    password: cfg.DB_PASSWORD, database: cfg.DB_NAME,
    multipleStatements: false,
  });

  const [rows] = await conn.query(
    `SELECT id, sku, name, barcode, attr_fresh, is_weigh
       FROM product
      WHERE is_deleted=0 AND (attr_fresh=1 OR is_weigh=1)
      ORDER BY id`,
  );
  console.log(`生鲜/称重商品 ${rows.length} 个`);

  // 全库已占用的 5 位码（其它商品手工建的同号也算占用）
  const [used] = await conn.query(
    'SELECT barcode FROM product WHERE barcode IS NOT NULL AND CHAR_LENGTH(barcode)=5',
  );
  const taken = new Set(used.map((r) => String(r.barcode)));

  let seq = 0;
  const plan = [];
  for (const r of rows) {
    const old = String(r.barcode ?? '').trim();
    if (/^\d{5}$/.test(old)) {
      seq = Math.max(seq, Number(old));
      continue;                       // 已经是 5 位，保持不动
    }
    let next;
    do { next = String(++seq).padStart(5, '0'); } while (taken.has(next));
    taken.add(next);
    plan.push({ id: r.id, sku: r.sku, name: r.name, old, next });
  }

  console.log(`需要改号 ${plan.length} 个，序号用尽到 ${String(seq).padStart(5, '0')}`);
  console.log('前 5 个示例：');
  for (const p of plan.slice(0, 5)) console.log(`  ${p.sku}  ${p.name}  ${p.old} → ${p.next}`);

  if (!APPLY) {
    console.log('\n（dry-run）加 --apply 才会真正写库');
    await conn.end();
    return;
  }

  await conn.beginTransaction();
  try {
    for (const p of plan) {
      await conn.query('UPDATE product SET barcode=? WHERE id=?', [p.next, p.id]);
    }
    await conn.query(
      `INSERT INTO sys_config (store_id, config_key, config_value, remark)
       VALUES (0,'fresh_barcode_seq',?, '生鲜商品5位条码自增序号')
       ON DUPLICATE KEY UPDATE config_value=VALUES(config_value)`,
      [String(seq).padStart(5, '0')],
    );
    await conn.commit();
    console.log(`\n已写库：改号 ${plan.length} 个，序号归位 ${String(seq).padStart(5, '0')}`);
  } catch (e) {
    await conn.rollback();
    console.error('失败已回滚：', e.message);
    process.exitCode = 1;
  } finally {
    await conn.end();
  }
})();
