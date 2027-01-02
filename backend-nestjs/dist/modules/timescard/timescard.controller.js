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
exports.TimesCardController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const timescard_service_1 = require("./timescard.service");
let TimesCardController = class TimesCardController {
    service;
    constructor(service) {
        this.service = service;
    }
    configs() { return this.service.configs(); }
    saveConfigs(body) { return this.service.saveConfigs(body); }
    templates(q) { return this.service.templateList(q); }
    saleable(memberId) { return this.service.saleable(Number(memberId)); }
    template(id) { return this.service.templateDetail(Number(id)); }
    products(keyword) { return this.service.serviceProducts(keyword); }
    cardProducts() { return this.service.cardProducts(); }
    addTemplate(body) { return this.service.templateSave(body); }
    editTemplate(id, body) { return this.service.templateSave(body, Number(id)); }
    copyTemplate(id) { return this.service.templateCopy(Number(id)); }
    templateStatus(id, body) { return this.service.templateStatus(Number(id), Number(body?.status)); }
    removeTemplate(id) { return this.service.templateDelete(Number(id)); }
    issue(body) { return this.service.issue(body); }
    cards(q) { return this.service.list(q); }
    expiring(days) { return this.service.expiring(days ? Number(days) : 7); }
    card(id) { return this.service.detail(Number(id)); }
    memberCards(memberId) { return this.service.memberCards(Number(memberId)); }
    available(memberId, productId) {
        return this.service.available(Number(memberId), productId ? Number(productId) : 0);
    }
    verify(body) { return this.service.verify(body); }
    reverse(id, body) { return this.service.reverseVerify(Number(id), body?.reason); }
    adjust(id, body) {
        return this.service.adjust(Number(id), Number(body?.delta), body?.reason, body?.productId ? Number(body.productId) : undefined);
    }
    delay(id, body) { return this.service.delay(Number(id), Number(body?.days), body?.reason); }
    freeze(id, body) { return this.service.freeze(Number(id), body?.reason); }
    unfreeze(id) { return this.service.unfreeze(Number(id)); }
};
exports.TimesCardController = TimesCardController;
__decorate([
    (0, common_1.Get)('timescard/configs'),
    (0, swagger_1.ApiOperation)({ summary: '次卡参数' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "configs", null);
__decorate([
    (0, common_1.Put)('timescard/configs'),
    (0, require_perm_decorator_1.RequirePerm)('member:timescard:manage'),
    (0, swagger_1.ApiOperation)({ summary: '保存次卡参数' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "saveConfigs", null);
__decorate([
    (0, common_1.Get)('timescard/templates'),
    (0, swagger_1.ApiOperation)({ summary: '次卡模板分页' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "templates", null);
__decorate([
    (0, common_1.Get)('timescard/templates/saleable'),
    (0, swagger_1.ApiOperation)({ summary: '当前门店/会员可售卡种' }),
    __param(0, (0, common_1.Query)('memberId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "saleable", null);
__decorate([
    (0, common_1.Get)('timescard/templates/:id'),
    (0, swagger_1.ApiOperation)({ summary: '次卡模板详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "template", null);
__decorate([
    (0, common_1.Get)('timescard/products'),
    (0, swagger_1.ApiOperation)({ summary: '可选服务项目（不管理库存的商品）' }),
    __param(0, (0, common_1.Query)('keyword')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "products", null);
__decorate([
    (0, common_1.Get)('timescard/card-products'),
    (0, swagger_1.ApiOperation)({ summary: '卡商品与模板对照表（收银台卖卡用）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "cardProducts", null);
__decorate([
    (0, common_1.Post)('timescard/templates'),
    (0, require_perm_decorator_1.RequirePerm)('member:timescard:manage'),
    (0, swagger_1.ApiOperation)({ summary: '新增次卡模板' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "addTemplate", null);
__decorate([
    (0, common_1.Put)('timescard/templates/:id'),
    (0, require_perm_decorator_1.RequirePerm)('member:timescard:manage'),
    (0, swagger_1.ApiOperation)({ summary: '修改次卡模板' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "editTemplate", null);
__decorate([
    (0, common_1.Post)('timescard/templates/:id/copy'),
    (0, require_perm_decorator_1.RequirePerm)('member:timescard:manage'),
    (0, swagger_1.ApiOperation)({ summary: '复制次卡模板' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "copyTemplate", null);
__decorate([
    (0, common_1.Put)('timescard/templates/:id/status'),
    (0, require_perm_decorator_1.RequirePerm)('member:timescard:manage'),
    (0, swagger_1.ApiOperation)({ summary: '启用/停用次卡模板' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "templateStatus", null);
__decorate([
    (0, common_1.Delete)('timescard/templates/:id'),
    (0, require_perm_decorator_1.RequirePerm)('member:timescard:manage'),
    (0, swagger_1.ApiOperation)({ summary: '删除次卡模板（已售出则禁止）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "removeTemplate", null);
__decorate([
    (0, common_1.Post)('timescard/issue'),
    (0, require_perm_decorator_1.RequirePerm)('member:timescard:sale'),
    (0, swagger_1.ApiOperation)({ summary: '发卡（收银台售卡/后台赠送）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "issue", null);
__decorate([
    (0, common_1.Get)('timescard/cards'),
    (0, swagger_1.ApiOperation)({ summary: '会员次卡分页' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "cards", null);
__decorate([
    (0, common_1.Get)('timescard/cards/expiring'),
    (0, swagger_1.ApiOperation)({ summary: '即将到期的次卡' }),
    __param(0, (0, common_1.Query)('days')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "expiring", null);
__decorate([
    (0, common_1.Get)('timescard/cards/:id'),
    (0, swagger_1.ApiOperation)({ summary: '次卡详情（项目/核销/流水）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "card", null);
__decorate([
    (0, common_1.Get)('timescard/member/:memberId/cards'),
    (0, swagger_1.ApiOperation)({ summary: '会员持有的次卡' }),
    __param(0, (0, common_1.Param)('memberId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "memberCards", null);
__decorate([
    (0, common_1.Get)('timescard/member/:memberId/available'),
    (0, swagger_1.ApiOperation)({ summary: '收银台可用卡（含不可用原因）' }),
    __param(0, (0, common_1.Param)('memberId')),
    __param(1, (0, common_1.Query)('productId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "available", null);
__decorate([
    (0, common_1.Post)('timescard/verify'),
    (0, require_perm_decorator_1.RequirePerm)('member:timescard:verify'),
    (0, swagger_1.ApiOperation)({ summary: '核销次卡' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "verify", null);
__decorate([
    (0, common_1.Post)('timescard/verify/:id/reverse'),
    (0, require_perm_decorator_1.RequirePerm)('member:timescard:reverse'),
    (0, swagger_1.ApiOperation)({ summary: '撤销核销（冲正，不删原单）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "reverse", null);
__decorate([
    (0, common_1.Post)('timescard/cards/:id/adjust'),
    (0, require_perm_decorator_1.RequirePerm)('member:timescard:adjust'),
    (0, swagger_1.ApiOperation)({ summary: '调整次数' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "adjust", null);
__decorate([
    (0, common_1.Post)('timescard/cards/:id/delay'),
    (0, require_perm_decorator_1.RequirePerm)('member:timescard:delay'),
    (0, swagger_1.ApiOperation)({ summary: '延期' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "delay", null);
__decorate([
    (0, common_1.Post)('timescard/cards/:id/freeze'),
    (0, require_perm_decorator_1.RequirePerm)('member:timescard:freeze'),
    (0, swagger_1.ApiOperation)({ summary: '冻结次卡' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "freeze", null);
__decorate([
    (0, common_1.Post)('timescard/cards/:id/unfreeze'),
    (0, require_perm_decorator_1.RequirePerm)('member:timescard:freeze'),
    (0, swagger_1.ApiOperation)({ summary: '解冻次卡' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], TimesCardController.prototype, "unfreeze", null);
exports.TimesCardController = TimesCardController = __decorate([
    (0, swagger_1.ApiTags)('会员 · 次卡'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, require_perm_decorator_1.RequirePerm)('member:timescard:view', 'member:timescard:sale', 'member:timescard:verify'),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [timescard_service_1.TimesCardService])
], TimesCardController);
//# sourceMappingURL=timescard.controller.js.map