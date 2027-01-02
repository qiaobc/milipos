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
exports.TakeawayOpenController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const open_guard_1 = require("./open.guard");
const open_decorator_1 = require("./open.decorator");
const takeaway_service_1 = require("./takeaway.service");
let TakeawayOpenController = class TakeawayOpenController {
    takeaway;
    constructor(takeaway) {
        this.takeaway = takeaway;
    }
    async receive(body, req) {
        const appId = String(req?.headers?.['x-open-app'] || '').trim();
        return this.takeaway.receive(appId, body);
    }
};
exports.TakeawayOpenController = TakeawayOpenController;
__decorate([
    (0, common_1.Post)('takeaway/orders'),
    (0, open_decorator_1.OpenApi)('order.write'),
    (0, open_decorator_1.OpenStoreFromBody)(),
    (0, swagger_1.ApiOperation)({ summary: '开放接口：外卖收单（平台代收，按商品实收金额入账）' }),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], TakeawayOpenController.prototype, "receive", null);
exports.TakeawayOpenController = TakeawayOpenController = __decorate([
    (0, swagger_1.ApiTags)('开放接口'),
    (0, common_1.Controller)('open/v1'),
    (0, common_1.UseGuards)(open_guard_1.OpenGuard),
    __metadata("design:paramtypes", [takeaway_service_1.TakeawayService])
], TakeawayOpenController);
//# sourceMappingURL=takeaway.controller.js.map