/**
 * 门店越权自检（入口级）
 * ---------------------------------------------------------------------------
 * 为什么只扫 controller 入口：
 *   服务层里大量 helper（scopeStore / filterForStore / doOut / markUsed …）都是
 *   被「已经校验过的入口」传参调用的，按方法体里出现 store_id 就报警，会产出上百条
 *   假阳性，最后没人看。真正要守的是**前端能直接打到的那一层**：controller 的
 *   @Get/@Post/@Put/@Patch/@Delete 处理函数。
 *
 * 判定口径：
 *   1. 处理函数签名或函数体里出现「门店参数」痕迹（storeId / store_id / storeIds），
 *      即认为这个入口可以接收客户端指定的门店；
 *   2. 该入口必须出现在基线文件 tools/store-scope-baseline.json 里，并写明为什么安全
 *      （已 assertStoreAccess / 只读自身门店 / 有意开放等）；
 *   3. 未登记的新入口 → 报警并退出码 1，逼着提交前过一遍。
 *
 * 用法：
 *   node tools/check-store-scope.js            # 只报未登记入口（CI / 提交前用）
 *   node tools/check-store-scope.js --all      # 连已登记的一起列出，附备注
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const BASELINE = path.join(__dirname, 'store-scope-baseline.json');
const SHOW_ALL = process.argv.includes('--all');

/** 递归收集 controller 文件 */
function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.controller\.ts$/.test(name)) out.push(p);
  }
  return out;
}

/** 从文件内容里抠出「装饰器 + 方法名 + 方法体」，粗粒度但足够稳（本项目统一风格） */
function handlersOf(file, text) {
  const lines = text.split(/\r?\n/);
  const list = [];
  let pending = null; // 累积的装饰器（@Get('x') 等）
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const deco = line.match(/^\s*@(Get|Post|Put|Patch|Delete)\s*\(/);
    if (deco) { pending = deco[1].toUpperCase(); continue; }
    const sig = line.match(/^\s*(?:async\s+)?([A-Za-z0-9_$]+)\s*\(/);
    if (sig && pending) {
      // 收集函数体：从签名行的大括号起，按花括号配平截取
      let body = '';
      let depth = 0, started = false;
      for (let j = i; j < lines.length; j++) {
        const seg = lines[j];
        body += seg + '\n';
        for (const ch of seg) {
          if (ch === '{') { depth++; started = true; }
          else if (ch === '}') depth--;
        }
        if (started && depth <= 0) break;
      }
      list.push({ method: pending, name: sig[1], body });
      pending = null;
    } else if (/^\s*(private|public|protected|constructor)\b/.test(line) && !sig) {
      // 遇到下一个成员，装饰器状态作废
      if (!/^\s*@/.test(line)) pending = pending && null;
    }
  }
  return list;
}

/** 是否带「客户端可指定门店」的痕迹 */
function looksScoped(body) {
  return /\bstoreId\b|\bstore_id\b|\bstoreIds\b/.test(body);
}

const baseline = fs.existsSync(BASELINE)
  ? JSON.parse(fs.readFileSync(BASELINE, 'utf8'))
  : {};

const missing = [];
const known = [];
const files = walk(SRC);
for (const file of files) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const text = fs.readFileSync(file, 'utf8');
  for (const h of handlersOf(file, text)) {
    if (!looksScoped(h.body)) continue;
    const key = `${rel}:${h.name}`;
    if (baseline[key]) known.push({ key, note: baseline[key] });
    else missing.push({ key, method: h.method });
  }
}

console.log(`扫描 controller 文件 ${files.length} 个；带门店参数的入口 ${known.length + missing.length} 个`);
if (SHOW_ALL) {
  console.log('\n[已登记的安全入口]');
  for (const k of known) console.log(`  ✓ ${k.key} — ${k.note}`);
}
if (missing.length) {
  console.log('\n[未登记，需人工确认一次并补进 tools/store-scope-baseline.json]');
  for (const m of missing) console.log(`  ! ${m.key}  (${m.method})`);
  console.log('\n结论：存在未复核的门店参数入口');
  process.exit(1);
}
console.log('结论：通过（所有带门店参数的入口均已复核登记）');
