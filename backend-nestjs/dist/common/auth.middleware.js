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
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthMiddleware = void 0;
const common_1 = require("@nestjs/common");
const jwt_1 = require("@nestjs/jwt");
const context_1 = require("./context");
const auth_context_service_1 = require("../infra/auth-context.service");
const cache_1 = require("../infra/cache");
const db_1 = require("../infra/db");
let AuthMiddleware = class AuthMiddleware {
    jwt;
    authCtx;
    cache;
    db;
    constructor(jwt, authCtx, cache, db) {
        this.jwt = jwt;
        this.authCtx = authCtx;
        this.cache = cache;
        this.db = db;
    }
    ipOf(req) {
        const real = req.headers['x-real-ip'];
        const rip = String((Array.isArray(real) ? real[0] : real) || '').trim();
        if (rip)
            return rip.replace(/^::ffff:/, '');
        const xff = req.headers['x-forwarded-for'];
        const raw = String((Array.isArray(xff) ? xff[0] : xff) || '');
        const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
        if (parts.length)
            return parts[parts.length - 1].replace(/^::ffff:/, '');
        return String(req.ip || '').replace(/^::ffff:/, '');
    }
    uaOf(req) {
        return String(req.headers['user-agent'] || '').slice(0, 255);
    }
    async noteSessionEnd(payload, req, reason) {
        try {
            const uid = Number(payload?.uid || 0);
            if (!uid)
                return;
            const sid = String(payload?.sid || '');
            const ip = this.ipOf(req);
            const key = `ws:end:${sid || ip}:${uid}`;
            if (this.cache.get(key))
                return;
            this.cache.set(key, 1, 60 * 60 * 1000);
            const ua = this.uaOf(req);
            const dev = (() => {
                const s = ua;
                let os = '其他系统';
                if (/Windows/.test(s))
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
            })();
            await this.db.insert('sys_operation_log', {
                store_id: Number(payload?.storeId || 0) || null,
                user_id: uid,
                module: 'AUTH',
                operation: String(`会话失效：${reason}`).slice(0, 190),
                method: String(req.method || 'GET').slice(0, 10),
                url: String(req.originalUrl || '').slice(0, 200),
                ip: ip || null,
                params: JSON.stringify({ sid, ua, device: dev }).slice(0, 2000),
                result: '失败',
                success: 0,
                cost_ms: 0,
                created_at: new Date(),
            });
        }
        catch { }
    }
    async idleMinutes() {
        const hit = this.cache.get('cfg:idle:min');
        if (hit !== undefined && hit !== null && hit !== '')
            return Number(hit);
        let min = 10;
        try {
            const row = await this.db.one("SELECT config_value FROM sys_config WHERE config_key='idle_logout_min' AND store_id=0 LIMIT 1");
            const n = Number(row?.config_value);
            if (Number.isFinite(n) && n >= 0)
                min = n;
        }
        catch { }
        this.cache.set('cfg:idle:min', min, 60 * 1000);
        return min;
    }
    async touchWebSession(payload, req, res) {
        const sid = String(payload?.sid || '');
        if (!sid)
            return true;
        const min = await this.idleMinutes();
        if (!min)
            return true;
        const aliveKey = `ws:act:${sid}`;
        try {
            if (this.cache.get(aliveKey))
                return true;
            const r = await this.db.execute(`UPDATE sys_web_session SET last_active_at=NOW()
          WHERE sid=? AND logout_at IS NULL AND last_active_at >= DATE_SUB(NOW(), INTERVAL ? MINUTE)`, [sid, min]);
            if (Number(r?.affectedRows || 0) > 0) {
                this.cache.set(aliveKey, 1, 30 * 1000);
                return true;
            }
            const row = await this.db.one('SELECT last_active_at, logout_at FROM sys_web_session WHERE sid=? LIMIT 1', [sid]);
            if (!row)
                return true;
            this.cache.set(`ws:dead:${sid}`, 1, 24 * 3600 * 1000);
            this.cache.set(`ws:why:${sid}`, 'idle', 24 * 3600 * 1000);
            try {
                await this.db.execute('UPDATE sys_web_session SET logout_at=NOW() WHERE sid=? AND logout_at IS NULL', [sid]);
            }
            catch { }
            await this.noteSessionEnd(payload, req, `超过 ${min} 分钟没有操作，会话已自动退出`);
            try {
                res?.setHeader('X-Session-End', 'idle');
            }
            catch { }
            return false;
        }
        catch {
            return true;
        }
    }
    async use(req, res, next) {
        const header = req.headers['authorization'] || '';
        const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : null;
        if (token) {
            try {
                const payload = await this.jwt.verifyAsync(token);
                if (payload.sid) {
                    if (!payload.exp) {
                        await this.noteSessionEnd(payload, req, '旧版长期令牌已作废，要求重新登录');
                        throw new Error('legacy web token without exp');
                    }
                    if (this.cache.get(`ws:dead:${payload.sid}`)) {
                        const why = String(this.cache.get(`ws:why:${payload.sid}`) || '');
                        if (why === 'idle') {
                            try {
                                res?.setHeader('X-Session-End', 'idle');
                            }
                            catch { }
                        }
                        await this.noteSessionEnd(payload, req, why === 'idle'
                            ? '会话已因长时间无操作退出，要求重新登录'
                            : '会话已退出或已作废，要求重新登录');
                        throw new Error('web session revoked');
                    }
                    if (!(await this.touchWebSession(payload, req, res))) {
                        throw new Error('web session idle timeout');
                    }
                }
                const auth = await this.authCtx.load(Number(payload.uid));
                if (auth && auth.status === 1 && Number(payload.tv ?? 0) === auth.tokenVersion) {
                    const user = {
                        userId: auth.userId,
                        username: auth.username,
                        realName: auth.realName,
                        storeId: auth.storeId,
                        userType: auth.userType,
                        isHeadquarters: auth.storeId == null || auth.userType === 3,
                        roles: auth.roles,
                        permCodes: auth.permCodes,
                        isSuper: auth.isSuper,
                        limits: auth.limits,
                        userCode: auth.userCode,
                        personTypes: auth.personTypes,
                        hidePrices: auth.hidePrices,
                        dataScope: auth.dataScope,
                        scopeStoreIds: auth.scopeStoreIds,
                        salesmanScope: auth.salesmanScope,
                        scopeSalesmanIds: auth.scopeSalesmanIds,
                        scopeSupplierIds: auth.scopeSupplierIds,
                        scopeCategoryIds: auth.scopeCategoryIds,
                        purchasePriceUpLimit: auth.purchasePriceUpLimit,
                        freshPriceUpLimit: auth.freshPriceUpLimit,
                        wholesalePriceDownLimit: auth.wholesalePriceDownLimit,
                        cashierPerms: auth.cashierPerms,
                    };
                    const storeHeader = req.headers['x-store-id'];
                    const storeId = storeHeader != null && user.isHeadquarters ? Number(storeHeader) : (user.storeId ?? undefined);
                    const ctx = {
                        user, storeId,
                        clientId: req.headers['x-client-id'] || (payload.cid ? String(payload.cid) : undefined),
                        ip: this.ipOf(req),
                        ua: this.uaOf(req),
                        sessionId: payload.sid ? String(payload.sid) : undefined,
                    };
                    try {
                        const nowSec = Math.floor(Date.now() / 1000);
                        const exp = Number(payload.exp || 0);
                        if (payload.sid && exp && exp - nowSec < 12 * 3600) {
                            const fresh = await this.jwt.signAsync({
                                uid: payload.uid,
                                username: payload.username,
                                realName: payload.realName,
                                storeId: payload.storeId,
                                userType: payload.userType,
                                tv: payload.tv,
                                sid: payload.sid,
                            });
                            res.setHeader('X-Refresh-Token', fresh);
                        }
                    }
                    catch { }
                    return context_1.requestContext.run(ctx, () => next());
                }
            }
            catch {
                try {
                    const p = this.jwt.decode(token);
                    if (p?.sid) {
                        const expMs = Number(p.exp || 0) * 1000;
                        const reason = expMs && expMs <= Date.now()
                            ? '已超过有效期，要求重新登录'
                            : '令牌校验未通过，要求重新登录';
                        await this.noteSessionEnd(p, req, reason);
                    }
                }
                catch { }
            }
        }
        return context_1.requestContext.run({ ip: this.ipOf(req), ua: this.uaOf(req), clientId: req.headers['x-client-id'] }, () => next());
    }
};
exports.AuthMiddleware = AuthMiddleware;
exports.AuthMiddleware = AuthMiddleware = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [jwt_1.JwtService,
        auth_context_service_1.AuthContextService,
        cache_1.CacheService,
        db_1.DbService])
], AuthMiddleware);
//# sourceMappingURL=auth.middleware.js.map