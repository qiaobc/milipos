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
exports.PrintTemplateController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const print_template_service_1 = require("./print-template.service");
let PrintTemplateController = class PrintTemplateController {
    service;
    constructor(service) {
        this.service = service;
    }
    list(code) { return this.service.list(code); }
    active(code) { return this.service.active(code); }
    detail(id) { return this.service.detail(Number(id)); }
    create(body) { return this.service.create(body); }
    update(id, body) { return this.service.update(Number(id), body); }
    remove(id) { return this.service.remove(Number(id)); }
    setDefault(id) { return this.service.setDefault(Number(id)); }
};
exports.PrintTemplateController = PrintTemplateController;
__decorate([
    (0, common_1.Get)(),
    (0, swagger_1.ApiOperation)({ summary: '打印模板列表（可按单据类型过滤）' }),
    __param(0, (0, common_1.Query)('code')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PrintTemplateController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('active'),
    (0, swagger_1.ApiOperation)({ summary: '取某单据类型当前生效模板（打印时调用）' }),
    __param(0, (0, common_1.Query)('code')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PrintTemplateController.prototype, "active", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, swagger_1.ApiOperation)({ summary: '打印模板详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PrintTemplateController.prototype, "detail", null);
__decorate([
    (0, common_1.Post)(),
    (0, swagger_1.ApiOperation)({ summary: '新建打印模板' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PrintTemplateController.prototype, "create", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('receipt:template:edit'),
    (0, common_1.Put)(':id'),
    (0, swagger_1.ApiOperation)({ summary: '保存打印模板' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], PrintTemplateController.prototype, "update", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('receipt:template:edit'),
    (0, common_1.Delete)(':id'),
    (0, swagger_1.ApiOperation)({ summary: '删除打印模板' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PrintTemplateController.prototype, "remove", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('receipt:template:edit'),
    (0, common_1.Post)(':id/default'),
    (0, swagger_1.ApiOperation)({ summary: '设为默认模板' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PrintTemplateController.prototype, "setDefault", null);
exports.PrintTemplateController = PrintTemplateController = __decorate([
    (0, swagger_1.ApiTags)('打印模板'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, require_perm_decorator_1.RequirePerm)('receipt:template', 'receipt:template:edit'),
    (0, common_1.Controller)('print-templates'),
    __metadata("design:paramtypes", [print_template_service_1.PrintTemplateService])
], PrintTemplateController);
//# sourceMappingURL=print-template.controller.js.map