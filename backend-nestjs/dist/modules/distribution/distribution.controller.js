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
exports.DistributionController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const jwt_guard_1 = require("../../auth/jwt.guard");
const require_perm_decorator_1 = require("../../auth/require-perm.decorator");
const distribution_service_1 = require("./distribution.service");
const replenish_service_1 = require("./replenish.service");
let DistributionController = class DistributionController {
    service;
    rp;
    constructor(service, rp) {
        this.service = service;
        this.rp = rp;
    }
    warehouses(storeId) {
        return this.service.warehouseOptions(storeId ? Number(storeId) : undefined);
    }
    inTransit() { return this.service.inTransitSummary(); }
    list(q) {
        return this.service.listDistributions({
            type: q.type ? Number(q.type) : undefined,
            status: q.status ? Number(q.status) : undefined,
            keyword: q.keyword,
            distributionNo: q.distributionNo,
            fromStoreId: q.fromStoreId ? Number(q.fromStoreId) : undefined,
            toStoreId: q.toStoreId ? Number(q.toStoreId) : undefined,
            dateFrom: q.dateFrom, dateTo: q.dateTo,
            page: q.page ? Number(q.page) : 1,
            size: q.size ? Number(q.size) : 20,
        });
    }
    detail(id) { return this.service.distributionDetail(Number(id)); }
    create(body) { return this.service.createDistribution(body); }
    updateItemPrice(id, body) {
        return this.service.updateItemPrices(Number(id), body ?? {});
    }
    ship(id) { return this.service.ship(Number(id)); }
    receive(id, body) {
        return this.service.receive(Number(id), body ?? {});
    }
    resolveDiff(id, body) {
        return this.service.resolveDifference(Number(id), body ?? {});
    }
    remove(id) { return this.service.deleteDistribution(Number(id)); }
    diffs(q) {
        return this.service.listDifferences(q, q.page ? Number(q.page) : 1, q.size ? Number(q.size) : 20);
    }
    requests(q) {
        return this.service.listRequests({
            status: q.status ? Number(q.status) : undefined, keyword: q.keyword,
            requestNo: q.requestNo, storeId: q.storeId ? Number(q.storeId) : undefined,
            dateFrom: q.dateFrom, dateTo: q.dateTo,
            page: q.page ? Number(q.page) : 1, size: q.size ? Number(q.size) : 20,
        });
    }
    requestDetail(id) { return this.service.requestDetail(Number(id)); }
    createRequest(body) { return this.service.createRequest(body); }
    submitRequest(id) { return this.service.submitRequest(Number(id)); }
    auditRequest(id, body) {
        return this.service.auditRequest(Number(id), body ?? {});
    }
    cancelRequest(id) { return this.service.cancelRequest(Number(id)); }
    rpSettings(storeId) {
        return this.rp.settings(storeId ? Number(storeId) : undefined);
    }
    rpSaveSettings(body) {
        const storeId = body?.storeId ? Number(body.storeId) : undefined;
        return this.rp.saveSettings(storeId, body ?? {});
    }
    rpSuggest(q) {
        return this.rp.suggest(q.storeId ? Number(q.storeId) : undefined, {
            days: q.days ? Number(q.days) : 28,
            keyword: q.keyword,
            categoryId: q.categoryId ? Number(q.categoryId) : 0,
            onlySuggest: q.onlySuggest,
        });
    }
    rpFrequent(q) {
        return this.rp.frequent(q.storeId ? Number(q.storeId) : undefined, q.limit ? Number(q.limit) : 100);
    }
    rpReminders(q) {
        return this.rp.reminders(q.storeId ? Number(q.storeId) : undefined);
    }
    holidays(year) {
        return this.rp.listHolidays(year ? Number(year) : undefined);
    }
    saveHoliday(body) { return this.rp.saveHoliday(body ?? {}); }
    removeHoliday(id) { return this.rp.deleteHoliday(Number(id)); }
};
exports.DistributionController = DistributionController;
__decorate([
    (0, common_1.Get)('distribution/warehouses'),
    (0, swagger_1.ApiOperation)({ summary: '可选仓库列表（按门店分组，含主仓标记）' }),
    __param(0, (0, common_1.Query)('storeId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "warehouses", null);
__decorate([
    (0, common_1.Get)('distribution/in-transit'),
    (0, swagger_1.ApiOperation)({ summary: '门店在途库存汇总（已发货未收货）' }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "inTransit", null);
__decorate([
    (0, common_1.Get)('distributions'),
    (0, swagger_1.ApiOperation)({ summary: '配送/调拨单列表（type 1配送 2调拨；支持单号/状态/调出调入/日期检索）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('distributions/:id'),
    (0, swagger_1.ApiOperation)({ summary: '配送/调拨单详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "detail", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('distribution:deliver', 'distribution:transfer'),
    (0, common_1.Post)('distributions'),
    (0, swagger_1.ApiOperation)({ summary: '新建配送单/调拨单（同门店=仓间调拨，跨门店=待发货）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "create", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('distribution:deliver', 'distribution:transfer'),
    (0, common_1.Post)('distributions/:id/items/price'),
    (0, swagger_1.ApiOperation)({ summary: '改配送价（仅待发货，body: { items: [{ itemId, price }] }）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "updateItemPrice", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('distribution:deliver', 'distribution:transfer'),
    (0, common_1.Post)('distributions/:id/ship'),
    (0, swagger_1.ApiOperation)({ summary: '发货（扣调出仓，转在途）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "ship", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('distribution:deliver', 'distribution:transfer'),
    (0, common_1.Post)('distributions/:id/receive'),
    (0, swagger_1.ApiOperation)({ summary: '收货（入调入仓，支持差异）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "receive", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('distribution:diff'),
    (0, common_1.Post)('distributions/:id/resolve-diff'),
    (0, swagger_1.ApiOperation)({ summary: '配送差异结案（action=loss 确认损耗 / receive 差异补收）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "resolveDiff", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('distribution:deliver', 'distribution:transfer'),
    (0, common_1.Delete)('distributions/:id'),
    (0, swagger_1.ApiOperation)({ summary: '删除单据（仅待发货）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "remove", null);
__decorate([
    (0, common_1.Get)('distribution-diffs'),
    (0, swagger_1.ApiOperation)({ summary: '配送差异明细（单号/类型/收货门店/日期/商品检索）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "diffs", null);
__decorate([
    (0, common_1.Get)('distribution-requests'),
    (0, swagger_1.ApiOperation)({ summary: '门店要货申请单列表（状态/单号/门店/日期检索）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "requests", null);
__decorate([
    (0, common_1.Get)('distribution-requests/:id'),
    (0, swagger_1.ApiOperation)({ summary: '要货申请单详情' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "requestDetail", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('distribution:request'),
    (0, common_1.Post)('distribution-requests'),
    (0, swagger_1.ApiOperation)({ summary: '门店提交要货申请' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "createRequest", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('distribution:request'),
    (0, common_1.Post)('distribution-requests/:id/submit'),
    (0, swagger_1.ApiOperation)({ summary: '提交要货草稿（校验要货资格与时段）' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "submitRequest", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('distribution:request'),
    (0, common_1.Post)('distribution-requests/:id/audit'),
    (0, swagger_1.ApiOperation)({ summary: '总部审核要货申请（生成配送单）' }),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "auditRequest", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('distribution:request'),
    (0, common_1.Post)('distribution-requests/:id/cancel'),
    (0, swagger_1.ApiOperation)({ summary: '取消要货申请' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "cancelRequest", null);
__decorate([
    (0, common_1.Get)('replenish/settings'),
    (0, swagger_1.ApiOperation)({ summary: '门店要货参数（要货周期/到货延迟/安全天数/覆盖天数）' }),
    __param(0, (0, common_1.Query)('storeId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "rpSettings", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('distribution:request'),
    (0, common_1.Post)('replenish/settings'),
    (0, swagger_1.ApiOperation)({ summary: '保存门店要货参数（门店自己可改，默认 7+1+2）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "rpSaveSettings", null);
__decorate([
    (0, common_1.Get)('replenish/suggest'),
    (0, swagger_1.ApiOperation)({ summary: '按销量算建议补货量（近 N 天净销量 × 覆盖天数 × 节日系数 − 库存 − 在途）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "rpSuggest", null);
__decorate([
    (0, common_1.Get)('replenish/frequent'),
    (0, swagger_1.ApiOperation)({ summary: '常购清单（近 90 天要过的商品，按最近要货排序）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "rpFrequent", null);
__decorate([
    (0, common_1.Get)('replenish/reminders'),
    (0, swagger_1.ApiOperation)({ summary: '节假日备货提醒（备货期横幅 + 节后复盘）' }),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "rpReminders", null);
__decorate([
    (0, common_1.Get)('holidays'),
    (0, swagger_1.ApiOperation)({ summary: '节日档案列表（含备货期/档期中/已结束判定）' }),
    __param(0, (0, common_1.Query)('year')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "holidays", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('distribution:request'),
    (0, common_1.Post)('holidays'),
    (0, swagger_1.ApiOperation)({ summary: '新增/编辑节日（档期、提前天数、系数、适用分类）' }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "saveHoliday", null);
__decorate([
    (0, require_perm_decorator_1.RequirePerm)('distribution:request'),
    (0, common_1.Delete)('holidays/:id'),
    (0, swagger_1.ApiOperation)({ summary: '删除节日档案' }),
    __param(0, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], DistributionController.prototype, "removeHoliday", null);
exports.DistributionController = DistributionController = __decorate([
    (0, swagger_1.ApiTags)('连锁配送 · 调拨与要货'),
    (0, swagger_1.ApiBearerAuth)(),
    (0, common_1.UseGuards)(jwt_guard_1.JwtGuard),
    (0, require_perm_decorator_1.RequirePerm)('distribution:transfer', 'distribution:deliver', 'distribution:diff', 'distribution:request'),
    (0, common_1.Controller)(),
    __metadata("design:paramtypes", [distribution_service_1.DistributionService, replenish_service_1.ReplenishService])
], DistributionController);
//# sourceMappingURL=distribution.controller.js.map