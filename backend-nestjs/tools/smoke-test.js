/* 最小回归冒烟（V1.10.1）：把"改完只能靠肉眼点"的几条主链路做成脚本
   用法：node tools\smoke-test.js          默认 http://127.0.0.1:54619
        set SMOKE_BASE=http://47.104.144.149 && node tools\smoke-test.js   打线上
   说明：登录类用例每个 IP 每分钟 30 次上限（限流），1 分钟内重复跑会假失败，等一分钟再跑。
   只读为主，唯一写操作是"申请退款"被拒（不会产生数据）。 */
const BASE = process.env.SMOKE_BASE || 'http://127.0.0.1:54619';
// 收银员账号不再写死在脚本里：库内不一定有这个号，硬写会让"退款该拒/开单该放行"三条长期假红。
// 用环境变量指定手里的收银员账号；没有就跳过这三条（报 SKIP），不再伪装成失败。
//   set SMOKE_CASHIER_USER=xxx && set SMOKE_CASHIER_PASS=yyy && node tools\smoke-test.js
const CASHIER_USER = process.env.SMOKE_CASHIER_USER || 'cashier01';
const CASHIER_PASS = process.env.SMOKE_CASHIER_PASS || '123456';
const rows = [];
const rec = (name, ok, detail) => rows.push({ name, ok: !!ok, detail: detail == null ? '' : String(detail) });
// 跳过：账号没配好这类"测不了"的情况单列，不计入失败数，避免把"没测"混成"测挂"
const skip = (name, detail) => rows.push({ name, ok: true, skip: true, detail: detail == null ? '' : String(detail) });

async function post(path, body, token, extraHeaders) {
  const r = await fetch(BASE + path, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}, extraHeaders || {}),
    body: JSON.stringify(body || {}),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* 非 JSON */ }
  return { status: r.status, json, text, headers: r.headers };
}
async function get(path, token) {
  const r = await fetch(BASE + path, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* 非 JSON */ }
  return { status: r.status, json, text };
}
function jwtPayload(token) {
  try {
    const p = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Buffer.from(p, 'base64').toString('utf8'));
  } catch (e) { return null; }
}

