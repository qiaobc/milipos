/* tools/split-app.js —— 校验「源码片段」与「产物」是否一致（1.34.0 重写，只读检查，不写任何文件）
 *
 * 背景：1.32.1 第一轮拆分时，本脚本按“写死的行号区间”切 app.js，脚本里带一张 RANGES 快照表。
 *       之后又做过第二、三轮拆分（05/07/09/11 各拆成多段，用其它脚本），app.js 也一直在长，
 *       快照行号早就对不上 —— `--check` 从此每次都报“切片区间没铺到文件末尾”，
 *       等于这个自检彻底失效（1.34.0 复查时发现）。
 *
 * 现在改成“不依赖行号”的形态：
 *   1. 按文件名顺序读 frontend/app/*.js（片段顺序 = 文件名字典序 = 语义顺序，片段共享同一个 setup() 闭包）；
 *   2. 拼起来，必须与 public/vendor/app.js 去掉顶部生成物 banner 之后**逐字节相等**；
 *   3. 顺手校验片段自身的纪律：文件名编号连续、每个片段都有文件头说明（写清这段管什么）。
 * 这样片段怎么拆、怎么长都不用改本脚本，产物被手工改过 / 少拼了一段 / 漏了头注释都会当场报错。
 *
 * 用法（在 backend-nestjs 目录下）：
 *   node tools\split-app.js --check   仅校验（发布前必跑，make_release_branch.ps1 已内置这一步）
 *   node tools\split-app.js           不带参数也走同一套校验（保留老习惯，不会再写文件）
 *   node tools\split-app.js --stat    校验通过后，再打印每段行数（排查“哪段太大”用）
 *
 * 注意：真正的“构建”在 tools/build-app.js（片段 → app.js → app.legacy.js），本脚本只做守门。
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
/* 源码片段目录：frontend/app（不在 public 下，不会被浏览器抓到，也不会被预压缩带出 .gz） */
const srcDir = path.join(root, 'frontend', 'app');
const appPath = path.join(root, 'public', 'vendor', 'app.js');
/* 片段头注释的开头：tools/build-app.js 与本文件都认这一句，改动要同步 */
const HEADER_OPEN = '/* ===== 拆分片段：';
/* 文件名规范：两位主号 + 可选子字母 + 域名，例如 05-pos.js / 05a-pos-cart.js */
const NAME_RE = /^(\d{2})([a-z]?)-[a-z0-9-]+\.js$/;

/** 把字节偏移换算成 1 基行号，报错时能直接定位 */
function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') line++;
  return line;
}

/** 读片段清单：按文件名字典序（= 拼接顺序 = 语义顺序） */
function listChunks() {
  if (!fs.existsSync(srcDir)) throw new Error('找不到 frontend/app 目录，片段源码缺失');
  const files = fs.readdirSync(srcDir).filter((f) => f.endsWith('.js')).sort();
  if (!files.length) throw new Error('frontend/app 下没有 .js 片段');
  return files.map((f) => {
    const text = fs.readFileSync(path.join(srcDir, f), 'utf8');
    return { file: f, text, lines: text.split('\n').length };
  });
}

/** 校验一：文件名编号连续（主号 01..N；同一主号要么单段，要么子字母 a.. 连续且从 a 起） */
function checkNames(files, problems) {
  const groups = new Map();
  for (const { file: f } of files) {
    const m = NAME_RE.exec(f);
    if (!m) { problems.push(`文件名不合规范（要 NN-域名.js 或 NNa-域名.js）：${f}`); continue; }
    const main = Number(m[1]);
    const sub = m[2];
    if (!groups.has(main)) groups.set(main, []);
    groups.get(main).push({ file: f, sub });
  }
  const mains = [...groups.keys()].sort((a, b) => a - b);
  mains.forEach((m, i) => {
    if (m !== i + 1) problems.push(`主号不连续：第 ${i + 1} 组编号是 ${String(m).padStart(2, '0')}，中间缺段或被跳号`);
  });
  for (const [main, arr] of groups) {
    const tag = String(main).padStart(2, '0');
    const withSub = arr.filter((x) => x.sub).length;
    if (withSub === 0) continue;                       // 单段，正常
    if (withSub !== arr.length) {
      problems.push(`第 ${tag} 组里子段与整段混用：${arr.map((x) => x.file).join('、')}`);
      continue;
    }
    const subs = arr.map((x) => x.sub).sort();
    subs.forEach((s, i) => {
      const want = String.fromCharCode(97 + i);
      if (s !== want) problems.push(`第 ${tag} 组子段字母不连续：第 ${i + 1} 段是 ${tag}${s}，应为 ${tag}${want}`);
    });
  }
}

