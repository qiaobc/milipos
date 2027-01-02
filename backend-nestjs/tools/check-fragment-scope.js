/**
 * 前端片段作用域检查（1.54.16 新增）。
 *
 * 管什么：frontend/app 下的 56 个片段在浏览器里共享 setup() 的同一个闭包，任何一个片段都能读写
 *        别的片段声明的 ref / computed / 函数。这本来是拼 app.js 的做法带来的副作用，但后果是
 *        「商品列表页的搜索关键词」能被「盘点页」改掉，改一个页面炸另一个页面的问题极难查。
 *        本脚本把「现在谁在跨片段引用谁」拍成快照（tools/fragment-scope-baseline.json），
 *        之后任何**新增**的跨片段引用都会让检查失败，逼着开发者显式登记，而不是顺手偷用别人的状态。
 *
 * 怎么判：
 *   1) 逐片段收集顶层声明：`const|let 名 =`、`const a = ..., b = ...`、`function 名(`、`async function 名(`。
 *   2) 同一个名字在多个片段都声明 → 视为同名遮蔽（各用各的局部变量），不算跨引用，只在报告里列出。
 *   3) 名字只在 A 片段声明、却在 B 片段出现 → 记一条 A→B 的跨片段引用。
 *   4) 统计前先剥掉块注释与行注释，避免注释里提到变量名被误算。
 *
 * 用法：
 *   node tools/check-fragment-scope.js            检查（与快照比对，有新增就越界报错，退出码 1）
 *   node tools/check-fragment-scope.js --update   重新生成快照（确认新增的共享是有意为之才用）
 *   node tools/check-fragment-scope.js --report   只打印热点报告，不比对、不失败
 */
const fs = require('fs');
const path = require('path');

const APP_DIR = path.join(__dirname, '..', 'frontend', 'app');
const BASELINE = path.join(__dirname, 'fragment-scope-baseline.json');

/** 去掉块注释与行注释，保留换行（行号不变，便于以后报行号） */
function stripComments(src) {
  let out = '';
  let i = 0;
  let inBlock = false;
  let inLine = false;
  let inStr = null;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (inBlock) {
      if (c === '*' && n === '/') { inBlock = false; i += 2; continue; }
      out += c === '\n' ? '\n' : ' ';
      i += 1;
      continue;
    }
    if (inLine) {
      if (c === '\n') { inLine = false; out += '\n'; i += 1; continue; }
      out += ' ';
      i += 1;
      continue;
    }
    if (inStr) {
      // 普通引号字符串内容清成空格：'page'、'list' 这类字符串里的词不是变量引用，算进去全是噪声。
      // 模板字符串保留内容，因为 ${xxx} 插值里可能真的用到共享状态。
      if (c === '\n') { inStr = null; out += '\n'; i += 1; continue; }
      if (c === '\\') { out += '  '; i += 2; continue; }
      if (c === inStr) { inStr = null; out += c; i += 1; continue; }
      out += inStr === '`' ? c : ' ';
      i += 1;
      continue;
    }
    if (c === '/' && n === '*') { inBlock = true; out += '  '; i += 2; continue; }
    if (c === '/' && n === '/') { inLine = true; out += '  '; i += 2; continue; }
    if (c === '"' || c === "'" || c === '`') { inStr = c; out += c; i += 1; continue; }
    out += c;
    i += 1;
  }
  return out;
}

/**
 * 收集一个片段里「真正共享给别的片段」的声明名。
 *
 * 只认两类，避免把函数内部的局部变量（for 循环的 x、临时变量 d/t/p）当成共享状态：
 *   A) ref / computed / reactive / shallowRef / toRef 这类响应式状态声明（不论缩进，局部几乎不会这么写）；
 *   B) setup 顶层的 function 声明（缩进 0～4 个空格；函数体内部还会更深，因此自然被排除）。
 */
