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
exports.DataIoController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const data_io_service_1 = require("./data-io.service");
let DataIoController = class DataIoController {
    svc;
    constructor(svc) {
        this.svc = svc;
    }
    types() {
        return this.svc.listTypes();
    }
    async template(type, res) {
        const f = this.svc.template(type);
        this.sendCsv(res, f.filename, f.content);
    }
    async exportData(type, q, res) {
        const f = await this.svc.exportData(type, q);
        this.sendCsv(res, f.filename, f.content);
    }
    check(type, body) {
        return this.svc.check(type, body?.content || '');
    }
    importData(type, body) {
        return this.svc.importData(type, body?.content || '');
    }
    sendCsv(res, filename, content) {
        const encoded = encodeURIComponent(filename);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${encoded}"; filename*=UTF-8''${encoded}`);
        res.send(content);
    }
};
exports.DataIoController = DataIoController;
__decorate([
    (0, common_1.Get)('types'),
    (0, swagger_1.ApiOperation)({ summary: '支持导入导出的模块与字段说明' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], DataIoController.prototype, "types", null);
__decorate([
    (0, common_1.Get)(':type/template'),
    (0, swagger_1.ApiOperation)({ summary: '下载 CSV 导入模板（只有表头）' }),
    __param(0, (0, common_1.Param)('type')),
    __param(1, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], DataIoController.prototype, "template", null);
__decorate([
    (0, common_1.Get)(':type/export'),
    (0, swagger_1.ApiOperation)({ summary: '导出全部数据为 CSV（按当前门店与筛选条件）' }),
    __param(0, (0, common_1.Param)('type')),
    __param(1, (0, common_1.Query)()),
    __param(2, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, Object]),
    __metadata("design:returntype", Promise)
], DataIoController.prototype, "exportData", null);
__decorate([
    (0, common_1.Post)(':type/check'),
    (0, require_perm_decorator_1.RequirePerm)('product:list', 'member:list', 'order:list'),
    (0, swagger_1.ApiOperation)({ summary: '导入前校验：返回有效行数与逐行错误' }),
    __param(0, (0, common_1.Param)('type')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], DataIoController.prototype, "check", null);
__decorate([
    (0, common_1.Post)(':type/import'),
    (0, require_perm_decorator_1.RequirePerm)('product:list', 'member:list', 'order:list'),
    (0, swagger_1.ApiOperation)({ summary: '执行导入（存在则更新，不存在则新增）' }),
    __param(0, (0, common_1.Param)('type')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], DataIoController.prototype, "importData", null);
exports.DataIoController = DataIoController = __decorate([
    (0, swagger_1.ApiTags)('导入导出'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('data-io'),
    __metadata("design:paramtypes", [data_io_service_1.DataIoService])
], DataIoController);
//# sourceMappingURL=data-io.controller.js.map