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
exports.UpgradeController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const upgrade_service_1 = require("./upgrade.service");
let UpgradeController = class UpgradeController {
    svc;
    constructor(svc) {
        this.svc = svc;
    }
    info() { return this.svc.info(); }
    check(manifestUrl) { return this.svc.check(manifestUrl); }
    apply(body) { return this.svc.apply(body); }
    status(id) { return this.svc.status(Number(id)); }
    history(page, size) {
        return this.svc.history(Number(page) || 1, Number(size) || 20);
    }
    rollback(id, body) { return this.svc.rollback(Number(id), body || {}); }
    backups() { return this.svc.backupInfo(); }
    cleanBackups(body) {
        const keepDays = body && body.keepDays != null ? Number(body.keepDays) : undefined;
        const mode = body && body.mode ? String(body.mode) : 'days';
        return this.svc.cleanBackups({ keepDays, manual: true, mode });
    }
};
exports.UpgradeController = UpgradeController;
__decorate([
    (0, common_1.Get)('info'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '当前版本 / 部署根 / 重启命令是否配置 / 最近 5 次升级' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], UpgradeController.prototype, "info", null);
__decorate([
    (0, common_1.Get)('check'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '拉取清单并与当前版本比对（不下载包）' }),
    __param(0, (0, common_1.Query)('manifestUrl')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], UpgradeController.prototype, "check", null);
__decorate([
    (0, common_1.Post)('apply'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '投递升级任务（dryRun=1 只演练不覆盖）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], UpgradeController.prototype, "apply", null);
__decorate([
    (0, common_1.Get)('status/:id'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '查询某次升级的进度与步骤日志' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], UpgradeController.prototype, "status", null);
__decorate([
    (0, common_1.Get)('history'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '升级历史' }),
    __param(0, (0, common_1.Query)('page')),
    __param(1, (0, common_1.Query)('size')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], UpgradeController.prototype, "history", null);
__decorate([
    (0, common_1.Post)('rollback/:id'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '用某次升级的备份回滚到升级前' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], UpgradeController.prototype, "rollback", null);
__decorate([
    (0, common_1.Get)('backups'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '升级备份：份数、占用、保留天数、每份是否受保护' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], UpgradeController.prototype, "backups", null);
__decorate([
    (0, common_1.Post)('backups/clean'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '清理升级备份（mode=days 按保留天数；mode=unrollbackable 清掉不能回滚的）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], UpgradeController.prototype, "cleanBackups", null);
exports.UpgradeController = UpgradeController = __decorate([
    (0, swagger_1.ApiTags)('系统管理 · 在线升级'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('upgrade'),
    __metadata("design:paramtypes", [upgrade_service_1.UpgradeService])
], UpgradeController);
//# sourceMappingURL=upgrade.controller.js.map