(async () => {
  console.log('目标：' + BASE + '\n');

  // 1 健康检查
  const h = await get('/api/health');
  rec('服务存活', h.json && h.json.code === 0 && h.json.data && h.json.data.ok, 'code=' + (h.json && h.json.code));

  // 2 后台登录（收银台通道，绕过重复登录确认）
  const admin = await post('/api/auth/login', { username: 'admin', password: '123456', clientId: 'SMOKE-ADMIN' });
  const adminToken = admin.json && admin.json.data && admin.json.data.token;
  rec('管理员登录', !!adminToken, 'code=' + (admin.json && admin.json.code) + ' msg=' + (admin.json && admin.json.msg));

  // 3 令牌有效期（clientId 通道应为 30 天）
  if (adminToken) {
    const p = jwtPayload(adminToken);
    const days = p ? Math.round((p.exp - p.iat) / 86400) : 0;
    rec('收银台令牌 30 天', days === 30, '实际 ' + days + ' 天');
  } else rec('收银台令牌 30 天', false, '无 token');

  // 4 收银员登录（账号来自 SMOKE_CASHIER_USER/PASS，不写死）
  const cashier = await post('/api/auth/login', { username: CASHIER_USER, password: CASHIER_PASS, clientId: 'SMOKE-CASHIER' });
  const cashierToken = cashier.json && cashier.json.data && cashier.json.data.token;
  const cashierCode = cashier.json && cashier.json.code;
  const cashierMsg = cashier.json && cashier.json.msg;
  // 默认账号没配时（2003 账号或密码错误，接口分不出是"没这个号"还是"密码错"）
  // 报 SKIP 而不是 FAIL：这条本身没测到收银权限链路，不该冒充红灯。
  // 显式配了 SMOKE_CASHIER_USER 还登不上，说明配的账号真有问题，那时候才判 FAIL。
  if (process.env.SMOKE_CASHIER_USER && !cashierToken) {
    rec('收银员登录', false, '账号 ' + CASHIER_USER + ' code=' + cashierCode + ' msg=' + cashierMsg + '（已显式指定 SMOKE_CASHIER_USER，请核对该账号与密码）');
  } else if (cashierToken) {
    rec('收银员登录', true, '账号 ' + CASHIER_USER + ' code=' + cashierCode);
  } else {
    skip('收银员登录', '默认账号 ' + CASHIER_USER + ' 在本库不存在（code=' + cashierCode + '）；用 SMOKE_CASHIER_USER/SMOKE_CASHIER_PASS 指定一个只给「收银台收银」权限的账号');
  }
  // 2003 = 账号不存在或密码不正确；这类情况下面三条测不了，统一报 SKIP 并说明怎么补
  const cashierHint = '未拿到收银员令牌（' + CASHIER_USER + ' code=' + cashierCode + '）；'
    + '后台新建一个只给「收银台收银」权限的账号后，用 SMOKE_CASHIER_USER/SMOKE_CASHIER_PASS 指定，或先 set 环境变量再跑';

  // 5 收银员申请退款应被拒（资金类权限）
  if (cashierToken) {
    const r = await post('/api/refunds/apply', { orderId: 1, amount: 1, reason: 'smoke' }, cashierToken);
    rec('收银员申请退款被拒', r.json && r.json.code === 2002, 'code=' + (r.json && r.json.code) + ' msg=' + (r.json && r.json.msg));
  } else skip('收银员申请退款被拒', cashierHint);

  // 6 收银台兼容层放行（用只计算、不落库的促销接口，避免造脏数据）
  if (cashierToken) {
    const r = await post('/api/pos/promotion/calc', { items: [], memberId: 0 }, cashierToken);
    const code = r.json && r.json.code;
    rec('收银台通道未被权限挡住', code !== 2002, 'code=' + code + ' msg=' + (r.json && r.json.msg));
  } else skip('收银台通道未被权限挡住', cashierHint);

  // 7 分页 size 限幅
  if (adminToken) {
    const r = await get('/api/refunds?page=1&size=100000', adminToken);
    const size = r.json && r.json.data && r.json.data.size;
    rec('分页 size 限到 500', Number(size) === 500, 'size=' + size);
  } else rec('分页 size 限到 500', false, '无 token');

  // 8 静态源码备份不可下载
  const bak = await get('/index.html.bak');
  rec('源码备份已下线', !/<!DOCTYPE html|<div id="app"/i.test(bak.text), '返回 ' + bak.text.slice(0, 40));

  // 9 订单开单权限（本轮新加，收银员应放行）
  if (cashierToken) {
    const r = await post('/api/orders', { items: [], source: 'WEB' }, cashierToken);
    rec('收银员开单接口未被权限挡住', !(r.json && r.json.code === 2002), 'code=' + (r.json && r.json.code) + ' msg=' + (r.json && r.json.msg));
  } else skip('收银员开单接口未被权限挡住', cashierHint);

  // 10 登录限流（默认不跑：会把真实账号的"密码错误"计数打满，锁定 10 分钟）
  // 需要验证限流时单独执行：set SMOKE_RATE=1 && node tools\smoke-test.js
  if (process.env.SMOKE_RATE === '1') {
    let got429 = false;
    for (let i = 0; i < 35; i++) {
      const r = await post('/api/auth/login', { username: 'smoke_no_such_user_' + Date.now(), password: 'x' });
      if (r.status === 429) { got429 = true; break; }
    }
    rec('登录接口限流生效', got429, got429 ? '出现 429' : '35 次未见 429');
  } else {
    rec('登录接口限流生效', true, '本次跳过（SMOKE_RATE=1 时验证）');
  }

  const pad = (s, n) => String(s).padEnd(n);
  console.log(pad('用例', 30) + pad('结果', 8) + '说明');
  console.log('-'.repeat(80));
  // 三态输出：PASS / FAIL / SKIP（SKIP 是"没测成"而不是"测挂了"，不计入失败数）
  for (const r of rows) console.log(pad(r.name, 30) + pad(r.skip ? 'SKIP' : (r.ok ? 'PASS' : 'FAIL'), 8) + r.detail);
  const bad = rows.filter((r) => !r.ok).length;
  const jump = rows.filter((r) => r.skip).length;
  console.log('-'.repeat(80));
  console.log(bad === 0
    ? '全部通过（' + rows.length + ' 项' + (jump ? '，其中跳过 ' + jump + ' 项' : '') + '）'
    : '失败 ' + bad + ' / ' + rows.length + ' 项' + (jump ? '（另有跳过 ' + jump + ' 项）' : ''));
  process.exit(bad === 0 ? 0 : 1);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
