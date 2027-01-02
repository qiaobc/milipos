/**
 * 回填商品「助记码 / 拼音首字母」（mnemonic）
 *
 * 背景：商品档案的助记码列为空时，收银台、验收入库单、采购退货单等按
 *      「条码 / 编码 / 名称 / 名称首字母」检索商品就无法命中首字母。
 * 做法：只处理 mnemonic 为空且未删除的商品，按名称生成拼音首字母写入；
 *      已手工维护过助记码的商品不会被覆盖，可重复执行。
 *
 * 用法：cd backend-nestjs && node scripts/backfill-product-mnemonic.js
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

function loadEnv() {
  const file = path.join(__dirname, '..', '.env');
  const env = {};
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) env[m[1]] = m[2].trim();
    }
  }
  return env;
}

// 汉字拼音首字母边界（GB2312 一级字库按拼音排序；用中文排序器比较，无需额外依赖）
const LETTERS = 'ABCDEFGHJKLMNOPQRSTWXYZ';
const BOUNDS = ['阿', '八', '擦', '搭', '蛾', '发', '噶', '哈', '击', '喀', '拉', '妈', '拿', '哦', '啪', '期', '然', '撒', '塌', '挖', '昔', '压', '匝'];
const collator = new Intl.Collator('zh-Hans-CN', { sensitivity: 'base' });

function initialOfHan(ch) {
  if (collator.compare(ch, BOUNDS[0]) < 0) return '';
  let letter = '';
  for (let i = 0; i < BOUNDS.length; i += 1) {
    if (collator.compare(ch, BOUNDS[i]) >= 0) letter = LETTERS[i];
    else break;
  }
  return letter;
}

function pinyinInitials(text) {
  let out = '';
  for (const ch of String(text == null ? '' : text)) {
    if (/[A-Za-z0-9]/.test(ch)) out += ch.toUpperCase();
    else if (/[\u4e00-\u9fa5]/.test(ch)) out += initialOfHan(ch);
  }
  return out.slice(0, 20);
}

async function main() {
  const env = { ...loadEnv(), ...process.env };
  const conn = await mysql.createConnection({
    host: env.DB_HOST || '127.0.0.1',
    port: Number(env.DB_PORT || 3306),
    user: env.DB_USER || 'root',
    password: env.DB_PASSWORD || '',
    database: env.DB_NAME || 'jsh_pos',
    charset: 'utf8mb4',
  });
  const [rows] = await conn.query(
    "SELECT id, sku, name, mnemonic FROM product WHERE is_deleted=0 AND (mnemonic IS NULL OR TRIM(mnemonic)='') ORDER BY id",
  );
  console.log(`待回填商品：${rows.length} 个`);
  if (!rows.length) { await conn.end(); return; }

  let updated = 0;
  const samples = [];
  await conn.beginTransaction();
  try {
    for (const r of rows) {
      const code = pinyinInitials(r.name);
      if (!code) continue;
      const [res] = await conn.query(
        "UPDATE product SET mnemonic=? WHERE id=? AND (mnemonic IS NULL OR TRIM(mnemonic)='')",
        [code, r.id],
      );
      updated += res.affectedRows || 0;
      if (samples.length < 8) samples.push(`${r.name} -> ${code}`);
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  }
  console.log(`已回填：${updated} 个商品`);
  console.log('示例：\n  ' + samples.join('\n  '));
  await conn.end();
}

if (require.main === module) {
  main().catch((e) => { console.error('回填失败：', e.message); process.exit(1); });
}

module.exports = { pinyinInitials };
