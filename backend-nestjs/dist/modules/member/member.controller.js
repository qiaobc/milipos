"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MemberController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const member_service_1 = require("./member.service");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const bcrypt = __importStar(require("bcryptjs"));
let MemberController = class MemberController {
    service;
    db;
    constructor(service, db) {
        this.service = service;
        this.db = db;
    }
    list(keyword, page, size, phone, ext) {
        return this.service.list(keyword, page ? Number(page) : 1, size ? Number(size) : 20, phone, ext);
    }
    fieldSettings() { return this.service.fieldSettings(); }
    saveFieldSettings(body) { return this.service.saveFieldSettings(body); }
    identify(keyword) { return this.service.identify(keyword); }
    rechargeRules() { return this.service.rechargeRules(); }
    saveRechargeRule(body) { return this.service.saveRechargeRule(body); }
    setRechargeRuleStatus(id, body) {
        return this.service.setRechargeRuleStatus(Number(id), body?.status);
    }
    memberRechargeRules(memberId) {
        return this.service.memberRechargeRules(Number(memberId));
    }
    removeRechargeRule(id) { return this.service.removeRechargeRule(Number(id)); }
    recharges(q) {
        return this.service.recharges({
            keyword: q.keyword, from: q.from, to: q.to, channel: q.channel, page: q.page, size: q.size,
        });
    }
    detail(id) { return this.service.detail(Number(id)); }
    create(body) { return this.service.create(body); }
    update(id, body) { return this.service.update(Number(id), body); }
    remove(id) { return this.service.remove(Number(id)); }
    setCategory(id, body) {
        return this.service.setCategory(Number(id), body.memberCategoryId);
    }
    async recharge(id, body) {
        if (body && body.assertPassword)
            await this.assertRechargePassword(body.password);
        return this.service.recharge(Number(id), Number(body.amount), body.remark, {
            channel: body.channel, shiftId: Number(body.shiftId) || 0,
            externalRechargeNo: body.externalRechargeNo,
            giftAmount: Number(body.giftAmount) || 0, giftPoints: Number(body.giftPoints) || 0,
            ruleId: Number(body.ruleId) || 0, tierId: Number(body.tierId) || 0,
        });
    }
    async assertRechargePassword(pwd) {
        const p = String(pwd == null ? '' : pwd);
        if (!p)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请输入当前登录账号的密码，再确认充值');
        const user = (0, context_1.currentUser)();
        const u = await this.db.one(`SELECT password FROM sys_user WHERE id=? AND (is_deleted=0 OR is_deleted IS NULL)`, [user.userId]);
        if (!u)
            throw new result_1.BizException(result_1.Code.UNAUTHORIZED, '账号已失效，请重新登录');
        const stored = String(u.password || '');
        const ok = stored.startsWith('$2') ? await bcrypt.compare(p, stored) : stored === p;
        if (!ok)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '密码不正确，充值已取消');
    }
    syncTaimi(id) { return this.service.syncTaimi(Number(id)); }
    syncThirdParty(id) { return this.service.syncThirdParty(Number(id)); }
    resetPassword(id, body) {
        return this.service.resetPassword(Number(id), body?.password);
    }
    ledger(id, q) {
        return this.service.ledger(Number(id), {
            accountType: q.accountType, page: q.page, size: q.size,
        });
    }
    reverseLedger(logId, body) {
        return this.service.reverseLedger(Number(logId), body?.reason ?? '');
    }
};
exports.MemberController = MemberController;
__decorate([
    (0, common_1.Get)(),
    (0, swagger_1.ApiOperation)({ summary: '会员分页列表' }),
    __param(0, (0, common_1.Query)('keyword')),
    __param(1, (0, common_1.Query)('page')),
    __param(2, (0, common_1.Query)('size')),
    __param(3, (0, common_1.Query)('phone')),
    __param(4, (0, common_1.Query)('ext')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String, String, String]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('field-settings'),
    (0, swagger_1.ApiOperation)({ summary: '会员设置：必填字段与默认项' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "fieldSettings", null);
__decorate([
    (0, common_1.Put)('field-settings'),
    (0, require_perm_decorator_1.RequirePerm)('member:setting'),
    (0, swagger_1.ApiOperation)({ summary: '保存会员设置' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "saveFieldSettings", null);
__decorate([
    (0, common_1.Get)('identify/:keyword'),
    (0, swagger_1.ApiOperation)({ summary: '按手机号/卡号识别会员' }),
    __param(0, (0, common_1.Param)('keyword')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "identify", null);
__decorate([
    (0, common_1.Get)('recharge-rules'),
    (0, swagger_1.ApiOperation)({ summary: '充值方案列表（门店自建 + 总部通用）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "rechargeRules", null);
__decorate([
    (0, common_1.Post)('recharge-rules'),
    (0, require_perm_decorator_1.RequirePerm)('member:recharge:rule'),
    (0, swagger_1.ApiOperation)({ summary: '新增/修改充值方案（含储值阶梯、有效时间、适用门店与分类）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "saveRechargeRule", null);
__decorate([
    (0, common_1.Post)('recharge-rules/:id/status'),
    (0, require_perm_decorator_1.RequirePerm)('member:recharge:rule'),
    (0, swagger_1.ApiOperation)({ summary: '充值方案启用/停用' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "setRechargeRuleStatus", null);
__decorate([
    (0, common_1.Get)('recharge-rules/for/:memberId'),
    (0, swagger_1.ApiOperation)({ summary: '某会员当前可用的充值方案（按门店/分类/有效期过滤，带本月已用次数）' }),
    __param(0, (0, common_1.Param)('memberId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "memberRechargeRules", null);
__decorate([
    (0, common_1.Delete)('recharge-rules/:id'),
    (0, require_perm_decorator_1.RequirePerm)('member:recharge:rule'),
    (0, swagger_1.ApiOperation)({ summary: '删除充值方案' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "removeRechargeRule", null);
__decorate([
    (0, common_1.Get)('recharges'),
    (0, swagger_1.ApiOperation)({ summary: '充值记录（分页 + 合计，交班对账用）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "recharges", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, swagger_1.ApiOperation)({ summary: '会员详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "detail", null);
__decorate([
    (0, common_1.Post)(),
    (0, require_perm_decorator_1.RequirePerm)('member:list'),
    (0, swagger_1.ApiOperation)({ summary: '新增会员' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "create", null);
__decorate([
    (0, common_1.Put)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('member:list'),
    (0, swagger_1.ApiOperation)({ summary: '编辑会员档案' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, require_perm_decorator_1.RequirePerm)('member:list'),
    (0, swagger_1.ApiOperation)({ summary: '删除会员（软删除，有储值余额时拒绝）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "remove", null);
__decorate([
    (0, common_1.Post)(':id/category'),
    (0, require_perm_decorator_1.RequirePerm)('member:category'),
    (0, swagger_1.ApiOperation)({ summary: '设置会员类别' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "setCategory", null);
__decorate([
    (0, common_1.Post)(':id/recharge'),
    (0, require_perm_decorator_1.RequirePerm)('member:recharge'),
    (0, swagger_1.ApiOperation)({ summary: '会员充值（支持赠送金额/赠送积分，后台操作需密码二次确认）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], MemberController.prototype, "recharge", null);
__decorate([
    (0, common_1.Post)(':id/taimi-sync'),
    (0, require_perm_decorator_1.RequirePerm)('member:list'),
    (0, swagger_1.ApiOperation)({ summary: '同步该会员的太米积分/余额（老接口，只同步太米，保留兼容）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "syncTaimi", null);
__decorate([
    (0, common_1.Post)(':id/thirdparty-sync'),
    (0, require_perm_decorator_1.RequirePerm)('member:list'),
    (0, swagger_1.ApiOperation)({ summary: '同步该会员在所有第三方积分渠道（太米、鲸有米…）的积分/余额' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "syncThirdParty", null);
__decorate([
    (0, common_1.Post)(':id/reset-password'),
    (0, require_perm_decorator_1.RequirePerm)('member:list'),
    (0, swagger_1.ApiOperation)({ summary: '重置会员手机端登录密码（不传密码=重置为 123456）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "resetPassword", null);
__decorate([
    (0, common_1.Get)(':id/ledger'),
    (0, swagger_1.ApiOperation)({ summary: '会员储值/积分流水（只增不改，可冲正）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "ledger", null);
__decorate([
    (0, common_1.Post)('ledger/:logId/reverse'),
    (0, require_perm_decorator_1.RequirePerm)('member:balance:reverse'),
    (0, swagger_1.ApiOperation)({ summary: '冲正一笔会员流水（新写相反数流水，不删不改原流水）' }),
    __param(0, (0, common_1.Param)('logId')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], MemberController.prototype, "reverseLedger", null);
exports.MemberController = MemberController = __decorate([
    (0, swagger_1.ApiTags)('会员'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, common_1.Controller)('members'),
    __metadata("design:paramtypes", [member_service_1.MemberService, db_1.DbService])
], MemberController);
//# sourceMappingURL=member.controller.js.map