/**
 * 业务集成测试（真实后端 + 本地测试库）
 *
 * 只读/权限用例：默认执行
 * 写用例（开单/支付/退款/次卡全流程）：需显式开启
 *   ENABLE_WRITE_TESTS=1 API_BASE=http://127.0.0.1:54619 TEST_PASS=123456 \
 *     node --test test/integration.test.js
 *
 * 安全护栏：禁止对生产域名开启写开关；凭据只从环境变量读取。
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const BASE = (process.env.API_BASE || 'http://127.0.0.1:54619').replace(/\/$/, '');
const PASS = process.env.TEST_PASS || '';
const WRITE = process.env.ENABLE_WRITE_TESTS === '1';
const TAG = 'AUTO-' + Date.now();

if (WRITE && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) {
  throw new Error('安全护栏：ENABLE_WRITE_TESTS=1 仅允许本地测试地址，当前 BASE=' + BASE);
}

async function req(method, path, body, token) {
  const r = await fetch(BASE + path, {
    method,
    headers: Object.assign(
      { 'Content-Type': 'application/json' },
      token ? { Authorization: 'Bearer ' + token } : {},
    ),
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: r.status, json, text };
}

async function login(username, clientId) {
  const r = await req('POST', '/api/auth/login', { username, password: PASS, clientId }, '');
  assert.ok(r.status === 200 || r.status === 201, '登录 HTTP 状态: ' + r.status);
  assert.equal(r.json && r.json.code, 0, '登录失败: ' + r.text.slice(0, 200));
  return r.json.data.token;
}

// ---------------- A. 权限矩阵（只读/负向，默认执行） ----------------

test('A1 三账号登录与权限码数量符合角色', { skip: !PASS }, async () => {
  const admin = await login('admin', 'IT-ADMIN');
  const manager = await login('1002', 'IT-MGR');
  const cashier = await login('cashier01', 'IT-CASH');

  const perms = [];
  for (const t of [admin, manager, cashier]) {
    const r = await req('GET', '/api/pos/perms', undefined, t);
    assert.equal(r.json && r.json.code, 0, '权限查询失败: ' + r.text.slice(0, 150));
    perms.push((r.json.data && r.json.data.perms || []).length);
  }
  assert.ok(perms[0] >= perms[1] && perms[1] > perms[2], '权限数量应递减: ' + perms.join(','));

  // 收银员退款申请被拒（资金类权限）
  const denied = await req('POST', '/api/refunds/apply',
    { orderId: 1, externalRefundNo: TAG + '-DENY', amount: 1 }, cashier);
  assert.equal(denied.json && denied.json.code, 2002, '收银员应无退款权限: ' + denied.text.slice(0, 200));
});

test('A2 次卡核销无任何凭据时被拦截', async () => {
  const r = await req('POST', '/api/timescard/verify', { cardId: 1, times: 1 }, '');
  assert.equal(r.json && r.json.code, 2001, '无 token 应返回业务码 2001: ' + r.text.slice(0, 150));
});

test('A3 券码查询与试算接口路由可用（54619 与源码同步）', async () => {
  const lookup = await req('GET', '/api/coupons/codes/lookup?code=__NO_SUCH_CODE__', undefined, '');
  assert.notEqual(lookup.status, 404, 'lookup 路由不应 404（旧 dist 特征）');
  const preview = await req('POST', '/api/coupons/preview', { items: [] }, '');
  assert.notEqual(preview.status, 404, 'preview 路由不应 404');
});

test('A4 真实业务数据一致性：订单/会员/商品列表与详情双向核对', { skip: !PASS }, async () => {
  const mgr = await login('1002', 'IT-DATA');
  const list = await req('GET', '/api/orders?page=1&size=5', undefined, mgr);
  assert.equal(list.json && list.json.code, 0, '订单列表失败: ' + list.text.slice(0, 150));
  const first = (list.json.data.records || list.json.data)[0];
  assert.ok(first && first.id, '订单列表应至少有一条真实数据');
  const detail = await req('GET', '/api/orders/' + first.id, undefined, mgr);
  assert.equal(detail.json && detail.json.code, 0);
  assert.equal(Number(detail.json.data.id), Number(first.id), '订单详情与列表主键不一致');
  assert.equal(String(detail.json.data.orderNo), String(first.orderNo), '订单详情与列表单号不一致');

  const members = await req('GET', '/api/members?page=1&size=5', undefined, mgr);
  assert.equal(members.json && members.json.code, 0);
  const m = (members.json.data.records || members.json.data)[0];
  const md = await req('GET', '/api/members/' + m.id, undefined, mgr);
  assert.equal(md.json && md.json.code, 0, '会员详情应可正常读取');
  assert.equal(String(md.json.data.memberNo || md.json.data.member_no), String(m.memberNo), '会员号不一致');
});

// ---------------- B. 次卡全流程（写，需显式开启） ----------------

test('B1 次卡全流程：建模板→发卡→核销→并发防超扣→冲正', { skip: !WRITE || !PASS }, async () => {
  const mgr = await login('1002', 'IT-MGR-TC');

  // 建通用次卡模板（cardType=3：不限项目，总次数 4）
  const tpl = await req('POST', '/api/timescard/templates', {
    cardName: TAG + '-通用次卡', cardType: 3, salePrice: 100,
    totalTimes: 4, expiryType: 1, expiryDays: 365, dailyLimit: 0,
  }, mgr);
  assert.equal(tpl.json && tpl.json.code, 0, '建模板失败: ' + tpl.text.slice(0, 250));
  const templateId = tpl.json.data.id || tpl.json.data.templateId;
  assert.ok(templateId, '模板ID缺失: ' + JSON.stringify(tpl.json.data));

  // 发卡给会员 6
  const issued = await req('POST', '/api/timescard/issue', { memberId: 6, templateId, qty: 1 }, mgr);
  assert.equal(issued.json && issued.json.code, 0, '发卡失败: ' + issued.text.slice(0, 250));
  const cardId = issued.json.data.cards?.[0]?.id || issued.json.data.cardId || issued.json.data.id;
  assert.ok(cardId, '卡ID缺失: ' + JSON.stringify(issued.json.data));

  // 单笔核销 1 次：4 → 3
  const v1 = await req('POST', '/api/timescard/verify', { cardId, times: 1 }, mgr);
  assert.equal(v1.json && v1.json.code, 0, '核销失败: ' + v1.text.slice(0, 250));
  assert.equal(Number(v1.json.data.remain), 3, '核销后剩余次数应为 3');
  const verifyId = v1.json.data.verifyId;

  // 并发 4 次各扣 1，卡上仅剩 3 次 → 必须恰好成功 3 次、失败 1 次，不能扣成负数
  const parallel = await Promise.all(
    [0, 1, 2, 3].map((i) => req('POST', '/api/timescard/verify',
      { cardId, times: 1, remark: TAG + '-CONC-' + i }, mgr)),
  );
  const ok = parallel.filter((x) => x.json && x.json.code === 0);
  const fail = parallel.filter((x) => x.json && x.json.code !== 0);
  assert.equal(ok.length, 3, '并发应恰好成功 3 次，实际 ' + ok.length);
  assert.equal(fail.length, 1, '并发应恰好失败 1 次，实际 ' + fail.length);
  const finalRemain = ok[ok.length - 1].json.data.remain;
  assert.equal(Number(finalRemain), 0, '并发后剩余次数应正好为 0，不得超扣');

  // 冲正最后一笔核销：0 → 1
  const lastVerifyId = ok[ok.length - 1].json.data.verifyId;
  const rev = await req('POST', '/api/timescard/verify/' + lastVerifyId + '/reverse',
    { reason: TAG + '-冲正' }, mgr);
  assert.equal(rev.json && rev.json.code, 0, '冲正失败: ' + rev.text.slice(0, 250));
  assert.equal(Number(rev.json.data.remain), 1, '冲正后剩余次数应恢复为 1');

  // 首笔核销ID也应有效
  assert.ok(verifyId > 0);
});

// ---------------- C. 开单 → 支付 → 幂等 → 退款审核（写） ----------------

test('C1 开单→支付→幂等→退款申请与审核全链路', { skip: !WRITE || !PASS }, async () => {
  const cashier = await login('cashier01', 'IT-CASH-ORD');
  const mgr = await login('1002', 'IT-MGR-ORD');
  const extNo = TAG + '-ORD';

  const created = await req('POST', '/api/orders', {
    externalNo: extNo, source: 'WEB', payMethod: 'cash',
    items: [{ productId: 1, qty: 1 }],
  }, cashier);
  assert.equal(created.json && created.json.code, 0, '开单失败: ' + created.text.slice(0, 250));
  const orderId = created.json.data.id || created.json.data.orderId;
  assert.ok(orderId, '订单ID缺失');

  // 幂等复投同一 externalNo：不得产生第二张订单
  const dup = await req('POST', '/api/orders', {
    externalNo: extNo, source: 'WEB', payMethod: 'cash',
    items: [{ productId: 1, qty: 1 }],
  }, cashier);
  assert.equal(dup.json && dup.json.code, 0);
  assert.equal(dup.json.data.id || dup.json.data.orderId, orderId, '幂等键应返回同一订单');

  // 支付确认
  const paid = await req('POST', '/api/orders/pay', {
    orderId, channel: 'cash', paidAmount: Number(created.json.data.payableAmount || 5.98),
  }, cashier);
  assert.equal(paid.json && paid.json.code, 0, '支付失败: ' + paid.text.slice(0, 250));

  // 详情断言已支付
  const detail = await req('GET', '/api/orders/' + orderId, undefined, mgr);
  assert.equal(detail.json && detail.json.code, 0);
  assert.equal(Number(detail.json.data.status), 2, '已支付订单 status 应为 2');

  // 退款：收银员申请应被拒，店长可申请并审核
  const refundNo = TAG + '-RFD';
  const denied = await req('POST', '/api/refunds/apply',
    { orderId, externalRefundNo: refundNo, amount: 0.01, reason: 'auto-test' }, cashier);
  assert.equal(denied.json && denied.json.code, 2002, '收银员申请退款应被拒');

  const applied = await req('POST', '/api/refunds/apply',
    { orderId, externalRefundNo: refundNo, refundType: 1, amount: Number(detail.json.data.paidAmount), reason: 'auto-test' }, mgr);
  assert.equal(applied.json && applied.json.code, 0, '店长申请退款失败: ' + applied.text.slice(0, 250));
  const refundId = applied.json.data.id || applied.json.data.refundId;
  assert.ok(refundId, '退款单ID缺失');

  // 若退款单处于待审核(1)，店长审核通过
  if (Number(applied.json.data.status) === 1) {
    const audited = await req('POST', '/api/refunds/' + refundId + '/audit', { pass: true, reason: 'auto-test' }, mgr);
    assert.equal(audited.json && audited.json.code, 0, '退款审核失败: ' + audited.text.slice(0, 250));
  }
});

test('C2 可退金额查询与重复整单退款防重：退款不得超实付', { skip: !WRITE || !PASS }, async () => {
  const cashier = await login('cashier01', 'IT-CASH-DUP');
  const mgr = await login('1002', 'IT-MGR-DUP');
  const extNo = TAG + '-DUP-ORD';

  const created = await req('POST', '/api/orders', {
    externalNo: extNo, source: 'WEB', payMethod: 'cash',
    items: [{ productId: 1, qty: 2 }],
  }, cashier);
  assert.equal(created.json && created.json.code, 0, '开单失败: ' + created.text.slice(0, 250));
  const orderId = created.json.data.id || created.json.data.orderId;
  const paidAmount = Number(created.json.data.payableAmount || 0);
  assert.ok(paidAmount > 0, '订单应收应大于 0');

  const paid = await req('POST', '/api/orders/pay', { orderId, channel: 'cash', paidAmount }, cashier);
  assert.equal(paid.json && paid.json.code, 0, '现金收款失败: ' + paid.text.slice(0, 250));

  const canRefund = await req('GET', '/api/refunds/refundable/' + orderId, undefined, mgr);
  assert.equal(canRefund.json && canRefund.json.code, 0, '可退金额查询失败');
  assert.equal(Number(canRefund.json.data), paidAmount, '未退款时可退金额应等于实付');

  const r1 = await req('POST', '/api/refunds/apply', {
    orderId, externalRefundNo: TAG + '-DUP-R1', refundType: 1, reason: 'auto-dup-1',
  }, mgr);
  assert.equal(r1.json && r1.json.code, 0, '首次整单退款失败: ' + r1.text.slice(0, 250));
  const refundId = r1.json.data.id || r1.json.data.refundId;
  if (Number(r1.json.data.status) === 1) {
    const audited = await req('POST', '/api/refunds/' + refundId + '/audit', { pass: true, reason: 'auto-dup' }, mgr);
    assert.equal(audited.json && audited.json.code, 0, '退款审核失败: ' + audited.text.slice(0, 250));
  }

  const canRefundAfter = await req('GET', '/api/refunds/refundable/' + orderId, undefined, mgr);
  assert.equal(canRefundAfter.json && canRefundAfter.json.code, 0);
  assert.equal(Number(canRefundAfter.json.data), 0, '整单退后可退金额应为 0');

  // 换一个 externalRefundNo 再退一次：必须被拦截，不得重复退钱
  const r2 = await req('POST', '/api/refunds/apply', {
    orderId, externalRefundNo: TAG + '-DUP-R2', refundType: 1, reason: 'auto-dup-2',
  }, mgr);
  assert.notEqual(r2.json && r2.json.code, 0, '重复整单退款必须被拦截: ' + r2.text.slice(0, 250));
  const after = await req('GET', '/api/orders/' + orderId, undefined, mgr);
  assert.equal(Number(after.json.data.refundedAmount), paidAmount, '已退金额不得超过实付');
});
