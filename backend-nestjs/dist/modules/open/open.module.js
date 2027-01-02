"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpenModule = void 0;
const common_1 = require("@nestjs/common");
const product_module_1 = require("../product/product.module");
const supply_module_1 = require("../supply/supply.module");
const order_module_1 = require("../order/order.module");
const member_module_1 = require("../member/member.module");
const organization_module_1 = require("../organization/organization.module");
const payment_module_1 = require("../payment/payment.module");
const open_controller_1 = require("./open.controller");
const takeaway_controller_1 = require("./takeaway.controller");
const open_admin_controller_1 = require("./open-admin.controller");
const open_service_1 = require("./open.service");
const open_guard_1 = require("./open.guard");
const takeaway_service_1 = require("./takeaway.service");
let OpenModule = class OpenModule {
};
exports.OpenModule = OpenModule;
exports.OpenModule = OpenModule = __decorate([
    (0, common_1.Module)({
        imports: [product_module_1.ProductModule, supply_module_1.SupplyModule, order_module_1.OrderModule, member_module_1.MemberModule, organization_module_1.OrganizationModule, payment_module_1.PaymentModule],
        controllers: [open_controller_1.OpenController, takeaway_controller_1.TakeawayOpenController, open_admin_controller_1.OpenAdminController],
        providers: [open_service_1.OpenService, open_guard_1.OpenGuard, takeaway_service_1.TakeawayService],
    })
], OpenModule);
//# sourceMappingURL=open.module.js.map