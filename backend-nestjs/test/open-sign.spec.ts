/**
 * 开放接口签名工具单测（纯函数，不连库、不启服务）。
 * 覆盖：签名正例 / 改任意一段即失效 / 时间窗 / IP 白名单 / 授权门店三条口径 / 能力范围。
 */
import {
  canonicalString, signRequest, verifySign, checkTs, ipAllowed,
  parseStoreList, parseScopeList, scopeAllows, resolveStore, sha256Hex,
  EMPTY_BODY_SHA256, clientIpOf, signedPathOf,
} from '../src/modules/open/open-sign.util';

const SECRET = 'test-secret-0123456789';
const PATH = '/api/open/v1/products?page=1&size=50';

describe('开放接口：签名', () => {
  const ts = '1767000000';
  const nonce = 'n0nce1234567890';

  it('正确签名通过', () => {
    const sign = signRequest(SECRET, 'GET', PATH, ts, nonce);
    expect(verifySign(SECRET, 'GET', PATH, ts, nonce, '', sign)).toBe(true);
  });

  it('待签串是五段换行拼接，GET 末段为空串的 SHA256', () => {
    expect(EMPTY_BODY_SHA256).toBe(sha256Hex(''));
    expect(canonicalString('get', PATH, ts, nonce, EMPTY_BODY_SHA256)).toBe(
      ['GET', PATH, ts, nonce, EMPTY_BODY_SHA256].join('\n'),
    );
  });

  it('改路径 / 改时间戳 / 改随机串 / 改方法 都验不过', () => {
    const sign = signRequest(SECRET, 'GET', PATH, ts, nonce);
    expect(verifySign(SECRET, 'GET', '/api/open/v1/stocks', ts, nonce, '', sign)).toBe(false);
    expect(verifySign(SECRET, 'GET', PATH, '1767000001', nonce, '', sign)).toBe(false);
    expect(verifySign(SECRET, 'GET', PATH, ts, 'other-nonce', '', sign)).toBe(false);
    expect(verifySign(SECRET, 'POST', PATH, ts, nonce, '', sign)).toBe(false);
  });

  it('查询串参与签名：偷偷改 storeId 会被发现', () => {
    const sign = signRequest(SECRET, 'GET', PATH, ts, nonce);
    expect(verifySign(SECRET, 'GET', '/api/open/v1/products?page=1&size=50&storeId=9', ts, nonce, '', sign)).toBe(false);
  });

  it('带报文时用报文摘要，报文被改则失败', () => {
    const body = '{"a":1}';
    const sign = signRequest(SECRET, 'POST', PATH, ts, nonce, body);
    expect(verifySign(SECRET, 'POST', PATH, ts, nonce, body, sign)).toBe(true);
    expect(verifySign(SECRET, 'POST', PATH, ts, nonce, '{"a":2}', sign)).toBe(false);
  });

  it('换密钥验不过', () => {
    const sign = signRequest(SECRET, 'GET', PATH, ts, nonce);
    expect(verifySign('another-secret', 'GET', PATH, ts, nonce, '', sign)).toBe(false);
  });

  it('签名格式不对直接 false（不进入比较）', () => {
    expect(verifySign(SECRET, 'GET', PATH, ts, nonce, '', 'abc')).toBe(false);
    expect(verifySign(SECRET, 'GET', PATH, ts, nonce, '', '')).toBe(false);
    // 大写 hex 也认（统一转小写再比），但长度必须是 64
    const sign = signRequest(SECRET, 'GET', PATH, ts, nonce);
    expect(verifySign(SECRET, 'GET', PATH, ts, nonce, '', sign.toUpperCase())).toBe(true);
  });
});

describe('开放接口：时间窗', () => {
  const now = 1767000000 * 1000;

  it('10 位秒级且在当前时刻通过', () => {
    expect(checkTs('1767000000', now).ok).toBe(true);
  });

  it('漂移 4 分钟仍在窗内，6 分钟被拒', () => {
    expect(checkTs(String(1767000000 - 240), now).ok).toBe(true);
    expect(checkTs(String(1767000000 - 360), now).ok).toBe(false);
    expect(checkTs(String(1767000000 + 360), now).ok).toBe(false);
  });

  it('毫秒时间戳与乱填都按格式错处理，提示写清楚', () => {
    const r = checkTs('1767000000123', now);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('10 位');
    expect(checkTs('', now).ok).toBe(false);
    expect(checkTs('abc', now).ok).toBe(false);
  });
});

