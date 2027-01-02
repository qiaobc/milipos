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
exports.CouponController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const coupon_service_1 = require("./coupon.service");
let CouponController = class CouponController {
    service;
    constructor(service) {
        this.service = service;
    }
    list(keyword, status) {
        return this.service.list(keyword, status);
    }
    instances(query) { return this.service.instances(query); }
    memberCoupons(memberId) { return this.service.memberCoupons(Number(memberId)); }
    scopeNames(scopeType, ids) {
        return this.service.scopeNames(Number(scopeType), String(ids || ''));
    }
    preview(body) { return this.service.preview(body); }
    create(body) { return this.service.create(body); }
    update(id, body) { return this.service.update(Number(id), body); }
    setStatus(id, body) {
        return this.service.setStatus(Number(id), Number(body?.status));
    }
    issue(id, body) { return this.service.issue(Number(id), body); }
    lookupCode(code, password, items) {
        let list = [];
        try {
            list = items ? JSON.parse(items) : [];
        }
        catch {
            list = [];
        }
        return this.service.lookupByCode(code || '', password ?? null, list);
    }
    codeBarcodes(body) { return this.service.codeBarcodes(body?.codes); }
    codes(id, query) { return this.service.listCodes(Number(id), query); }
    genCodes(id, body) { return this.service.genCodes(Number(id), body); }
    voidBatch(id, body) {
        return this.service.voidBatch(Number(id), String(body?.batchNo || ''));
    }
    voidCode(codeId) { return this.service.voidCode(Number(codeId)); }
    remove(id) { return this.service.remove(Number(id)); }
};
exports.CouponController = CouponController;
__decorate([
    (0, common_1.Get)(),
    (0, require_perm_decorator_1.RequirePerm)('member:coupon'),
    (0, swagger_1.ApiOperation)({ summary: '优惠券模板列表' }),
    __param(0, (0, common_1.Query)('keyword')),
    __param(1, (0, common_1.Query)('status')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('instances'),
    (0, require_perm_decorator_1.RequirePerm)('member:coupon'),
    (0, swagger_1.ApiOperation)({ summary: '券发放明细' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "instances", null);
__decorate([
    (0, common_1.Get)('member/:memberId'),
    (0, swagger_1.ApiOperation)({ summary: '会员可用券（收银台使用）' }),
    __param(0, (0, common_1.Param)('memberId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "memberCoupons", null);
__decorate([
    (0, common_1.Get)('scope-names'),
    (0, require_perm_decorator_1.RequirePerm)('member:coupon'),
    (0, swagger_1.ApiOperation)({ summary: '适用范围已选 ID 转名称（编辑回显）' }),
    __param(0, (0, common_1.Query)('scopeType')),
    __param(1, (0, common_1.Query)('ids')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "scopeNames", null);
__decorate([
    (0, common_1.Post)('preview'),
    (0, swagger_1.ApiOperation)({ summary: '收银台试算券能减多少' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "preview", null);
__decorate([
    (0, common_1.Post)(),
    (0, require_perm_decorator_1.RequirePerm)('member:coupon'),
    (0, swagger_1.ApiOperation)({ summary: '新增优惠券' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "create", null);
__decorate([
    (0, common_1.Put)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('member:coupon'),
    (0, swagger_1.ApiOperation)({ summary: '修改优惠券' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "update", null);
__decorate([
    (0, common_1.Post)(':id/status'),
    (0, require_perm_decorator_1.RequirePerm)('member:coupon'),
    (0, swagger_1.ApiOperation)({ summary: '启用/停用优惠券' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "setStatus", null);
__decorate([
    (0, common_1.Post)(':id/issue'),
    (0, require_perm_decorator_1.RequirePerm)('member:coupon'),
    (0, swagger_1.ApiOperation)({ summary: '发券（指定会员 / 按会员类别 / 全部会员）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "issue", null);
__decorate([
    (0, common_1.Get)('codes/lookup'),
    (0, swagger_1.ApiOperation)({ summary: '收银台按券号查询（打印券核销第一步）' }),
    __param(0, (0, common_1.Query)('code')),
    __param(1, (0, common_1.Query)('password')),
    __param(2, (0, common_1.Query)('items')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "lookupCode", null);
__decorate([
    (0, common_1.Post)('codes/barcodes'),
    (0, require_perm_decorator_1.RequirePerm)('member:coupon'),
    (0, swagger_1.ApiOperation)({ summary: '券面条码（Code128，返回 base64 PNG，打印页内联用）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "codeBarcodes", null);
__decorate([
    (0, common_1.Get)(':id/codes'),
    (0, require_perm_decorator_1.RequirePerm)('member:coupon'),
    (0, swagger_1.ApiOperation)({ summary: '券码列表' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "codes", null);
__decorate([
    (0, common_1.Post)(':id/codes'),
    (0, require_perm_decorator_1.RequirePerm)('member:coupon'),
    (0, swagger_1.ApiOperation)({ summary: '批量生成券号' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "genCodes", null);
__decorate([
    (0, common_1.Post)(':id/codes/batch-void'),
    (0, require_perm_decorator_1.RequirePerm)('member:coupon'),
    (0, swagger_1.ApiOperation)({ summary: '整批作废券码' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "voidBatch", null);
__decorate([
    (0, common_1.Post)('codes/:codeId/void'),
    (0, require_perm_decorator_1.RequirePerm)('member:coupon'),
    (0, swagger_1.ApiOperation)({ summary: '作废单张券码' }),
    __param(0, (0, common_1.Param)('codeId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "voidCode", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('member:coupon'),
    (0, swagger_1.ApiOperation)({ summary: '删除优惠券' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], CouponController.prototype, "remove", null);
exports.CouponController = CouponController = __decorate([
    (0, swagger_1.ApiTags)('优惠券'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('coupons'),
    __metadata("design:paramtypes", [coupon_service_1.CouponService])
], CouponController);
//# sourceMappingURL=coupon.controller.js.map