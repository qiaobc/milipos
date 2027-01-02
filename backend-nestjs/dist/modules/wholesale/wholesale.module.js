"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.WholesaleModule = void 0;
const common_1 = require("@nestjs/common");
const wholesale_controller_1 = require("./wholesale.controller");
const wholesale_service_1 = require("./wholesale.service");
const supply_module_1 = require("../supply/supply.module");
const sequence_1 = require("../../infra/sequence");
let WholesaleModule = class WholesaleModule {
};
exports.WholesaleModule = WholesaleModule;
exports.WholesaleModule = WholesaleModule = __decorate([
    (0, common_1.Module)({
        imports: [supply_module_1.SupplyModule],
        controllers: [wholesale_controller_1.WholesaleController],
        providers: [wholesale_service_1.WholesaleService, sequence_1.SequenceService],
        exports: [wholesale_service_1.WholesaleService],
    })
], WholesaleModule);
//# sourceMappingURL=wholesale.module.js.map