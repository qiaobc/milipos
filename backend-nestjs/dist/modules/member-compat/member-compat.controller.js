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
exports.MemberCompatController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const member_compat_service_1 = require("./member-compat.service");
let MemberCompatController = class MemberCompatController {
    service;
    constructor(service) {
        this.service = service;
    }
    search(kw) {
        return this.service.search(kw);
    }
    lookup(memberId) {
        return this.service.lookup(Number(memberId));
    }
    quick(body) {
        return this.service.quick(body);
    }
    recharge(body) {
        return this.service.recharge(body);
    }
    walletLogs(memberId, page, pageSize) {
        return this.service.walletLogs(Number(memberId), Number(page) || 1, Number(pageSize) || 50);
    }
};
exports.MemberCompatController = MemberCompatController;
__decorate([
    (0, common_1.Get)('search'),
    (0, swagger_1.ApiOperation)({ summary: '会员检索（手机号/卡号/会员号/姓名）' }),
    __param(0, (0, common_1.Query)('kw')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], MemberCompatController.prototype, "search", null);
__decorate([
    (0, common_1.Get)('lookup'),
    (0, swagger_1.ApiOperation)({ summary: '会员全量权益' }),
    __param(0, (0, common_1.Query)('member_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], MemberCompatController.prototype, "lookup", null);
__decorate([
    (0, common_1.Post)('quick'),
    (0, require_perm_decorator_1.RequirePerm)('pos:member:query', 'pos:sell'),
    (0, swagger_1.ApiOperation)({ summary: '收银台快速开卡' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], MemberCompatController.prototype, "quick", null);
__decorate([
    (0, common_1.Post)('recharge'),
    (0, require_perm_decorator_1.RequirePerm)('pos:member:recharge', 'pos:sell'),
    (0, swagger_1.ApiOperation)({ summary: '收银台会员充值' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], MemberCompatController.prototype, "recharge", null);
__decorate([
    (0, common_1.Get)('wallet-logs'),
    (0, swagger_1.ApiOperation)({ summary: '会员储值流水（ERP 口径）' }),
    __param(0, (0, common_1.Query)('member_id')),
    __param(1, (0, common_1.Query)('page')),
    __param(2, (0, common_1.Query)('page_size')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String]),
    __metadata("design:returntype", void 0)
], MemberCompatController.prototype, "walletLogs", null);
exports.MemberCompatController = MemberCompatController = __decorate([
    (0, swagger_1.ApiTags)('收银台会员兼容层'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('member'),
    __metadata("design:paramtypes", [member_compat_service_1.MemberCompatService])
], MemberCompatController);
//# sourceMappingURL=member-compat.controller.js.map