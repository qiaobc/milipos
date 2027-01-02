"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PosCompatModule = void 0;
const common_1 = require("@nestjs/common");
const pos_compat_controller_1 = require("./pos-compat.controller");
const pos_upgrade_controller_1 = require("./pos-upgrade.controller");
const pos_compat_service_1 = require("./pos-compat.service");
const order_module_1 = require("../order/order.module");
const refund_module_1 = require("../refund/refund.module");
const promotion_module_1 = require("../promotion/promotion.module");
const bizscope_module_1 = require("../bizscope/bizscope.module");
const cashier_log_module_1 = require("../cashier-log/cashier-log.module");
let PosCompatModule = class PosCompatModule {
};
exports.PosCompatModule = PosCompatModule;
exports.PosCompatModule = PosCompatModule = __decorate([
    (0, common_1.Module)({
        imports: [order_module_1.OrderModule, refund_module_1.RefundModule, promotion_module_1.PromotionModule, bizscope_module_1.BizScopeModule, cashier_log_module_1.CashierLogModule],
        controllers: [pos_compat_controller_1.PosCompatController, pos_upgrade_controller_1.PosUpgradeController],
        providers: [pos_compat_service_1.PosCompatService],
    })
], PosCompatModule);
//# sourceMappingURL=pos-compat.module.js.map