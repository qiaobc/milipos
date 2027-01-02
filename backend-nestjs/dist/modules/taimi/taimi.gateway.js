"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.TaimiGateway = void 0;
exports.taimiError = taimiError;
const http = __importStar(require("http"));
const https = __importStar(require("https"));
const crypto = __importStar(require("crypto"));
function taimiError(message, kind, extra = {}) {
    const e = new Error(message);
    e.kind = kind;
    e.uncertain = kind === 'timeout' || kind === 'network' || kind === 'server' || kind === 'parse';
    Object.assign(e, extra);
    return e;
}
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
function cookieJar(cookieStr) {
    try {
        const j = JSON.parse(cookieStr || '{}');
        return j && typeof j === 'object' ? j : {};
    }
    catch {
        return {};
    }
}
function mergeCookies(jar, setCookie) {
    for (const c of setCookie || []) {
        const first = String(c).split(';')[0] || '';
        const i = first.indexOf('=');
        if (i <= 0)
            continue;
        const k = first.slice(0, i).trim();
        const v = first.slice(i + 1).trim();
        if (v)
            jar[k] = v;
        else
            delete jar[k];
    }
    return jar;
}
function cookieHeader(jar) {
    return Object.keys(jar).map((k) => `${k}=${jar[k]}`).join('; ');
}
function decodeEntities(s) {
    return String(s)
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
}
function stripTags(s) { return decodeEntities(String(s).replace(/<[^>]*>/g, ' ')); }
function toPem(key) {
    const k = String(key || '').trim();
    if (k.includes('BEGIN'))
        return k;
    const body = k.replace(/\s+/g, '').match(/.{1,64}/g)?.join('\n') || k;
    return `-----BEGIN PUBLIC KEY-----\n${body}\n-----END PUBLIC KEY-----`;
}
class TaimiGateway {
    cfg;
    timeoutMs;
    constructor(cfg, timeoutMs = 12000) {
        this.cfg = cfg;
        this.timeoutMs = timeoutMs;
    }
    get cn() { return this.cfg.channelName || '太米'; }
    url(path) { return this.cfg.baseUrl.replace(/\/+$/, '') + path; }
    request(path, opts = {}) {
        const method = opts.method || 'GET';
        const form = opts.form ? Object.keys(opts.form)
            .filter((k) => opts.form[k] !== '' && opts.form[k] != null)
            .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(opts.form[k]))}`)
            .join('&') : '';
        const headers = {
            'User-Agent': UA,
            'Accept': 'text/html,application/json,application/xhtml+xml,image/*,*/*;q=0.8',
            'Accept-Language': 'zh-CN,zh;q=0.9',
            ...(opts.headers || {}),
        };
        if (opts.jar && Object.keys(opts.jar).length)
            headers.Cookie = cookieHeader(opts.jar);
        if (form) {
            headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
            headers['Content-Length'] = Buffer.byteLength(form);
        }
        const u = new URL(this.url(path));
        const mod = u.protocol === 'https:' ? https : http;
        const strictTls = !this.cfg.insecureTls;
        return new Promise((resolve, reject) => {
            const req = mod.request(u, {
                method, headers, timeout: this.timeoutMs,
                rejectUnauthorized: strictTls,
            }, (res) => {
                const chunks = [];
                res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
                res.on('end', () => {
                    const loc = res.headers.location;
                    const redirects = opts.redirects ?? 0;
                    if (loc && res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && redirects < 3) {
                        const jar = mergeCookies(opts.jar || {}, res.headers['set-cookie']);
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
            req.on('error', (e) => {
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
            if (form)
                req.write(form);
            req.end();
        });
    }
    parseJson(res) {
        const text = res.body.toString('utf8').trim();
        try {
            return JSON.parse(text);
        }
        catch {
            return null;
        }
    }
    htmlOf(res) {
        const text = res.body.toString('utf8').trim();
        if (text.startsWith('"')) {
            try {
                const v = JSON.parse(text);
                if (typeof v === 'string')
                    return v;
            }
            catch { }
        }
        return text;
    }
    async openLoginPage(jar) {
        const pick = (html) => {
            const pub = html.match(/<input[^>]*id="publicKey"[^>]*>/i) || html.match(/id='publicKey'[^>]*/i);
            const tok = html.match(/<input[^>]*name="__token__"[^>]*>/i);
            const valueOf = (tag) => {
                if (!tag)
                    return '';
                const m = tag.match(/value="([^"]*)"/) || tag.match(/value='([^']*)'/);
                return m ? m[1] : '';
            };
            return { publicKey: valueOf(pub?.[0]), token: valueOf(tok?.[0]) };
        };
        let res = await this.request('/merchant/User/login', { jar });
        mergeCookies(jar, res.headers['set-cookie']);
        let page = pick(this.htmlOf(res));
        if (!page.publicKey || !page.token) {
            const res2 = await this.request('/merchant/User/login', {
                jar, headers: { 'X-Requested-With': 'XMLHttpRequest' },
            });
            mergeCookies(jar, res2.headers['set-cookie']);
            page = pick(this.htmlOf(res2));
        }
        return page;
    }
    async captcha(jar) {
        const res = await this.request(`/merchant/User/createVerifyCode?t=${Date.now()}`, { jar });
        mergeCookies(jar, res.headers['set-cookie']);
        const mime = String(res.headers['content-type'] || 'image/png').split(';')[0];
        return { image: res.body.toString('base64'), mime };
    }
    async login(jar, token, publicKey, verifyCode) {
        const encrypted = crypto.publicEncrypt({ key: toPem(publicKey), padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(this.cfg.password, 'utf8')).toString('base64');
        const res = await this.request('/merchant/User/doLogin', {
            method: 'POST', jar,
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
            form: {
                num: this.cfg.shopNo, username: this.cfg.username, password: encrypted,
                verify_code: verifyCode, remember_me: 1, __token__: token,
            },
        });
        mergeCookies(jar, res.headers['set-cookie']);
        const raw = this.htmlOf(res);
        let json = null;
        try {
            json = JSON.parse(raw);
        }
        catch {
            json = null;
        }
        if (!json || typeof json !== 'object') {
            if (/验证码/.test(stripTags(raw)))
                throw new Error('图形验证码不正确，请刷新后重输');
            throw new Error(`${this.cn}登录失败：返回内容无法识别，可能页面已改版`);
        }
        if (Number(json.status) !== 1)
            throw taimiError(json.message || `${this.cn}登录失败`, 'biz');
        const data = json.data;
        let shopName = Array.isArray(data) ? String(data[0] ?? '') : (typeof data === 'string' ? data : '');
        if (!shopName && data && typeof data === 'object' && !Array.isArray(data)) {
            shopName = String(data.shop_name || data.shopName || data.name || data.shop || '');
        }
        shopName = decodeEntities(shopName);
        if (!shopName)
            shopName = await this.resolveShopName(jar).catch(() => '');
        return { shopName };
    }
    async resolveShopName(jar) {
        const clean = (s) => decodeEntities(stripTags(s)).replace(/^[-\s]+|[-\s]+$/g, '').slice(0, 40);
        try {
            const res = await this.request('/merchant/Admin/index', { jar });
            mergeCookies(jar, res.headers['set-cookie']);
            const html = this.htmlOf(res);
            if (!this.isLoginExpired(res, this.parseJson(res))) {
                const m = html.match(/<span[^>]*class=["'][^"']*\buser-name\b[^"']*["'][^>]*>([\s\S]{1,80}?)<\/span>/i);
                if (m) {
                    const raw = clean(m[1]);
                    const parts = raw.split(/\s*[-－—_]\s*/).filter(Boolean);
                    const name = (parts.length > 1 ? parts.slice(0, -1).join('-') : raw).trim();
                    if (name)
                        return name;
                }
            }
        }
        catch { }
        const res = await this.request('/Merchant/Member/memberList', { jar });
        mergeCookies(jar, res.headers['set-cookie']);
        const html = this.htmlOf(res);
        const pick = (re) => {
            const m = html.match(re);
            return m ? clean(m[1]) : '';
        };
        return pick(/店铺名称[：:]\s*([^<\n]{2,40})/i)
            || pick(/店铺[：:]\s*([^<\n]{2,40})/i)
            || '';
    }
    isLoginExpired(res, json) {
        if (json && Number(json.status) === 0) {
            const msg = String(json.message || '');
            if (/页面过期|令牌|token/i.test(msg))
                return false;
            if (/过期|请登录|登录态|重新登录/.test(msg))
                return true;
        }
        const html = this.htmlOf(res);
        if (/id=["']?js_form["']?/i.test(html) || /name=["']?verify_code["']?/i.test(html))
            return true;
        return html.includes('/merchant/User/login') && html.includes('doLogin');
    }
    async ping(jar) {
        const res = await this.request('/Merchant/Member/memberList', { jar });
        mergeCookies(jar, res.headers['set-cookie']);
        const json = this.parseJson(res);
        if (this.isLoginExpired(res, json))
            return { ok: false };
        return { ok: true };
    }
    async findMember(session, phone) {
        const jar = cookieJar(session.cookies);
        const res = await this.request(`/Merchant/Member/memberList?search_text=${encodeURIComponent(phone)}`, { jar });
        const json = this.parseJson(res);
        if (this.isLoginExpired(res, json))
            throw Object.assign(new Error(`${this.cn}登录已失效，请到后台重新登录`), { sessionExpired: true });
        const html = this.htmlOf(res);
        const headRow = (html.match(/<tr[\s\S]*?<\/tr>/gi) || []).find((r) => /<th/i.test(r)) || '';
        const heads = (headRow.match(/<th[\s\S]*?<\/th>/gi) || []).map((x) => stripTags(x).replace(/\s/g, ''));
        const col = (name, fallback) => (heads.indexOf(name) >= 0 ? heads.indexOf(name) : fallback);
        const cName = col('昵称', 0);
        const cPhone = col('电话', 7);
        const cBalance = col('余额', 12);
        const cPoints = col('积分', 13);
        const cUsed = col('已使用积分', 14);
        const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
        for (const row of rows) {
            const cells = (row.match(/<td[\s\S]*?<\/td>/gi) || []).map(stripTags);
            if (cells.length < 10)
                continue;
            const flat = cells.map((c) => c.replace(/\s/g, ''));
            const phoneIdx = flat.indexOf(phone);
            if (phoneIdx < 0)
                continue;
            const idMatch = row.match(/member_id\/(\d+)/i) || row.match(/data-id="(\d+)"/i);
            if (!idMatch)
                continue;
            const offset = phoneIdx - cPhone;
            const at = (i) => cells[i + offset] || '';
            const num = (s) => Number(String(s || '0').replace(/[^\d.-]/g, '')) || 0;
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
    async pageToken(jar) {
        const res = await this.request('/Merchant/Member/memberList', { jar });
        const html = this.htmlOf(res);
        const m = html.match(/name=["']__token__["'][^>]*value=["']([^"']+)["']/i)
            || html.match(/value=["']([^"']+)["'][^>]*name=["']__token__["']/i);
        if (!m)
            throw Object.assign(new Error(`${this.cn}登录已失效，请到后台重新登录`), { sessionExpired: this.isLoginExpired(res, null) });
        return m[1];
    }
    async changePoints(session, memberId, points, type, remark) {
        const jar = cookieJar(session.cookies);
        const send = (token) => this.request('/merchant/Member/changeRemainPoint', {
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
        const parse = (res) => {
            const raw = this.htmlOf(res);
            try {
                return { res, raw, json: JSON.parse(raw) };
            }
            catch {
                return { res, raw, json: null };
            }
        };
        let token = await this.pageToken(jar);
        let r = parse(await send(token));
        if (r.json && Number(r.json.status) === 0 && /页面过期|令牌|token/i.test(String(r.json.message || ''))) {
            token = await this.pageToken(jar);
            r = parse(await send(token));
        }
        const { res, json } = r;
        if (res.status >= 500)
            throw taimiError(`太米服务异常（HTTP ${res.status}），扣减结果未知`, 'server');
        if (!json || typeof json !== 'object') {
            throw taimiError(`${this.cn}返回内容无法识别，扣减结果未知（可能页面已改版）`, 'parse', { sessionExpired: this.isLoginExpired(res, null) });
        }
        if (this.isLoginExpired(res, json))
            throw taimiError(`${this.cn}登录已失效，请到后台重新登录`, 'auth', { sessionExpired: true });
        if (Number(json.status) !== 1)
            throw taimiError(json.message || `${this.cn}积分变更失败`, 'biz');
        return { message: json.message || '成功' };
    }
}
exports.TaimiGateway = TaimiGateway;
//# sourceMappingURL=taimi.gateway.js.map