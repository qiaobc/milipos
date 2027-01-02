"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TaimiModule = void 0;
const common_1 = require("@nestjs/common");
const organization_module_1 = require("../organization/organization.module");
const taimi_controller_1 = require("./taimi.controller");
const taimi_service_1 = require("./taimi.service");
let TaimiModule = class TaimiModule {
};
exports.TaimiModule = TaimiModule;
exports.TaimiModule = TaimiModule = __decorate([
    (0, common_1.Module)({
        imports: [organization_module_1.OrganizationModule],
        controllers: [taimi_controller_1.TaimiController],
        providers: [taimi_service_1.TaimiService],
        exports: [taimi_service_1.TaimiService],
    })
], TaimiModule);
//# sourceMappingURL=taimi.module.js.map