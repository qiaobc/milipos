"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReceiptReviewModule = void 0;
const common_1 = require("@nestjs/common");
const receipt_review_controller_1 = require("./receipt-review.controller");
const receipt_review_public_controller_1 = require("./receipt-review.public.controller");
const receipt_review_service_1 = require("./receipt-review.service");
let ReceiptReviewModule = class ReceiptReviewModule {
};
exports.ReceiptReviewModule = ReceiptReviewModule;
exports.ReceiptReviewModule = ReceiptReviewModule = __decorate([
    (0, common_1.Module)({
        controllers: [receipt_review_controller_1.ReceiptReviewController, receipt_review_public_controller_1.ReceiptReviewPublicController],
        providers: [receipt_review_service_1.ReceiptReviewService],
        exports: [receipt_review_service_1.ReceiptReviewService],
    })
], ReceiptReviewModule);
//# sourceMappingURL=receipt-review.module.js.map