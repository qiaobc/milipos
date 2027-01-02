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
exports.OpenController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const result_1 = require("../../common/result");
const open_guard_1 = require("./open.guard");
const open_service_1 = require("./open.service");
const open_decorator_1 = require("./open.decorator");
const open_sign_util_1 = require("./open-sign.util");
const product_service_1 = require("../product/product.service");
const supply_service_1 = require("../supply/supply.service");
const order_service_1 = require("../order/order.service");
const member_service_1 = require("../member/member.service");
const organization_service_1 = require("../organization/organization.service");
const context_1 = require("../../common/context");
const OPEN_MAX_SIZE = 200;
const OPEN_MAX_OFFSET = 5000;
function pageOf(q) {
    const page = Math.max(1, Number(q?.page) || 1);
    const size = Math.min(OPEN_MAX_SIZE, Math.max(1, Number(q?.size) || 50));
    if ((page - 1) * size > OPEN_MAX_OFFSET) {
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, `翻页太深：最多只能跳过 ${OPEN_MAX_OFFSET} 行，请用更精确的条件（商品编码 / 单号 / 会员手机号 / 时间段）缩小范围`);
    }
    return { page, size };
}
function maskPhone(phone) {
    const text = String(phone ?? '').trim();
    if (!text)
        return undefined;
    if (text.length < 7)
        return text.slice(0, 1) + '****';
    return text.slice(0, 3) + '****' + text.slice(-4);
}
let OpenController = class OpenController {
    product;
    supply;
    order;
    member;
    organization;
    open;
    constructor(product, supply, order, member, organization, open) {
        this.product = product;
        this.supply = supply;
        this.order = order;
        this.member = member;
        this.organization = organization;
        this.open = open;
    }
    noteRows(req, rows) {
        try {
            const appId = (0, open_sign_util_1.readOpenHeaders)(req?.headers || {}).appId;
            if (appId)
                this.open.recordRows(appId, rows);
        }
        catch (e) {
        }
    }
    async products(q, req) {
        const { page, size } = pageOf(q);
        const data = await this.product.list({ ...q }, page, size);
        this.noteRows(req, (data?.records || []).length);
        return data;
    }
    async stocks(q, req) {
        const { page, size } = pageOf(q);
        const data = await this.supply.listInventory({ ...q }, page, size);
        const records = (data?.records || []).map((r) => {
            const copy = { ...r };
            delete copy.costPrice;
            return copy;
        });
        this.noteRows(req, records.length);
        return { ...data, records };
    }
    async orders(q, req) {
        const { page, size } = pageOf(q);
        const data = await this.order.list({ ...q }, page, size);
        this.noteRows(req, (data?.records || []).length);
        return data;
    }
    async members(q, req) {
        const { page, size } = pageOf(q);
        const data = await this.member.list(q?.keyword ? String(q.keyword) : undefined, page, size, q?.phone ? String(q.phone) : undefined, q?.ext ? String(q.ext) : undefined);
        const records = (data?.records || []).map((m) => ({
            id: m.id,
            name: m.name,
            phone: maskPhone(m.phone),
            cardNo: m.cardNo,
            memberNo: m.memberNo,
            levelId: m.levelId,
            points: m.points,
            balance: Number(m.balance || 0),
            giftBalance: Number(m.giftBalance || 0),
            status: m.status,
            joinDate: m.joinDate,
            expireDate: m.expireDate,
            storeId: m.storeId,
        }));
        this.noteRows(req, records.length);
        return { total: data?.total ?? 0, page: data?.page ?? page, size: data?.size ?? size, records };
    }
    async stores(q, req) {
        const { page, size } = pageOf(q);
        const data = await this.organization.listStores({ ...q, page, size });
        const scope = (0, context_1.storeScopeIds)();
        const records = (data?.records || [])
            .filter((s) => !scope || scope.includes(Number(s.id)))
            .map((s) => ({
            id: Number(s.id),
            code: s.code,
            name: s.name || s.displayName || '',
            type: s.type,
            typeText: s.typeText,
        }));
        this.noteRows(req, records.length);
        return { total: records.length, page, size, records };
    }
};
exports.OpenController = OpenController;
__decorate([
    (0, common_1.Get)('products'),
    (0, open_decorator_1.OpenApi)('product.read'),
    (0, swagger_1.ApiOperation)({ summary: '开放接口：商品档案分页查询' }),
    __param(0, (0, common_1.Query)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], OpenController.prototype, "products", null);
__decorate([
    (0, common_1.Get)('stocks'),
    (0, open_decorator_1.OpenApi)('stock.read'),
    (0, swagger_1.ApiOperation)({ summary: '开放接口：库存分页查询' }),
    __param(0, (0, common_1.Query)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], OpenController.prototype, "stocks", null);
__decorate([
    (0, common_1.Get)('orders'),
    (0, open_decorator_1.OpenApi)('order.read'),
    (0, swagger_1.ApiOperation)({ summary: '开放接口：销售订单分页查询（含明细）' }),
    __param(0, (0, common_1.Query)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], OpenController.prototype, "orders", null);
__decorate([
    (0, common_1.Get)('members'),
    (0, open_decorator_1.OpenApi)('member.read'),
    (0, swagger_1.ApiOperation)({ summary: '开放接口：会员档案分页查询（含余额，手机号脱敏）' }),
    __param(0, (0, common_1.Query)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], OpenController.prototype, "members", null);
__decorate([
    (0, common_1.Get)('stores'),
    (0, open_decorator_1.OpenApi)('store.read'),
    (0, swagger_1.ApiOperation)({ summary: '开放接口：门店档案查询（按授权范围）' }),
    __param(0, (0, common_1.Query)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], OpenController.prototype, "stores", null);
exports.OpenController = OpenController = __decorate([
    (0, swagger_1.ApiTags)('开放接口'),
    (0, common_1.Controller)('open/v1'),
    (0, common_1.UseGuards)(open_guard_1.OpenGuard),
    __metadata("design:paramtypes", [product_service_1.ProductService,
        supply_service_1.SupplyService,
        order_service_1.OrderService,
        member_service_1.MemberService,
        organization_service_1.OrganizationService,
        open_service_1.OpenService])
], OpenController);
//# sourceMappingURL=open.controller.js.map