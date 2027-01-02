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
exports.CustomerGuard = void 0;
const common_1 = require("@nestjs/common");
const jwt_1 = require("@nestjs/jwt");
const result_1 = require("../../common/result");
let CustomerGuard = class CustomerGuard {
    jwt;
    constructor(jwt) {
        this.jwt = jwt;
    }
    async canActivate(ctx) {
        const req = ctx.switchToHttp().getRequest();
        const header = req.headers['authorization'] || '';
        const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
        if (!token)
            throw new result_1.BizException(result_1.Code.UNAUTHORIZED, '请先登录');
        try {
            const payload = await this.jwt.verifyAsync(token);
            if (payload?.typ !== 'm' || !payload?.mid)
                throw new Error('bad token');
            req.memberId = Number(payload.mid);
            return true;
        }
        catch {
            throw new result_1.BizException(result_1.Code.UNAUTHORIZED, '登录已过期，请重新登录');
        }
    }
};
exports.CustomerGuard = CustomerGuard;
exports.CustomerGuard = CustomerGuard = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [jwt_1.JwtService])
], CustomerGuard);
//# sourceMappingURL=customer.guard.js.map