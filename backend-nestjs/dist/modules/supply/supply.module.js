"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SupplyModule = void 0;
const common_1 = require("@nestjs/common");
const supply_controller_1 = require("./supply.controller");
const supply_service_1 = require("./supply.service");
const supplier_service_1 = require("./supplier.service");
const inventory_core_service_1 = require("./inventory-core.service");
const batch_service_1 = require("./batch.service");
let SupplyModule = class SupplyModule {
};
exports.SupplyModule = SupplyModule;
exports.SupplyModule = SupplyModule = __decorate([
    (0, common_1.Module)({
        controllers: [supply_controller_1.SupplyController],
        providers: [supply_service_1.SupplyService, supplier_service_1.SupplierService, inventory_core_service_1.InventoryCoreService, batch_service_1.BatchService],
        exports: [supply_service_1.SupplyService, supplier_service_1.SupplierService, inventory_core_service_1.InventoryCoreService, batch_service_1.BatchService],
    })
], SupplyModule);
//# sourceMappingURL=supply.module.js.map