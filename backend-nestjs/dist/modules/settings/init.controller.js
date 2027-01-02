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
exports.InitController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const code_1 = require("../../infra/code");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
let InitController = class InitController {
    codes;
    constructor(codes) {
        this.codes = codes;
    }
    async get() {
        const config = await this.codes.settings();
        return { config, samples: await this.codes.samples((0, context_1.currentStoreId)()) };
    }
    async save(body) {
        const user = (0, context_1.currentUser)();
        const config = await this.codes.saveSettings(body?.config ?? body, user.realName || user.username);
        return { config, samples: await this.codes.samples((0, context_1.currentStoreId)()) };
    }
    async preview(kind, categoryId, supplierId, area, count) {
        const kinds = ['product', 'category', 'supplier', 'customer', 'member_no', 'member_card'];
        if (!kinds.includes(String(kind)))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '不支持的编码类型');
        const n = Math.min(Math.max(Number(count) || 3, 1), 10);
        const codes = await this.codes.preview(String(kind), {
            categoryId: Number(categoryId || 0),
            supplierId: Number(supplierId || 0),
            area: String(area ?? ''),
            storeId: (0, context_1.currentStoreId)(),
        }, n);
        return { codes };
    }
    async lock(body) {
        const user = (0, context_1.currentUser)();
        const locked = body?.locked === undefined ? true : !!body.locked;
        const config = await this.codes.setLocked(locked, user.realName || user.username);
        return { config, samples: await this.codes.samples((0, context_1.currentStoreId)()) };
    }
};
exports.InitController = InitController;
__decorate([
    (0, common_1.Get)('init/settings'),
    (0, require_perm_decorator_1.RequirePerm)('system:init'),
    (0, swagger_1.ApiOperation)({ summary: '查询初始化设置（编码规则 + 锁定状态）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], InitController.prototype, "get", null);
__decorate([
    (0, common_1.Put)('init/settings'),
    (0, require_perm_decorator_1.RequirePerm)('system:init:save'),
    (0, swagger_1.ApiOperation)({ summary: '保存初始化设置（锁定后只能放宽位数、开关自动生成）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], InitController.prototype, "save", null);
__decorate([
    (0, common_1.Get)('init/preview'),
    (0, require_perm_decorator_1.RequirePerm)('system:init'),
    (0, swagger_1.ApiOperation)({ summary: '按当前规则推演样号（不改流水）' }),
    __param(0, (0, common_1.Query)('kind')),
    __param(1, (0, common_1.Query)('categoryId')),
    __param(2, (0, common_1.Query)('supplierId')),
    __param(3, (0, common_1.Query)('area')),
    __param(4, (0, common_1.Query)('count')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object, Object, Object, Object]),
    __metadata("design:returntype", Promise)
], InitController.prototype, "preview", null);
__decorate([
    (0, common_1.Post)('init/lock'),
    (0, require_perm_decorator_1.RequirePerm)('system:init:unlock'),
    (0, swagger_1.ApiOperation)({ summary: '锁定 / 解锁初始化设置' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], InitController.prototype, "lock", null);
exports.InitController = InitController = __decorate([
    (0, swagger_1.ApiTags)('系统设置 · 初始化设置'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [code_1.CodeService])
], InitController);
//# sourceMappingURL=init.controller.js.map