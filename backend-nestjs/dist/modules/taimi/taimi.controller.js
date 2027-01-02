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
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TaimiController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const taimi_service_1 = require("./taimi.service");
let TaimiController = class TaimiController {
    service;
    constructor(service) {
        this.service = service;
    }
    channels() { return this.service.channels(); }
    status(ch) { return this.service.status(undefined, ch || 'TAIMI'); }
    captcha(body) {
        return this.service.captcha({ shopNo: body?.shopNo, username: body?.username, password: body?.password }, undefined, body?.ch || 'TAIMI');
    }
    login(body) {
        return this.service.login(body?.verifyCode, { shopNo: body?.shopNo, username: body?.username, password: body?.password }, undefined, body?.ch || 'TAIMI');
    }
    member(phone, ch) {
        return this.service.queryMember(phone, undefined, ch || 'TAIMI');
    }
    logs(q) { return this.service.logs(q); }
    alerts(ch) { return this.service.alerts(ch || 'TAIMI'); }
    async refreshShopName(body) {
        const name = await this.service.refreshShopName(undefined, true, body?.ch || 'TAIMI');
        return { shopName: name, ok: !!name };
    }
    verify(id) { return this.service.verifyUnknown(Number(id)); }
    dispose(id, body) { return this.service.dispose(Number(id), body || {}); }
    linkMember(id) { return this.service.linkMember(Number(id)); }
    reconcile(date, ch) {
        return this.service.reconcile(date, ch || 'TAIMI');
    }
    posStatus(ch) { return this.service.posStatus(undefined, ch || 'TAIMI'); }
    posPrecheck(ch) { return this.service.precheck(undefined, ch || 'TAIMI'); }
    posCaptcha(body) {
        return this.service.posCaptcha(body || {}, undefined, body?.ch || 'TAIMI');
    }
    posLogin(body) {
        return this.service.posLogin(body || {}, undefined, body?.ch || 'TAIMI');
    }
    posKeepalive(body) {
        return this.service.posKeepalive(undefined, body?.ch || 'TAIMI');
    }
};
exports.TaimiController = TaimiController;
__decorate([
    (0, common_1.Get)('channels'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sell'),
    (0, swagger_1.ApiOperation)({ summary: '积分通道清单（太米 / 鲸有米）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "channels", null);
__decorate([
    (0, common_1.Get)('status'),
    (0, require_perm_decorator_1.RequirePerm)('system:payment'),
    (0, swagger_1.ApiOperation)({ summary: '积分通道配置与登录状态（ch=TAIMI/JINGYOUMI）' }),
    __param(0, (0, common_1.Query)('ch')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "status", null);
__decorate([
    (0, common_1.Post)('captcha'),
    (0, require_perm_decorator_1.RequirePerm)('system:payment'),
    (0, swagger_1.ApiOperation)({ summary: '取登录图形验证码（base64）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "captcha", null);
__decorate([
    (0, common_1.Post)('login'),
    (0, require_perm_decorator_1.RequirePerm)('system:payment'),
    (0, swagger_1.ApiOperation)({ summary: '人工输入验证码登录通道后台' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "login", null);
__decorate([
    (0, common_1.Get)('member'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sell'),
    (0, swagger_1.ApiOperation)({ summary: '按手机号查积分会员与可抵金额（收银台用）' }),
    __param(0, (0, common_1.Query)('phone')),
    __param(1, (0, common_1.Query)('ch')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "member", null);
__decorate([
    (0, common_1.Get)('logs'),
    (0, require_perm_decorator_1.RequirePerm)('system:payment', 'taimi:audit'),
    (0, swagger_1.ApiOperation)({ summary: '积分台账（扣减/退回，按通道隔离）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "logs", null);
__decorate([
    (0, common_1.Get)('alerts'),
    (0, require_perm_decorator_1.RequirePerm)('system:payment', 'taimi:audit'),
    (0, swagger_1.ApiOperation)({ summary: '积分告警汇总（待核对/失败/卡单/已扣未收满/金额不符/无归属）' }),
    __param(0, (0, common_1.Query)('ch')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "alerts", null);
__decorate([
    (0, common_1.Post)('shopname'),
    (0, require_perm_decorator_1.RequirePerm)('system:payment'),
    (0, swagger_1.ApiOperation)({ summary: '用已保存的登录重新读取店铺名（不需要验证码）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], TaimiController.prototype, "refreshShopName", null);
__decorate([
    (0, common_1.Post)('logs/:id/verify'),
    (0, require_perm_decorator_1.RequirePerm)('taimi:audit'),
    (0, swagger_1.ApiOperation)({ summary: '核对一条未知态台账（按已使用积分增量判断到底扣没扣）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "verify", null);
__decorate([
    (0, common_1.Post)('logs/:id/dispose'),
    (0, require_perm_decorator_1.RequirePerm)('taimi:audit'),
    (0, swagger_1.ApiOperation)({ summary: '人工处置（确认已生效/确认未生效/作废），必须填原因并记录处置人' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "dispose", null);
__decorate([
    (0, common_1.Post)('logs/:id/link-member'),
    (0, require_perm_decorator_1.RequirePerm)('taimi:audit', 'member:list'),
    (0, swagger_1.ApiOperation)({ summary: '给无归属的台账补建/关联本地会员卡，并回填同手机号的历史行' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "linkMember", null);
__decorate([
    (0, common_1.Get)('reconcile'),
    (0, require_perm_decorator_1.RequirePerm)('taimi:audit'),
    (0, swagger_1.ApiOperation)({ summary: '今日核对：收款/退回合计 + 失败/未知/卡单/已扣未收满/金额不符' }),
    __param(0, (0, common_1.Query)('date')),
    __param(1, (0, common_1.Query)('ch')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "reconcile", null);
__decorate([
    (0, common_1.Get)('pos/status'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sell'),
    (0, swagger_1.ApiOperation)({ summary: '收银台查积分通道登录状态' }),
    __param(0, (0, common_1.Query)('ch')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "posStatus", null);
__decorate([
    (0, common_1.Get)('pos/precheck'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sell'),
    (0, swagger_1.ApiOperation)({ summary: '收款前预检：通道是否启用、已登录、网络可达（结果缓存 15 秒）' }),
    __param(0, (0, common_1.Query)('ch')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "posPrecheck", null);
__decorate([
    (0, common_1.Post)('pos/captcha'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sell'),
    (0, swagger_1.ApiOperation)({ summary: '收银台取图形验证码（可现场填账号密码并保存）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "posCaptcha", null);
__decorate([
    (0, common_1.Post)('pos/login'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sell'),
    (0, swagger_1.ApiOperation)({ summary: '收银台人工填验证码登录通道后台' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "posLogin", null);
__decorate([
    (0, common_1.Post)('pos/keepalive'),
    (0, require_perm_decorator_1.RequirePerm)('pos:sell'),
    (0, swagger_1.ApiOperation)({ summary: '收银台保活：定时访问通道后台，防止会话闲置过期' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], TaimiController.prototype, "posKeepalive", null);
exports.TaimiController = TaimiController = __decorate([
    (0, swagger_1.ApiTags)('支付 · 积分通道（太米 / 鲸有米）'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('taimi'),
    __metadata("design:paramtypes", [taimi_service_1.TaimiService])
], TaimiController);
//# sourceMappingURL=taimi.controller.js.map