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
var PermGuard_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.PermGuard = void 0;
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const result_1 = require("../common/result");
const context_1 = require("../common/context");
const require_perm_decorator_1 = require("./require-perm.decorator");
const open_decorator_1 = require("../modules/open/open.decorator");
let PermGuard = class PermGuard {
    static { PermGuard_1 = this; }
    reflector;
    static audited = new Set();
    constructor(reflector) {
        this.reflector = reflector;
    }
    canActivate(ctx) {
        const isOpenApi = this.reflector.getAllAndOverride(open_decorator_1.OPEN_API_KEY, [ctx.getHandler(), ctx.getClass()]);
        if (isOpenApi)
            return true;
        const codes = this.reflector.getAllAndOverride(require_perm_decorator_1.PERM_KEY, [ctx.getHandler(), ctx.getClass()]);
        if (!codes || !codes.length) {
            const req = ctx.switchToHttp().getRequest();
            const method = String(req?.method || '');
            if (method && method !== 'GET' && method !== 'HEAD') {
                const key = method + ' ' + String(req?.route?.path || req?.path || '');
                if (!PermGuard_1.audited.has(key)) {
                    PermGuard_1.audited.add(key);
                    console.warn('[perm-audit] 写接口未声明 @RequirePerm：' + key);
                }
                if (process.env.PERM_STRICT === '1') {
                    throw new result_1.BizException(result_1.Code.FORBIDDEN, '该接口未配置权限，已按严格模式拒绝');
                }
            }
            return true;
        }
        const user = context_1.requestContext.getStore()?.user;
        if (!user)
            throw new result_1.BizException(result_1.Code.UNAUTHORIZED, '未登录或令牌已过期');
        if (user.isSuper)
            return true;
        if (codes.some((c) => (user.permCodes || []).includes(c)))
            return true;
        throw new result_1.BizException(result_1.Code.FORBIDDEN, '无操作权限，请联系店长授权');
    }
};
exports.PermGuard = PermGuard;
exports.PermGuard = PermGuard = PermGuard_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [core_1.Reflector])
], PermGuard);
//# sourceMappingURL=perm.guard.js.map