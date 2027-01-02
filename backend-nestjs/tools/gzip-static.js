/* 静态资源预压缩：public 下的 html/js/css/svg/json 生成同名 .gz
   用法：node tools\gzip-static.js           压默认清单
        node tools\gzip-static.js index.html vendor/app.js   只压指定文件
   说明：main.ts 的 gzip 中间件直接下发 .gz；源文件比 .gz 新时会自动回落到未压缩版，
        所以改完前端忘了压不会发旧页面，只是体积大一点。上线前跑一次。 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const publicDir = path.join(__dirname, '..', 'public');
const defaults = [
  'index.html',
  'vendor/app.js',
  'vendor/app.legacy.js',
  'vendor/style.css',
  'vendor/compat.css',
  'm/index.html',
  'c/index.html',
];

const list = process.argv.slice(2).length ? process.argv.slice(2) : defaults;
let done = 0;
for (const rel of list) {
  const src = path.join(publicDir, ...rel.split('/'));
  if (!fs.existsSync(src)) { console.log('跳过（不存在） ' + rel); continue; }
  const buf = fs.readFileSync(src);
  const gz = zlib.gzipSync(buf, { level: 9 });
  fs.writeFileSync(src + '.gz', gz);
  const pct = buf.length ? Math.round((1 - gz.length / buf.length) * 100) : 0;
  console.log(rel.padEnd(24) + (buf.length / 1024).toFixed(1).padStart(8) + ' KB -> ' +
    (gz.length / 1024).toFixed(1).padStart(7) + ' KB  (-' + pct + '%)');
  done++;
}
console.log('已压缩 ' + done + ' 个文件');
