"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TaimiService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const result_1 = require("../../common/result");
const datetime_1 = require("../../common/datetime");
const context_1 = require("../../common/context");
const secret_1 = require("../../common/secret");
const organization_service_1 = require("../organization/organization.service");
const taimi_gateway_1 = require("./taimi.gateway");
const taimi_channels_1 = require("./taimi-channels");
const PID_CACHE_TTL = 30 * 1000;
function channelByKeyLocal(key) {
    const k = String(key || '').trim().toLowerCase();
    if (k === 'jingyoumi')
        return 'JINGYOUMI';
    return 'TAIMI';
}
let TaimiService = class TaimiService {
    db;
    org;
    pidCache = new Map();
    constructor(db, org) {
        this.db = db;
        this.org = org;
    }
    async onModuleInit() {
        await this.ensureTables();
        this.startVerifyLoop();
        this.startAlertLoop();
    }
    async ensureTables() {
        await this.db.execute(`CREATE TABLE IF NOT EXISTS taimi_point_log (
      id INT AUTO_INCREMENT PRIMARY KEY,
      store_id BIGINT NOT NULL DEFAULT 0,
      order_no VARCHAR(40) NOT NULL DEFAULT '',
      phone VARCHAR(20) NOT NULL DEFAULT '',
      member_id VARCHAR(32) NOT NULL DEFAULT '',
      member_name VARCHAR(50) NOT NULL DEFAULT '',
      member_card_id BIGINT NOT NULL DEFAULT 0 COMMENT '本地会员卡ID',
      payment_id INT NOT NULL DEFAULT 0,
      direction VARCHAR(10) NOT NULL DEFAULT '',
      points DECIMAL(12,2) NOT NULL DEFAULT 0.00,
      amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
      ratio DECIMAL(10,4) NOT NULL DEFAULT 0.0000,
      biz_no VARCHAR(64) NOT NULL DEFAULT '',
      remark VARCHAR(200) NOT NULL DEFAULT '',
      status VARCHAR(10) NOT NULL DEFAULT 'pending',
      checked_at DATETIME NULL,
      checked_by BIGINT NOT NULL DEFAULT 0,
      checked_by_name VARCHAR(50) NOT NULL DEFAULT '',
      resp_msg VARCHAR(255) NOT NULL DEFAULT '',
      operator_id BIGINT DEFAULT 0,
      operator_name VARCHAR(50) DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_order (order_no),
      KEY idx_phone (phone),
      KEY idx_status (status),
      KEY idx_biz (biz_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        await this.db.execute(`CREATE TABLE IF NOT EXISTS taimi_session (
      id INT AUTO_INCREMENT PRIMARY KEY,
      payment_id INT NOT NULL,
      store_id BIGINT NOT NULL DEFAULT 0,
      cookies TEXT,
      token VARCHAR(255) NOT NULL DEFAULT '',
      public_key TEXT,
      shop_name VARCHAR(100) NOT NULL DEFAULT '',
      login_at DATETIME NULL,
      last_active INT NOT NULL DEFAULT 0,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uk_pid_store (payment_id, store_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        await this.ensureSchema();
    }
    async ensureSchema() {
        const hasCol = async (col) => Number((await this.db.one('SELECT COUNT(*) c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?', ['taimi_point_log', col]))?.c || 0) > 0;
        if (!(await hasCol('used_before'))) {
            await this.db.execute("ALTER TABLE taimi_point_log ADD COLUMN used_before DECIMAL(12,2) NULL COMMENT '扣减前已使用积分（未知态核对锚点）' AFTER ratio");
        }
        if (!(await hasCol('checked_at'))) {
            await this.db.execute("ALTER TABLE taimi_point_log ADD COLUMN checked_at DATETIME NULL COMMENT '未知态核对时间' AFTER status");
        }
        if (!(await hasCol('checked_by'))) {
            await this.db.execute("ALTER TABLE taimi_point_log ADD COLUMN checked_by BIGINT NOT NULL DEFAULT 0 COMMENT '核对/处置人ID' AFTER checked_at");
        }
        if (!(await hasCol('checked_by_name'))) {
            await this.db.execute("ALTER TABLE taimi_point_log ADD COLUMN checked_by_name VARCHAR(50) NOT NULL DEFAULT '' COMMENT '核对/处置人姓名' AFTER checked_by");
        }
        if (!(await hasCol('member_card_id'))) {
            await this.db.execute("ALTER TABLE taimi_point_log ADD COLUMN member_card_id BIGINT NOT NULL DEFAULT 0 COMMENT '本地会员卡ID' AFTER member_name");
        }
        const statusLen = Number((await this.db.one('SELECT CHARACTER_MAXIMUM_LENGTH l FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?', ['taimi_point_log', 'status']))?.l || 0);
        if (statusLen > 0 && statusLen < 16) {
            await this.db.execute("ALTER TABLE taimi_point_log MODIFY COLUMN status VARCHAR(16) NOT NULL DEFAULT 'pending'");
        }
        const hasIdx = Number((await this.db.one('SELECT COUNT(*) c FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND INDEX_NAME=?', ['taimi_point_log', 'uk_biz_dir']))?.c || 0) > 0;
        if (!hasIdx) {
            try {
                await this.db.execute('ALTER TABLE taimi_point_log ADD UNIQUE KEY uk_biz_dir (biz_no, direction)');
            }
            catch (e) {
                console.warn('[taimi] 唯一键 uk_biz_dir 建不上（历史重复数据），请跑 upgrade-2.34：', e?.message || e);
            }
        }
    }
    async paymentId(code = 'TAIMI') {
        const ch = (0, taimi_channels_1.channelByCode)(code);
        if (!ch)
            return 0;
        const hit = this.pidCache.get(ch.code);
        if (hit?.id && Date.now() - hit.at < PID_CACHE_TTL)
            return hit.id;
        const row = await this.db.one('SELECT id FROM payment_method WHERE code=? AND is_deleted=0 ORDER BY id LIMIT 1', [ch.code]);
        const id = Number(row?.id || 0);
        if (id)
            this.pidCache.set(ch.code, { id, at: Date.now() });
        return id;
    }
    async channels() {
        const out = [];
        for (const ch of taimi_channels_1.TAIMI_FAMILY) {
            const cfg = await this.config(0, ch.code).catch(() => null);
            const pid = await this.paymentId(ch.code);
            out.push({
                code: ch.code, key: ch.key, name: ch.name, logo: ch.logo || '',
                defaultBase: ch.defaultBase,
                exists: !!pid, enabled: !!cfg?.enabled, mode: cfg?.mode || 'demo', ratio: cfg?.ratio || 1,
            });
        }
        return out;
    }
    async codeOfPaymentId(pid) {
        const id = Number(pid) || 0;
        if (!id)
            return 'TAIMI';
        const row = await this.db.one('SELECT code FROM payment_method WHERE id=?', [id]);
        return (0, taimi_channels_1.channelByCode)(String(row?.code || '').toUpperCase())?.code || 'TAIMI';
    }
    actor() {
        try {
            const u = (0, context_1.currentUser)();
            return { id: Number(u.userId) || 0, name: String(u.realName || u.username || '') || '未记录' };
        }
        catch {
            return { id: 0, name: '系统自动' };
        }
    }
    async ensureLocalMember(phoneRaw, nameRaw = '', channelName = '太米积分') {
        const phone = String(phoneRaw || '').trim();
        if (!/^1[3-9]\d{9}$/.test(phone))
            return null;
        const old = await this.db.one('SELECT id, is_deleted, member_no FROM member WHERE phone=? ORDER BY (is_deleted=0) DESC, id LIMIT 1', [phone]);
        if (old?.id) {
            if (Number(old.is_deleted) !== 0) {
                await this.db.execute('UPDATE member SET is_deleted=0, status=1 WHERE id=?', [Number(old.id)]);
            }
            return { id: Number(old.id), memberNo: String(old.member_no || '') };
        }
        const name = (String(nameRaw || '').trim() || `${channelName}会员${phone.slice(-4)}`).slice(0, 50);
        try {
            const id = await this.db.insert('member', {
                store_id: 0, member_no: `M${phone}`, name, phone, card_type: 1,
                register_source: channelName, remark: `${channelName}扣分自动建档（台账可追溯）`.slice(0, 200),
                balance: 0, points: 0, total_consumption: 0, consumption_count: 0, status: 1,
            });
            return { id: Number(id), memberNo: `M${phone}` };
        }
        catch (e) {
            if (!/ER_DUP_ENTRY|Duplicate entry/i.test(String(e?.message || e)))
                throw e;
            const again = await this.db.one('SELECT id, member_no FROM member WHERE phone=? AND is_deleted=0 ORDER BY id LIMIT 1', [phone]);
            return again?.id ? { id: Number(again.id), memberNo: String(again.member_no || '') } : null;
        }
    }
    async config(storeId = (0, context_1.currentStoreId)(), code = 'TAIMI') {
        const ch = (0, taimi_channels_1.channelByCode)(code) || (0, taimi_channels_1.channelByCode)('TAIMI');
        const { enabled, config } = await this.org.channelConfig(ch.code, storeId);
        const c = config || {};
        return {
            code: ch.code,
            key: ch.key,
            bizPrefix: ch.bizPrefix,
            channelName: ch.name,
            logo: ch.logo || '',
            enabled,
            mode: String(c.mode || 'demo'),
            baseUrl: String(c.base_url || ch.defaultBase).trim(),
            shopNo: String(c.shop_no || '').trim(),
            username: String(c.username || '').trim(),
            password: (0, secret_1.decryptSecret)(String(c.password || '')),
            ratio: Number(c.ratio || 1) || 1,
            insecureTls: c.insecure_tls === true || String(c.insecure_tls || '') === '1',
            alertWebhook: String(c.alert_webhook || '').trim(),
            configured: !!(c.shop_no && c.username && c.password),
            pid: await this.paymentId(ch.code),
        };
    }
    gateway(cfg, timeoutMs = 12000) {
        const gw = {
            baseUrl: cfg.baseUrl, shopNo: cfg.shopNo, username: cfg.username, password: cfg.password,
            insecureTls: !!cfg.insecureTls, channelName: cfg.channelName || '太米积分',
        };
        return new taimi_gateway_1.TaimiGateway(gw, timeoutMs);
    }
    async sessionRow(storeId = (0, context_1.currentStoreId)(), code = 'TAIMI') {
        const pid = await this.paymentId(code);
        if (!pid)
            return null;
        const scope = await this.sessionScope(storeId, code);
        return this.db.one('SELECT * FROM taimi_session WHERE payment_id=? AND store_id=?', [pid, scope]);
    }
    async sessionScope(storeId = (0, context_1.currentStoreId)(), code = 'TAIMI') {
        const sid = Number(storeId) || 0;
        if (sid <= 0)
            return 0;
        const pid = await this.paymentId(code);
        if (!pid)
            return sid;
        const ps = await this.db.one('SELECT config_json FROM payment_method_store WHERE payment_method_id=? AND store_id=? AND is_deleted=0', [pid, sid]);
        let ownShopNo = '';
        try {
            ownShopNo = String(JSON.parse(ps?.config_json || '{}')?.shop_no || '').trim();
        }
        catch {
            ownShopNo = '';
        }
        return ownShopNo ? sid : 0;
    }
    async saveSession(patch, storeId = (0, context_1.currentStoreId)(), code = 'TAIMI') {
        const pid = await this.paymentId(code);
        const chName = (0, taimi_channels_1.channelByCode)(code)?.name || '太米积分';
        if (!pid)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `付款方式里没有${chName}，请先在付款方式里启用`);
        const scope = await this.sessionScope(storeId, code);
        const old = await this.db.one('SELECT id FROM taimi_session WHERE payment_id=? AND store_id=?', [pid, scope]);
        const data = { ...patch, payment_id: pid, store_id: scope, last_active: Math.floor(Date.now() / 1000) };
        if (old)
            await this.db.update('taimi_session', old.id, data);
        else
            await this.db.insert('taimi_session', data);
        return pid;
    }
    async status(storeId = (0, context_1.currentStoreId)(), code = 'TAIMI') {
        const cfg = await this.config(storeId, code);
        let ses = await this.sessionRow(storeId, code);
        if (ses?.cookies && ses.login_at && !ses.shop_name) {
            const filled = await this.refreshShopName(storeId, false, code).catch(() => '');
            if (filled)
                ses = { ...ses, shop_name: filled };
        }
        return {
            code: cfg.code, key: cfg.key, channelName: cfg.channelName, logo: cfg.logo,
            enabled: cfg.enabled, mode: cfg.mode, ratio: cfg.ratio,
            baseUrl: cfg.baseUrl, shopNo: cfg.shopNo, username: cfg.username,
            hasPassword: !!cfg.password, configured: cfg.configured, storeId,
            loggedIn: !!(ses && ses.cookies && ses.login_at), shopName: ses?.shop_name || '',
            loginAt: ses?.login_at || null,
            secretKeyConfigured: (0, secret_1.secretKeyConfigured)(),
            tlsVerify: !cfg.insecureTls,
        };
    }
    shopNameTryAt = new Map();
    async refreshShopName(storeId = (0, context_1.currentStoreId)(), force = false, code = 'TAIMI') {
        const ses = await this.sessionRow(storeId, code);
        if (!ses?.cookies || !ses.login_at)
            return '';
        const scope = Number(ses.store_id) || 0;
        const now = Date.now();
        const cacheKey = `${(0, taimi_channels_1.channelByCode)(code)?.code || 'TAIMI'}:${scope}`;
        const last = this.shopNameTryAt.get(cacheKey) || 0;
        if (!force && now - last < 10 * 60 * 1000)
            return ses.shop_name || '';
        this.shopNameTryAt.set(cacheKey, now);
        const cfg = await this.config(storeId, code);
        const jar = JSON.parse(ses.cookies || '{}');
        const gw = this.gateway(cfg, 8000);
        const name = await gw.resolveShopName(jar).catch(() => '');
        if (!name)
            return ses.shop_name || '';
        await this.saveSession({ cookies: JSON.stringify(jar), shop_name: name }, scope, code);
        return name;
    }
    async posStatus(storeId = (0, context_1.currentStoreId)(), code = 'TAIMI') {
        const st = await this.status(storeId, code);
        return {
            code: st.code, name: st.channelName, logo: st.logo,
            enabled: st.enabled, mode: st.mode, ratio: st.ratio,
            shopNo: st.shopNo, username: st.username, hasPassword: st.hasPassword, configured: st.configured,
            loggedIn: st.loggedIn, shopName: st.shopName, loginAt: st.loginAt,
        };
    }
    precheckCache = new Map();
    async precheck(storeId = (0, context_1.currentStoreId)(), code = 'TAIMI') {
        const now = Date.now();
        const cacheKey = `${(0, taimi_channels_1.channelByCode)(code)?.code || 'TAIMI'}:${storeId}`;
        const hit = this.precheckCache.get(cacheKey);
        if (hit && now - hit.at < 15000)
            return hit.data;
        const st = await this.status(storeId, code);
        const data = {
            checkedAt: new Date().toISOString(),
            enabled: st.enabled, mode: st.mode, ratio: st.ratio,
            loggedIn: st.loggedIn, shopName: st.shopName,
            online: null, latencyMs: null, ready: false,
            reason: '', message: '',
        };
        if (!st.enabled) {
            data.reason = 'disabled';
            data.message = `付款方式里没有启用${st.channelName}`;
        }
        else if (st.mode === 'demo') {
            data.online = true;
            data.ready = true;
            data.reason = 'demo';
            data.message = '演示模式：不连通道，可直接试流程';
        }
        else if (!st.loggedIn) {
            data.reason = 'not_login';
            data.message = `${st.channelName}后台未登录，积分付款用不了`;
        }
        else {
            const ses = await this.sessionRow(storeId, code);
            if (!ses?.cookies) {
                data.reason = 'not_login';
                data.message = `${st.channelName}后台未登录，积分付款用不了`;
            }
            else {
                const cfg = await this.config(storeId, code);
                try {
                    const jar = JSON.parse(ses.cookies || '{}');
                    const t0 = Date.now();
                    const r = await this.gateway(cfg, 3000).ping(jar);
                    data.latencyMs = Date.now() - t0;
                    data.online = true;
                    if (r.ok) {
                        data.ready = true;
                        data.reason = 'ok';
                        data.message = `${st.channelName}在线（${data.latencyMs}ms）`;
                    }
                    else {
                        data.reason = 'expired';
                        data.message = `${st.channelName}登录已失效，请重新登录后再用积分`;
                    }
                }
                catch (e) {
                    data.online = false;
                    data.reason = 'offline';
                    data.message = `${st.channelName}网络不可达：` + (e?.message || e);
                }
            }
        }
        this.precheckCache.set(cacheKey, { at: now, data });
        return data;
    }
    async saveCreds(dto, storeId = (0, context_1.currentStoreId)(), code = 'TAIMI') {
        if (!dto?.save)
            return false;
        if (!(0, context_1.hasPerm)('system:payment'))
            return false;
        const shopNo = String(dto.shopNo || '').trim();
        const username = String(dto.username || '').trim();
        if (!shopNo || !username)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '保存账号密码需要先填门店编号和操作员账号');
        const pid = await this.paymentId(code);
        const chName = (0, taimi_channels_1.channelByCode)(code)?.name || '太米积分';
        if (!pid)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `付款方式里没有${chName}，请先在付款方式里启用`);
        const pwd = String(dto.password || '');
        const patch = { shop_no: shopNo, username };
        if (pwd)
            patch.password = (0, secret_1.encryptSecret)(pwd);
        if (storeId > 0) {
            const ps = await this.db.one('SELECT id, config_json FROM payment_method_store WHERE payment_method_id=? AND store_id=?', [pid, storeId]);
            let cfg = {};
            try {
                cfg = ps?.config_json ? JSON.parse(ps.config_json) : {};
            }
            catch {
                cfg = {};
            }
            Object.assign(cfg, patch);
            delete cfg.session;
            const json = JSON.stringify(cfg);
            if (ps)
                await this.db.execute('UPDATE payment_method_store SET config_json=?, is_deleted=0 WHERE id=?', [json, ps.id]);
            else
                await this.db.insert('payment_method_store', { payment_method_id: pid, store_id: storeId, status: 1, config_json: json });
            return;
        }
        const row = await this.db.one('SELECT config_json FROM payment_method WHERE id=?', [pid]);
        let cfg = {};
        try {
            cfg = row?.config_json ? JSON.parse(row.config_json) : {};
        }
        catch {
            cfg = {};
        }
        Object.assign(cfg, patch);
        delete cfg.session;
        await this.db.execute('UPDATE payment_method SET config_json=? WHERE id=?', [JSON.stringify(cfg), pid]);
    }
    async posCaptcha(dto, storeId = (0, context_1.currentStoreId)(), code = 'TAIMI') {
        const saved = await this.saveCreds(dto || {}, storeId, code);
        const r = await this.captcha({ shopNo: dto?.shopNo, username: dto?.username, password: dto?.password }, storeId, code);
        return {
            ...r, saved, status: await this.posStatus(storeId, code),
            saveTip: dto?.save && !saved ? '当前账号无「付款方式」管理权限，只在本次登录临时使用，未保存账号' : '',
        };
    }
    async posLogin(dto, storeId = (0, context_1.currentStoreId)(), code = 'TAIMI') {
        const saved = await this.saveCreds(dto || {}, storeId, code);
        const r = await this.login(dto?.verifyCode, { shopNo: dto?.shopNo, username: dto?.username, password: dto?.password }, storeId, code);
        return {
            ...r, saved, status: await this.posStatus(storeId, code),
            saveTip: dto?.save && !saved ? '已登录，但无「付款方式」管理权限，账号未保存' : '',
        };
    }
    async posKeepalive(storeId = (0, context_1.currentStoreId)(), code = 'TAIMI') {
        const st = await this.posStatus(storeId, code);
        if (!st.loggedIn || st.mode === 'demo')
            return st;
        const cfg = await this.config(storeId, code);
        const ses = await this.sessionRow(storeId, code);
        if (!ses?.cookies)
            return this.posStatus(storeId, code);
        const jar = JSON.parse(ses.cookies || '{}');
        try {
            const r = await this.gateway(cfg).ping(jar);
            if (r.ok) {
                await this.saveSession({ cookies: JSON.stringify(jar) }, storeId, code);
            }
            else {
                await this.saveSession({ cookies: JSON.stringify(jar), login_at: null, shop_name: '' }, storeId, code);
            }
        }
        catch (e) {
            console.warn('[taimi keepalive] 探测失败，保持原状态：', e?.message || e);
        }
        return this.posStatus(storeId, code);
    }
    async captcha(over, storeId = (0, context_1.currentStoreId)(), code = 'TAIMI') {
        const cfg = await this.config(storeId, code);
        const cn = cfg.channelName || '太米积分';
        if (over) {
            cfg.shopNo = String(over.shopNo || '').trim() || cfg.shopNo;
            cfg.username = String(over.username || '').trim() || cfg.username;
            if (String(over.password || ''))
                cfg.password = String(over.password);
        }
        if (!cfg.shopNo || !cfg.username || !cfg.password) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `请先填写${cn}门店编号、操作员账号和密码并保存，再获取验证码`);
        }
        const gw = this.gateway(cfg);
        const jar = {};
        const page = await gw.openLoginPage(jar);
        if (!page.publicKey || !page.token)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${cn}登录页结构变化，取不到公钥/令牌`);
        const img = await gw.captcha(jar);
        await this.saveSession({
            cookies: JSON.stringify(jar), token: page.token, public_key: page.publicKey,
            login_at: null, shop_name: '',
        }, storeId, code);
        return { image: img.image, mime: img.mime, mode: 'base64' };
    }
    async login(verifyCode, over, storeId = (0, context_1.currentStoreId)(), channel = 'TAIMI') {
        const vcode = String(verifyCode || '').trim();
        if (!vcode)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请输入图形验证码');
        const cfg = await this.config(storeId, channel);
        const cn = cfg.channelName || '太米积分';
        if (over) {
            cfg.shopNo = String(over.shopNo || '').trim() || cfg.shopNo;
            cfg.username = String(over.username || '').trim() || cfg.username;
            if (String(over.password || ''))
                cfg.password = String(over.password);
        }
        const ses = await this.sessionRow(storeId, channel);
        if (!ses || !ses.cookies)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先获取验证码');
        const jar = JSON.parse(ses.cookies || '{}');
        const gw = this.gateway(cfg);
        let r;
        try {
            r = await gw.login(jar, ses.token, ses.public_key, vcode);
        }
        catch (e) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, e?.message || `${cn}登录失败`);
        }
        await this.saveSession({
            cookies: JSON.stringify(jar), shop_name: r.shopName || '',
            login_at: new Date(), last_active: Math.floor(Date.now() / 1000),
        }, storeId, channel);
        const pid = await this.paymentId(channel);
        if (pid)
            await this.db.execute('UPDATE payment_method SET status=1 WHERE id=?', [pid]);
        return {
            shopName: r.shopName || '',
            channelName: cn, code: cfg.code,
            message: r.shopName ? '登录成功' : `登录成功，但没取到店铺名（建议重新登录一次或到${cn}后台核对）`,
        };
    }
    async queryMember(phoneRaw, storeId = (0, context_1.currentStoreId)(), code = 'TAIMI') {
        const phone = String(phoneRaw || '').trim();
        if (!/^1[3-9]\d{9}$/.test(phone))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请输入正确的手机号');
        const cfg = await this.config(storeId, code);
        const cn = cfg.channelName || '太米积分';
        if (!cfg.enabled)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${cn}通道未启用，请到付款方式里启用`);
        let member;
        if (cfg.mode === 'demo') {
            member = { memberId: 'DEMO' + phone.slice(-6), name: `${cn}演示会员`, phone, points: 99999, balance: 0 };
        }
        else {
            const ses = await this.sessionRow(storeId, code);
            if (!ses || !ses.cookies)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${cn}登录已失效，请到后台重新登录`);
            try {
                member = await this.gateway(cfg).findMember({
                    cookies: ses.cookies, token: ses.token, publicKey: ses.public_key,
                }, phone);
            }
            catch (e) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, e?.message || `${cn}会员查询失败`);
            }
        }
        const ratio = cfg.ratio;
        const yuan = Math.floor((Number(member.points) / ratio) * 100) / 100;
        return {
            memberId: member.memberId, name: member.name, phone,
            points: Number(member.points), balance: Number(member.balance || 0),
            usedPoints: Number(member.usedPoints) || 0,
            ratio, yuanAvailable: yuan, mode: cfg.mode,
            channel: cfg.key, channelName: cfg.channelName,
        };
    }
    async deduct(tx, order, phoneRaw, amount, channel = 'taimi') {
        const phone = String(phoneRaw || '').trim();
        if (!/^1[3-9]\d{9}$/.test(phone))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '积分支付需要顾客手机号');
        const storeId = Number(order?.store_id) || 0;
        const code = channelByKeyLocal(channel);
        const cfg = await this.config(storeId, code);
        const cn = cfg.channelName || '太米积分';
        if (!cfg.enabled)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${cn}通道未启用`);
        if (cfg.mode !== 'demo') {
            const ses = await this.sessionRow(storeId, code);
            if (!ses || !ses.cookies)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${cn}登录已失效，请到后台重新登录`);
        }
        let member;
        if (cfg.mode === 'demo') {
            member = { memberId: 'DEMO' + phone.slice(-6), name: `${cn}演示会员`, phone, points: 99999, usedPoints: 0 };
        }
        else {
            const ses = await this.sessionRow(storeId, code);
            try {
                member = await this.gateway(cfg).findMember({
                    cookies: ses.cookies, token: ses.token, publicKey: ses.public_key,
                }, phone);
            }
            catch (e) {
                throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, `${cn}会员查询失败：` + (e?.message || '未知错误'));
            }
        }
        const ratio = cfg.ratio;
        const points = Math.floor(Number(amount) * ratio + 1e-9);
        if (points <= 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `抵扣金额折算后不足 1 积分，不能使用${cn}`);
        if (Number(member.points) < points) {
            throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, `${cn}不足：该会员可用 ${member.points} 分，本单需 ${points} 分（1 元 = ${ratio} 分）`);
        }
        const covered = new decimal_js_1.default(points).div(ratio).toDecimalPlaces(2, decimal_js_1.default.ROUND_DOWN);
        const user = (0, context_1.currentUser)();
        const bizNo = (cfg.bizPrefix || 'TM') + String(order.order_no || '');
        const usedBefore = Number(member.usedPoints) || 0;
        const card = await this.ensureLocalMember(phone, member.name || '', cfg.channelName || '太米积分').catch(() => null);
        let ledgerId = 0;
        try {
            ledgerId = await this.db.insert('taimi_point_log', {
                store_id: order.store_id, order_no: order.order_no, phone,
                member_id: String(member.memberId), member_name: member.name || '',
                member_card_id: card?.id || 0,
                payment_id: cfg.pid, direction: 'reduce', points, amount: covered.toNumber(),
                ratio, used_before: usedBefore, biz_no: bizNo, remark: `收款抵扣 订单${order.order_no}`,
                status: 'pending', operator_id: user.userId, operator_name: user.realName || user.username,
            });
        }
        catch (e) {
            if (/ER_DUP_ENTRY|Duplicate entry/i.test(String(e?.message || e))) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `本单已有一笔${cn}积分扣减记录，请勿重复收款`);
            }
            throw e;
        }
        try {
            let msg = '演示模式：模拟扣减成功';
            if (cfg.mode !== 'demo') {
                const ses = await this.sessionRow(storeId, code);
                const r = await this.gateway(cfg).changePoints({ cookies: ses.cookies, token: ses.token, publicKey: ses.public_key }, String(member.memberId), points, 'reduce', `收银抵扣 单号${order.order_no} 金额${covered.toFixed(2)}`);
                msg = r.message;
            }
            await this.db.update('taimi_point_log', ledgerId, { status: 'success', resp_msg: String(msg).slice(0, 255) });
            return {
                bizNo, points, covered: covered.toNumber(),
                memberId: String(member.memberId), memberName: member.name || '', phone,
                memberCardId: card?.id || 0, memberCardNo: card?.memberNo || '',
                channel: cfg.key, channelName: cn,
            };
        }
        catch (e) {
            const uncertain = e?.uncertain === true;
            await this.db.update('taimi_point_log', ledgerId, {
                status: uncertain ? 'unknown' : 'failed',
                resp_msg: String(e?.message || e).slice(0, 255),
            });
            if (uncertain) {
                this.scheduleVerify(ledgerId);
                throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, `${cn}扣减结果未知（${e?.message || '请求超时'}）：积分可能已经扣了，请勿重复收款。`
                    + '到「积分台账」点「核对」，或等 1 分钟后系统自动核对完成再决定。');
            }
            throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, `${cn}积分扣减失败：` + (e?.message || '未知错误'));
        }
    }
    scheduleVerify(ledgerId) {
        if (!ledgerId)
            return;
        const t = setTimeout(() => {
            this.verifyUnknown(ledgerId).catch((e) => {
                console.warn('[taimi verify] 自动核对失败：', e?.message || e);
            });
        }, 60 * 1000);
        if (typeof t.unref === 'function')
            t.unref();
    }
    async verifyUnknown(id) {
        const row = await this.db.one('SELECT * FROM taimi_point_log WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '台账记录不存在');
        if (row.status !== 'unknown') {
            return { id, status: row.status, message: '该记录不是待核对状态' };
        }
        const who = this.actor();
        if (row.used_before == null || row.used_before === '') {
            return {
                id, status: 'unknown', needManual: true,
                message: '这条记录建于加固前，没有「扣前已使用积分」锚点，系统无法自动判断扣没扣：'
                    + '请到通道后台按会员核对该笔，再点「人工处置」确认结论（会记录处置人）',
            };
        }
        const rowCode = await this.codeOfPaymentId(Number(row.payment_id) || 0);
        const cfg = await this.config(Number(row.store_id) || 0, rowCode);
        const cn = cfg.channelName || '太米积分';
        if (cfg.mode === 'demo') {
            await this.db.execute("UPDATE taimi_point_log SET status='success', checked_at=NOW(), checked_by=?, checked_by_name=?, resp_msg=CONCAT(LEFT(resp_msg,150),' | 演示模式直接判定成功') WHERE id=?", [who.id, who.name, id]);
            return { id, status: 'success', message: '演示模式：判定为已扣' };
        }
        const ses = await this.sessionRow(Number(row.store_id) || 0, rowCode);
        if (!ses?.cookies)
            return { id, status: 'unknown', message: `${cn}未登录，无法核对，请先重新登录` };
        let member;
        try {
            member = await this.gateway(cfg).findMember({
                cookies: ses.cookies, token: ses.token, publicKey: ses.public_key,
            }, String(row.phone || ''));
        }
        catch (e) {
            return { id, status: 'unknown', message: `${cn}查询失败，暂无法核对：` + (e?.message || e) };
        }
        const usedNow = Number(member.usedPoints) || 0;
        const before = Number(row.used_before) || 0;
        const points = Number(row.points) || 0;
        const delta = usedNow - before;
        let status = 'unknown';
        let note = '';
        if (row.direction === 'reduce') {
            if (delta >= points - 1e-9) {
                status = 'success';
                note = `已扣（已使用积分 ${before}→${usedNow}）`;
            }
            else if (delta <= 0) {
                status = 'not_charged';
                note = `未扣（已使用积分仍为 ${usedNow}）`;
            }
            else {
                note = `增量 ${delta} 分，小于应扣 ${points} 分，需人工判断`;
            }
        }
        else {
            if (delta <= -points + 1e-9) {
                status = 'success';
                note = `已退回（已使用积分 ${before}→${usedNow}）`;
            }
            else if (delta >= 0) {
                status = 'not_charged';
                note = `未退回（已使用积分仍为 ${usedNow}）`;
            }
            else {
                note = `减少 ${-delta} 分，小于应退 ${points} 分，需人工判断`;
            }
        }
        await this.db.execute("UPDATE taimi_point_log SET status=?, checked_at=NOW(), checked_by=?, checked_by_name=?, resp_msg=CONCAT(LEFT(COALESCE(resp_msg,''),150),' | 核对：',?) WHERE id=?", [status, who.id, who.name, note, id]);
        return { id, status, delta, usedBefore: before, usedNow, points, message: note };
    }
    async dispose(id, body) {
        const who = this.actor();
        if (!who.id)
            throw new result_1.BizException(result_1.Code.UNAUTHORIZED, '未登录或令牌已过期');
        const action = String(body?.action || '').trim();
        const note = String(body?.note || '').trim();
        const allow = ['confirm_charged', 'confirm_not_charged', 'retire'];
        if (!allow.includes(action))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '处置动作不合法');
        if (note.length < 4)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写处置原因（至少 4 个字），事后要能查是谁放开的');
        const row = await this.db.one('SELECT * FROM taimi_point_log WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '台账记录不存在');
        if (!['unknown', 'failed', 'pending', 'not_charged'].includes(String(row.status))) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `当前状态「${row.status}」不需要人工处置`);
        }
        if (action === 'retire' && String(row.status) === 'success') {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '已成功的扣减不能作废，请走退款流程');
        }
        const next = action === 'confirm_charged' ? 'success'
            : (action === 'confirm_not_charged' ? 'not_charged' : 'skipped');
        const label = action === 'confirm_charged' ? '人工确认已生效'
            : (action === 'confirm_not_charged' ? '人工确认未生效' : '人工作废');
        await this.db.execute(`UPDATE taimi_point_log SET status=?, checked_at=NOW(), checked_by=?, checked_by_name=?,
        resp_msg=CONCAT(LEFT(COALESCE(resp_msg,''),120),' | ',?,'：',?)
       WHERE id=?`, [next, who.id, who.name, label, note.slice(0, 80), id]);
        try {
            await this.db.insert('sys_operation_log', {
                store_id: Number(row.store_id) || 0, user_id: who.id,
                module: '太米积分', operation: `台账${label}`.slice(0, 190),
                params: JSON.stringify({
                    ledgerId: id, orderNo: row.order_no, phone: row.phone, direction: row.direction,
                    points: Number(row.points), before: row.status, after: next, note,
                }),
                result: `${label}：${note}`.slice(0, 2000), success: 1, cost_ms: 0, created_at: new Date(),
            });
        }
        catch (e) {
            console.warn('[taimi dispose] 操作日志写入失败：', e?.message || e);
        }
        return { id, status: next, message: `${label}，已记录处置人 ${who.name}` };
    }
    async linkMember(id) {
        const row = await this.db.one('SELECT * FROM taimi_point_log WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '台账记录不存在');
        const phone = String(row.phone || '').trim();
        if (!/^1[3-9]\d{9}$/.test(phone))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这条记录没有可用手机号，无法建档');
        const rowChName = (0, taimi_channels_1.channelByCode)(await this.codeOfPaymentId(Number(row.payment_id) || 0))?.name || '太米积分';
        const card = await this.ensureLocalMember(phone, row.member_name || '', rowChName);
        if (!card)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '建档失败，请稍后重试');
        const r = await this.db.execute('UPDATE taimi_point_log SET member_card_id=? WHERE phone=? AND member_card_id=0', [card.id, phone]);
        await this.db.execute('UPDATE sales_order SET member_id=? WHERE order_no=? AND (member_id IS NULL OR member_id=0)', [card.id, row.order_no]).catch(() => null);
        return {
            id, memberCardId: card.id, memberNo: card.memberNo,
            linked: Number(r?.affectedRows || 0),
            message: `已建/关联会员卡 ${card.memberNo}，回填 ${Number(r?.affectedRows || 0)} 条台账`,
        };
    }
    verifyTimer = null;
    verifyRunning = false;
    startVerifyLoop() {
        if (this.verifyTimer)
            return;
        this.verifyTimer = setInterval(async () => {
            if (this.verifyRunning)
                return;
            this.verifyRunning = true;
            try {
                const rows = await this.db.query("SELECT id FROM taimi_point_log WHERE status='unknown' AND used_before IS NOT NULL"
                    + ' AND created_at <= DATE_SUB(NOW(), INTERVAL 60 SECOND) ORDER BY id LIMIT 20');
                for (const r of rows) {
                    await this.verifyUnknown(Number(r.id)).catch(() => null);
                }
            }
            catch (e) {
                console.warn('[taimi verify loop] ', e?.message || e);
            }
            finally {
                this.verifyRunning = false;
            }
        }, 60 * 1000);
        if (typeof this.verifyTimer.unref === 'function')
            this.verifyTimer.unref();
    }
    async refundPoints(bizNo, refundNo, amount, channel) {
        const reduce = await this.db.one("SELECT * FROM taimi_point_log WHERE biz_no=? AND direction='reduce' AND status='success' ORDER BY id DESC LIMIT 1", [bizNo]);
        if (!reduce)
            return { status: 'SUCCESS', message: '没有积分扣减记录，跳过积分退回' };
        const dup = await this.db.one("SELECT id,status,points FROM taimi_point_log WHERE biz_no=? AND direction='add' LIMIT 1", [refundNo]);
        if (dup) {
            return {
                status: dup.status === 'success' ? 'SUCCESS' : (dup.status === 'skipped' ? 'SUCCESS' : 'FAILED'),
                message: dup.status === 'success'
                    ? `该退款单已退过 ${Number(dup.points)} 分，未重复调用`
                    : (dup.status === 'skipped' ? '该退款单折算不足 1 分，无需退积分' : '该退款单上次退回失败，请到台账点「核对」后再决定'),
            };
        }
        const already = await this.db.one("SELECT COALESCE(SUM(points),0) p FROM taimi_point_log WHERE order_no=? AND direction='add' AND status IN ('success','unknown','pending')", [reduce.order_no]);
        const ratio = Number(reduce.ratio) || 1;
        const originalPoints = Number(reduce.points) || 0;
        const refundedPoints = Number(already?.p || 0);
        const leftPoints = Math.max(0, originalPoints - refundedPoints);
        let wantPoints = Math.floor(Number(amount) * ratio + 1e-9);
        let capNote = '';
        if (wantPoints > leftPoints) {
            capNote = `（本单原扣 ${originalPoints} 分，已退/在途 ${refundedPoints} 分，本次最多退 ${leftPoints} 分）`;
            wantPoints = Math.floor(leftPoints);
        }
        if (wantPoints <= 0) {
            await this.db.insert('taimi_point_log', {
                store_id: reduce.store_id, order_no: reduce.order_no, phone: reduce.phone,
                member_id: reduce.member_id, member_name: reduce.member_name, payment_id: reduce.payment_id,
                member_card_id: reduce.member_card_id || 0,
                direction: 'add', points: 0, amount: Number(amount), ratio, biz_no: refundNo,
                remark: `退款${refundNo} 无可退积分`, status: 'skipped',
                resp_msg: `原扣 ${originalPoints} 分，已退 ${refundedPoints} 分，剩余可退 0${capNote}`,
            });
            return { status: 'SUCCESS', message: `本单积分已退完（原扣 ${originalPoints} 分），本次未再退回${capNote}` };
        }
        const reduceCode = await this.codeOfPaymentId(Number(reduce.payment_id) || 0);
        const cfg = await this.config(Number(reduce.store_id) || 0, reduceCode);
        const cn = cfg.channelName || '太米积分';
        const ru = (0, context_1.currentUser)();
        const ledgerId = await this.db.insert('taimi_point_log', {
            store_id: reduce.store_id, order_no: reduce.order_no, phone: reduce.phone,
            member_id: reduce.member_id, member_name: reduce.member_name, payment_id: reduce.payment_id,
            member_card_id: reduce.member_card_id || 0,
            direction: 'add', points: wantPoints, amount: Number(amount), ratio, biz_no: refundNo,
            remark: `退款退回积分 ${refundNo}`, status: 'pending', resp_msg: capNote ? capNote.slice(0, 200) : '',
            operator_id: ru.userId, operator_name: ru.realName || ru.username,
        });
        try {
            let msg = '演示模式：模拟退回成功';
            if (cfg.mode !== 'demo') {
                const ses = await this.sessionRow(Number(reduce.store_id) || 0, reduceCode);
                if (!ses || !ses.cookies)
                    throw new Error(`${cn}登录已失效，请到后台重新登录后再退款`);
                const r = await this.gateway(cfg).changePoints({ cookies: ses.cookies, token: ses.token, publicKey: ses.public_key }, String(reduce.member_id), wantPoints, 'add', `退款退积分 单号${reduce.order_no} 退${refundNo}`);
                msg = r.message;
            }
            await this.db.update('taimi_point_log', ledgerId, { status: 'success', resp_msg: String(msg).slice(0, 255) });
            return { status: 'SUCCESS', message: `${cn}积分已退回 ${wantPoints} 分` };
        }
        catch (e) {
            const uncertain = e?.uncertain === true;
            await this.db.update('taimi_point_log', ledgerId, {
                status: uncertain ? 'unknown' : 'failed',
                resp_msg: String(e?.message || e).slice(0, 255),
            });
            if (uncertain) {
                this.scheduleVerify(ledgerId);
                return {
                    status: 'FAILED',
                    message: `${cn}积分退回结果未知（${e?.message || '超时'}）：可能已退回，请到「积分台账」点「核对」确认后再处理`,
                };
            }
            return { status: 'FAILED', message: `${cn}积分退回失败：` + (e?.message || '未知错误') };
        }
    }
    async logs(q) {
        const page = Math.max(1, Number(q?.page || 1));
        const size = Math.min(1000, Math.max(1, Number(q?.size || 20)));
        const where = ['1=1'];
        const params = [];
        if (q?.orderNo) {
            where.push('l.order_no LIKE ?');
            params.push(`%${String(q.orderNo).trim()}%`);
        }
        if (q?.phone) {
            where.push('l.phone LIKE ?');
            params.push(`%${String(q.phone).trim()}%`);
        }
        if (q?.status) {
            where.push('l.status=?');
            params.push(String(q.status));
        }
        if (q?.direction) {
            where.push('l.direction=?');
            params.push(String(q.direction));
        }
        if (q?.dateFrom) {
            where.push('l.created_at >= ?');
            params.push(q.dateFrom);
        }
        if (q?.dateTo) {
            where.push('l.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
            params.push(q.dateTo);
        }
        if (q?.storeId && Number(q.storeId) > 0) {
            (0, context_1.assertStoreAccess)(Number(q.storeId));
            where.push('l.store_id=?');
            params.push(Number(q.storeId));
        }
        if (q?.noMember === '1') {
            where.push('l.member_card_id=0');
        }
        const chCode = (0, taimi_channels_1.channelByCode)(q?.ch)?.code || 'TAIMI';
        const chPid = await this.paymentId(chCode);
        if (chCode === 'TAIMI') {
            where.push('(l.payment_id=? OR l.payment_id=0)');
            params.push(chPid);
        }
        else {
            where.push('l.payment_id=?');
            params.push(chPid);
        }
        const sql = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM taimi_point_log l WHERE ${sql}`, params))?.c || 0;
        const rows = await this.db.query(`SELECT l.id,l.store_id,l.order_no,l.phone,l.member_name,l.member_card_id,l.direction,l.points,l.amount,
              l.ratio,l.used_before,l.biz_no,l.status,l.resp_msg,l.checked_at,l.checked_by,l.checked_by_name,
              l.payment_id,l.operator_name,l.created_at, m.member_no
       FROM taimi_point_log l LEFT JOIN member m ON m.id=l.member_card_id AND m.is_deleted=0
       WHERE ${sql} ORDER BY l.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            total: Number(total),
            channel: chCode, channelName: (0, taimi_channels_1.channelByCode)(chCode)?.name || '太米积分',
            records: rows.map((r) => ({
                id: r.id, storeId: Number(r.store_id), orderNo: r.order_no, phone: r.phone, memberName: r.member_name,
                memberCardId: Number(r.member_card_id) || 0, memberCardNo: r.member_no || '',
                direction: r.direction, points: Number(r.points), amount: Number(r.amount),
                ratio: Number(r.ratio), usedBefore: r.used_before == null ? null : Number(r.used_before),
                bizNo: r.biz_no, status: r.status, respMsg: r.resp_msg, checkedAt: r.checked_at,
                checkedByName: r.checked_by_name || '',
                operatorName: r.operator_name, createdAt: r.created_at,
                channelCode: chCode,
            })),
        };
    }
    async reconcile(dateStr, code = 'TAIMI') {
        const ch = (0, taimi_channels_1.channelByCode)(code) || (0, taimi_channels_1.channelByCode)('TAIMI');
        const pid = await this.paymentId(ch.code);
        const day = String(dateStr || '').trim() || (0, datetime_1.todayYmd)();
        const mine = 'l.payment_id IN (?,0)';
        const one = async (sql, p = []) => (await this.db.one(sql, p)) || {};
        const reduce = await one(`SELECT COUNT(*) c, COALESCE(SUM(l.points),0) pts, COALESCE(SUM(l.amount),0) amt
       FROM taimi_point_log l WHERE l.direction='reduce' AND l.status='success' AND l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         AND ${mine}`, [day, day, pid]);
        const add = await one(`SELECT COUNT(*) c, COALESCE(SUM(l.points),0) pts FROM taimi_point_log l
       WHERE l.direction='add' AND l.status IN ('success','skipped') AND l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY)
         AND ${mine}`, [day, day, pid]);
        const bad = await one(`SELECT
        SUM(l.status='failed') failed,
        SUM(l.status='unknown') unknown,
        SUM(l.status='not_charged') notCharged,
        SUM(l.status='pending') pending
       FROM taimi_point_log l WHERE l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY) AND ${mine}`, [day, day, pid]);
        const stalePending = await one(`SELECT COUNT(*) c FROM taimi_point_log l
       WHERE l.status='pending' AND l.created_at < DATE_SUB(NOW(), INTERVAL 10 MINUTE) AND ${mine}`, [pid]);
        const unpaid = await this.db.query(`SELECT l.order_no, l.store_id, l.points, l.amount, o.status order_status,
              o.payable_amount, o.paid_amount
       FROM taimi_point_log l JOIN sales_order o ON o.order_no=l.order_no
       WHERE l.direction='reduce' AND l.status='success' AND o.status IN (1,5) AND ${mine}
       ORDER BY l.id DESC LIMIT 50`, [pid]);
        const mismatch = await this.db.query(`SELECT l.order_no, l.amount ledger_amount, p.amount pay_amount
       FROM taimi_point_log l
       JOIN sales_payment p ON p.channel_trade_no=l.biz_no AND p.channel=?
       WHERE l.direction='reduce' AND l.status='success' AND ABS(l.amount-p.amount)>0.004 AND ${mine}
       ORDER BY l.id DESC LIMIT 50`, [ch.key, pid]);
        const unknownRows = await this.db.query(`SELECT l.id,l.order_no,l.phone,l.points,l.used_before,l.status,l.resp_msg,l.created_at
       FROM taimi_point_log l WHERE l.status IN ('unknown','not_charged','failed') AND ${mine}
       ORDER BY l.id DESC LIMIT 50`, [pid]);
        const noMember = await one(`SELECT COUNT(*) c FROM taimi_point_log l
       WHERE l.member_card_id=0 AND l.status IN ('success','unknown','pending')
         AND l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY) AND ${mine}`, [day, day, pid]);
        const noMemberRows = await this.db.query(`SELECT l.id,l.order_no,l.phone,l.member_name,l.points,l.status,l.created_at FROM taimi_point_log l
       WHERE l.member_card_id=0 AND l.status IN ('success','unknown','pending') AND ${mine}
       ORDER BY l.id DESC LIMIT 50`, [pid]);
        return {
            channel: ch.name, channelCode: ch.code, key: ch.key,
            date: day,
            stats: {
                reduceCount: Number(reduce.c || 0), reducePoints: Number(reduce.pts || 0), reduceAmount: Number(reduce.amt || 0),
                addCount: Number(add.c || 0), addPoints: Number(add.pts || 0),
                failed: Number(bad.failed || 0), unknown: Number(bad.unknown || 0),
                notCharged: Number(bad.notCharged || 0), pending: Number(bad.pending || 0),
                stalePending: Number(stalePending.c || 0),
                unpaidOrders: unpaid.length, amountMismatch: mismatch.length,
                noMember: Number(noMember.c || 0),
            },
            issues: { unpaid, mismatch, unknownRows, noMemberRows },
            ok: Number(bad.unknown || 0) === 0 && Number(bad.failed || 0) === 0
                && Number(stalePending.c || 0) === 0 && unpaid.length === 0 && mismatch.length === 0
                && Number(noMember.c || 0) === 0,
        };
    }
    async alerts(code = 'TAIMI') {
        const ch = (0, taimi_channels_1.channelByCode)(code) || (0, taimi_channels_1.channelByCode)('TAIMI');
        const pid = await this.paymentId(ch.code);
        const mine = 'l.payment_id IN (?,0)';
        const one = async (sql, p = []) => (await this.db.one(sql, p)) || {};
        const unknown = await one(`SELECT COUNT(*) c FROM taimi_point_log l WHERE l.status='unknown' AND ${mine}`, [pid]);
        const unknownStale = await one(`SELECT COUNT(*) c FROM taimi_point_log l
       WHERE l.status='unknown' AND l.created_at < DATE_SUB(NOW(), INTERVAL 10 MINUTE) AND ${mine}`, [pid]);
        const failed = await one(`SELECT COUNT(*) c FROM taimi_point_log l
       WHERE l.status='failed' AND l.created_at >= CURDATE() AND l.created_at < DATE_ADD(CURDATE(), INTERVAL 1 DAY) AND ${mine}`, [pid]);
        const stalePending = await one(`SELECT COUNT(*) c FROM taimi_point_log l
       WHERE l.status='pending' AND l.created_at < DATE_SUB(NOW(), INTERVAL 10 MINUTE) AND ${mine}`, [pid]);
        const unpaid = await one(`SELECT COUNT(*) c FROM taimi_point_log l JOIN sales_order o ON o.order_no=l.order_no
       WHERE l.direction='reduce' AND l.status='success' AND o.status IN (1,5) AND ${mine}`, [pid]);
        const mismatch = await one(`SELECT COUNT(*) c FROM taimi_point_log l
       JOIN sales_payment p ON p.channel_trade_no=l.biz_no AND p.channel=?
       WHERE l.direction='reduce' AND l.status='success' AND ABS(l.amount-p.amount)>0.004 AND ${mine}`, [ch.key, pid]);
        const noMember = await one(`SELECT COUNT(*) c FROM taimi_point_log l
       WHERE l.member_card_id=0 AND l.status IN ('success','unknown','pending') AND ${mine}`, [pid]);
        const noAnchor = await one(`SELECT COUNT(*) c FROM taimi_point_log l WHERE l.status='unknown' AND l.used_before IS NULL AND ${mine}`, [pid]);
        const critical = Number(unknownStale.c || 0) + Number(failed.c || 0)
            + Number(stalePending.c || 0) + Number(unpaid.c || 0) + Number(mismatch.c || 0);
        const warn = Number(noMember.c || 0) + Number(noAnchor.c || 0);
        const items = [];
        const push = (level, label, n, hint) => {
            if (n > 0)
                items.push({ level, label, count: n, hint });
        };
        push('critical', '待核对超过 10 分钟', Number(unknownStale.c || 0), `${ch.name}可能已扣分但本地没落成功，点「核对」判定`);
        push('critical', '今日扣减/退回失败', Number(failed.c || 0), '明确失败的记录，确认顾客没被扣后再重新收款');
        push('critical', '卡在处理中超过 10 分钟', Number(stalePending.c || 0), '请求发出后没回来，需人工确认');
        push('critical', '已扣积分但订单没收满', Number(unpaid.c || 0), '差额没补收，直接是少收钱');
        push('critical', '台账与支付流水金额不符', Number(mismatch.c || 0), '台账和流水对不上，先别对账');
        push('warn', '扣分没有本地会员卡', Number(noMember.c || 0), '点「补建会员」把人头补上，退款客诉才查得到人');
        push('warn', '历史单缺少扣前锚点', Number(noAnchor.c || 0), '系统无法自动核对，需到通道后台核对后人工处置');
        return {
            channel: ch.name, channelCode: ch.code,
            level: critical > 0 ? 'critical' : (warn > 0 ? 'warn' : 'ok'),
            critical, warn, total: critical + warn,
            stats: {
                unknown: Number(unknown.c || 0), unknownStale: Number(unknownStale.c || 0),
                failed: Number(failed.c || 0), stalePending: Number(stalePending.c || 0),
                unpaidOrders: Number(unpaid.c || 0), amountMismatch: Number(mismatch.c || 0),
                noMember: Number(noMember.c || 0), noAnchor: Number(noAnchor.c || 0),
            },
            items,
        };
    }
    alertTimer = null;
    alertLastAt = new Map();
    alertLastSig = new Map();
    startAlertLoop() {
        if (this.alertTimer)
            return;
        const tick = async () => {
            for (const ch of taimi_channels_1.TAIMI_FAMILY) {
                await this.alertOnce(ch.code).catch(() => null);
            }
        };
        this.alertTimer = setInterval(tick, 10 * 60 * 1000);
        if (typeof this.alertTimer.unref === 'function')
            this.alertTimer.unref();
    }
    async alertOnce(code) {
        try {
            const cfg = await this.config(0, code).catch(() => null);
            const hook = String(cfg?.alertWebhook || '').trim();
            if (!hook)
                return;
            const a = await this.alerts(code);
            if (!a.critical) {
                this.alertLastSig.set(code, '');
                return;
            }
            const sig = a.items.filter((i) => i.level === 'critical').map((i) => `${i.label}:${i.count}`).join('|');
            const now = Date.now();
            const lastAt = this.alertLastAt.get(code) || 0;
            if (sig === this.alertLastSig.get(code) && now - lastAt < 30 * 60 * 1000)
                return;
            const text = [`【${a.channel || '积分'}告警】` + new Date().toLocaleString('zh-CN', { hour12: false })]
                .concat(a.items.map((i) => `${i.level === 'critical' ? '●' : '○'} ${i.label}：${i.count} 项`))
                .concat([`请到 后台 → 系统管理 → 积分台账（${a.channel || ''}）处理`]).join('\n');
            const res = await fetch(hook, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ msgtype: 'text', text: { content: text } }),
            });
            if (!res.ok)
                throw new Error(`HTTP ${res.status}`);
            this.alertLastSig.set(code, sig);
            this.alertLastAt.set(code, now);
        }
        catch (e) {
            console.warn('[taimi alert] 外发失败：', e?.message || e);
        }
    }
};
exports.TaimiService = TaimiService;
exports.TaimiService = TaimiService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService, organization_service_1.OrganizationService])
], TaimiService);
//# sourceMappingURL=taimi.service.js.map