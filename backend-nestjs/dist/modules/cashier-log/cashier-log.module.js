"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CashierLogModule = void 0;
const common_1 = require("@nestjs/common");
const cashier_log_controller_1 = require("./cashier-log.controller");
const cashier_log_service_1 = require("./cashier-log.service");
let CashierLogModule = class CashierLogModule {
};
exports.CashierLogModule = CashierLogModule;
exports.CashierLogModule = CashierLogModule = __decorate([
    (0, common_1.Module)({
        controllers: [cashier_log_controller_1.CashierLogController],
        providers: [cashier_log_service_1.CashierLogService],
        exports: [cashier_log_service_1.CashierLogService],
    })
], CashierLogModule);
//# sourceMappingURL=cashier-log.module.js.map