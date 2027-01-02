// 扫描源码里所有 insert('table', {...}) / update 的字段，跟实际库表结构比对，找出「代码写了库表没有」的列
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const root = path.join(__dirname, '..', 'src');

function walk(dir, out = []) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p, out);
    else if (f.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

function collect() {
  const hits = [];
  for (const file of walk(root)) {
    const src = fs.readFileSync(file, 'utf8');
    const re = /\.insert\(\s*['"]([a-z_0-9]+)['"]\s*,\s*\{/g;
    let m;
    while ((m = re.exec(src))) {
      const table = m[1];
      let i = re.lastIndex;
      let depth = 1;
      while (i < src.length && depth > 0) {
        const ch = src[i];
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
        i++;
      }
      const body = src.slice(re.lastIndex, i - 1);
      // 只取顶层 key
      const keys = [];
      let d = 0;
      let line = '';
      for (let j = 0; j < body.length; j++) {
        const ch = body[j];
        if (ch === '{' || ch === '[' || ch === '(') d++;
        if (ch === '}' || ch === ']' || ch === ')') d--;
        if (d === 0 && ch === ',') { line = ''; continue; }
        if (d === 0) line += ch;
        if (d === 0 && j === body.length - 1) { /* flush below */ }
      }
      // 简化：按行首 key 抓
      for (const ln of body.split('\n')) {
        const km = ln.trim().match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*:/);
        if (km) keys.push(km[1]);
      }
      hits.push({ file: path.relative(root, file), table, keys });
    }
  }
  return hits;
}

(async () => {
  const cfg = require('dotenv').config({ path: path.join(__dirname, '..', '.env') }).parsed || {};
  const conn = await mysql.createConnection({
    host: cfg.DB_HOST, port: Number(cfg.DB_PORT), user: cfg.DB_USER,
    password: cfg.DB_PASSWORD, database: cfg.DB_NAME,
  });
  const [cols] = await conn.query(
    `SELECT TABLE_NAME t, COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=?`,
    [cfg.DB_NAME],
  );
  const map = new Map();
  for (const r of cols) {
    if (!map.has(r.t)) map.set(r.t, new Set());
    map.get(r.t).add(r.c);
  }
  let bad = 0;
  for (const h of collect()) {
    const set = map.get(h.table);
    if (!set) { console.log(`[缺表] ${h.table}  ← ${h.file}`); bad++; continue; }
    const missing = [...new Set(h.keys)].filter((k) => !set.has(k));
    if (missing.length) {
      console.log(`[缺列] ${h.table}: ${missing.join(', ')}  ← ${h.file}`);
      bad++;
    }
  }
  console.log(bad ? `\n共 ${bad} 处不匹配` : '\n全部匹配');
  await conn.end();
})();
