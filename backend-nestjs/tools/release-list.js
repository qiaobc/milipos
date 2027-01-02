/* 发布清单：列出指定日期之后改过的源码，并映射成需要上传的 dist 文件
   用法：node tools\release-list.js 2026-12-24
        node tools\release-list.js           默认最近 24 小时
   用途：tsc 是全量编译，dist 里 500 多个文件的修改时间都一样，人工挑文件必漏。
        这个脚本从源码侧反推，输出"这次到底改了哪几支"，发布会照着它传。 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const srcDir = path.join(root, 'src');
const distDir = path.join(root, 'dist');

const arg = process.argv[2];
const since = arg ? new Date(arg + 'T00:00:00') : new Date(Date.now() - 24 * 3600 * 1000);
if (isNaN(since.getTime())) { console.error('日期格式不对，示例：node tools\\release-list.js 2026-12-24'); process.exit(1); }

function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (/\.ts$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p);
  }
  return out;
}

const changed = walk(srcDir, [])
  .filter((f) => fs.statSync(f).mtime >= since)
  .map((f) => path.relative(srcDir, f).replace(/\\/g, '/'))
  .sort();

console.log('起始时间：' + since.toLocaleString('zh-CN') + '\n');
if (!changed.length) { console.log('没有改过的源码文件。'); process.exit(0); }

console.log('源码改动（' + changed.length + ' 个）：');
const missing = [];
for (const rel of changed) {
  const distRel = rel.replace(/\.ts$/, '.js');
  const distPath = path.join(distDir, ...distRel.split('/'));
  const ok = fs.existsSync(distPath);
  if (!ok) missing.push(distRel);
  console.log('  ' + (ok ? '[有] ' : '[缺] ') + 'src/' + rel + '  ->  dist/' + distRel);
}

console.log('\n上传清单（dist，直接照抄）：');
for (const rel of changed) console.log('  dist/' + rel.replace(/\.ts$/, '.js'));

if (missing.length) {
  console.log('\n以下文件 dist 里没有，先跑 tsc：');
  for (const m of missing) console.log('  dist/' + m);
  process.exit(2);
}
