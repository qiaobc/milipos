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
exports.AnalysisController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const analysis_service_1 = require("./analysis.service");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
let AnalysisController = class AnalysisController {
    service;
    db;
    constructor(service, db) {
        this.service = service;
        this.db = db;
    }
    meta() {
        return this.service.meta();
    }
    health(q) {
        return this.service.health(q);
    }
    async run(key, q) {
        const data = await this.service.run(key, q);
        await this.writeReportLog(key, q);
        return data;
    }
    async writeReportLog(key, q) {
        try {
            const user = (0, context_1.currentUser)();
            const ctx = context_1.requestContext.getStore();
            await this.db.insert('sys_operation_log', {
                store_id: (0, context_1.currentStoreId)() || user.storeId || null,
                user_id: user.userId ?? null,
                module: 'REPORT',
                operation: ('查看报表：' + this.service.titleOf(key)).slice(0, 190),
                method: 'GET',
                url: ('/api/analysis/' + key).slice(0, 300),
                ip: ctx?.ip ?? null,
                params: JSON.stringify({ key, ...(q || {}) }).slice(0, 60000),
                result: '查询成功',
                success: 1,
                cost_ms: 0,
                created_at: new Date(),
            });
        }
        catch { }
    }
};
exports.AnalysisController = AnalysisController;
__decorate([
    (0, common_1.Get)('meta'),
    (0, require_perm_decorator_1.RequirePerm)('report:analysis'),
    (0, swagger_1.ApiOperation)({ summary: '报表清单与列定义（分组 + 全部报表）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], AnalysisController.prototype, "meta", null);
__decorate([
    (0, common_1.Get)('health'),
    (0, require_perm_decorator_1.RequirePerm)('report:analysis'),
    (0, swagger_1.ApiOperation)({ summary: '报表一键体检（全部报表行数/报错/耗时）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AnalysisController.prototype, "health", null);
__decorate([
    (0, common_1.Get)(':key'),
    (0, require_perm_decorator_1.RequirePerm)('report:analysis'),
    (0, swagger_1.ApiOperation)({ summary: '执行一张报表' }),
    __param(0, (0, common_1.Param)('key')),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], AnalysisController.prototype, "run", null);
exports.AnalysisController = AnalysisController = __decorate([
    (0, swagger_1.ApiTags)('决策分析'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('analysis'),
    __metadata("design:paramtypes", [analysis_service_1.AnalysisService, db_1.DbService])
], AnalysisController);
//# sourceMappingURL=analysis.controller.js.map