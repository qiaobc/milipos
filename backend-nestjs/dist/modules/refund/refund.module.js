"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RefundModule = void 0;
const common_1 = require("@nestjs/common");
const refund_service_1 = require("./refund.service");
const refund_controller_1 = require("./refund.controller");
const payment_module_1 = require("../payment/payment.module");
const system_module_1 = require("../system/system.module");
const fin_module_1 = require("../fin/fin.module");
const supply_module_1 = require("../supply/supply.module");
let RefundModule = class RefundModule {
};
exports.RefundModule = RefundModule;
exports.RefundModule = RefundModule = __decorate([
    (0, common_1.Module)({
        imports: [(0, common_1.forwardRef)(() => payment_module_1.PaymentModule), system_module_1.SystemModule, fin_module_1.FinModule, supply_module_1.SupplyModule],
        controllers: [refund_controller_1.RefundController],
        providers: [refund_service_1.RefundService],
        exports: [refund_service_1.RefundService],
    })
], RefundModule);
//# sourceMappingURL=refund.module.js.map