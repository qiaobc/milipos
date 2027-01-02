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
Object.defineProperty(exports, "__esModule", { value: true });
exports.MemberCategoryService = exports.MEMBER_TYPES = exports.CARD_TYPES = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const result_1 = require("../../common/result");
const member_pricing_1 = require("../../common/member-pricing");
exports.CARD_TYPES = [
    { key: 'barcode', name: '条码卡' },
    { key: 'ic', name: 'IC 卡' },
    { key: 'id', name: 'ID 卡' },
    { key: 'mag', name: '磁条卡' },
    { key: 'qr', name: '二维码卡' },
];
const CARD_KEYS = exports.CARD_TYPES.map((c) => c.key);
exports.MEMBER_TYPES = [
    { value: 1, name: '普通会员' },
    { value: 2, name: '超级会员' },
    { value: 3, name: '礼品卡' },
    { value: 4, name: '次卡' },
];
let MemberCategoryService = class MemberCategoryService {
    db;
    constructor(db) {
        this.db = db;
    }
    async list(keyword) {
        const params = [];
        let where = ' WHERE c.is_deleted=0';
        if (keyword) {
            where += ' AND (c.name LIKE ? OR c.code LIKE ?)';
            params.push(`%${keyword}%`, `%${keyword}%`);
        }
        const rows = await this.db.query(`SELECT c.*, COALESCE(mc.n, 0) member_count
         FROM member_category c
         LEFT JOIN (SELECT t.member_category_id, t.n
                      FROM (SELECT member_category_id, is_deleted, COUNT(*) n FROM member GROUP BY member_category_id, is_deleted) t
                     WHERE t.is_deleted = 0) mc
                ON mc.member_category_id = c.id${where}
        ORDER BY c.sort, c.id`, params);
        return { records: rows.map((r) => this.vo(r)), cardTypes: exports.CARD_TYPES, memberTypes: exports.MEMBER_TYPES };
    }
    async create(body) {
        const name = String(body?.name ?? '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别名称不能为空');
        if (name.length > 50)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别名称最多 50 个字');
        if (await this.db.one('SELECT id FROM member_category WHERE name=? AND is_deleted=0', [name])) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别名称已存在');
        }
        const code = await this.pickCode(String(body?.code ?? '').trim());
        const cardTypes = this.normalizeCardTypes(body?.cardTypes);
        if (!cardTypes.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请至少选择一种卡类型');
        const id = await this.db.insert('member_category', {
            store_id: 0,
            code,
            name,
            ...this.benefitFields(body),
            card_types: cardTypes.join(','),
            remark: String(body?.remark ?? '').trim() || null,
            status: Number(body?.status) === 0 ? 0 : 1,
            sort: Number(body?.sort) || 0,
        });
        return { id, categoryCode: code };
    }
    async update(id, body) {
        const cur = await this.db.one('SELECT * FROM member_category WHERE id=? AND is_deleted=0', [id]);
        if (!cur)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '会员类别不存在');
        const name = String(body?.name ?? '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别名称不能为空');
        if (name.length > 50)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别名称最多 50 个字');
        if (await this.db.one('SELECT id FROM member_category WHERE name=? AND id<>? AND is_deleted=0', [name, id])) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别名称已存在');
        }
        const code = String(body?.code ?? '').trim() || cur.code;
        if (code !== cur.code) {
            if (await this.db.one('SELECT id FROM member_category WHERE code=? AND id<>?', [code, id])) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别编码已被占用');
            }
        }
        const cardTypes = this.normalizeCardTypes(body?.cardTypes);
        if (!cardTypes.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请至少选择一种卡类型');
        await this.db.update('member_category', id, {
            code,
            name,
            ...this.benefitFields(body),
            card_types: cardTypes.join(','),
            remark: String(body?.remark ?? '').trim() || null,
            status: Number(body?.status) === 0 ? 0 : 1,
            sort: Number(body?.sort) || 0,
        });
        return { id };
    }
    benefitFields(body) {
        const memberType = [1, 2, 3].includes(Number(body?.memberType)) ? Number(body.memberType) : 1;
        const allowDiscount = body?.allowDiscount ? 1 : 0;
        let discountType = Number(body?.discountType);
        if (!allowDiscount)
            discountType = 0;
        if (![0, 1, 2].includes(discountType))
            discountType = 0;
        const priceLevel = [1, 2, 3].includes(Number(body?.priceLevel)) ? Number(body.priceLevel) : 1;
        let discountRate = Number(body?.discountRate);
        if (discountType === 2) {
            if (!Number.isFinite(discountRate) || discountRate <= 0 || discountRate >= 100) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '折扣优惠需填写 0~100 之间的折扣率（如 85 表示 8.5 折）');
            }
            discountRate = Math.round(discountRate * 100) / 100;
        }
        else {
            discountRate = 100;
        }
        if (discountType === 1 && priceLevel === 0) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择价格优惠使用的会员价档位');
        }
        const scopeType = Number(body?.scopeType) === 2 ? 2 : 1;
        const scopeStoreIds = scopeType === 2
            ? (Array.isArray(body?.scopeStoreIds) ? body.scopeStoreIds : String(body?.scopeStoreIds ?? '').split(','))
                .map((x) => Number(x)).filter((n) => n > 0)
            : [];
        if (scopeType === 2 && !scopeStoreIds.length) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '适用范围选择「指定机构」时，至少要勾选一个机构');
        }
        const pointsThreshold = Math.max(0, Number(body?.pointsThreshold) || 0);
        return {
            member_type: memberType,
            allow_discount: allowDiscount,
            allow_points: body?.allowPoints ? 1 : 0,
            allow_stored_value: body?.allowStoredValue ? 1 : 0,
            discount_type: discountType,
            price_level: priceLevel,
            discount_rate: discountRate,
            scope_type: scopeType,
            scope_store_ids: scopeStoreIds.join(','),
            points_threshold: Math.round(pointsThreshold * 100) / 100,
            ...this.memberDayFields(body),
        };
    }
    memberDayFields(body) {
        const enabled = body?.memberDayEnabled ? 1 : 0;
        const weekdays = enabled
            ? (Array.isArray(body?.memberDayWeekdays) ? body.memberDayWeekdays : String(body?.memberDayWeekdays ?? '').split(','))
                .map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
            : [];
        const monthdays = enabled
            ? (Array.isArray(body?.memberDayMonthdays) ? body.memberDayMonthdays : String(body?.memberDayMonthdays ?? '').split(','))
                .map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 31)
            : [];
        if (enabled && !weekdays.length && !monthdays.length) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '开启会员日后，至少选一个「每周几」或填一个「每月几号」');
        }
        let dayDiscount = Number(body?.memberDayDiscount);
        if (!Number.isFinite(dayDiscount) || dayDiscount < 0)
            dayDiscount = 0;
        if (dayDiscount >= 100)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '会员日折扣率要小于 100（85 表示 8.5 折）');
        const dayLevel = [0, 1, 2, 3].includes(Number(body?.memberDayPriceLevel))
            ? Number(body?.memberDayPriceLevel) : 0;
        let dayMultiple = Number(body?.memberDayPointsMultiple);
        if (!Number.isFinite(dayMultiple) || dayMultiple <= 0)
            dayMultiple = 1;
        if (dayMultiple > 99)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '会员日积分倍数最大 99');
        return {
            member_day_enabled: enabled,
            member_day_weekdays: [...new Set(weekdays)].sort((a, b) => a - b).join(','),
            member_day_monthdays: [...new Set(monthdays)].sort((a, b) => a - b).join(','),
            member_day_discount: Math.round(dayDiscount * 100) / 100,
            member_day_price_level: dayLevel,
            member_day_points_multiple: Math.round(dayMultiple * 100) / 100,
        };
    }
    async setStatus(id, status) {
        const cur = await this.db.one('SELECT id FROM member_category WHERE id=? AND is_deleted=0', [id]);
        if (!cur)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '会员类别不存在');
        await this.db.execute('UPDATE member_category SET status=? WHERE id=?', [status, id]);
        return { id, status };
    }
    async remove(id) {
        const cur = await this.db.one('SELECT id FROM member_category WHERE id=? AND is_deleted=0', [id]);
        if (!cur)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '会员类别不存在');
        const used = await this.db.one('SELECT COUNT(*) c FROM member WHERE member_category_id=? AND is_deleted=0', [id]);
        if (Number(used?.c || 0) > 0) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `该类别下还有 ${used.c} 个会员，不能删除，可改成停用`);
        }
        await this.db.execute('UPDATE member_category SET is_deleted=1 WHERE id=?', [id]);
        return { id };
    }
    async pickCode(input) {
        if (input) {
            if (!/^[A-Za-z0-9_-]{1,20}$/.test(input))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别编码只能是 1-20 位字母、数字、_ 或 -');
            if (await this.db.one('SELECT id FROM member_category WHERE code=?', [input])) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '类别编码已被占用');
            }
            return input;
        }
        const rows = await this.db.query("SELECT code FROM member_category WHERE code LIKE 'MC%'");
        let max = 0;
        rows.forEach((r) => {
            const m = String(r.code || '').match(/^MC(\d+)$/);
            if (m)
                max = Math.max(max, Number(m[1]));
        });
        return `MC${String(max + 1).padStart(3, '0')}`;
    }
    normalizeCardTypes(input) {
        const arr = Array.isArray(input) ? input : String(input ?? '').split(',');
        return arr.map((x) => String(x).trim()).filter((x) => CARD_KEYS.includes(x));
    }
    vo(r) {
        return {
            id: Number(r.id),
            code: r.code,
            name: r.name,
            memberType: Number(r.member_type) || 1,
            allowDiscount: Number(r.allow_discount) === 1,
            allowPoints: Number(r.allow_points) === 1,
            allowStoredValue: Number(r.allow_stored_value) === 1,
            discountType: Number(r.discount_type) || 0,
            priceLevel: Number(r.price_level) || 1,
            discountRate: Number(r.discount_rate) || 100,
            scopeType: Number(r.scope_type) || 1,
            scopeStoreIds: String(r.scope_store_ids || '').split(',').map((x) => Number(x)).filter((n) => n > 0),
            pointsThreshold: Number(r.points_threshold) || 0,
            memberDayEnabled: Number(r.member_day_enabled) === 1,
            memberDayWeekdays: String(r.member_day_weekdays || '').split(',').map((x) => Number(x)).filter((n) => n >= 1 && n <= 7),
            memberDayMonthdays: String(r.member_day_monthdays || '').split(',').map((x) => Number(x)).filter((n) => n >= 1 && n <= 31),
            memberDayDiscount: Number(r.member_day_discount) || 0,
            memberDayPriceLevel: Number(r.member_day_price_level) || 0,
            memberDayPointsMultiple: Number(r.member_day_points_multiple) || 1,
            memberDayToday: (0, member_pricing_1.memberDayOf)(r),
            cardTypes: String(r.card_types || '').split(',').filter(Boolean),
            remark: r.remark ?? '',
            status: Number(r.status),
            sort: Number(r.sort || 0),
            memberCount: Number(r.member_count || 0),
        };
    }
};
exports.MemberCategoryService = MemberCategoryService;
exports.MemberCategoryService = MemberCategoryService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], MemberCategoryService);
//# sourceMappingURL=member-category.service.js.map