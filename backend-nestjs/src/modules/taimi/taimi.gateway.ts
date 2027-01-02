import * as http from 'http';
import * as https from 'https';
import * as crypto from 'crypto';

/**
 * 太米积分网关（复用太米商户后台的 Web 会话接口，非官方开放 API）
 *
 * 太米没有提供标准支付网关与异步回调：登录后台拿 cookie/token，再按手机号查会员、
 * 调 changeRemainPoint 扣减/退回积分。因此这里自己维护 cookie 罐、RSA 密码加密和
 * 页面 HTML 解析，全部集中在本文件，太米改版只改这里。
 */

export interface TaimiConfig {
  baseUrl: string;
  shopNo: string;
  username: string;
  password: string;
  /** 通道显示名（太米积分 / 鲸有米），只用于错误提示文案 */
  channelName?: string;
  /** 极少数机房证书链不全时才允许显式关校验；默认必须校验（2026-12-24 改） */
  insecureTls?: boolean;
}

/**
 * 错误性质（决定钱到底有没有动）
 * - biz      太米明确拒绝（积分不足、验证码错…）→ 一定没扣，可以重试
 * - auth     登录失效 → 没扣
 * - tls      证书校验失败 → 请求没发出去，没扣
 * - timeout / network / server / parse → **请求可能已经到达太米**，结果未知，不能当失败处理
 */
export type TaimiErrorKind = 'biz' | 'auth' | 'tls' | 'timeout' | 'network' | 'server' | 'parse';

export function taimiError(message: string, kind: TaimiErrorKind, extra: Record<string, any> = {}) {
  const e: any = new Error(message);
  e.kind = kind;
  e.uncertain = kind === 'timeout' || kind === 'network' || kind === 'server' || kind === 'parse';
  Object.assign(e, extra);
  return e;
}

export interface TaimiSession {
  cookies: string;   // JSON: {name: value}
  token: string;
  publicKey: string;
}

interface RawResponse { status: number; headers: http.IncomingHttpHeaders; body: Buffer; }

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

function cookieJar(cookieStr: string): Record<string, string> {
  try { const j = JSON.parse(cookieStr || '{}'); return j && typeof j === 'object' ? j : {}; } catch { return {}; }
}

function mergeCookies(jar: Record<string, string>, setCookie: string[] | undefined) {
  for (const c of setCookie || []) {
    const first = String(c).split(';')[0] || '';
    const i = first.indexOf('=');
    if (i <= 0) continue;
    const k = first.slice(0, i).trim();
    const v = first.slice(i + 1).trim();
    if (v) jar[k] = v; else delete jar[k];
  }
  return jar;
}

function cookieHeader(jar: Record<string, string>) {
  return Object.keys(jar).map((k) => `${k}=${jar[k]}`).join('; ');
}

function decodeEntities(s: string) {
  return String(s)
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
}

function stripTags(s: string) { return decodeEntities(String(s).replace(/<[^>]*>/g, ' ')); }

/** 把太米登录页给的公钥（多为裸 base64 DER）补成 PEM */
function toPem(key: string) {
  const k = String(key || '').trim();
  if (k.includes('BEGIN')) return k;
  const body = k.replace(/\s+/g, '').match(/.{1,64}/g)?.join('\n') || k;
  return `-----BEGIN PUBLIC KEY-----\n${body}\n-----END PUBLIC KEY-----`;
}

export class TaimiGateway {
  constructor(private readonly cfg: TaimiConfig, private readonly timeoutMs = 12000) {}

  /** 提示文案里的通道名：太米 / 鲸有米 */
  private get cn() { return this.cfg.channelName || '太米'; }

  private url(path: string) { return this.cfg.baseUrl.replace(/\/+$/, '') + path; }

