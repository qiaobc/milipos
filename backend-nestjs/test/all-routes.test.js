/**
 * 全量路由自动化扫描（463 条，来自源码 @Controller + @Get/@Post/@Put/@Delete/@Patch 解析）
 *
 * 两轮扫描：
 *   A. 无 token：全部 463 条 → 断言无 5xx、响应契约一致、记录鉴权状态
 *   B. 带 token：全部无路径参数 GET → 断言无 5xx、响应契约一致
 *
 * 安全：写操作一律不传 token、发空体，不产生业务数据；登录仅 1 次。
 * 运行：npm run test:routes
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const BASE = (process.env.API_BASE || 'http://127.0.0.1:54619').replace(/\/$/, '');
const PASS = process.env.TEST_PASS || '';
const ROUTES = JSON.parse(fs.readFileSync(path.join(__dirname, 'routes.json'), 'utf8'));
const CONCURRENCY = 8;
const results = { noToken: [], authGet: [] };

function fillParams(p) {
  return p.replace(/:([A-Za-z0-9_]+)/g, (_, name) =>
    /id|no|code|store|member/i.test(name) ? '999999999' : '__AUTO__');
}

async function req(method, url, token) {
  try {
    const r = await fetch(BASE + url, {
      method,
      headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}),
      body: method === 'GET' || method === 'DELETE' ? undefined : '{}',
      signal: AbortSignal.timeout(15000),
    });
    const text = await r.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* non-json */ }
    return { status: r.status, body, text };
  } catch (e) {
    return { status: 0, body: null, text: e.message };
  }
}

async function mapLimit(items, limit, fn) {
  let idx = 0;
  const out = new Array(items.length);
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

function isContract(r) {
  return r.body && typeof r.body === 'object' && 'code' in r.body && 'message' in r.body;
}
// 第三方支付回调使用自有协议（result_code / error_msg / sign），非统一响应契约
function isExternalProtocol(r) { return r.body && typeof r.body === 'object' && 'result_code' in r.body; }
// 非 JSON 响应（二维码 PNG / Excel 导出）属正常，单独归类
function isNonJson(r) { return r.body === null && r.status > 0 && r.status < 500; }
function is5xx(r) { return r.status >= 500 || r.status === 0; }
function isFault(r) { return is5xx(r) || (r.body !== null && !isContract(r) && !isExternalProtocol(r)); }

test('A. 全量 463 条路由：无 token 鉴权与契约扫描', async () => {
  const out = await mapLimit(ROUTES, CONCURRENCY, async (rt) => {
    const url = fillParams(rt.path);
    const r = await req(rt.method, url, '');
    return {
      method: rt.method, path: rt.path, controller: rt.controller,
      status: r.status, code: r.body ? r.body.code : null,
      contract: isContract(r), nonJson: isNonJson(r), is5xx: is5xx(r), fault: isFault(r),
      authBlocked: r.body && r.body.code === 2001,
      note: r.status === 0 ? r.text.slice(0, 80) : '',
    };
  });
  results.noToken = out;
  const bad = out.filter((x) => x.fault);
  const authBlocked = out.filter((x) => x.authBlocked).length;
  const nonJson = out.filter((x) => x.nonJson).length;
  console.log(`\n[A] 扫描 ${out.length} 条：鉴权拦截 ${authBlocked}，公开/其他 ${out.length - authBlocked}，非JSON ${nonJson}，故障 ${bad.length}`);
  if (bad.length) {
    console.log('异常明细（前 20）:');
    for (const x of bad.slice(0, 20)) console.log(`  ${x.method} ${x.path} -> HTTP ${x.status} code=${x.code} ${x.note}`);
  }
  assert.equal(bad.length, 0, `存在 ${bad.length} 条 5xx 或契约异常，见明细`);
});

test('B. 带 token 扫描全部无参数 GET 路由', { skip: !PASS }, async () => {
  // 单独登录取 token
  const lr = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: '1002', password: PASS, clientId: 'ROUTES-SCAN' }),
    signal: AbortSignal.timeout(15000),
  });
  const lj = await lr.json();
  assert.equal(lj.code, 0, '登录失败: ' + JSON.stringify(lj));
  const token = lj.data.token;

  const getRoutes = ROUTES.filter((r) => r.method === 'GET' && !r.hasParam);
  const out = await mapLimit(getRoutes, CONCURRENCY, async (rt) => {
    const r = await req('GET', rt.path, token);
    return {
      method: rt.method, path: rt.path, controller: rt.controller,
      status: r.status, code: r.body ? r.body.code : null,
      contract: isContract(r), nonJson: isNonJson(r), is5xx: is5xx(r), fault: isFault(r),
      note: r.status === 0 ? r.text.slice(0, 80) : '',
    };
  });
  results.authGet = out;
  const bad = out.filter((x) => x.fault);
  const ok = out.filter((x) => x.code === 0).length;
  const nonJson = out.filter((x) => x.nonJson).length;
  console.log(`\n[B] 扫描 ${out.length} 条无参 GET：code=0 成功 ${ok}，业务提示 ${out.length - ok - bad.length - nonJson}，非JSON ${nonJson}，故障 ${bad.length}`);
  if (bad.length) {
    console.log('异常明细（前 20）:');
    for (const x of bad.slice(0, 20)) console.log(`  ${x.method} ${x.path} -> HTTP ${x.status} code=${x.code} ${x.note}`);
  }
  assert.equal(bad.length, 0, `存在 ${bad.length} 条 5xx 或契约异常，见明细`);
});

test('C. 带参 GET 正向抽样：积分上下文返回业务数据', { skip: !PASS }, async () => {
  const lr = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: '1002', password: PASS, clientId: 'ROUTES-SCAN-C' }),
    signal: AbortSignal.timeout(15000),
  });
  const lj = await lr.json();
  const r = await req('GET', '/api/points/pos-context?memberId=6', lj.data.token);
  assert.equal(r.body && r.body.code, 0, '带 memberId 应返回正常: ' + r.text.slice(0, 200));
});

test.after(() => {
  const outFile = path.join(__dirname, 'all-routes-result.json');
  fs.writeFileSync(outFile, JSON.stringify(results, null, 2), 'utf8');
  console.log('\n完整扫描结果已写入:', outFile);
});
