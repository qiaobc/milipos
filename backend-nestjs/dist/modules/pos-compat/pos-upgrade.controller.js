"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PosUpgradeController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const pos_compat_service_1 = require("./pos-compat.service");
let PosUpgradeController = class PosUpgradeController {
    service;
    constructor(service) {
        this.service = service;
    }
    clientVersion(v) {
        return this.service.clientVersion(v);
    }
    clientDownload(v, res) {
        return this.service.clientDownload(v, res);
    }
};
exports.PosUpgradeController = PosUpgradeController;
__decorate([
    (0, common_1.Get)('version.php'),
    (0, swagger_1.ApiOperation)({ summary: '收银台自动升级检测（免登录，老 PHP 口径）' }),
    __param(0, (0, common_1.Query)('v')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], PosUpgradeController.prototype, "clientVersion", null);
__decorate([
    (0, common_1.Get)('download.php'),
    (0, swagger_1.ApiOperation)({ summary: '收银台安装包下载（免登录，老 PHP 口径，返回文件流）' }),
    __param(0, (0, common_1.Query)('v')),
    __param(1, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], PosUpgradeController.prototype, "clientDownload", null);
exports.PosUpgradeController = PosUpgradeController = __decorate([
    (0, swagger_1.ApiTags)('收银台升级（免登录）'),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [pos_compat_service_1.PosCompatService])
], PosUpgradeController);
//# sourceMappingURL=pos-upgrade.controller.js.map