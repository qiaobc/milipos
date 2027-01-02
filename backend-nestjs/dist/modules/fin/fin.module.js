"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.FinModule = void 0;
const common_1 = require("@nestjs/common");
const fin_controller_1 = require("./fin.controller");
const fin_service_1 = require("./fin.service");
let FinModule = class FinModule {
};
exports.FinModule = FinModule;
exports.FinModule = FinModule = __decorate([
    (0, common_1.Module)({
        controllers: [fin_controller_1.FinController],
        providers: [fin_service_1.FinService],
        exports: [fin_service_1.FinService],
    })
], FinModule);
//# sourceMappingURL=fin.module.js.map