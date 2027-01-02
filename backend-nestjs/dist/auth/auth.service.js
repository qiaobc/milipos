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
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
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
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthService = void 0;
const common_1 = require("@nestjs/common");
const jwt_1 = require("@nestjs/jwt");
const db_1 = require("../infra/db");
const cache_1 = require("../infra/cache");
const auth_context_service_1 = require("../infra/auth-context.service");
const result_1 = require("../common/result");
const context_1 = require("../common/context");
const bcrypt = __importStar(require("bcryptjs"));
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const crypto_1 = require("crypto");
let AuthService = class AuthService {
    db;
    jwt;
    cache;
    authCtx;
    logger = new common_1.Logger('Auth');
    constructor(db, jwt, cache, authCtx) {
        this.db = db;
        this.jwt = jwt;
        this.cache = cache;
        this.authCtx = authCtx;
    }
    isTrustedLoginIp(ip) {
        if (!ip)
            return true;
        const extra = String(process.env.TRUSTED_LOGIN_IPS || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        const list = extra.concat(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
        return list.includes(ip);
    }
    markLoginFail(input, ip) {
        if (this.isTrustedLoginIp(ip))
            return;
        const ttl = 10 * 60 * 1000;
        const pairKey = `login:fail:pair:${String(input).toLowerCase()}|${ip}`;
        const ipKey = `login:fail:ip:${ip}`;
        this.cache.set(pairKey, Number(this.cache.get(pairKey) ?? 0) + 1, ttl);
        this.cache.set(ipKey, Number(this.cache.get(ipKey) ?? 0) + 1, ttl);
    }
    isPosChannel(opts) {
        if (opts?.webHeader)
            return false;
        if (opts?.clientId || opts?.clientIdHeader || opts?.srcHeader)
            return true;
        const ua = String(opts?.ua || '');
        const browser = /Mozilla\/|Chrome\/|Safari\/|Firefox\/|Edg\/|OPR\/|MicroMessenger/i.test(ua);
        return !browser;
    }
    async login(username, password, clientId, confirm, opts) {
        const input = String(username ?? '').trim();
        const reqIp = String(context_1.requestContext.getStore()?.ip || '').trim();
        const pairKey = `login:fail:pair:${input.toLowerCase()}|${reqIp}`;
        const ipKey = `login:fail:ip:${reqIp}`;
        const pairFails = Number(this.cache.get(pairKey) ?? 0);
        const ipFails = Number(this.cache.get(ipKey) ?? 0);
        if (!this.isTrustedLoginIp(reqIp) && (pairFails >= 5 || ipFails >= 20)) {
            await this.writeAuthLog(input, '登录被拒：该来源密码错误次数过多已锁定', false, { clientId });
            throw new result_1.BizException(result_1.Code.LOGIN_ERROR, '密码错误次数过多，请 10 分钟后再试');
        }
        let user = await this.db.one('SELECT * FROM sys_user WHERE username=? AND is_deleted=0 LIMIT 1', [input]);
        let loginByPhone = false;
        if (!user && /^1[3-9]\d{9}$/.test(input)) {
            const rows = await this.db.query('SELECT * FROM sys_user WHERE phone=? AND is_deleted=0 ORDER BY status DESC, id ASC', [input]);
            if (rows.length > 1) {
                await this.writeAuthLog(input, '登录失败：手机号绑定了多个账号', false, { clientId });
                throw new result_1.BizException(result_1.Code.LOGIN_ERROR, '该手机号绑定了多个账号，请用账号登录');
            }
            if (rows.length === 1) {
                user = rows[0];
                loginByPhone = true;
            }
        }
        if (!user) {
            this.markLoginFail(input, reqIp);
            await this.writeAuthLog(input, '登录失败：账号不存在', false, { clientId });
            throw new result_1.BizException(result_1.Code.LOGIN_ERROR, '账号或密码错误');
        }
        let ok = false;
        let needRehash = false;
        if (user.password?.startsWith('$2')) {
            ok = await bcrypt.compare(password, user.password);
        }
        else {
            ok = user.password === password;
            needRehash = ok;
        }
        if (!ok) {
            this.markLoginFail(input, reqIp);
            await this.writeAuthLog(username, '登录失败：密码错误', false, { clientId });
            throw new result_1.BizException(result_1.Code.LOGIN_ERROR, '账号或密码错误');
        }
        this.cache.delete(pairKey);
        if (needRehash) {
            try {
                const hash = await bcrypt.hash(password, 10);
                await this.db.execute('UPDATE sys_user SET password=? WHERE id=?', [hash, user.id]);
                user.password = hash;
                await this.writeAuthLog(username, '检测到明文密码登录，已自动升级为加密存储', true, { clientId });
            }
            catch { }
        }
        if (user.status !== 1) {
            await this.writeAuthLog(username, '登录失败：账号已禁用', false, { clientId });
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '账号已禁用');
        }
        const auth = await this.authCtx.load(user.id, false);
        if (!auth)
            throw new result_1.BizException(result_1.Code.LOGIN_ERROR, '账号不可用，请联系管理员');
        const isHq = user.store_id == null || user.user_type === 3;
        const reqCtx0 = context_1.requestContext.getStore();
        const posChannel = this.isPosChannel({ ...(opts || {}), ua: String(reqCtx0?.ua || ''), clientId });
        const sid = posChannel ? null : (0, crypto_1.randomUUID)().replace(/-/g, '');
        const reqCtx = context_1.requestContext.getStore();
        const loginIp = String(reqCtx?.ip || '').slice(0, 64);
        const loginUa = String(reqCtx?.ua || '').slice(0, 255);
        let otherSessions = [];
        if (sid) {
            try {
                await this.db.execute("UPDATE sys_web_session SET logout_at=NOW() WHERE user_id=? AND logout_at IS NULL AND IFNULL(ip,'')=? AND IFNULL(ua,'')=?", [user.id, loginIp, loginUa]);
                const rows = await this.db.query(`SELECT ip, ua, login_at FROM sys_web_session
            WHERE user_id=? AND logout_at IS NULL AND login_at > DATE_SUB(NOW(), INTERVAL 30 MINUTE)
            ORDER BY login_at DESC LIMIT 5`, [user.id]);
                otherSessions = rows.map((r) => ({
                    ip: r.ip || '未知',
                    device: this.deviceText(r.ua),
                    loginAt: this.fmtTime(r.login_at),
                }));
            }
            catch (e) {
                this.logger.warn('查询同账号其他会话失败：' + (e?.message || e));
                otherSessions = [];
            }
            if (otherSessions.length && !confirm) {
                await this.writeAuthLog(input, '登录提示：该账号已在其他位置登录，等操作员确认', true, { clientId });
                return { needConfirm: true, username: user.username, realName: user.real_name, otherSessions };
            }
        }
        const token = await this.jwt.signAsync({
            uid: user.id,
            username: user.username,
            realName: user.real_name,
            storeId: user.store_id,
            userType: user.user_type,
            tv: auth.tokenVersion,
            ...(sid ? { sid } : {}),
            ...(clientId ? { cid: clientId } : {}),
        }, { expiresIn: posChannel ? '30d' : '24h' });
        await this.db.execute('UPDATE sys_user SET last_login_at=NOW() WHERE id=?', [user.id]);
        if (clientId) {
            await this.db.execute('UPDATE pos_login_log SET logout_at=NOW(), online_minutes=TIMESTAMPDIFF(MINUTE, login_at, NOW()) WHERE user_id=? AND client_id=? AND logout_at IS NULL', [user.id, clientId]);
        }
        await this.db.insert('pos_login_log', {
            store_id: user.store_id ?? null,
            user_id: user.id,
            username: user.username,
            real_name: user.real_name,
            client_id: clientId || null,
            login_at: new Date(),
            user_type: user.user_type,
        });
        if (clientId)
            this.cache.set(`pos:client:${user.id}`, clientId, 24 * 3600 * 1000);
        if (sid) {
            try {
                await this.db.insert('sys_web_session', {
                    user_id: user.id,
                    sid,
                    username: user.username,
                    real_name: user.real_name,
                    ip: loginIp,
                    ua: loginUa,
                    login_at: new Date(),
                    last_active_at: new Date(),
                });
            }
            catch (e) {
                this.logger.warn('写入 Web 会话失败（检查 sys_web_session 表是否已建）：' + (e?.message || e));
            }
            await this.writeAuthLog(user.username, `登录成功（网页后台 · ${this.deviceText(loginUa)}）`, true, { sid, ua: loginUa, ttl: '24h' }, { userId: user.id, realName: user.real_name, ip: loginIp, storeId: user.store_id ?? null });
        }
        const config = await this.loadStoreConfig(user.store_id ?? 0);
        return {
            token,
            userId: user.id,
            username: user.username,
            realName: user.real_name,
            phone: user.phone ?? null,
            storeId: user.store_id,
            storeName: user.store_name || this.storeName(user.store_id),
            userType: user.user_type,
            isHeadquarters: isHq,
            roles: auth.roles,
            permissions: auth.permCodes,
            isSuper: auth.isSuper,
            limits: auth.limits,
            config,
            otherSessions,
        };
    }
    async me() {
        const ctxUser = (0, context_1.currentUser)();
        const ctx = context_1.requestContext.getStore();
        const row = await this.db.one('SELECT id, username, real_name, phone, store_id, user_type, last_login_at FROM sys_user WHERE id=? LIMIT 1', [ctxUser.userId]);
        let session = null;
        if (ctx?.sessionId) {
            try {
                const s = await this.db.one('SELECT login_at, ip, ua FROM sys_web_session WHERE sid=? LIMIT 1', [ctx.sessionId]);
                if (s)
                    session = { loginAt: this.fmtTime(s.login_at), ip: s.ip || '', device: this.deviceText(s.ua) };
            }
            catch { }
        }
        return {
            userId: ctxUser.userId,
            username: row?.username ?? ctxUser.username,
            realName: row?.real_name ?? ctxUser.realName,
            phone: row?.phone ?? null,
            lastLoginAt: this.fmtTime(row?.last_login_at),
            session,
            storeId: ctxUser.storeId,
            userType: ctxUser.userType,
            isHeadquarters: ctxUser.isHeadquarters,
            roles: ctxUser.roles,
            permissions: ctxUser.permCodes,
            isSuper: ctxUser.isSuper,
            limits: ctxUser.limits,
            config: await this.loadStoreConfig(ctxUser.storeId ?? 0),
        };
    }
    async updateProfile(body) {
        const user = (0, context_1.currentUser)();
        const patch = {};
        if (body.realName != null) {
            const realName = String(body.realName).trim();
            if (!realName)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '显示名称不能为空');
            if (realName.length > 20)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '显示名称最多 20 个字');
            patch.real_name = realName;
        }
        if (body.phone != null) {
            const phone = String(body.phone).trim();
            if (phone && !/^[0-9\-+ ]{5,20}$/.test(phone))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '手机号格式不正确');
            patch.phone = phone || null;
        }
        if (!Object.keys(patch).length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '没有需要修改的内容');
        const sets = Object.keys(patch).map((k) => `${k}=?`).join(', ');
        await this.db.execute(`UPDATE sys_user SET ${sets}, updated_at=NOW() WHERE id=?`, [...Object.values(patch), user.userId]);
        if (patch.real_name) {
            await this.db.execute('UPDATE pos_login_log SET real_name=? WHERE user_id=? AND logout_at IS NULL', [patch.real_name, user.userId]);
        }
        const row = await this.db.one('SELECT real_name, phone FROM sys_user WHERE id=?', [user.userId]);
        return { realName: row?.real_name, phone: row?.phone ?? null };
    }
    async changePassword(oldPassword, newPassword) {
        const user = (0, context_1.currentUser)();
        if (!oldPassword)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请输入原密码');
        if (!newPassword)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请输入新密码');
        if (newPassword.length < 8 || newPassword.length > 20) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '新密码长度需为 8-20 位');
        }
        if (!/[a-zA-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '新密码需同时包含字母和数字');
        }
        if (/^(.)\1+$/.test(newPassword) || '12345678abcdefgh'.includes(newPassword)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '新密码过于简单，请更换');
        }
        const row = await this.db.one('SELECT password FROM sys_user WHERE id=? LIMIT 1', [user.userId]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '账号不存在');
        const stored = String(row.password || '');
        const sameAsOld = stored.startsWith('$2')
            ? await bcrypt.compare(newPassword, stored)
            : stored === newPassword;
        if (sameAsOld)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '新密码不能与原密码相同');
        const okOld = stored.startsWith('$2') ? await bcrypt.compare(oldPassword, stored) : stored === oldPassword;
        if (!okOld)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '原密码不正确');
        const hash = await bcrypt.hash(newPassword, 10);
        await this.db.execute('UPDATE sys_user SET password=?, updated_at=NOW() WHERE id=?', [hash, user.userId]);
        try {
            const mySid = context_1.requestContext.getStore()?.sessionId || '';
            const others = await this.db.query('SELECT sid FROM sys_web_session WHERE user_id=? AND logout_at IS NULL AND sid<>? LIMIT 50', [user.userId, mySid]);
            await this.db.execute('UPDATE sys_web_session SET logout_at=NOW() WHERE user_id=? AND logout_at IS NULL AND sid<>?', [user.userId, mySid]);
            for (const r of others)
                this.cache.set(`ws:dead:${r.sid}`, 1, 24 * 3600 * 1000);
        }
        catch (e) {
            this.logger.warn('改密后作废旧会话失败：' + (e?.message || e));
        }
        return { changed: true };
    }
    async profileTools() {
        const publicDir = path.join(__dirname, '..', '..', 'public');
        const dir = path.join(publicDir, 'download');
        let pkg = null;
        try {
            const files = fs.readdirSync(dir).filter((f) => /\.(exe|zip)$/i.test(f) && !/^unins/i.test(f));
            if (files.length) {
                const stats = files
                    .map((f) => ({ f, st: fs.statSync(path.join(dir, f)) }))
                    .sort((a, b) => b.st.mtimeMs - a.st.mtimeMs);
                const pick = stats.filter((x) => /收银台|Windows|MiLi/i.test(x.f));
                const top = (pick.length ? pick : stats)[0];
                const verFile = path.join(dir, 'client-version.txt');
                const vm = top.f.match(/(\d+\.\d+\.\d+)/);
                let version = vm ? vm[1] : '';
                if (!version) {
                    try {
                        version = fs.readFileSync(verFile, 'utf8').trim();
                    }
                    catch {
                        version = '';
                    }
                }
                pkg = {
                    fileName: top.f,
                    url: '/download/' + encodeURIComponent(top.f),
                    size: top.st.size,
                    sizeText: this.sizeText(top.st.size),
                    version: version || null,
                    updatedAt: this.fmtTime(top.st.mtime),
                };
            }
        }
        catch {
            pkg = null;
        }
        const pickApk = (include, exclude, strict) => {
            try {
                const files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.apk'));
                if (!files.length)
                    return null;
                const stats = files
                    .map((f) => ({ f, st: fs.statSync(path.join(dir, f)) }))
                    .filter((x) => !(exclude && exclude.test(x.f)))
                    .sort((a, b) => b.st.mtimeMs - a.st.mtimeMs);
                if (!stats.length)
                    return null;
                const pick = stats.filter((x) => include.test(x.f));
                if (strict && !pick.length)
                    return null;
                const top = pick.length ? pick[0] : stats[0];
                const m = top.f.match(/v?(\d+\.\d+\.\d+)/i);
                return {
                    fileName: top.f,
                    url: '/download/' + encodeURIComponent(top.f),
                    size: top.st.size,
                    sizeText: this.sizeText(top.st.size),
                    version: m ? m[1] : null,
                    updatedAt: this.fmtTime(top.st.mtime),
                };
            }
            catch {
                return null;
            }
        };
        const android = pickApk(/收银台|android/i, /大屏|自助|竖屏|横屏/);
        const androidBig = pickApk(/大屏|自助|横屏/, undefined, true);
        const androidPortrait = pickApk(/竖屏/, undefined, true);
        let remote = null;
        try {
            const files = fs.readdirSync(dir).filter((f) => /\.exe$/i.test(f) && /sunlogin|向日葵|remote|todesk/i.test(f));
            if (files.length) {
                const top = files
                    .map((f) => ({ f, st: fs.statSync(path.join(dir, f)) }))
                    .sort((a, b) => b.st.mtimeMs - a.st.mtimeMs)[0];
                remote = {
                    fileName: top.f,
                    url: '/download/' + encodeURIComponent(top.f),
                    size: top.st.size,
                    sizeText: this.sizeText(top.st.size),
                    updatedAt: this.fmtTime(top.st.mtime),
                };
            }
        }
        catch {
            remote = null;
        }
        let zipTool = null;
        try {
            const files = fs.readdirSync(dir).filter((f) => /\.exe$/i.test(f) && /360zip|360压缩|7z|winrar|bandizip/i.test(f));
            if (files.length) {
                const top = files
                    .map((f) => ({ f, st: fs.statSync(path.join(dir, f)) }))
                    .sort((a, b) => b.st.mtimeMs - a.st.mtimeMs)[0];
                zipTool = {
                    fileName: top.f,
                    url: '/download/' + encodeURIComponent(top.f),
                    size: top.st.size,
                    sizeText: this.sizeText(top.st.size),
                    updatedAt: this.fmtTime(top.st.mtime),
                };
            }
        }
        catch {
            zipTool = null;
        }
        const cfg = await this.db.query("SELECT config_key, config_value FROM sys_config WHERE config_key = 'systemName'");
        const map = {};
        for (const r of cfg)
            map[r.config_key] = r.config_value;
        let labelTool = null;
        try {
            const files = fs.readdirSync(dir).filter((f) => /\.(exe|zip)$/i.test(f) && /传秤|价签|label/i.test(f));
            if (files.length) {
                const top = files
                    .map((f) => ({ f, st: fs.statSync(path.join(dir, f)) }))
                    .sort((a, b) => b.st.mtimeMs - a.st.mtimeMs)[0];
                const m = top.f.match(/v?(\d+\.\d+\.\d+)/i);
                labelTool = {
                    fileName: top.f,
                    url: '/download/' + encodeURIComponent(top.f),
                    size: top.st.size,
                    sizeText: this.sizeText(top.st.size),
                    version: m ? m[1] : null,
                    updatedAt: this.fmtTime(top.st.mtime),
                };
            }
        }
        catch {
            labelTool = null;
        }
        const sysVer = this.versionFromDeploy();
        return {
            clientPackage: pkg,
            androidPackage: android,
            androidBigPackage: androidBig,
            androidPortraitPackage: androidPortrait,
            remotePackage: remote,
            zipToolPackage: zipTool,
            labelToolPackage: labelTool,
            system: {
                name: map.systemName || '零售管理系统',
                version: sysVer.version || '-',
                build: sysVer.build,
                node: process.version,
                serverTime: this.fmtTime(new Date()),
                uptimeSeconds: Math.floor(process.uptime()),
                uptimeHours: Math.round(process.uptime() / 3600),
                serverUptimeSeconds: Math.floor(os.uptime()),
                serverBootTime: this.fmtTime(new Date(Date.now() - os.uptime() * 1000)),
            },
        };
    }
    versionFromDeploy() {
        const root = path.join(__dirname, '..', '..');
        let version = '';
        for (const f of [path.join(root, '..', 'VERSION.txt'), path.join(root, 'VERSION.txt')]) {
            try {
                const v = fs.readFileSync(f, 'utf8').trim().split(/\r?\n/)[0].trim();
                if (v) {
                    version = v;
                    break;
                }
            }
            catch { }
        }
        let build = '';
        try {
            const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
            const m = /[?&]v=(\d+\.\d+\.\d+(?:\.\d+)*)/.exec(html);
            const parts = m ? decodeURIComponent(m[1]).split('.') : [];
            if (parts.length > 3 && version && parts.slice(0, 3).join('.') === version) {
                build = parts.slice(3).join('.');
            }
        }
        catch { }
        return { version, build };
    }
    sizeText(bytes) {
        if (bytes >= 1024 * 1024)
            return (bytes / 1024 / 1024).toFixed(1) + ' MB';
        return Math.max(1, Math.round(bytes / 1024)) + ' KB';
    }
    fmtTime(v) {
        if (!v)
            return null;
        if (typeof v === 'string')
            return v.replace('T', ' ').slice(0, 19);
        const d = new Date(v);
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }
    async checkOwnPassword(password) {
        const ctxUser = (0, context_1.currentUser)();
        if (!ctxUser?.userId)
            return false;
        const pwd = String(password ?? '');
        if (!pwd)
            return false;
        const row = await this.db.one('SELECT id, password FROM sys_user WHERE id=? AND is_deleted=0 LIMIT 1', [ctxUser.userId]);
        if (!row)
            return false;
        const stored = String(row.password || '');
        if (stored.startsWith('$2'))
            return bcrypt.compare(pwd, stored);
        const ok = stored === pwd;
        if (ok) {
            try {
                const hash = await bcrypt.hash(pwd, 10);
                await this.db.execute('UPDATE sys_user SET password=? WHERE id=?', [hash, row.id]);
            }
            catch { }
        }
        return ok;
    }
    async lockScreen(reason) {
        const ctxUser = (0, context_1.currentUser)();
        const ctx = context_1.requestContext.getStore();
        const why = String(reason || '') === 'idle' ? '无操作自动锁屏' : '临时离开（手动锁屏）';
        await this.writeAuthLog(ctxUser?.username || '', `锁屏：${why}`, true, { sid: ctx?.sessionId || null, clientId: ctx?.clientId || null }, { userId: ctxUser?.userId ?? null, realName: ctxUser?.realName ?? null, ip: ctx?.ip ?? null, storeId: ctxUser?.storeId ?? null }, '/api/auth/lock');
        return { locked: true };
    }
    async unlockScreen(password) {
        const ctxUser = (0, context_1.currentUser)();
        const ctx = context_1.requestContext.getStore();
        const uid = ctxUser?.userId || 0;
        const ip = String(ctx?.ip || '');
        const failKey = `unlock:fail:uid:${uid}`;
        const fails = Number(this.cache.get(failKey) ?? 0);
        if (!this.isTrustedLoginIp(ip) && fails >= 5) {
            throw new result_1.BizException(result_1.Code.LOGIN_ERROR, '密码错误次数过多，请 10 分钟后再试，或点「换人登录」重新登录');
        }
        if (!String(password || ''))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请输入登录密码');
        const ok = await this.checkOwnPassword(String(password || ''));
        if (!ok) {
            if (!this.isTrustedLoginIp(ip))
                this.cache.set(failKey, fails + 1, 10 * 60 * 1000);
            await this.writeAuthLog(ctxUser?.username || '', '锁屏解锁失败：密码错误', false, { sid: ctx?.sessionId || null, fails: fails + 1 }, { userId: uid, realName: ctxUser?.realName ?? null, ip: ip || null, storeId: ctxUser?.storeId ?? null }, '/api/auth/unlock');
            throw new result_1.BizException(result_1.Code.LOGIN_ERROR, '密码不正确');
        }
        this.cache.delete(failKey);
        await this.writeAuthLog(ctxUser?.username || '', '锁屏解锁成功', true, { sid: ctx?.sessionId || null }, { userId: uid, realName: ctxUser?.realName ?? null, ip: ip || null, storeId: ctxUser?.storeId ?? null }, '/api/auth/unlock');
        return { unlocked: true };
    }
    async logout() {
        const ctx = context_1.requestContext.getStore();
        const uid = ctx?.user?.userId;
        if (uid) {
            await this.db.execute('UPDATE pos_login_log SET logout_at=NOW(), online_minutes=GREATEST(1,TIMESTAMPDIFF(MINUTE, login_at, NOW())) WHERE user_id=? AND logout_at IS NULL ORDER BY id DESC LIMIT 1', [uid]);
        }
        if (ctx?.sessionId) {
            try {
                await this.db.execute('UPDATE sys_web_session SET logout_at=NOW() WHERE sid=? AND logout_at IS NULL', [ctx.sessionId]);
            }
            catch { }
            this.cache.set(`ws:dead:${ctx.sessionId}`, 1, 24 * 3600 * 1000);
        }
        if (uid) {
            await this.writeAuthLog(ctx?.user?.username || '', `退出登录（${ctx?.clientId ? '收银台' : '网页后台'}）`, true, { sid: ctx?.sessionId || null }, { userId: uid, realName: ctx?.user?.realName, ip: ctx?.ip ?? null });
        }
        return null;
    }
    deviceText(ua) {
        const s = String(ua || '');
        if (!s)
            return '未知设备';
        let os = '其他系统';
        if (/Windows NT 10/.test(s))
            os = 'Windows';
        else if (/Windows NT 6\.1/.test(s))
            os = 'Win7';
        else if (/Windows/.test(s))
            os = 'Windows';
        else if (/Android/.test(s))
            os = '安卓';
        else if (/iPhone|iPad|iPod/.test(s))
            os = 'iOS';
        else if (/Mac OS X|Macintosh/.test(s))
            os = 'Mac';
        else if (/Linux/.test(s))
            os = 'Linux';
        let br = '浏览器';
        if (/MicroMessenger/.test(s))
            br = '微信';
        else if (/Edg\//.test(s))
            br = 'Edge';
        else if (/Chrome\//.test(s))
            br = 'Chrome';
        else if (/Firefox\//.test(s))
            br = 'Firefox';
        else if (/Safari\//.test(s))
            br = 'Safari';
        return `${os} · ${br}`;
    }
    storeName(storeId) {
        return storeId ? `门店${storeId}` : '总部';
    }
    async writeAuthLog(username, operation, success, extra, who, url) {
        try {
            const ctx = context_1.requestContext.getStore();
            await this.db.insert('sys_operation_log', {
                store_id: who?.storeId ?? (ctx?.storeId || null),
                user_id: who?.userId ?? null,
                module: 'AUTH',
                operation: String(operation).slice(0, 190),
                method: 'POST',
                url: url || '/api/auth/login',
                ip: (who?.ip ?? ctx?.ip ?? null) || null,
                params: JSON.stringify({ username, realName: who?.realName ?? null, ...(extra || {}) }).slice(0, 60000),
                result: success ? '成功' : '失败',
                success: success ? 1 : 0,
                cost_ms: 0,
                created_at: new Date(),
            });
        }
        catch { }
    }
    async loadStoreConfig(storeId) {
        const rows = await this.db.query('SELECT config_key, config_value FROM sys_config WHERE store_id IN (0, ?)', [storeId]);
        const cfg = {};
        for (const r of rows) {
            const v = r.config_value;
            cfg[r.config_key] = v === 'true' ? true : v === 'false' ? false : v;
        }
        return {
            merchantName: String(cfg.merchant_name || cfg.system_name || '').trim(),
            autoRounding: cfg.auto_rounding ?? true, roundingMode: Number(cfg.rounding_mode ?? 0),
            roundingFreeYuan: Number(cfg.rounding_free_yuan ?? 0),
            roundingFreeJiao: Number(cfg.rounding_free_jiao ?? 5),
            roundingFreeFen: Number(cfg.rounding_free_fen ?? 0),
            autoPrintReceipt: cfg.auto_print_receipt ?? true,
            payAsMember: cfg.pay_as_member ?? false,
            offlineEnabled: cfg.offline_pos_enabled ?? true,
            paymentChannels: cfg.payment_channels ?? 'wechat,alipay,cash,card,balance',
            pointsDeductRate: Number(cfg.points_deduct_rate ?? 0.01),
            pointsEarnRate: Number(cfg.points_earn_rate ?? 1),
            idleLogoutMin: Number(cfg.idle_logout_min ?? 10),
        };
    }
};
exports.AuthService = AuthService;
exports.AuthService = AuthService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        jwt_1.JwtService,
        cache_1.CacheService,
        auth_context_service_1.AuthContextService])
], AuthService);
//# sourceMappingURL=auth.service.js.map