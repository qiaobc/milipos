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
exports.PointsController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const points_service_1 = require("./points.service");
let PointsController = class PointsController {
    service;
    constructor(service) {
        this.service = service;
    }
    listRules(keyword) { return this.service.listRules(keyword); }
    createRule(body) { return this.service.saveRule(0, body); }
    updateRule(id, body) { return this.service.saveRule(Number(id), body); }
    setRuleStatus(id, body) {
        return this.service.setRuleStatus(Number(id), Number(body?.status) === 1 ? 1 : 0);
    }
    removeRule(id) { return this.service.removeRule(Number(id)); }
    listDeduct() { return this.service.listDeduct(); }
    createDeduct(body) { return this.service.saveDeduct(0, body); }
    updateDeduct(id, body) { return this.service.saveDeduct(Number(id), body); }
    setDeductStatus(id, body) {
        return this.service.setDeductStatus(Number(id), Number(body?.status) === 1 ? 1 : 0);
    }
    removeDeduct(id) { return this.service.removeDeduct(Number(id)); }
    scopeNames(scopeType, ids) {
        return this.service.scopeNames(Number(scopeType) || 0, ids ?? '');
    }
    posContext(memberId) {
        return this.service.posContext(Number(memberId) || 0);
    }
};
exports.PointsController = PointsController;
__decorate([
    (0, common_1.Get)('rules'),
    (0, require_perm_decorator_1.RequirePerm)('member:points'),
    (0, swagger_1.ApiOperation)({ summary: '积分获取规则列表' }),
    __param(0, (0, common_1.Query)('keyword')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PointsController.prototype, "listRules", null);
__decorate([
    (0, common_1.Post)('rules'),
    (0, require_perm_decorator_1.RequirePerm)('member:points'),
    (0, swagger_1.ApiOperation)({ summary: '新增积分获取规则' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PointsController.prototype, "createRule", null);
__decorate([
    (0, common_1.Put)('rules/:id'),
    (0, require_perm_decorator_1.RequirePerm)('member:points'),
    (0, swagger_1.ApiOperation)({ summary: '修改积分获取规则' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], PointsController.prototype, "updateRule", null);
__decorate([
    (0, common_1.Post)('rules/:id/status'),
    (0, require_perm_decorator_1.RequirePerm)('member:points'),
    (0, swagger_1.ApiOperation)({ summary: '启用/停用积分获取规则' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], PointsController.prototype, "setRuleStatus", null);
__decorate([
    (0, common_1.Delete)('rules/:id'),
    (0, require_perm_decorator_1.RequirePerm)('member:points'),
    (0, swagger_1.ApiOperation)({ summary: '删除积分获取规则' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PointsController.prototype, "removeRule", null);
__decorate([
    (0, common_1.Get)('deduct-rules'),
    (0, require_perm_decorator_1.RequirePerm)('member:points'),
    (0, swagger_1.ApiOperation)({ summary: '积分抵现规则列表' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], PointsController.prototype, "listDeduct", null);
__decorate([
    (0, common_1.Post)('deduct-rules'),
    (0, require_perm_decorator_1.RequirePerm)('member:points'),
    (0, swagger_1.ApiOperation)({ summary: '新增积分抵现规则' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PointsController.prototype, "createDeduct", null);
__decorate([
    (0, common_1.Put)('deduct-rules/:id'),
    (0, require_perm_decorator_1.RequirePerm)('member:points'),
    (0, swagger_1.ApiOperation)({ summary: '修改积分抵现规则' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], PointsController.prototype, "updateDeduct", null);
__decorate([
    (0, common_1.Post)('deduct-rules/:id/status'),
    (0, require_perm_decorator_1.RequirePerm)('member:points'),
    (0, swagger_1.ApiOperation)({ summary: '启用/停用积分抵现规则' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], PointsController.prototype, "setDeductStatus", null);
__decorate([
    (0, common_1.Delete)('deduct-rules/:id'),
    (0, require_perm_decorator_1.RequirePerm)('member:points'),
    (0, swagger_1.ApiOperation)({ summary: '删除积分抵现规则' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PointsController.prototype, "removeDeduct", null);
__decorate([
    (0, common_1.Get)('scope-names'),
    (0, require_perm_decorator_1.RequirePerm)('member:points'),
    (0, swagger_1.ApiOperation)({ summary: '范围名称回填' }),
    __param(0, (0, common_1.Query)('scopeType')),
    __param(1, (0, common_1.Query)('ids')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], PointsController.prototype, "scopeNames", null);
__decorate([
    (0, common_1.Get)('pos-context'),
    (0, require_perm_decorator_1.RequirePerm)('pos:points'),
    (0, swagger_1.ApiOperation)({ summary: '收银台积分上下文（可用积分 / 抵现规则 / 会员日）' }),
    __param(0, (0, common_1.Query)('memberId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PointsController.prototype, "posContext", null);
exports.PointsController = PointsController = __decorate([
    (0, swagger_1.ApiTags)('积分规则'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('points'),
    __metadata("design:paramtypes", [points_service_1.PointsService])
], PointsController);
//# sourceMappingURL=points.controller.js.map