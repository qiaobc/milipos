// 发布前同步预压缩文件：源文件（js/css/html/svg/json）比同名 .gz 新时重新压缩。
// 背景：后端对 html/js/css 优先下发同名 .gz（体积可降 80%），只改源文件不重压 .gz 的话，
// 浏览器 / 收银机会一直拿到旧页面，升级包也会把旧 .gz 一起带上。
// 用法：node deploy/release/gz_sync.js backend-nestjs/public
const fs = require('fs'), path = require('path'), zlib = require('zlib');

const root = process.argv[2];
if (!root) { console.error('用法：node deploy/release/gz_sync.js <public 目录>'); process.exit(1); }

let fixed = 0, kept = 0, orphan = 0;
(function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) { walk(p); continue; }
    if (!/\.gz$/i.test(ent.name)) continue;
    const src = p.replace(/\.gz$/i, '');
    if (!/\.(js|css|html|svg|json)$/i.test(src)) continue;
    if (!fs.existsSync(src)) { orphan++; continue; }
    const a = fs.statSync(src), b = fs.statSync(p);
    if (a.mtimeMs <= b.mtimeMs) { kept++; continue; }
    fs.writeFileSync(p, zlib.gzipSync(fs.readFileSync(src), { level: 9 }));
    console.log('重压 ' + path.relative(root, p) + '  (' + a.size + ' -> ' + fs.statSync(p).size + ')');
    fixed++;
  }
})(root);
console.log('gz 同步：重压 ' + fixed + ' 个，未变 ' + kept + ' 个，无源文件 ' + orphan + ' 个');
