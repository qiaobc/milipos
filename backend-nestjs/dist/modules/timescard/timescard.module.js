"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimesCardModule = void 0;
const common_1 = require("@nestjs/common");
const timescard_service_1 = require("./timescard.service");
const timescard_controller_1 = require("./timescard.controller");
let TimesCardModule = class TimesCardModule {
};
exports.TimesCardModule = TimesCardModule;
exports.TimesCardModule = TimesCardModule = __decorate([
    (0, common_1.Module)({
        controllers: [timescard_controller_1.TimesCardController],
        providers: [timescard_service_1.TimesCardService],
        exports: [timescard_service_1.TimesCardService],
    })
], TimesCardModule);
//# sourceMappingURL=timescard.module.js.map