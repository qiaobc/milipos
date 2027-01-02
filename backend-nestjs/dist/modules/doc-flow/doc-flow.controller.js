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
exports.DocFlowController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const doc_flow_service_1 = require("./doc-flow.service");
let DocFlowController = class DocFlowController {
    service;
    constructor(service) {
        this.service = service;
    }
    meta() {
        return this.service.meta();
    }
    current(kind, no) {
        return this.service.current(kind, no);
    }
    timeline(kind, no) {
        return this.service.timeline(kind, no);
    }
    recent(limit) {
        return this.service.recent(Number(limit) || 20);
    }
    apply(body) {
        return this.service.apply(body || {});
    }
    backfill(body) {
        return this.service.backfill(body || {});
    }
};
exports.DocFlowController = DocFlowController;
__decorate([
    (0, common_1.Get)('doc-flow/meta'),
    (0, require_perm_decorator_1.RequirePerm)('system:log'),
    (0, swagger_1.ApiOperation)({ summary: '状态机字典：状态、动作、登记的单据类型' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], DocFlowController.prototype, "meta", null);
__decorate([
    (0, common_1.Get)('doc-flow/current'),
    (0, require_perm_decorator_1.RequirePerm)('system:log'),
    (0, swagger_1.ApiOperation)({ summary: '按单号/主键查单据当前状态与可执行动作' }),
    __param(0, (0, common_1.Query)('kind')),
    __param(1, (0, common_1.Query)('no')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], DocFlowController.prototype, "current", null);
__decorate([
    (0, common_1.Get)('doc-flow/timeline'),
    (0, require_perm_decorator_1.RequirePerm)('system:log'),
    (0, swagger_1.ApiOperation)({ summary: '单据流转轨迹（按单号）' }),
    __param(0, (0, common_1.Query)('kind')),
    __param(1, (0, common_1.Query)('no')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], DocFlowController.prototype, "timeline", null);
__decorate([
    (0, common_1.Get)('doc-flow/recent'),
    (0, require_perm_decorator_1.RequirePerm)('system:log'),
    (0, swagger_1.ApiOperation)({ summary: '最近流转动态' }),
    __param(0, (0, common_1.Query)('limit')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], DocFlowController.prototype, "recent", null);
__decorate([
    (0, common_1.Post)('doc-flow/apply'),
    (0, swagger_1.ApiOperation)({ summary: '统一流转入口（受管单据：审核生效 / 作废）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], DocFlowController.prototype, "apply", null);
__decorate([
    (0, common_1.Post)('doc-flow/backfill'),
    (0, require_perm_decorator_1.RequirePerm)('system:log'),
    (0, swagger_1.ApiOperation)({ summary: '历史单轨迹补录（只补轨迹，不动业务数据和状态；幂等）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], DocFlowController.prototype, "backfill", null);
exports.DocFlowController = DocFlowController = __decorate([
    (0, swagger_1.ApiTags)('单据流转'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [doc_flow_service_1.DocFlowService])
], DocFlowController);
//# sourceMappingURL=doc-flow.controller.js.map