describe('开放接口：IP 白名单', () => {
  it('空清单不限制', () => {
    expect(ipAllowed('1.2.3.4', '')).toBe(true);
    expect(ipAllowed('1.2.3.4', null)).toBe(true);
  });

  it('精确匹配与前缀通配', () => {
    expect(ipAllowed('1.2.3.4', '5.6.7.8, 1.2.3.4')).toBe(true);
    expect(ipAllowed('192.168.1.20', '192.168.1.*')).toBe(true);
    expect(ipAllowed('192.168.2.20', '192.168.1.*')).toBe(false);
  });

  it('取不到 IP 时不放行（有白名单的情况下）', () => {
    expect(ipAllowed('', '1.2.3.4')).toBe(false);
  });

  it('来访 IP 优先级：X-Real-IP > XFF 最后一段 > req.ip', () => {
    expect(clientIpOf({ headers: { 'x-real-ip': '9.9.9.9', 'x-forwarded-for': '1.1.1.1, 2.2.2.2' }, ip: '3.3.3.3' })).toBe('9.9.9.9');
    expect(clientIpOf({ headers: { 'x-forwarded-for': '1.1.1.1, 2.2.2.2' }, ip: '3.3.3.3' })).toBe('2.2.2.2');
    expect(clientIpOf({ headers: {}, ip: '3.3.3.3' })).toBe('3.3.3.3');
  });
});

describe('开放接口：授权门店口径（用户 2026-12-28 拍板）', () => {
  it('未登记授权门店 = 全部门店：带就查那家，不带就是全部视角', () => {
    expect(resolveStore([], 0)).toMatchObject({ ok: true, storeId: 0 });
    expect(resolveStore([], 2)).toMatchObject({ ok: true, storeId: 2 });
  });

  it('只授权 1 家：不带自动落这家，带了不是这家就 403', () => {
    expect(resolveStore([1], 0)).toMatchObject({ ok: true, storeId: 1 });
    expect(resolveStore([1], 1)).toMatchObject({ ok: true, storeId: 1 });
    expect(resolveStore([1], 2)).toMatchObject({ ok: false, code: 2002 });
  });

  it('授权多家：必须显式带 storeId，不在范围 403', () => {
    expect(resolveStore([1, 2], 0)).toMatchObject({ ok: false, code: 1001 });
    expect(resolveStore([1, 2], 2)).toMatchObject({ ok: true, storeId: 2 });
    expect(resolveStore([1, 2], 3)).toMatchObject({ ok: false, code: 2002 });
  });
});

describe('开放接口：能力与解析', () => {
  it('能力：空或 * 表示全部', () => {
    expect(scopeAllows(parseScopeList(''), 'product.read')).toBe(true);
    expect(scopeAllows(parseScopeList('*'), 'order.read')).toBe(true);
    expect(scopeAllows(parseScopeList('stock.read'), 'product.read')).toBe(false);
    expect(scopeAllows(parseScopeList('stock.read, product.read'), 'product.read')).toBe(true);
  });

  it('门店清单：脏数据丢掉，去重保序', () => {
    expect(parseStoreList('1,2,2,abc,0,-3, 3')).toEqual([1, 2, 3]);
    expect(parseStoreList('')).toEqual([]);
    expect(parseStoreList('[1,2]')).toEqual([1, 2]);
  });

  it('签名路径取原始 URL（含 /api 前缀与查询串）', () => {
    expect(signedPathOf({ originalUrl: '/api/open/v1/stocks?page=2' })).toBe('/api/open/v1/stocks?page=2');
    expect(signedPathOf({ url: '/api/open/v1/stocks' })).toBe('/api/open/v1/stocks');
  });
});
