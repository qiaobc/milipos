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
exports.PosSetupController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const db_1 = require("../../infra/db");
const result_1 = require("../../common/result");
let PosSetupController = class PosSetupController {
    db;
    constructor(db) {
        this.db = db;
    }
    async probe(storeCode) {
        const code = String(storeCode ?? '').trim();
        if (!code)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填门店编号（后台「门店档案」里的编码，如 001）');
        const row = await this.db.one(`SELECT id, code, name, type, status
         FROM store
        WHERE company_id = 1 AND is_deleted = 0 AND UPPER(code) = UPPER(?)
        LIMIT 1`, [code]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `门店编号 ${code} 不存在：请到后台「门店档案」核对编码`);
        const status = Number(row.status);
        if (status !== 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `门店「${row.name}」已停用，请先在后台启用`);
        const wh = await this.db.one(`SELECT id, code, name FROM warehouse
        WHERE store_id=? AND is_deleted=0
        ORDER BY is_default DESC, id ASC LIMIT 1`, [Number(row.id)]).catch(() => null);
        return {
            store_id: Number(row.id),
            store_code: String(row.code ?? ''),
            store_name: String(row.name ?? ''),
            store_type: Number(row.type ?? 0),
            warehouse_id: Number(wh?.id ?? 0),
            warehouse_code: String(wh?.code ?? ''),
            warehouse_name: String(wh?.name ?? ''),
            server_time: new Date().toISOString(),
        };
    }
};
exports.PosSetupController = PosSetupController;
__decorate([
    (0, common_1.Get)('probe'),
    (0, swagger_1.ApiOperation)({ summary: '装机检测：后台可达 + 门店编号校验（免登录）' }),
    __param(0, (0, common_1.Query)('store_code')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", Promise)
], PosSetupController.prototype, "probe", null);
exports.PosSetupController = PosSetupController = __decorate([
    (0, swagger_1.ApiTags)('收银台装机'),
    (0, common_1.Controller)('pos/setup'),
    __metadata("design:paramtypes", [db_1.DbService])
], PosSetupController);
//# sourceMappingURL=pos-setup.controller.js.map