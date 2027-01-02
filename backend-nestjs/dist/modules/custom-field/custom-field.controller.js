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
exports.CustomFieldController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const custom_field_service_1 = require("./custom-field.service");
let CustomFieldController = class CustomFieldController {
    service;
    constructor(service) {
        this.service = service;
    }
    defs(q) {
        if (String(q?.all) === '1') {
            return this.service.defs(q?.entity, true);
        }
        return this.service.defs(q?.entity, false);
    }
    all() {
        return this.service.defsAll(true);
    }
    save(body) {
        return this.service.save(body || {});
    }
    remove(id) {
        return this.service.remove(id);
    }
};
exports.CustomFieldController = CustomFieldController;
__decorate([
    (0, common_1.Get)('custom-field/defs'),
    (0, swagger_1.ApiOperation)({ summary: '读取字段定义（表单/列表用；含停用字段需管理权限）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CustomFieldController.prototype, "defs", null);
__decorate([
    (0, common_1.Get)('custom-field/all'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '全部主体的字段定义（配置页一次取回）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], CustomFieldController.prototype, "all", null);
__decorate([
    (0, common_1.Post)('custom-field/defs'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '新增/修改字段定义（编码不允许改）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CustomFieldController.prototype, "save", null);
__decorate([
    (0, common_1.Delete)('custom-field/defs/:id'),
    (0, require_perm_decorator_1.RequirePerm)('system:config'),
    (0, swagger_1.ApiOperation)({ summary: '删除字段定义（软删，已录数据保留）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], CustomFieldController.prototype, "remove", null);
exports.CustomFieldController = CustomFieldController = __decorate([
    (0, swagger_1.ApiTags)('自定义字段'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [custom_field_service_1.CustomFieldService])
], CustomFieldController);
//# sourceMappingURL=custom-field.controller.js.map