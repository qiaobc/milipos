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
exports.AuthController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const auth_service_1 = require("./auth.service");
const jwt_guard_1 = require("./jwt.guard");
const db_1 = require("../infra/db");
let AuthController = class AuthController {
    auth;
    db;
    constructor(auth, db) {
        this.auth = auth;
        this.db = db;
    }
    async loginNotice() {
        const rows = await this.db.query(`SELECT config_key, config_value FROM sys_config
        WHERE store_id=0 AND config_key IN ('login_notice_title','login_notice_text','login_notice_sign')`);
        const map = {};
        for (const r of rows)
            map[String(r.config_key)] = String(r.config_value == null ? '' : r.config_value);
        const title = String(map.login_notice_title || '').trim();
        const text = String(map.login_notice_text || '').trim();
        const sign = String(map.login_notice_sign || '').trim();
        return { enabled: !!title, title, text, sign };
    }
    login(body, req) {
        const h = req?.headers || {};
        return this.auth.login(body.username, body.password, body?.clientId, body?.confirm === true, {
            webHeader: String(h['x-client'] || '').toLowerCase() === 'web-admin',
            srcHeader: String(h['x-client-source'] || '').toLowerCase(),
            clientIdHeader: String(h['x-client-id'] || ''),
        });
    }
    me() {
        return this.auth.me();
    }
    logout() {
        return this.auth.logout();
    }
    lock(body) {
        return this.auth.lockScreen(body?.reason);
    }
    unlock(body) {
        return this.auth.unlockScreen(body?.password || '');
    }
    updateProfile(body) {
        return this.auth.updateProfile(body || {});
    }
    changePassword(body) {
        return this.auth.changePassword(body?.oldPassword || '', body?.newPassword || '');
    }
    changePasswordPost(body) {
        return this.auth.changePassword(body?.oldPassword || body?.old_password || '', body?.newPassword || body?.new_password || '');
    }
    profileTools() {
        return this.auth.profileTools();
    }
};
exports.AuthController = AuthController;
__decorate([
    (0, common_1.Get)('login-notice'),
    (0, swagger_1.ApiOperation)({ summary: '登录页公告（公开，未登录可读；未配置时 enabled=false）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "loginNotice", null);
__decorate([
    (0, common_1.Post)('login'),
    (0, swagger_1.ApiOperation)({ summary: '登录（返回 token + 角色权限 + 门店配置）' }),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "login", null);
__decorate([
    (0, common_1.Get)('me'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, swagger_1.ApiOperation)({ summary: '当前登录人信息（含角色、权限码、收银限制）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "me", null);
__decorate([
    (0, common_1.Post)('logout'),
    (0, swagger_1.ApiOperation)({ summary: '退出登录' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "logout", null);
__decorate([
    (0, common_1.Post)('lock'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, swagger_1.ApiOperation)({ summary: '锁屏留痕（临时离开 / 无操作自动锁）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "lock", null);
__decorate([
    (0, common_1.Post)('unlock'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, swagger_1.ApiOperation)({ summary: '锁屏解锁（校验本人密码，不换令牌）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "unlock", null);
__decorate([
    (0, common_1.Put)('profile'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, swagger_1.ApiOperation)({ summary: '修改自己的显示名称' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "updateProfile", null);
__decorate([
    (0, common_1.Put)('password'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, swagger_1.ApiOperation)({ summary: '修改自己的登录密码（需校验原密码）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "changePassword", null);
__decorate([
    (0, common_1.Post)('password'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, swagger_1.ApiOperation)({ summary: '修改登录密码（POST 兼容老收银台）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "changePasswordPost", null);
__decorate([
    (0, common_1.Get)('profile-tools'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, swagger_1.ApiOperation)({ summary: '个人中心工具：收银台安装包信息 + 系统版本' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "profileTools", null);
exports.AuthController = AuthController = __decorate([
    (0, swagger_1.ApiTags)('认证'),
    (0, common_1.Controller)('auth'),
    __metadata("design:paramtypes", [auth_service_1.AuthService, db_1.DbService])
], AuthController);
//# sourceMappingURL=auth.controller.js.map