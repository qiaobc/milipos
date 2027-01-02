/**
 * 构建脚本：把 public/page.tpl.html 里的 <!--@view:key--> 占位替换成 public/views/<key>.html，
 * 生成 public/index.html。浏览器打开的一直是 index.html，部署方式不变。
 *
 * 用法：node tools/build-html.js
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const tplFile = path.join(root, 'public', 'page.tpl.html');
const outFile = path.join(root, 'public', 'index.html');
const viewsDir = path.join(root, 'public', 'views');

if (!fs.existsSync(tplFile)) {
  console.error('找不到模板 public/page.tpl.html');
  process.exit(1);
}

const raw = fs.readFileSync(tplFile);
const hasBom = raw[0] === 0xEF && raw[1] === 0xBB && raw[2] === 0xBF;
let text = raw.toString('utf8');
if (hasBom) text = text.slice(1);

const eol = text.includes('\r\n') ? '\r\n' : '\n';
const lines = text.split(eol);
const out = [];
const missing = [];
let used = 0;

for (const line of lines) {
  const m = /^(\s*)<!--@view:([A-Za-z0-9_\-/]+)-->(\s*)$/.exec(line);
  if (!m) { out.push(line); continue; }
  const file = path.join(viewsDir, m[2] + '.html');
  if (!fs.existsSync(file)) {
    missing.push(m[2]);
    out.push(line);
    continue;
  }
  out.push(fs.readFileSync(file, 'utf8').replace(/\r?\n$/, ''));
  used++;
}

if (missing.length) {
  console.warn('以下片段缺失，已保留空占位：' + missing.join(', '));
}
if (!used) {
  console.warn('没有找到任何占位，index.html 未被改动');
  process.exit(1);
}

fs.writeFileSync(outFile, (hasBom ? '\uFEFF' : '') + out.join(eol), 'utf8');
const kb = Math.round(fs.statSync(outFile).size / 1024);
console.log('已生成 public/index.html（' + kb + ' KB，合入 ' + used + ' 个页面片段）');

/* 老内核守卫：模板里的 ?. 与 ?? 会在浏览器端 Vue 编译时直接语法报错，
   收款机（Chromium 49 级）上整页白屏。构建时就扫出来，别再漏进包里。 */
(function guardOldEngine() {
  const html = fs.readFileSync(outFile, 'utf8');
  const hits = [];
  const lines = html.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const tr = ln.trim();
    if (tr.indexOf('support(') >= 0) continue;
    if (tr.indexOf('/*') === 0 || tr.indexOf('//') === 0 || tr.indexOf('*') === 0) continue;
    if (ln.indexOf('?.') >= 0) hits.push([i + 1, '?.', ln.trim().slice(0, 120)]);
    if (ln.indexOf('??') >= 0) hits.push([i + 1, '??', ln.trim().slice(0, 120)]);
  }
  if (hits.length) {
    console.log('[警告] 模板里还有老内核不支持的语法（收款机会白屏）：');
    for (const h of hits.slice(0, 20)) console.log('  行 ' + h[0] + '  ' + h[1] + '  ' + h[2]);
  } else {
    console.log('老内核语法检查：模板无 ?. / ?? 残留');
  }
})();
/* 顺手生成 .gz：服务端命中 gzip 请求时直接下发，刷新打开快很多。
   只压 html/js/css/svg/json，小于 1KB 的不压。 */
const zlib = require('zlib');
const pubDir = path.join(root, 'public');
const exts = /\.(html|js|css|svg|json)$/i;
let n = 0;
let before = 0;
let after = 0;
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    /* views/ 是源码片段，构建时已合进 index.html，不需要单独预压缩（省 150 多个无用 .gz） */
    if (e.isDirectory()) { if (e.name === 'views' && dir === pubDir) continue; walk(p); continue; }
    if (!exts.test(e.name) || /\.tpl\.html$/i.test(e.name) || /\.bak/i.test(e.name)) continue;
    const buf = fs.readFileSync(p);
    if (buf.length < 1024) continue;
    const gz = zlib.gzipSync(buf, { level: 9 });
    fs.writeFileSync(p + '.gz', gz);
    n++; before += buf.length; after += gz.length;
  }
})(pubDir);
console.log('已预压缩 ' + n + ' 个文件：' + Math.round(before / 1024) + ' KB → ' + Math.round(after / 1024) + ' KB');
