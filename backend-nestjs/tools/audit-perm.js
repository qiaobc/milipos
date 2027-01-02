/* 权限体检：列出所有"写接口但没有 @RequirePerm"的方法（V1.10.1 加入，1.53.4 加白名单）
   用法：node tools\audit-perm.js        （在 backend-nestjs 目录下执行）
   输出：控制台清单 + tools\perm-audit-report.txt
   退出码：有「未登记」的写接口 → 1（可接进发布前置门禁）；全部已登记或已声明权限 → 0
   说明：PermGuard 在无注解时默认放行。登录、会员自助、支付回调这类入口天然没有后台账号，
        不可能挂 @RequirePerm，长期把它们当红灯报，红灯就没人看了。所以维护一份白名单
        tools\perm-audit-baseline.json 逐条写明为什么安全；本脚本只对「新增且未登记」的写接口报警。
        登记不等于放行：白名单只是"已经人工看过"，新加写接口仍然要求加 @RequirePerm。 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'src');
const baselinePath = path.join(__dirname, 'perm-audit-baseline.json');
const WRITE = /@(Post|Put|Delete|Patch)\s*\(/;

// 白名单：key = 相对 backend-nestjs 的文件路径#方法名
let baseline = {};
try {
  const j = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  for (const e of (j.entries || [])) if (e && e.key) baseline[e.key] = e.reason || '';
} catch (e) {
  // 白名单缺失或写坏：不静默当成空表，明确提示，免得门禁莫名变红/变绿
  console.log('⚠ 未读到白名单 ' + path.relative(path.join(root, '..'), baselinePath) + '（' + e.message + '），本轮按空表处理');
}

function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.controller\.ts$/.test(name)) out.push(p);
  }
  return out;
}

const files = walk(root, []);
const rows = [];

for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/);
  // 类级注解：@Controller 行之前 6 行内是否有 @RequirePerm
  const ctrlIdx = lines.findIndex((l) => /@Controller\s*\(/.test(l));
  let classPerm = false;
  if (ctrlIdx >= 0) {
    const from = Math.max(0, ctrlIdx - 6);
    classPerm = lines.slice(from, ctrlIdx + 1).some((l) => /@RequirePerm\s*\(/.test(l));
  }
  for (let i = 0; i < lines.length; i++) {
    if (!WRITE.test(lines[i])) continue;
    const deco = lines[i].trim();
    // 方法级注解：@RequirePerm 可能写在 @Post 上方，也可能紧跟在下方（本项目两种风格都有）
    const window = lines.slice(Math.max(0, i - 5), Math.min(lines.length, i + 6));
    const hasPerm = window.some((l) => /@RequirePerm\s*\(/.test(l));
    if (hasPerm || classPerm) continue;
    // 找方法名：往下的声明行（跳过以 @ 开头的注解行）
    let name = '';
    for (let k = i + 1; k < Math.min(lines.length, i + 8); k++) {
      const t = lines[k].trim();
      if (!t || t.startsWith('@') || t.startsWith('//') || t.startsWith('*')) continue;
      const m = /(?:async\s+)?([A-Za-z_$][\w$]*)\s*\(/.exec(t);
      if (m) { name = m[1]; break; }
    }
    // 找路由路径：装饰器里的第一个路径字符串（排除注解名本身）
    const pm = /['"]([^'"]*)['"]/.exec(deco);
    const rel = path.relative(path.join(root, '..'), file).replace(/\\/g, '/');
    const key = rel + '#' + name;
    rows.push({
      file: rel,
      line: i + 1,
      method: (WRITE.exec(deco) || [])[1] || '',
      route: pm ? pm[1] : '',
      fn: name,
      key,
      registered: Object.prototype.hasOwnProperty.call(baseline, key),
      reason: baseline[key] || '',
    });
  }
}

const fresh = rows.filter((r) => !r.registered);
const known = rows.filter((r) => r.registered);
// 白名单里登记了、但代码里已经找不到对应方法的项：提醒清理，避免白名单越积越脏
const keysNow = new Set(rows.map((r) => r.key));
const stale = Object.keys(baseline).filter((k) => !keysNow.has(k));

const fmt = (r) => (r.registered ? '[已登记]' : '[未登记]') + ' ' + r.method.toUpperCase().padEnd(6) + ' ' +
  (r.route || '(类级路由)').padEnd(26) + ' ' + r.fn.padEnd(24) + ' ' + r.file + ':' + r.line;

const outPath = path.join(__dirname, 'perm-audit-report.txt');
const header = '# 写接口未声明 @RequirePerm 清单（' + new Date().toISOString().slice(0, 19) + '）\n' +
  '# 共 ' + rows.length + ' 个；其中未登记 ' + fresh.length + ' 个、已登记 ' + known.length + ' 个\n\n';
const body = rows.map((r, i) => (i + 1).toString().padStart(3) + '. ' + fmt(r)).join('\n');
const tail = (fresh.length ? '\n\n# 未登记（需加 @RequirePerm，或登记进白名单并写明理由）\n' +
  fresh.map((r) => '#   ' + r.file + '#' + r.fn + '  ' + r.method.toUpperCase() + ' ' + (r.route || '(类级路由)')).join('\n') : '') +
  (stale.length ? '\n\n# 白名单里的失效登记（代码里已找不到这个方法，建议删掉）\n' +
    stale.map((k) => '#   ' + k).join('\n') : '');

fs.writeFileSync(outPath, header + body + tail + '\n', 'utf8');

console.log(header);
if (fresh.length) {
  console.log('未登记的写接口（' + fresh.length + ' 个，需要处理）：');
  for (const r of fresh) console.log('  ' + fmt(r));
} else {
  console.log('未登记的写接口：0 个（全部已加 @RequirePerm 或已登记白名单）');
}
console.log('\n已登记白名单：' + known.length + ' 个');
if (stale.length) console.log('白名单失效登记（建议删）：' + stale.length + ' 个 → ' + stale.join(', '));
console.log('明细已写入 ' + outPath);
console.log(fresh.length ? '\n结论：未通过（有 ' + fresh.length + ' 个写接口默认放行且未登记）' : '\n结论：通过');
process.exit(fresh.length ? 1 : 0);
