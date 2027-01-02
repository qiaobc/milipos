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
exports.FusionPosAdminController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const fusion_config_service_1 = require("./fusion-config.service");
const fusion_pos_service_1 = require("./fusion-pos.service");
let FusionPosAdminController = class FusionPosAdminController {
    cfg;
    svc;
    constructor(cfg, svc) {
        this.cfg = cfg;
        this.svc = svc;
    }
    async config() {
        return this.cfg.mask(await this.cfg.get(true));
    }
    async save(body) {
        const cur = await this.cfg.get(true);
        const patch = {};
        for (const k of ['program_id', 'agent_id', 'brand_id', 'api_base', 'pay_channel', 'mode']) {
            if (body[k] !== undefined)
                patch[k] = String(body[k]).trim();
        }
        if (body.enabled !== undefined)
            patch.enabled = Number(body.enabled) === 1 ? 1 : 0;
        if (body.app_secret !== undefined && String(body.app_secret).trim())
            patch.app_secret = String(body.app_secret).trim();
        const next = await this.cfg.save({ ...cur, ...patch });
        return this.cfg.mask(next);
    }
    selfcheck() {
        return this.svc.selfCheck();
    }
    provision(body) {
        return this.svc.provision(body || {});
    }
    authorize(body) {
        return this.svc.authorize(body || {});
    }
    bindState(shopId) {
        return this.svc.bindState(shopId);
    }
    deviceCreate(body) {
        return this.svc.deviceCreate(body || {});
    }
    deviceQuery(shopId, shortKey) {
        return this.svc.deviceQuery(shopId, shortKey);
    }
    deviceUnbind(body) {
        return this.svc.deviceUnbind(body || {});
    }
    deviceDelete(body) {
        return this.svc.deviceDelete(body || {});
    }
    deviceUpdate(body) {
        return this.svc.deviceUpdate(body || {});
    }
    orders(q) {
        return this.svc.listOrders(q || {});
    }
    refunds(q) {
        return this.svc.listRefunds(q || {});
    }
};
exports.FusionPosAdminController = FusionPosAdminController;
__decorate([
    (0, common_1.Get)('config'),
    (0, require_perm_decorator_1.RequirePerm)('pos:settings'),
    (0, swagger_1.ApiOperation)({ summary: '读取融合POS配置（密钥打码）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], FusionPosAdminController.prototype, "config", null);
__decorate([
    (0, common_1.Put)('config'),
    (0, require_perm_decorator_1.RequirePerm)('pos:settings'),
    (0, swagger_1.ApiOperation)({ summary: '保存融合POS配置（密钥留空表示不改）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], FusionPosAdminController.prototype, "save", null);
__decorate([
    (0, common_1.Get)('selfcheck'),
    (0, require_perm_decorator_1.RequirePerm)('pos:settings'),
    (0, swagger_1.ApiOperation)({ summary: '加签自检 + 对外接口地址清单' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], FusionPosAdminController.prototype, "selfcheck", null);
__decorate([
    (0, common_1.Post)('provision'),
    (0, require_perm_decorator_1.RequirePerm)('pos:settings'),
    (0, swagger_1.ApiOperation)({ summary: '建档：initFusionPosDeviceMerchant（平台接口）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FusionPosAdminController.prototype, "provision", null);
__decorate([
    (0, common_1.Post)('authorize'),
    (0, require_perm_decorator_1.RequirePerm)('pos:settings'),
    (0, swagger_1.ApiOperation)({ summary: '发起授权：shopBindApp' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FusionPosAdminController.prototype, "authorize", null);
__decorate([
    (0, common_1.Get)('bind-state'),
    (0, require_perm_decorator_1.RequirePerm)('pos:settings'),
    (0, swagger_1.ApiOperation)({ summary: '查询授权：queryShopBindState' }),
    __param(0, (0, common_1.Query)('shop_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], FusionPosAdminController.prototype, "bindState", null);
__decorate([
    (0, common_1.Post)('device'),
    (0, require_perm_decorator_1.RequirePerm)('pos:settings'),
    (0, swagger_1.ApiOperation)({ summary: '创建设备取激活码：initFusionPosDeviceBind' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FusionPosAdminController.prototype, "deviceCreate", null);
__decorate([
    (0, common_1.Get)('device'),
    (0, require_perm_decorator_1.RequirePerm)('pos:settings'),
    (0, swagger_1.ApiOperation)({ summary: '查询设备：FusionPosDeviceQuery' }),
    __param(0, (0, common_1.Query)('shop_id')),
    __param(1, (0, common_1.Query)('short_key')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], FusionPosAdminController.prototype, "deviceQuery", null);
__decorate([
    (0, common_1.Post)('device/unbind'),
    (0, require_perm_decorator_1.RequirePerm)('pos:settings'),
    (0, swagger_1.ApiOperation)({ summary: '解绑设备：FusionPosDeviceUnbind' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FusionPosAdminController.prototype, "deviceUnbind", null);
__decorate([
    (0, common_1.Post)('device/delete'),
    (0, require_perm_decorator_1.RequirePerm)('pos:settings'),
    (0, swagger_1.ApiOperation)({ summary: '删除激活码：FusionPosDeviceDelete' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FusionPosAdminController.prototype, "deviceDelete", null);
__decorate([
    (0, common_1.Post)('device/update'),
    (0, require_perm_decorator_1.RequirePerm)('pos:settings'),
    (0, swagger_1.ApiOperation)({ summary: '更新设备：FusionPosDeviceUpdate' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FusionPosAdminController.prototype, "deviceUpdate", null);
__decorate([
    (0, common_1.Get)('orders'),
    (0, require_perm_decorator_1.RequirePerm)('pos:settings'),
    (0, swagger_1.ApiOperation)({ summary: '融合POS收款台账' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FusionPosAdminController.prototype, "orders", null);
__decorate([
    (0, common_1.Get)('refunds'),
    (0, require_perm_decorator_1.RequirePerm)('pos:settings'),
    (0, swagger_1.ApiOperation)({ summary: '融合POS退款台账' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FusionPosAdminController.prototype, "refunds", null);
exports.FusionPosAdminController = FusionPosAdminController = __decorate([
    (0, swagger_1.ApiTags)('融合POS · 后台配置与建档'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('fusion/admin'),
    __metadata("design:paramtypes", [fusion_config_service_1.FusionConfigService, fusion_pos_service_1.FusionPosService])
], FusionPosAdminController);
//# sourceMappingURL=fusion-pos.admin.controller.js.map