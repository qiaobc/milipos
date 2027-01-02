"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MemberModule = void 0;
const common_1 = require("@nestjs/common");
const member_service_1 = require("./member.service");
const member_controller_1 = require("./member.controller");
const member_category_service_1 = require("./member-category.service");
const member_category_controller_1 = require("./member-category.controller");
const system_module_1 = require("../system/system.module");
const taimi_module_1 = require("../taimi/taimi.module");
const fin_module_1 = require("../fin/fin.module");
const custom_field_module_1 = require("../custom-field/custom-field.module");
let MemberModule = class MemberModule {
};
exports.MemberModule = MemberModule;
exports.MemberModule = MemberModule = __decorate([
    (0, common_1.Module)({
        imports: [system_module_1.SystemModule, taimi_module_1.TaimiModule, fin_module_1.FinModule, custom_field_module_1.CustomFieldModule],
        controllers: [member_controller_1.MemberController, member_category_controller_1.MemberCategoryController],
        providers: [member_service_1.MemberService, member_category_service_1.MemberCategoryService],
        exports: [member_service_1.MemberService, member_category_service_1.MemberCategoryService],
    })
], MemberModule);
//# sourceMappingURL=member.module.js.map