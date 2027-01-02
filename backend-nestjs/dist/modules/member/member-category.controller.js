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
exports.MemberCategoryController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const member_category_service_1 = require("./member-category.service");
let MemberCategoryController = class MemberCategoryController {
    service;
    constructor(service) {
        this.service = service;
    }
    list(keyword) { return this.service.list(keyword); }
    create(body) { return this.service.create(body); }
    update(id, body) { return this.service.update(Number(id), body); }
    setStatus(id, body) {
        return this.service.setStatus(Number(id), Number(body?.status) === 1 ? 1 : 0);
    }
    remove(id) { return this.service.remove(Number(id)); }
};
exports.MemberCategoryController = MemberCategoryController;
__decorate([
    (0, common_1.Get)(),
    (0, require_perm_decorator_1.RequirePerm)('member:category'),
    (0, swagger_1.ApiOperation)({ summary: '会员类别列表' }),
    __param(0, (0, common_1.Query)('keyword')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], MemberCategoryController.prototype, "list", null);
__decorate([
    (0, common_1.Post)(),
    (0, require_perm_decorator_1.RequirePerm)('member:category'),
    (0, swagger_1.ApiOperation)({ summary: '新增会员类别' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], MemberCategoryController.prototype, "create", null);
__decorate([
    (0, common_1.Put)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('member:category'),
    (0, swagger_1.ApiOperation)({ summary: '修改会员类别' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], MemberCategoryController.prototype, "update", null);
__decorate([
    (0, common_1.Post)(':id/status'),
    (0, require_perm_decorator_1.RequirePerm)('member:category'),
    (0, swagger_1.ApiOperation)({ summary: '启用/停用会员类别' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], MemberCategoryController.prototype, "setStatus", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('member:category'),
    (0, swagger_1.ApiOperation)({ summary: '删除会员类别' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], MemberCategoryController.prototype, "remove", null);
exports.MemberCategoryController = MemberCategoryController = __decorate([
    (0, swagger_1.ApiTags)('会员类别'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('member-categories'),
    __metadata("design:paramtypes", [member_category_service_1.MemberCategoryService])
], MemberCategoryController);
//# sourceMappingURL=member-category.controller.js.map