function collectDeclarations(code) {
  const names = new Set();
  const reReactive = /^[\t ]*(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:ref|computed|reactive|shallowRef|toRef)\s*[<(]/;
  const reFunc = /^ {0,4}(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/;
  for (const line of code.split('\n')) {
    let m = reReactive.exec(line);
    if (m) { names.add(m[1]); continue; }
    m = reFunc.exec(line);
    if (m) names.add(m[1]);
  }
  return names;
}

function loadFragments() {
  const files = fs.readdirSync(APP_DIR).filter((f) => f.endsWith('.js')).sort();
  return files.map((f) => {
    const raw = fs.readFileSync(path.join(APP_DIR, f), 'utf8');
    const code = stripComments(raw);
    return { file: f, raw, code, declares: collectDeclarations(code), lines: raw.split('\n').length };
  });
}

/** 统计跨片段引用：返回 [{ name, from, to, count }] */
function collectCrossRefs(fragments) {
  const owners = new Map(); // name -> Set(file)
  for (const f of fragments) {
    for (const n of f.declares) {
      if (!owners.has(n)) owners.set(n, new Set());
      owners.get(n).add(f.file);
    }
  }
  const refs = [];
  for (const [name, own] of owners) {
    if (own.size !== 1) continue; // 同名遮蔽，跳过
    const owner = [...own][0];
    // 名字匹配：\b 边界在 $ 结尾的标识符上会失效，这里用自定义前后判断
    const re = new RegExp('(^|[^A-Za-z0-9_$])' + name.replace(/[$]/g, '\\$') + '(?![A-Za-z0-9_$])', 'g');
    for (const f of fragments) {
      if (f.file === owner) continue;
      const n = (f.code.match(re) || []).length;
      if (n > 0) refs.push({ name, from: owner, to: f.file, count: n });
    }
  }
  refs.sort((a, b) => (a.name === b.name ? a.to.localeCompare(b.to) : a.name.localeCompare(b.name)));
  return { refs, owners };
}

function keyOf(e) { return e.name + '@' + e.from + '->' + e.to; }

/** 把引用列表收成「符号 → 归属片段 + 使用它的片段」的结构，快照按这个格式存，比一行一条紧凑得多 */
function buildMap(refs) {
  const map = {};
  for (const r of refs) {
    if (!map[r.name]) map[r.name] = { owner: r.from, users: [] };
    if (!map[r.name].users.includes(r.to)) map[r.name].users.push(r.to);
  }
  // 存成空格分隔的字符串而不是数组：文件能从 330KB 降到 150KB 左右，读起来也不差
  for (const k of Object.keys(map)) map[k].users = map[k].users.sort().join(' ');
  return map;
}

function main() {
  const argv = process.argv.slice(2);
  const fragments = loadFragments();
  const { refs, owners } = collectCrossRefs(fragments);

  const totalDecl = [...owners.keys()].length;
  const dupNames = [...owners.entries()].filter(([, s]) => s.size > 1).map(([n, s]) => n + '(' + [...s].length + ')');
  const symbols = new Set(refs.map((r) => r.name));
  const pairs = new Set(refs.map((r) => r.from + '->' + r.to));

  console.log('前端片段作用域检查');
  console.log('  片段 ' + fragments.length + ' 个，总行数 ' + fragments.reduce((a, f) => a + f.lines, 0) +
    '，顶层声明 ' + totalDecl + ' 个');
  console.log('  跨片段引用 ' + refs.length + ' 条，涉及符号 ' + symbols.size + ' 个、片段对 ' + pairs.size + ' 组');
  if (dupNames.length) console.log('  同名遮蔽（各片段各自声明、不算越界）' + dupNames.length + ' 个：' + dupNames.slice(0, 12).join(' ') + (dupNames.length > 12 ? ' …' : ''));

  if (argv.includes('--report')) {
    const byName = new Map();
    for (const r of refs) byName.set(r.name, (byName.get(r.name) || 0) + 1);
    const top = [...byName.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
    console.log('\n  被最多片段引用的状态（耦合热点 TOP15）：');
    for (const [n, c] of top) {
      const users = refs.filter((r) => r.name === n).slice(0, 6).map((r) => r.to).join(', ');
      console.log('    ' + n.padEnd(28) + c + ' 个片段：' + users + (c > 6 ? ' …' : ''));
    }
    const byPair = new Map();
    for (const r of refs) {
      const k = r.from + '->' + r.to;
      byPair.set(k, (byPair.get(k) || 0) + 1);
    }
    const topPair = [...byPair.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
    console.log('\n  引用最密集的片段对 TOP10（后续拆分优先级参考）：');
    for (const [k, c] of topPair) console.log('    ' + k.padEnd(52) + c + ' 个符号');
    return 0;
  }

  const nowKeys = refs.map(keyOf);
  const nowSet = new Set(nowKeys);
  const nowMap = buildMap(refs);

  if (argv.includes('--update')) {
    fs.writeFileSync(BASELINE, JSON.stringify({
      note: '跨片段共享状态登记清单（1.54.16 起）。共享是既成事实：登记了才算允许，新增必须显式更新本文件，' +
        '并在提交信息里说明为什么这块状态必须跨片段共享。',
      symbols: nowMap,
    }, null, 2) + '\n');
    console.log('\n  已写入快照 ' + path.relative(path.join(__dirname, '..'), BASELINE) +
      '（' + Object.keys(nowMap).length + ' 个符号 / ' + nowKeys.length + ' 条引用）');
    return 0;
  }

  if (!fs.existsSync(BASELINE)) {
    console.log('\n  [失败] 缺少快照文件，先跑 node tools/check-fragment-scope.js --update 生成');
    return 1;
  }
  const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  const baseMap = base.symbols || {};
  const added = [];
  for (const name of Object.keys(nowMap)) {
    const now = nowMap[name];
    const old = baseMap[name];
    if (!old) {
      added.push(name + '@' + now.owner + '->' + now.users);
      continue;
    }
    if (old.owner !== now.owner) added.push(name + ' 归属片段变了：' + old.owner + ' -> ' + now.owner);
    const oldUsers = String(old.users || '').split(' ').filter(Boolean);
    for (const u of String(now.users || '').split(' ').filter(Boolean)) {
      if (!oldUsers.includes(u)) added.push(name + '@' + now.owner + '->' + u);
    }
  }
  const removed = [];
  for (const name of Object.keys(baseMap)) {
    const old = baseMap[name];
    if (!nowMap[name]) { removed.push(name + '（整条不再被引用）'); continue; }
    const nowUsers = String(nowMap[name].users || '').split(' ').filter(Boolean);
    for (const u of String(old.users || '').split(' ').filter(Boolean)) {
      if (!nowUsers.includes(u)) removed.push(name + '->' + u);
    }
  }

  if (removed.length) console.log('  快照里已有 ' + removed.length + ' 条现在不再越界（可以 --update 收紧）');
  if (added.length) {
    console.log('\n  [失败] 新增 ' + added.length + ' 条未登记的跨片段引用：');
    for (const k of added.slice(0, 40)) console.log('    ' + k);
    if (added.length > 40) console.log('    …还有 ' + (added.length - 40) + ' 条');
    console.log('\n  处理办法：该状态本来就该共享 → 在提交信息里写清理由后跑 --update 登记；');
    console.log('  只是顺手偷用别人的 ref → 在自己片段里单独声明，别读写别人页面的状态。');
    return 1;
  }
  console.log('\n  [通过] 没有新增跨片段引用，共享状态与快照一致');
  return 0;
}

process.exit(main());
