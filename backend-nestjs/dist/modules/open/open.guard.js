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
exports.OpenGuard = void 0;
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
const open_service_1 = require("./open.service");
const open_decorator_1 = require("./open.decorator");
const open_sign_util_1 = require("./open-sign.util");
function rawBodyOf(req) {
    const raw = req?.rawBody;
    if (raw && Buffer.isBuffer(raw))
        return raw.toString('utf8');
    const body = req?.body;
    const empty = body == null || (typeof body === 'object' && !Array.isArray(body) && !Object.keys(body).length);
    if (empty)
        return '';
    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该开放接口只接受无报文请求；带报文的接口需要先开启原始报文保留');
}
let OpenGuard = class OpenGuard {
    reflector;
    service;
    constructor(reflector, service) {
        this.reflector = reflector;
        this.service = service;
    }
    async canActivate(ctx) {
        const req = ctx.switchToHttp().getRequest();
        const started = Date.now();
        const method = String(req?.method || 'GET').toUpperCase();
        const path = (0, open_sign_util_1.signedPathOf)(req);
        const queryText = String(req?.originalUrl || '').split('?')[1] || '';
        const ip = (0, open_sign_util_1.clientIpOf)(req);
        const headers = (0, open_sign_util_1.readOpenHeaders)(req?.headers || {});
        const needScope = this.reflector.getAllAndOverride(open_decorator_1.OPEN_SCOPE_KEY, [ctx.getHandler(), ctx.getClass()]) || '';
        let bizCode = 0;
        let httpStatus = 200;
        let bodyHash = open_sign_util_1.EMPTY_BODY_SHA256;
        try {
            if (!headers.appId || !headers.ts || !headers.nonce || !headers.sign) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '缺少签名请求头：X-Open-App / X-Open-Ts / X-Open-Nonce / X-Open-Sign');
            }
            const app = await this.service.findApp(headers.appId);
            if (!app)
                throw new result_1.BizException(result_1.Code.UNAUTHORIZED, '应用不存在或已被删除');
            if (Number(app.status) !== 1)
                throw new result_1.BizException(result_1.Code.FORBIDDEN, '该应用已停用');
            if (!(0, open_sign_util_1.ipAllowed)(ip, app.ipWhitelist)) {
                throw new result_1.BizException(result_1.Code.FORBIDDEN, `来源 IP ${ip || '未知'} 不在该应用的白名单内`);
            }
            const rateErr = this.service.checkRate(app, needScope === 'order.write' ? 'write' : 'read');
            if (rateErr)
                throw new result_1.BizException(result_1.Code.RATE_LIMITED, rateErr);
            const tsCheck = (0, open_sign_util_1.checkTs)(headers.ts);
            if (!tsCheck.ok)
                throw new result_1.BizException(result_1.Code.SIGN_ERROR, tsCheck.reason);
            const rawBody = rawBodyOf(req);
            bodyHash = rawBody ? (0, open_sign_util_1.sha256Hex)(rawBody) : open_sign_util_1.EMPTY_BODY_SHA256;
            const okSign = (0, open_sign_util_1.verifySign)(this.service.secretOf(app), method, path, headers.ts, headers.nonce, rawBody, headers.sign);
            if (!okSign)
                throw new result_1.BizException(result_1.Code.SIGN_ERROR, '签名校验失败（请按 方法/路径/时间戳/随机串/报文摘要 的顺序拼串后 HMAC-SHA256）');
            if (!this.service.useNonce(app.appId, headers.nonce, open_sign_util_1.OPEN_NONCE_TTL_MS)) {
                throw new result_1.BizException(result_1.Code.SIGN_ERROR, '该 nonce 在 5 分钟内已被使用（防重放）');
            }
            const scopes = (0, open_sign_util_1.parseScopeList)(app.scopes);
            if (needScope && !(0, open_sign_util_1.scopeAllows)(scopes, needScope)) {
                throw new result_1.BizException(result_1.Code.FORBIDDEN, `该应用未被授予「${needScope}」能力`);
            }
            const appStores = (0, open_sign_util_1.parseStoreList)(app.stores);
            const storeFromBody = this.reflector.getAllAndOverride(open_decorator_1.OPEN_STORE_BODY_KEY, [ctx.getHandler(), ctx.getClass()]) === true;
            const resolved = storeFromBody
                ? { ok: true, storeId: 0, code: 0, message: '' }
                : (0, open_sign_util_1.resolveStore)(appStores, Number(req?.query?.storeId));
            if (!resolved.ok)
                throw new result_1.BizException(resolved.code, resolved.message);
            this.injectContext(app, appStores, resolved.storeId, scopes);
            this.service.touchLastUsed(app.appId);
            return true;
        }
        catch (e) {
            bizCode = Number(e?.code) || result_1.Code.SYSTEM_ERROR;
            httpStatus = bizCode === result_1.Code.UNAUTHORIZED ? 401
                : bizCode === result_1.Code.FORBIDDEN ? 403
                    : bizCode === result_1.Code.RATE_LIMITED ? 429
                        : 200;
            throw e;
        }
        finally {
            this.service.writeLog({
                appId: headers.appId,
                method,
                path,
                query: queryText,
                bodyHash,
                bizCode,
                httpStatus,
                costMs: Date.now() - started,
                ip,
            });
        }
    }
    injectContext(app, appStores, storeId, scopes) {
        const store = context_1.requestContext.getStore();
        if (!store) {
            throw new result_1.BizException(result_1.Code.SYSTEM_ERROR, '请求上下文缺失，请检查鉴权中间件是否被调整');
        }
        const canWrite = (0, open_sign_util_1.scopeAllows)(scopes, 'order.write');
        const fakeUser = {
            userId: 0,
            username: `open:${app.appId}`,
            realName: app.appName || app.appId,
            storeId: null,
            userType: 3,
            isHeadquarters: true,
            roles: [],
            permCodes: canWrite ? [...open_decorator_1.OPEN_WRITE_PERMS] : [],
            isSuper: false,
            limits: canWrite
                ? { maxDiscountRate: 0, maxPriceChangeRate: 100, allowBelowCost: true }
                : { maxDiscountRate: 100, maxPriceChangeRate: 0, allowBelowCost: false },
            hidePrices: ['cost'],
            dataScope: appStores.length ? 3 : 1,
            scopeStoreIds: appStores.length ? appStores : undefined,
        };
        store.user = fakeUser;
        store.storeId = Number(storeId) > 0 ? Number(storeId) : 0;
        store.clientId = `OPEN_${app.appId}`;
    }
};
exports.OpenGuard = OpenGuard;
exports.OpenGuard = OpenGuard = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [core_1.Reflector, open_service_1.OpenService])
], OpenGuard);
//# sourceMappingURL=open.guard.js.map