  /** 原生 HTTP 请求：自己管 cookie、允许重定向、保持原始字节（验证码是图片） */
  private request(path: string, opts: {
    method?: 'GET' | 'POST'; jar?: Record<string, string>; form?: Record<string, any>;
    headers?: Record<string, string>; redirects?: number;
  } = {}): Promise<RawResponse> {
    const method = opts.method || 'GET';
    const form = opts.form ? Object.keys(opts.form)
      .filter((k) => opts.form![k] !== '' && opts.form![k] != null)
      .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(opts.form![k]))}`)
      .join('&') : '';
    const headers: Record<string, any> = {
      'User-Agent': UA,
      'Accept': 'text/html,application/json,application/xhtml+xml,image/*,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      // 注意：不能给页面请求带 X-Requested-With，否则太米会返回 JSON 转义过的 HTML，
      // 公钥/令牌正则就取不到；AJAX 接口（登录、改积分）在各自调用处单独加这个头。
      ...(opts.headers || {}),
    };
    if (opts.jar && Object.keys(opts.jar).length) headers.Cookie = cookieHeader(opts.jar);
    if (form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
      headers['Content-Length'] = Buffer.byteLength(form);
    }
    const u = new URL(this.url(path));
    const mod = u.protocol === 'https:' ? https : http;
    // 默认严格校验证书：实测 gas.taimi100.com 是 DigiCert 完整链（verify 0），
    // 关掉校验等于把操作员密码、明文 pwd 和 cookie 暴露给任何中间人。
    // 只有配置里显式 insecure_tls=true 才放行（用于极端机房，后台会红字警告）。
    const strictTls = !this.cfg.insecureTls;
    return new Promise<RawResponse>((resolve, reject) => {
      const req = mod.request(u, {
        method, headers, timeout: this.timeoutMs,
        rejectUnauthorized: strictTls,
      } as any, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => {
          const loc = res.headers.location;
          const redirects = opts.redirects ?? 0;
          if (loc && res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && redirects < 3) {
            const jar = mergeCookies(opts.jar || {}, res.headers['set-cookie'] as any);
            const next = loc.startsWith('http') ? loc : new URL(loc, u).toString();
            const pathOnly = next.replace(/^https?:\/\/[^/]+/, '');
            this.request(pathOnly, { ...opts, jar, method: 'GET', form: undefined, redirects: redirects + 1 })
              .then(resolve, reject);
            return;
          }
          resolve({ status: res.statusCode || 500, headers: res.headers, body: Buffer.concat(chunks) });
        });
      });
      req.on('timeout', () => req.destroy(taimiError(`${this.cn}接口请求超时`, 'timeout')));
      req.on('error', (e: any) => {
        const code = String(e?.code || '');
        if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME|EPROTO/.test(code)) {
          reject(taimiError(`太米证书校验失败（${code}）：请修 CA 或显式开启 insecure_tls`, 'tls'));
          return;
        }
        if (/TIMEDOUT|ETIMEDOUT|ESOCKETTIMEDOUT/.test(code)) {
          reject(taimiError(`${this.cn}接口请求超时`, 'timeout'));
          return;
        }
        reject(taimiError(`${this.cn}接口不可达：` + (e?.message || e), 'network'));
      });
      if (form) req.write(form);
      req.end();
    });
  }

  private parseJson(res: RawResponse): any {
    const text = res.body.toString('utf8').trim();
    try { return JSON.parse(text); } catch { return null; }
  }

  /** 太米有时会把 HTML 装在 JSON 字符串里返回（转义过），这里统一还原成原始 HTML */
  private htmlOf(res: RawResponse): string {
    const text = res.body.toString('utf8').trim();
    if (text.startsWith('"')) {
      try { const v = JSON.parse(text); if (typeof v === 'string') return v; } catch { /* ignore */ }
    }
    return text;
  }

  /** 登录页：拿公钥 + __token__，并把初始 cookie 写回 jar */
  async openLoginPage(jar: Record<string, string>) {
    const pick = (html: string) => {
      const pub = html.match(/<input[^>]*id="publicKey"[^>]*>/i) || html.match(/id='publicKey'[^>]*/i);
      const tok = html.match(/<input[^>]*name="__token__"[^>]*>/i);
      const valueOf = (tag?: string) => {
        if (!tag) return '';
        const m = tag.match(/value="([^"]*)"/) || tag.match(/value='([^']*)'/);
        return m ? m[1] : '';
      };
      return { publicKey: valueOf(pub?.[0]), token: valueOf(tok?.[0]) };
    };

    let res = await this.request('/merchant/User/login', { jar });
    mergeCookies(jar, res.headers['set-cookie'] as any);
    let page = pick(this.htmlOf(res));
    // 兼容：太米对 AJAX 请求返回 JSON 包裹的 HTML，普通请求不行时换一种再试一次
    if (!page.publicKey || !page.token) {
      const res2 = await this.request('/merchant/User/login', {
        jar, headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
      mergeCookies(jar, res2.headers['set-cookie'] as any);
      page = pick(this.htmlOf(res2));
    }
    return page;
  }

  /** 图形验证码（必须复用登录页的 cookie） */
  async captcha(jar: Record<string, string>) {
    const res = await this.request(`/merchant/User/createVerifyCode?t=${Date.now()}`, { jar });
    mergeCookies(jar, res.headers['set-cookie'] as any);
    const mime = String(res.headers['content-type'] || 'image/png').split(';')[0];
    return { image: res.body.toString('base64'), mime };
  }

  /** 登录：密码用登录页 RSA 公钥 PKCS#1 加密后 base64 提交 */
  async login(jar: Record<string, string>, token: string, publicKey: string, verifyCode: string) {
    const encrypted = crypto.publicEncrypt(
      { key: toPem(publicKey), padding: crypto.constants.RSA_PKCS1_PADDING },
      Buffer.from(this.cfg.password, 'utf8'),
    ).toString('base64');
    const res = await this.request('/merchant/User/doLogin', {
      method: 'POST', jar,
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      form: {
        num: this.cfg.shopNo, username: this.cfg.username, password: encrypted,
        verify_code: verifyCode, remember_me: 1, __token__: token,
      },
    });
    mergeCookies(jar, res.headers['set-cookie'] as any);
    const raw = this.htmlOf(res);
    let json: any = null;
    try { json = JSON.parse(raw); } catch { json = null; }
    if (!json || typeof json !== 'object') {
      if (/验证码/.test(stripTags(raw))) throw new Error('图形验证码不正确，请刷新后重输');
      throw new Error(`${this.cn}登录失败：返回内容无法识别，可能页面已改版`);
    }
    if (Number(json.status) !== 1) throw taimiError(json.message || `${this.cn}登录失败`, 'biz');
    const data = json.data;
    let shopName = Array.isArray(data) ? String(data[0] ?? '') : (typeof data === 'string' ? data : '');
    // data 也可能是对象（{name/shop_name/...}），2026-12-24 补：以前只认数组/字符串，
    // 结果 shop_name 落了空，后台用「太米门店」兜底显示，看着像登录成功其实没取到店名
    if (!shopName && data && typeof data === 'object' && !Array.isArray(data)) {
      shopName = String((data as any).shop_name || (data as any).shopName || (data as any).name || (data as any).shop || '');
    }
    shopName = decodeEntities(shopName);
    if (!shopName) shopName = await this.resolveShopName(jar).catch(() => '');
    return { shopName };
  }

  /**
   * 从已登录页面取店铺名（doLogin 的 data 结构不稳时的兜底）。
   * 2026-12-24 实测：太米门店后台首页右上角是
   *   <span class="user-name">建斌石化-超级管理员</span>
   * 前半段就是门店名，后面是登录角色。登录返回的 data 里没有店名，所以主要靠这里。
   */
  async resolveShopName(jar: Record<string, string>): Promise<string> {
    const clean = (s: string) => decodeEntities(stripTags(s)).replace(/^[-\s]+|[-\s]+$/g, '').slice(0, 40);
    // 1) 首页右上角的「门店名-角色」
    try {
      const res = await this.request('/merchant/Admin/index', { jar });
      mergeCookies(jar, res.headers['set-cookie'] as any);
      const html = this.htmlOf(res);
      if (!this.isLoginExpired(res, this.parseJson(res))) {
        const m = html.match(/<span[^>]*class=["'][^"']*\buser-name\b[^"']*["'][^>]*>([\s\S]{1,80}?)<\/span>/i);
        if (m) {
          const raw = clean(m[1]);
          // 「建斌石化-超级管理员」→ 建斌石化；「某某店-店长」同理
          const parts = raw.split(/\s*[-－—_]\s*/).filter(Boolean);
          const name = (parts.length > 1 ? parts.slice(0, -1).join('-') : raw).trim();
          if (name) return name;
        }
      }
    } catch { /* 落到下面的会员列表页兜底 */ }
    // 2) 会员列表页的「店铺名称 / 店铺」文案
    const res = await this.request('/Merchant/Member/memberList', { jar });
    mergeCookies(jar, res.headers['set-cookie'] as any);
    const html = this.htmlOf(res);
    const pick = (re: RegExp) => {
      const m = html.match(re);
      return m ? clean(m[1]) : '';
    };
    return pick(/店铺名称[：:]\s*([^<\n]{2,40})/i)
      || pick(/店铺[：:]\s*([^<\n]{2,40})/i)
      || '';
  }

  private isLoginExpired(res: RawResponse, json: any) {
    if (json && Number(json.status) === 0) {
      const msg = String(json.message || '');
      // 「页面过期/令牌失效」是页面级 CSRF 令牌过期，cookie 还有效，重新取令牌即可，不算掉线
      if (/页面过期|令牌|token/i.test(msg)) return false;
      if (/过期|请登录|登录态|重新登录/.test(msg)) return true;
    }
    const html = this.htmlOf(res);
    // 会话失效时太米多半是 302 到登录页：登录页有 js_form / verify_code 输入框
    if (/id=["']?js_form["']?/i.test(html) || /name=["']?verify_code["']?/i.test(html)) return true;
    return html.includes('/merchant/User/login') && html.includes('doLogin');
  }

  /** 保活：访问一个需要登录的页面，顺带把太米续期后的 cookie 写回 jar */
  async ping(jar: Record<string, string>) {
    const res = await this.request('/Merchant/Member/memberList', { jar });
    mergeCookies(jar, res.headers['set-cookie'] as any);
    const json = this.parseJson(res);
    if (this.isLoginExpired(res, json)) return { ok: false };
    return { ok: true };
  }

  /** 按手机号查太米会员（解析会员列表 HTML 表格） */
  async findMember(session: TaimiSession, phone: string) {
    const jar = cookieJar(session.cookies);
    const res = await this.request(`/Merchant/Member/memberList?search_text=${encodeURIComponent(phone)}`, { jar });
    const json = this.parseJson(res);
    if (this.isLoginExpired(res, json)) throw Object.assign(new Error(`${this.cn}登录已失效，请到后台重新登录`), { sessionExpired: true });
    const html = this.htmlOf(res);
    // 表头列名→列号（太米改版会增减列，按列名定位比写死下标稳）
    const headRow = (html.match(/<tr[\s\S]*?<\/tr>/gi) || []).find((r) => /<th/i.test(r)) || '';
    const heads = (headRow.match(/<th[\s\S]*?<\/th>/gi) || []).map((x) => stripTags(x).replace(/\s/g, ''));
    const col = (name: string, fallback: number) => (heads.indexOf(name) >= 0 ? heads.indexOf(name) : fallback);
    const cName = col('昵称', 0);
    const cPhone = col('电话', 7);
    const cBalance = col('余额', 12);
    const cPoints = col('积分', 13);
    const cUsed = col('已使用积分', 14);
    const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    for (const row of rows) {
      const cells = (row.match(/<td[\s\S]*?<\/td>/gi) || []).map(stripTags);
      if (cells.length < 10) continue;
      // 手机号列不固定，直接在整行里找手机号，避免列错位
      const flat = cells.map((c) => c.replace(/\s/g, ''));
      const phoneIdx = flat.indexOf(phone);
      if (phoneIdx < 0) continue;
      const idMatch = row.match(/member_id\/(\d+)/i) || row.match(/data-id="(\d+)"/i);
      if (!idMatch) continue;
      // 太米表格常有复选框/展开列，导致 <td> 比 <th> 多一格；用手机号所在格做锚点校正偏移
      const offset = phoneIdx - cPhone;
      const at = (i: number) => cells[i + offset] || '';
      const num = (s: string) => Number(String(s || '0').replace(/[^\d.-]/g, '')) || 0;
      return {
        memberId: idMatch[1],
        name: at(cName) || '',
        phone,
        points: num(at(cPoints)),
        balance: num(at(cBalance)),
        usedPoints: num(at(cUsed)),
      };
    }
    throw new Error(`未查询到${this.cn}会员，请确认手机号已在${this.cn}开卡`);
  }

  /** 取会员列表页上的 CSRF 令牌（太米令牌按页面下发，登录时那份很快就过期） */
  private async pageToken(jar: Record<string, string>) {
    const res = await this.request('/Merchant/Member/memberList', { jar });
    const html = this.htmlOf(res);
    const m = html.match(/name=["']__token__["'][^>]*value=["']([^"']+)["']/i)
      || html.match(/value=["']([^"']+)["'][^>]*name=["']__token__["']/i);
    if (!m) throw Object.assign(new Error(`${this.cn}登录已失效，请到后台重新登录`), { sessionExpired: this.isLoginExpired(res, null) });
    return m[1];
  }

  /** 积分变更：reduce 扣减 / add 退回 */
  async changePoints(session: TaimiSession, memberId: string, points: number, type: 'reduce' | 'add', remark: string) {
    const jar = cookieJar(session.cookies);
    const send = (token: string) => this.request('/merchant/Member/changeRemainPoint', {
      method: 'POST', jar,
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      form: {
        modifyType: type,
        point: points.toFixed(2),
        remark: remark.slice(0, 100),
        memberId,
        pwd: this.cfg.password,
        time_expire_value: 0,
        time_expire_date: '',
        time_expire_month: 1,
        __token__: token,
      },
    });
    const parse = (res: RawResponse) => {
      const raw = this.htmlOf(res);
      try { return { res, raw, json: JSON.parse(raw) }; } catch { return { res, raw, json: null }; }
    };
    let token = await this.pageToken(jar);
    let r = parse(await send(token));
    // 令牌过期：重取一次再试
    if (r.json && Number(r.json.status) === 0 && /页面过期|令牌|token/i.test(String(r.json.message || ''))) {
      token = await this.pageToken(jar);
      r = parse(await send(token));
    }
    const { res, json } = r;
    // 5xx / 网关错误：请求可能已经落到太米，钱可能已经动了，必须按「未知」处理
    if (res.status >= 500) throw taimiError(`太米服务异常（HTTP ${res.status}），扣减结果未知`, 'server');
    if (!json || typeof json !== 'object') {
      throw taimiError(`${this.cn}返回内容无法识别，扣减结果未知（可能页面已改版）`, 'parse',
        { sessionExpired: this.isLoginExpired(res, null) });
    }
    if (this.isLoginExpired(res, json)) throw taimiError(`${this.cn}登录已失效，请到后台重新登录`, 'auth', { sessionExpired: true });
    if (Number(json.status) !== 1) throw taimiError(json.message || `${this.cn}积分变更失败`, 'biz');
    return { message: json.message || '成功' };
  }
}
