/**
 * 带参 GET 路由正向实测：从业务列表接口抓取真实 ID/单号，逐条回放 53 条带参 GET 路由。
 *
 * 与 all-routes.test.js 的分工：
 *   - all-routes：全量 463 条路由的鉴权与契约扫描（带参填 999999999，只验不崩）
 *   - 本文件：53 条带参 GET 用真实业务主键正向调用，验证「有数据、不 5xx、契约一致」
 *
 * 安全：全部为 GET 只读请求，不产生任何业务数据。
 * 运行：TEST_PASS=123456 npm run test:param-routes
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const BASE = (process.env.API_BASE || 'http://127.0.0.1:54619').replace(/\/$/, '');
const PASS = process.env.TEST_PASS || '';
const ROUTES = JSON.parse(fs.readFileSync(path.join(__dirname, 'routes.json'), 'utf8'));

// 只读列表接口 → 取其首条记录的真实主键，供带参路由回放
const SOURCES = [
  ['/api/members', 'id'], ['/api/products', 'id'], ['/api/orders', 'id'],
  ['/api/coupons', 'id'], ['/api/coupons/instances', 'id'], ['/api/stores', 'id'],
  ['/api/warehouses', 'id'], ['/api/price-changes', 'id'], ['/api/distributions', 'id'],
  ['/api/refunds', 'id'], ['/api/payment-methods', 'id'], ['/api/biz-scope/list', 'id'],
  ['/api/promotion/list', 'id'], ['/api/settle/statements', 'id'], ['/api/suppliers', 'id'],
  ['/api/purchase-orders', 'id'], ['/api/purchase-receipts', 'id'], ['/api/purchase-returns', 'id'],
  ['/api/stock-checks', 'id'], ['/api/timescard/templates', 'id'], ['/api/timescard/cards', 'id'],
  ['/api/wholesale/orders', 'id'], ['/api/wholesale/returns', 'id'], ['/api/distribution-requests', 'id'],
];
const ID_BY_PREFIX = [
  ['/api/orders/', '/api/orders'], ['/api/members/', '/api/members'], ['/api/member/', '/api/members'],
  ['/api/coupons/', '/api/coupons'], ['/api/products/', '/api/products'], ['/api/refunds/', '/api/refunds'],
  ['/api/distributions/', '/api/distributions'], ['/api/distribution-requests/', '/api/distribution-requests'],
  ['/api/price-changes/', '/api/price-changes'], ['/api/promotion/', '/api/promotion/list'],
  ['/api/timescard/templates/', '/api/timescard/templates'], ['/api/timescard/cards/', '/api/timescard/cards'],
  ['/api/payment-methods/', '/api/payment-methods'], ['/api/biz-scope/', '/api/biz-scope/list'],
  ['/api/settle/', '/api/settle/statements'], ['/api/suppliers/', '/api/suppliers'],
  ['/api/purchase-orders/', '/api/purchase-orders'], ['/api/purchase-receipts/', '/api/purchase-receipts'],
  ['/api/purchase-returns/', '/api/purchase-returns'], ['/api/stock-checks/', '/api/stock-checks'],
  ['/api/wholesale/orders/', '/api/wholesale/orders'], ['/api/wholesale/returns/', '/api/wholesale/returns'],
];

async function req(method, url, token) {
  try {
    const r = await fetch(BASE + url, {
      method,
      headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}),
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

function isFault(r) {
  if (r.status >= 500 || r.status === 0) return true;
  if (r.body === null) return false; // PNG/Excel 导出
  return !('code' in r.body && 'message' in r.body);
}

let harvested = {};
let token = '';
const out = [];

test('0. 登录并抓取真实业务主键', { skip: !PASS }, async () => {
  const lr = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: '1002', password: PASS, clientId: 'PARAM-ROUTES' }),
    signal: AbortSignal.timeout(15000),
  });
  const lj = await lr.json();
  assert.equal(lj.code, 0, '登录失败: ' + JSON.stringify(lj));
  token = lj.data.token;

  for (const [url, key] of SOURCES) {
    const r = await req('GET', url, token);
    const d = r.body && r.body.data;
    const rec = Array.isArray(d) ? d[0] : (d && (d.records && d.records[0] || d.list && d.list[0]));
    if (rec) harvested[url] = rec;
  }
  assert.ok(harvested['/api/members'] && harvested['/api/products'] && harvested['/api/orders'],
    '无法从列表接口获取真实业务主键');
});

function fillReal(url) {
  const first = (src, key, fallback) => (harvested[src] && harvested[src][key] != null ? harvested[src][key] : fallback);
  return url.replace(/:([A-Za-z0-9_]+)/g, (_, name) => {
    if (name === 'memberId') return first('/api/members', 'id', 6);
    if (name === 'productId') return first('/api/products', 'id', 1);
    if (name === 'orderId') return first('/api/orders', 'id', 152);
    if (name === 'storeId') return first('/api/stores', 'id', 1);
    if (name === 'warehouseId') return first('/api/warehouses', 'id', 1);
    if (name === 'orderNo') return first('/api/orders', 'orderNo', 'XS001');
    if (name === 'extNo') return first('/api/refunds', 'externalRefundNo', 'EXT001');
    if (name === 'barcode') return first('/api/products', 'barcode', '6900000000001');
    if (name === 'code') return first('/api/payment-methods', 'code', 'wechat');
    if (name === 'no') return first('/api/price-changes', 'billNo', 'JG001');
    if (name === 'keyword') return first('/api/members', 'name', '会员');
    if (name === 'key') return 'overview';
    if (name === 'type') return 'product';
    if (name === 'id') {
      for (const [prefix, src] of ID_BY_PREFIX) {
        if (url.startsWith(prefix)) return first(src, 'id', 1);
      }
      return 1;
    }
    return 1;
  });
}

test('1. 全部带参 GET 路由：真实主键正向回放', { skip: !PASS }, async () => {
  const routes = ROUTES.filter((r) => r.method === 'GET' && r.hasParam);
  assert.equal(routes.length, 53, '带参 GET 路由数量应与源码解析一致');
  for (const rt of routes) {
    const url = fillReal(rt.path);
    const r = await req('GET', url, token);
    out.push({
      path: rt.path, url, status: r.status,
      code: r.body ? r.body.code : null,
      nonJson: r.body === null,
      fault: isFault(r),
      snippet: r.body === null ? r.text.slice(0, 40) : JSON.stringify(r.body).slice(0, 120),
    });
  }
  const bad = out.filter((x) => x.fault);
  const ok = out.filter((x) => x.code === 0).length;
  const nonJson = out.filter((x) => x.nonJson).length;
  console.log(`\n[带参 GET] 回放 ${out.length} 条：code=0 成功 ${ok}，业务提示 ${out.length - ok - nonJson - bad.length}，非JSON ${nonJson}，故障 ${bad.length}`);
  for (const x of bad) console.log(`  故障 ${x.url} -> HTTP ${x.status} ${x.snippet}`);
  assert.equal(bad.length, 0, `带参 GET 存在 ${bad.length} 条 5xx 或契约异常`);
  assert.ok(ok >= 20, `带参 GET 正向成功率过低：${ok}/${out.length}`);
});

test.after(() => {
  if (out.length) fs.writeFileSync(path.join(__dirname, 'param-routes-result.json'), JSON.stringify(out, null, 2), 'utf8');
});
