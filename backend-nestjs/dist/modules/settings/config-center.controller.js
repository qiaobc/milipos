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
exports.ConfigCenterController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const cors_allow_1 = require("../../common/cors-allow");
const config_center_service_1 = require("./config-center.service");
let ConfigCenterController = class ConfigCenterController {
    cfg;
    constructor(cfg) {
        this.cfg = cfg;
    }
    get() { return this.cfg.describe(); }
    save(body, req) { return this.cfg.save(body, (0, cors_allow_1.originOfRequest)(req)); }
};
exports.ConfigCenterController = ConfigCenterController;
__decorate([
    (0, common_1.Get)('config-center'),
    (0, require_perm_decorator_1.RequirePerm)('system:config', 'product:setting', 'member:setting'),
    (0, swagger_1.ApiOperation)({ summary: '查询设置中心全部分类、页签、设置项与当前值' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], ConfigCenterController.prototype, "get", null);
__decorate([
    (0, common_1.Put)('config-center'),
    (0, require_perm_decorator_1.RequirePerm)('system:config', 'product:setting', 'member:setting'),
    (0, swagger_1.ApiOperation)({ summary: '保存设置中心改动（只提交改过的项）' }),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], ConfigCenterController.prototype, "save", null);
exports.ConfigCenterController = ConfigCenterController = __decorate([
    (0, swagger_1.ApiTags)('系统设置 · 设置中心'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [config_center_service_1.ConfigCenterService])
], ConfigCenterController);
//# sourceMappingURL=config-center.controller.js.map