"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.FusionPosModule = void 0;
const common_1 = require("@nestjs/common");
const payment_module_1 = require("../payment/payment.module");
const fusion_config_service_1 = require("./fusion-config.service");
const fusion_pos_service_1 = require("./fusion-pos.service");
const fusion_pos_open_controller_1 = require("./fusion-pos.open.controller");
const fusion_pos_admin_controller_1 = require("./fusion-pos.admin.controller");
let FusionPosModule = class FusionPosModule {
};
exports.FusionPosModule = FusionPosModule;
exports.FusionPosModule = FusionPosModule = __decorate([
    (0, common_1.Module)({
        imports: [payment_module_1.PaymentModule],
        controllers: [fusion_pos_open_controller_1.FusionPosOpenController, fusion_pos_admin_controller_1.FusionPosAdminController],
        providers: [fusion_config_service_1.FusionConfigService, fusion_pos_service_1.FusionPosService],
        exports: [fusion_pos_service_1.FusionPosService],
    })
], FusionPosModule);
//# sourceMappingURL=fusion-pos.module.js.map