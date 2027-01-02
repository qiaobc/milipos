"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SystemModule = void 0;
const common_1 = require("@nestjs/common");
const system_controller_1 = require("./system.controller");
const permission_service_1 = require("./permission.service");
const user_service_1 = require("./user.service");
const operation_log_service_1 = require("./operation-log.service");
const log_center_service_1 = require("./log-center.service");
const col_setting_service_1 = require("./col-setting.service");
let SystemModule = class SystemModule {
};
exports.SystemModule = SystemModule;
exports.SystemModule = SystemModule = __decorate([
    (0, common_1.Module)({
        controllers: [system_controller_1.SystemController],
        providers: [permission_service_1.PermissionService, user_service_1.UserService, operation_log_service_1.OperationLogService, log_center_service_1.LogCenterService, col_setting_service_1.ColSettingService],
        exports: [permission_service_1.PermissionService, user_service_1.UserService, operation_log_service_1.OperationLogService, log_center_service_1.LogCenterService, col_setting_service_1.ColSettingService],
    })
], SystemModule);
//# sourceMappingURL=system.module.js.map