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
exports.ReceiptTemplateController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const receipt_template_service_1 = require("./receipt-template.service");
let ReceiptTemplateController = class ReceiptTemplateController {
    service;
    constructor(service) {
        this.service = service;
    }
    list() { return this.service.list(); }
    posList() { return this.service.posList(); }
    qrConfig() { return this.service.qrConfig(); }
    setQrConfig(body) { return this.service.setQrConfig(body); }
    storeConfig() { return this.service.storeConfig(); }
    setStoreConfig(body) { return this.service.setStoreConfig(body); }
    detail(key) { return this.service.detail(key); }
    create(body) { return this.service.create(body); }
    update(key, body) { return this.service.update(key, body); }
    remove(key) { return this.service.remove(key); }
    setDefault(key) { return this.service.setDefault(key); }
};
exports.ReceiptTemplateController = ReceiptTemplateController;
__decorate([
    (0, common_1.Get)('receipt-templates'),
    (0, swagger_1.ApiOperation)({ summary: '小票模板列表（内置 + 本店）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], ReceiptTemplateController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('pos/ticket-templates'),
    (0, require_perm_decorator_1.RequirePerm)('pos:cashier'),
    (0, swagger_1.ApiOperation)({ summary: '收银台小票模板下发' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], ReceiptTemplateController.prototype, "posList", null);
__decorate([
    (0, common_1.Get)('receipt-templates/qr-config/setting'),
    (0, require_perm_decorator_1.RequirePerm)('pos:cashier', 'receipt:template'),
    (0, swagger_1.ApiOperation)({ summary: '小票二维码用途配置' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], ReceiptTemplateController.prototype, "qrConfig", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('receipt:template:edit'),
    (0, common_1.Put)('receipt-templates/qr-config/setting'),
    (0, swagger_1.ApiOperation)({ summary: '保存小票二维码用途配置' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ReceiptTemplateController.prototype, "setQrConfig", null);
__decorate([
    (0, common_1.Get)('receipt-templates/store-config/setting'),
    (0, require_perm_decorator_1.RequirePerm)('pos:cashier', 'receipt:template'),
    (0, swagger_1.ApiOperation)({ summary: '小票门店信息配置' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], ReceiptTemplateController.prototype, "storeConfig", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('receipt:template:edit'),
    (0, common_1.Put)('receipt-templates/store-config/setting'),
    (0, swagger_1.ApiOperation)({ summary: '保存小票门店信息（营业时间 / 服务热线）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ReceiptTemplateController.prototype, "setStoreConfig", null);
__decorate([
    (0, common_1.Get)('receipt-templates/:key'),
    (0, swagger_1.ApiOperation)({ summary: '小票模板详情（key：b:9001 / d:12）' }),
    __param(0, (0, common_1.Param)('key')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ReceiptTemplateController.prototype, "detail", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('receipt:template:edit'),
    (0, common_1.Post)('receipt-templates'),
    (0, swagger_1.ApiOperation)({ summary: '新建小票模板（复制内置模板）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ReceiptTemplateController.prototype, "create", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('receipt:template:edit'),
    (0, common_1.Put)('receipt-templates/:key'),
    (0, swagger_1.ApiOperation)({ summary: '保存小票模板' }),
    __param(0, (0, common_1.Param)('key')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], ReceiptTemplateController.prototype, "update", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('receipt:template:edit'),
    (0, common_1.Delete)('receipt-templates/:key'),
    (0, swagger_1.ApiOperation)({ summary: '删除小票模板' }),
    __param(0, (0, common_1.Param)('key')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ReceiptTemplateController.prototype, "remove", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('receipt:template:edit'),
    (0, common_1.Post)('receipt-templates/:key/default'),
    (0, swagger_1.ApiOperation)({ summary: '设为默认小票模板' }),
    __param(0, (0, common_1.Param)('key')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ReceiptTemplateController.prototype, "setDefault", null);
exports.ReceiptTemplateController = ReceiptTemplateController = __decorate([
    (0, swagger_1.ApiTags)('小票模板'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, require_perm_decorator_1.RequirePerm)('receipt:template', 'receipt:template:edit'),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [receipt_template_service_1.ReceiptTemplateService])
], ReceiptTemplateController);
//# sourceMappingURL=receipt-template.controller.js.map