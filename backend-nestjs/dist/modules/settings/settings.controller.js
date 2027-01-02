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
exports.SettingsController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const product_rules_1 = require("../../infra/product-rules");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const rounding_1 = require("../../common/rounding");
let SettingsController = class SettingsController {
    rules;
    db;
    constructor(rules, db) {
        this.rules = rules;
        this.db = db;
    }
    get() { return this.rules.describe(); }
    save(body) { return this.rules.save(body); }
    async rounding() {
        const rule = await (0, rounding_1.readRoundingRule)(this.db, (0, context_1.currentStoreId)());
        return {
            ...rule,
            threshold: Number((0, rounding_1.roundingThreshold)(rule).toFixed(2)),
            text: (0, rounding_1.roundingModeText)(rule),
            applyMethods: rule.applyMethods,
        };
    }
};
exports.SettingsController = SettingsController;
__decorate([
    (0, common_1.Get)('product-settings'),
    (0, swagger_1.ApiOperation)({ summary: '查询商品设置（规则项 + 当前值）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], SettingsController.prototype, "get", null);
__decorate([
    (0, common_1.Put)('product-settings'),
    (0, require_perm_decorator_1.RequirePerm)('product:setting'),
    (0, swagger_1.ApiOperation)({ summary: '保存商品设置，立即生效' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SettingsController.prototype, "save", null);
__decorate([
    (0, common_1.Get)('settings/rounding'),
    (0, swagger_1.ApiOperation)({ summary: '抹零（四舍五入）规则：收银台按它算应付，登录即可读' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], SettingsController.prototype, "rounding", null);
exports.SettingsController = SettingsController = __decorate([
    (0, swagger_1.ApiTags)('商品档案 · 商品设置'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [product_rules_1.ProductRulesService, db_1.DbService])
], SettingsController);
//# sourceMappingURL=settings.controller.js.map