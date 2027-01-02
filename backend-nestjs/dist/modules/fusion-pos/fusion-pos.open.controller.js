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
exports.FusionPosOpenController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const fusion_pos_service_1 = require("./fusion-pos.service");
let FusionPosOpenController = class FusionPosOpenController {
    svc;
    constructor(svc) {
        this.svc = svc;
    }
    async order(body, res) {
        res.json(await this.svc.order(body || {}));
    }
    async query(body, res) {
        res.json(await this.svc.query(body || {}));
    }
    async refund(body, res) {
        res.json(await this.svc.refund(body || {}));
    }
    async refundQuery(body, res) {
        res.json(await this.svc.refundQuery(body || {}));
    }
    async authCallback(body, res) {
        res.json(await this.svc.authCallback(body || {}));
    }
};
exports.FusionPosOpenController = FusionPosOpenController;
__decorate([
    (0, common_1.Post)('order'),
    (0, swagger_1.ApiOperation)({ summary: '2-9 条码支付下单（平台调用）' }),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], FusionPosOpenController.prototype, "order", null);
__decorate([
    (0, common_1.Post)('query'),
    (0, swagger_1.ApiOperation)({ summary: '2-10 订单查询（平台调用）' }),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], FusionPosOpenController.prototype, "query", null);
__decorate([
    (0, common_1.Post)('refund'),
    (0, swagger_1.ApiOperation)({ summary: '2-11 退款（平台调用）' }),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], FusionPosOpenController.prototype, "refund", null);
__decorate([
    (0, common_1.Post)('refundquery'),
    (0, swagger_1.ApiOperation)({ summary: '2-12 退款查询（平台调用）' }),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], FusionPosOpenController.prototype, "refundQuery", null);
__decorate([
    (0, common_1.Post)('auth-callback'),
    (0, swagger_1.ApiOperation)({ summary: '2-13 授权结果回调（平台调用，须返回 {"result_code":"success"}）' }),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], FusionPosOpenController.prototype, "authCallback", null);
exports.FusionPosOpenController = FusionPosOpenController = __decorate([
    (0, swagger_1.ApiTags)('融合POS · 平台回调（免登录）'),
    (0, common_1.Controller)('fusion'),
    __metadata("design:paramtypes", [fusion_pos_service_1.FusionPosService])
], FusionPosOpenController);
//# sourceMappingURL=fusion-pos.open.controller.js.map