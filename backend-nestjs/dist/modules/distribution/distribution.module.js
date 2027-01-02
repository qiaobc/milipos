"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DistributionModule = void 0;
const common_1 = require("@nestjs/common");
const distribution_controller_1 = require("./distribution.controller");
const distribution_service_1 = require("./distribution.service");
const replenish_service_1 = require("./replenish.service");
const supply_module_1 = require("../supply/supply.module");
let DistributionModule = class DistributionModule {
};
exports.DistributionModule = DistributionModule;
exports.DistributionModule = DistributionModule = __decorate([
    (0, common_1.Module)({
        imports: [supply_module_1.SupplyModule],
        controllers: [distribution_controller_1.DistributionController],
        providers: [distribution_service_1.DistributionService, replenish_service_1.ReplenishService],
        exports: [distribution_service_1.DistributionService, replenish_service_1.ReplenishService],
    })
], DistributionModule);
//# sourceMappingURL=distribution.module.js.map