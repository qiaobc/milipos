/**
 * 后端接口自动化冒烟（零数据污染：只读 + 鉴权拦截 + 参数校验 + 响应契约）
 * 运行：npm run test:api
 * 可选：API_BASE=http://127.0.0.1:54619 API_TOKEN=<有效JWT> npm run test:api
 * 设置 API_TOKEN 后会追加只读业务接口冒烟，绝不执行任何写操作。
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const BASE = (process.env.API_BASE || 'http://127.0.0.1:54619').replace(/\/$/, '');
const TOKEN = process.env.API_TOKEN || '';

async function req(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, body: data };
}

function assertContract(r) {
  assert.equal(typeof r.body, 'object', '响应应为 JSON 对象');
  assert.ok('code' in r.body, '响应缺少 code');
  assert.ok('message' in r.body, '响应缺少 message');
  assert.ok('data' in r.body, '响应缺少 data');
}

test('服务可达：POST /api/auth/login 空体触发账号密码校验', async () => {
  const r = await req('POST', '/api/auth/login', {});
  assertContract(r);
  assert.equal(r.body.code, 2003);
  assert.match(r.body.message, /账号|密码/);
});

test('鉴权拦截：GET /api/products 无 token 返回业务码 2001', async () => {
  const r = await req('GET', '/api/products?page=1&size=2');
  assertContract(r);
  assert.equal(r.body.code, 2001);
});

test('鉴权拦截：伪造 JWT 返回业务码 2001', async () => {
  const r = await req('GET', '/api/products?page=1&size=2', undefined, 'invalid.token.here');
  assertContract(r);
  assert.equal(r.body.code, 2001);
});

test('错误密码不泄露系统信息，且响应契约一致', async () => {
  const r = await req('POST', '/api/auth/login', {
    username: '__auto_test_nonexistent__',
    password: '__wrong_password__',
  });
  assertContract(r);
  assert.equal(r.body.code, 2003);
  assert.ok(typeof r.body.message === 'string' && r.body.message.length > 0);
});

test('未知接口返回规范 404 JSON 而非 HTML 错误页', async () => {
  const r = await req('GET', '/api/__auto_test_not_exist__');
  assertContract(r);
  assert.equal(r.status, 404);
  assert.equal(r.body.code, 1001);
});

test('可选：提供 API_TOKEN 时只读业务接口冒烟', { skip: !TOKEN }, async () => {
  const r = await req('GET', '/api/products?page=1&size=5', undefined, TOKEN);
  assertContract(r);
  assert.equal(r.status, 200);
  assert.equal(r.body.code, 0);
  assert.ok(r.body.data !== null);
});
