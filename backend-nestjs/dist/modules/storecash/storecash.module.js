"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.StoreCashModule = void 0;
const common_1 = require("@nestjs/common");
const fin_module_1 = require("../fin/fin.module");
const storecash_controller_1 = require("./storecash.controller");
const storecash_service_1 = require("./storecash.service");
let StoreCashModule = class StoreCashModule {
};
exports.StoreCashModule = StoreCashModule;
exports.StoreCashModule = StoreCashModule = __decorate([
    (0, common_1.Module)({
        imports: [fin_module_1.FinModule],
        controllers: [storecash_controller_1.StoreCashController],
        providers: [storecash_service_1.StoreCashService],
        exports: [storecash_service_1.StoreCashService],
    })
], StoreCashModule);
//# sourceMappingURL=storecash.module.js.map