/** 校验二：每个片段都必须带文件头说明，且段名与文件名一致、写明这段管什么 */
function checkHeaders(files, problems) {
  for (const { file, text } of files) {
    if (!text.startsWith(HEADER_OPEN)) {
      problems.push(`缺文件头说明（首行应为「${HEADER_OPEN}${file} =====」）：${file}`);
      continue;
    }
    const lines = text.split('\n');
    const first = lines[0].replace(/\r$/, '');
    if (first !== `${HEADER_OPEN}${file} =====`) {
      problems.push(`文件头里的段名与文件名不一致（头写「${first}」）：${file}`);
    }
    const second = (lines[1] || '').replace(/\r$/, '');
    if (!/^ {3}本段：\S/.test(second)) problems.push(`文件头没写「本段：」说明这句代码管什么：${file}`);
  }
}

/** 校验三：拼接结果必须与 app.js（去掉生成物 banner）逐字节相等 */
function checkConcat(files, problems) {
  const body = files.map((f) => f.text).join('');
  if (!fs.existsSync(appPath)) { problems.push('找不到产物 public/vendor/app.js'); return { body, lines: 0 }; }
  const app = fs.readFileSync(appPath, 'utf8');
  if (!app.startsWith('/* 本文件由')) {
    problems.push('app.js 顶部没有「本文件由…生成」的 banner，可能是手工改过的产物');
  }
  const appBody = app.replace(/^\/\* 本文件由[\s\S]*?\*\/\r?\n/, '');
  if (appBody !== body) {
    let i = 0;
    const n = Math.min(appBody.length, body.length);
    while (i < n && appBody[i] === body[i]) i++;
    problems.push(`片段拼接结果与 app.js 不一致：第 ${lineOf(body, i)} 行附近开始不同`
      + `（片段拼接共 ${body.length} 字节，app.js 正文 ${appBody.length} 字节）。`
      + ' 说明有人直接改了 app.js 或漏拼了片段，请改 frontend/app 下的片段后重跑 node tools\\build-app.js');
  }
  return { body, lines: body.split('\n').length };
}

/**
 * 总校验入口：返回 { ok, problems, files, stats }
 * build-app.js 构建完也会调用它，保证“构建出来的产物本身也守纪律”。
 */
function verify() {
  const problems = [];
  const files = listChunks();
  checkNames(files, problems);
  checkHeaders(files, problems);
  const { lines } = checkConcat(files, problems);
  const sizeKb = (files.reduce((s, f) => s + Buffer.byteLength(f.text, 'utf8'), 0) / 1024).toFixed(1);
  return { ok: problems.length === 0, problems, files, lines, sizeKb };
}

function main() {
  const stat = process.argv.includes('--stat');
  let res;
  try {
    res = verify();
  } catch (e) {
    console.error('[失败] ' + e.message);
    process.exitCode = 1;
    return;
  }
  if (!res.ok) {
    console.error(`[失败] 片段与产物自检没通过，共 ${res.problems.length} 项：`);
    for (const p of res.problems) console.error('  - ' + p);
    process.exitCode = 1;
    return;
  }
  console.log(`[通过] ${res.files.length} 个片段 / ${res.lines} 行 / ${res.sizeKb}kb，与 public/vendor/app.js 逐字节一致`);
  if (stat) {
    const top = [...res.files].sort((a, b) => b.lines - a.lines).slice(0, 8);
    console.log('最大的 8 段：');
    for (const f of top) console.log(`  ${f.file}  ${f.lines} 行`);
  }
}

module.exports = { verify };

/* 直接执行时才跑命令行逻辑；被 build-app.js require 时只导出函数 */
if (require.main === module) main();
