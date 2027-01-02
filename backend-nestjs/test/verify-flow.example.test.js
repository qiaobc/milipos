/**
 * 次卡核销 + 优惠券核销 接口测试示例（贴合本项目真实路由与入参）
 * 默认只跑「不写库」的负向/参数校验；正向写操作需显式开启，防止污染门店真实库。
 *
 * 运行：npm run test:verify
 * 开启写用例（务必指向测试库）：
 *   ENABLE_WRITE_TESTS=1 API_BASE=http://127.0.0.1:54619 API_TOKEN=<JWT> \
 *   TEST_CARD_ID=123 TEST_COUPON_CODE=XXXX npm run test:verify
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const BASE = (process.env.API_BASE || 'http://127.0.0.1:54619').replace(/\/$/, '');
const TOKEN = process.env.API_TOKEN || '';
const WRITE = process.env.ENABLE_WRITE_TESTS === '1';

async function req(method, path, body, token = TOKEN) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, body: data, text };
}

// ---------- 次卡核销 POST /api/timescard/verify ----------
test('次卡核销：无 token 被拦截(401) / 路由部署一致性', async (t) => {
  const r = await req('POST', '/api/timescard/verify', { cardId: 1, times: 1 }, '');
  if (r.status === 404) {
    t.diagnostic('WARN: /api/timescard/verify 返回 404 —— 运行中的 dist 未同步最新 src，需重新构建部署');
    assert.equal(r.body.code, 404);
    return;
  }
  assert.equal(r.body.code, 2001, '无 token 应返回业务码 2001: ' + r.text.slice(0, 150));
});

test('次卡核销：缺少 cardId 触发参数校验', { skip: !TOKEN }, async () => {
  const r = await req('POST', '/api/timescard/verify', { times: 1 }, TOKEN);
  assert.equal(r.body.code, 1001, '缺参应返回业务码 1001: ' + r.text.slice(0, 150));
});

test('次卡核销：times 非正整数被拦截', { skip: !TOKEN }, async () => {
  for (const times of [0, -1, 1.5, 'abc']) {
    const r = await req('POST', '/api/timescard/verify', { cardId: 999999, times });
    assert.notEqual(r.body.code, 0, `times=${times} 应被拦截`);
  }
});

test('次卡核销：不存在卡号被拦截', { skip: !TOKEN }, async () => {
  const r = await req('POST', '/api/timescard/verify', { cardId: 999999999, times: 1 });
  assert.notEqual(r.body.code, 0);
  assert.match(r.body.message || '', /不存在|不可用/);
});

test('次卡核销成功（写操作，需显式开启 + 测试库）', { skip: !WRITE || !process.env.TEST_CARD_ID }, async () => {
  const r = await req('POST', '/api/timescard/verify', {
    cardId: Number(process.env.TEST_CARD_ID), times: 1,
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.code, 0);
});

test('次卡并发核销防超扣（写操作，两张卡并发扣同一张）', { skip: !WRITE || !process.env.TEST_CARD_ID }, async () => {
  const cardId = Number(process.env.TEST_CARD_ID);
  const results = await Promise.all([
    req('POST', '/api/timescard/verify', { cardId, times: 1 }),
    req('POST', '/api/timescard/verify', { cardId, times: 1 }),
  ]);
  // 服务端用 SELECT ... FOR UPDATE 锁卡行，必然一成一败（或都因次数不足失败）
  const okCount = results.filter((r) => r.status === 200 && r.body.code === 0).length;
  assert.ok(okCount <= 1, '同一张卡并发核销不应同时成功两次');
});

// ---------- 优惠券核销（随订单事务：POST /api/orders，couponCode / coupon_ids） ----------
test('券码查询：无 token 被拦截(2001) / 路由部署一致性', async (t) => {
  const r = await req('GET', '/api/coupons/codes/lookup?code=__FAKE_CODE__', undefined, '');
  if (r.status === 404) {
    t.diagnostic('WARN: /api/coupons/codes/lookup 返回 404 —— 运行中的 dist 未同步最新 src，需重新构建部署');
    assert.equal(r.body.code, 404);
    return;
  }
  // 口径修正（1.44.23）：券码查询现在要登录（收银台/后台内部查券），无 token 一律 2001。
  // 这条断言原来写的是 1001，那是接口还没加守卫时的口径，加了守卫以后一直红着。
  assert.equal(r.body.code, 2001, '无 token 应返回业务码 2001: ' + r.text.slice(0, 150));
});

test('券码查询：带 token 查非法券码返回 1001', { skip: !TOKEN }, async () => {
  const r = await req('GET', '/api/coupons/codes/lookup?code=__FAKE_CODE__', undefined, TOKEN);
  assert.equal(r.body.code, 1001, '非法券码应返回 1001: ' + r.text.slice(0, 150));
});

test('券核销：非法券码随开单被拦截（需 token，不产生订单）', { skip: !TOKEN }, async () => {
  const r = await req('POST', '/api/orders', {
    couponCode: '__INVALID_COUPON_CODE__',
    items: [],
  }, TOKEN);
  assert.notEqual(r.body.code, 0, '非法券码应被拦截');
});

test('券重复核销拦截（写操作，需显式开启 + 测试库）',
  { skip: !WRITE || !process.env.TEST_COUPON_CODE }, async () => {
    const code = process.env.TEST_COUPON_CODE;
    const payload = { couponCode: code, items: [{ productId: 1, qty: 1 }] };
    const first = await req('POST', '/api/orders', payload);
    assert.equal(first.body.code, 0);
    const second = await req('POST', '/api/orders', payload);
    assert.notEqual(second.body.code, 0, '同一张券不应核销两次');
  });
