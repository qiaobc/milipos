"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PaymentModule = void 0;
const common_1 = require("@nestjs/common");
const payment_service_1 = require("./payment.service");
const payment_controller_1 = require("./payment.controller");
const payment_notify_controller_1 = require("./payment.notify.controller");
const payment_reconcile_service_1 = require("./payment-reconcile.service");
const payment_config_check_service_1 = require("./payment-config-check.service");
const channel_factory_1 = require("./channel.factory");
const cash_channel_1 = require("./channels/cash.channel");
const jucai_channel_1 = require("./channels/jucai.channel");
const congming_channel_1 = require("./channels/congming.channel");
const taimi_channel_1 = require("./channels/taimi.channel");
const jingyoumi_channel_1 = require("./channels/jingyoumi.channel");
const organization_module_1 = require("../organization/organization.module");
const supply_module_1 = require("../supply/supply.module");
const points_module_1 = require("../points/points.module");
const taimi_module_1 = require("../taimi/taimi.module");
const fin_module_1 = require("../fin/fin.module");
let PaymentModule = class PaymentModule {
};
exports.PaymentModule = PaymentModule;
exports.PaymentModule = PaymentModule = __decorate([
    (0, common_1.Module)({
        imports: [organization_module_1.OrganizationModule, supply_module_1.SupplyModule, points_module_1.PointsModule, taimi_module_1.TaimiModule, fin_module_1.FinModule],
        controllers: [payment_controller_1.PaymentController, payment_notify_controller_1.PaymentNotifyController],
        providers: [payment_service_1.PaymentService, payment_reconcile_service_1.PaymentReconcileService, payment_config_check_service_1.PaymentConfigCheckService, channel_factory_1.ChannelFactory, cash_channel_1.CashChannel, jucai_channel_1.JucaiChannel, congming_channel_1.CongmingChannel, taimi_channel_1.TaimiChannel, jingyoumi_channel_1.JingyoumiChannel],
        exports: [payment_service_1.PaymentService, channel_factory_1.ChannelFactory],
    })
], PaymentModule);
//# sourceMappingURL=payment.module.js.map