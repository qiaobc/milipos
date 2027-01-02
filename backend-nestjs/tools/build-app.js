/* 构建前端主包：frontend/app/*.js → public/vendor/app.js → public/vendor/app.legacy.js
 *
 * 1.32 起 app.js 不再手写：源码按业务域切成 frontend/app 下的多个片段（见 tools\split-app.js），
 *    按文件名前缀顺序拼接即得到 app.js —— 片段共享 setup() 同一个闭包，顺序就是语义。
 * 2. 再用 esbuild 把 app.js 降级编译成 app.legacy.js：目标 ES2016，老内核（安卓收款机、Win7 自带浏览器）
 *    有 Proxy / fetch 但没有可选链、空值合并与 async/await，es2016 会把 async 降成生成器，Chrome 49 起可跑。
 *
 * 用法（在 backend-nestjs 目录下执行）：
 *   node tools\build-app.js              改完 src 下的片段必须跑一次，再跑 node tools\build-html.js
 *   node tools\build-app.js --no-legacy  只拼 app.js，不生成兼容包（排查拼接问题时用）
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
/* 源码片段目录：frontend/app（不在 public 下，不会被浏览器抓到，也不会被预压缩带出 .gz） */
const srcDir = path.join(root, 'frontend', 'app');
const appPath = path.join(root, 'public', 'vendor', 'app.js');
const esbuild = path.join(root, 'node_modules', 'esbuild', 'bin', 'esbuild');

// app.js 顶部的生成物声明：与 tools\split-app.js 里写的那段保持一致（改了要两边一起改）
const BANNER_LINES = [
  '/* 本文件由 frontend/app/*.js 按文件名顺序拼接生成，请勿直接修改这里。',
  '   要改代码请改 frontend/app 下对应片段，然后在 backend-nestjs 目录执行：',
  '     node tools\\build-app.js    （拼接 + 生成老内核兼容包 app.legacy.js）',
  '     node tools\\build-html.js   （合入页面片段、预压缩）',
  '   片段清单与校验：node tools\\split-app.js --check */',
];

/** 拼接片段：片段文件本身已带说明头注释，这里只负责排序与拼装 */
function concatChunks() {
  if (!fs.existsSync(srcDir)) throw new Error('找不到 frontend/app，请先跑 node tools\\split-app.js');
  const files = fs.readdirSync(srcDir).filter((f) => f.endsWith('.js')).sort();
  if (!files.length) throw new Error('frontend/app 下没有 .js 片段');
  const first = fs.readFileSync(path.join(srcDir, files[0]), 'utf8');
  const eol = first.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
  const banner = BANNER_LINES.join(eol) + eol;
  const body = files.map((f) => fs.readFileSync(path.join(srcDir, f), 'utf8')).join('');
  return { text: banner + body, files };
}

const { text, files } = concatChunks();
fs.writeFileSync(appPath, text, 'utf8');
// gz 不在这里压：build-html.js 会统一预压缩（它知道哪些文件要压）
console.log(`已拼接 ${files.length} 个片段 -> public/vendor/app.js（${(text.length / 1024).toFixed(1)}kb）`);

/* 构建后立刻自检（1.34.0 起）：产物与片段是否逐字节一致、每段是否都带文件头。
 * 这里必然一致（刚拼出来的），价值在于“片段本身的纪律”——缺头注释、编号跳号当场失败，
 * 不让坏片段一路走到发版。真正防手改产物的是发布脚本里那一次 tools\split-app.js --check。 */
const { verify } = require(path.join(__dirname, 'split-app.js'));
const chk = verify();
if (!chk.ok) {
  console.error('[自检失败] 片段与产物不一致或有片段不合规：');
  for (const p of chk.problems) console.error('  - ' + p);
  process.exit(1);
}
console.log(`[自检通过] ${chk.files.length} 个片段 / ${chk.lines} 行，与 app.js 逐字节一致`);

if (process.argv.includes('--no-legacy')) {
  console.log('已跳过 app.legacy.js 生成（--no-legacy）');
  process.exit(0);
}

execFileSync(process.execPath, [
  esbuild,
  appPath,
  '--target=es2016',
  '--outfile=' + path.join(root, 'public', 'vendor', 'app.legacy.js'),
  '--legal-comments=none',
], { stdio: 'inherit' });
console.log('已生成 public/vendor/app.legacy.js（ES2016，async 已降级为生成器）');
