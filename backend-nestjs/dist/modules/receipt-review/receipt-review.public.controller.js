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
exports.ReceiptReviewPublicController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const receipt_review_service_1 = require("./receipt-review.service");
let ReceiptReviewPublicController = class ReceiptReviewPublicController {
    service;
    constructor(service) {
        this.service = service;
    }
    info(no, t) {
        return this.service.info(no, t);
    }
    submit(body) {
        return this.service.submit(body);
    }
    async qr(d, s, res) {
        const buf = await this.service.qrPng(d, Number(s));
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.end(buf);
    }
};
exports.ReceiptReviewPublicController = ReceiptReviewPublicController;
__decorate([
    (0, common_1.Get)('review/info'),
    (0, swagger_1.ApiOperation)({ summary: '评价页：本单信息（凭 no + t）' }),
    __param(0, (0, common_1.Query)('no')),
    __param(1, (0, common_1.Query)('t')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], ReceiptReviewPublicController.prototype, "info", null);
__decorate([
    (0, common_1.Post)('review/submit'),
    (0, swagger_1.ApiOperation)({ summary: '评价页：提交评价' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ReceiptReviewPublicController.prototype, "submit", null);
__decorate([
    (0, common_1.Get)('qr.png'),
    (0, swagger_1.ApiOperation)({ summary: '二维码图片（?d=内容&s=像素宽）' }),
    __param(0, (0, common_1.Query)('d')),
    __param(1, (0, common_1.Query)('s')),
    __param(2, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, Object]),
    __metadata("design:returntype", Promise)
], ReceiptReviewPublicController.prototype, "qr", null);
exports.ReceiptReviewPublicController = ReceiptReviewPublicController = __decorate([
    (0, swagger_1.ApiTags)('顾客评价（公开）'),
    (0, common_1.Controller)('public'),
    __metadata("design:paramtypes", [receipt_review_service_1.ReceiptReviewService])
], ReceiptReviewPublicController);
//# sourceMappingURL=receipt-review.public.controller.js.map