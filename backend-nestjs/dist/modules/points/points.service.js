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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PointsService = exports.POINT_SCOPES = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
const member_pricing_1 = require("../../common/member-pricing");
exports.POINT_SCOPES = [
    { value: 1, name: '全部商品' },
    { value: 2, name: '按品类' },
    { value: 3, name: '按品牌' },
    { value: 4, name: '指定商品' },
    { value: 5, name: '按供应商' },
];
const SCOPE_TABLE = {
    2: 'product_category', 3: 'brand', 4: 'product', 5: 'supplier',
};
let PointsService = class PointsService {
    db;
    constructor(db) {
        this.db = db;
    }
    async listRules(keyword) {
        let sql = 'SELECT * FROM points_rule WHERE is_deleted=0';
        const params = [];
        if (keyword) {
            sql += ' AND name LIKE ?';
            params.push(`%${keyword}%`);
        }
        sql += ' ORDER BY priority DESC, id DESC';
        const rows = await this.db.query(sql, params);
        const withNames = await this.attachNames(rows);
        return { records: withNames.map((r) => this.ruleVo(r)), scopes: exports.POINT_SCOPES };
    }
    async saveRule(id, body) {
        const name = String(body?.name ?? '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '规则名称不能为空');
        if (name.length > 30)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '规则名称最多 30 个字');
        const scopeType = [1, 2, 3, 4, 5].includes(Number(body?.scopeType)) ? Number(body.scopeType) : 1;
        const scopeIds = scopeType === 1 ? [] : this.ids(body?.scopeIds);
        if (scopeType !== 1 && !scopeIds.length) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '选择「按品类/品牌/商品/供应商」时，至少要选一项范围');
        }
        const earnMode = Number(body?.earnMode) === 2 ? 2 : 1;
        const earnRate = Number(body?.earnRate);
        if (!Number.isFinite(earnRate) || earnRate < 0) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '积分值要填 0 或正数');
        }
        if (earnRate > 9999)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '积分值过大，请检查');
        let multiple = Number(body?.earnMultiple);
        if (!Number.isFinite(multiple) || multiple <= 0)
            multiple = 1;
        if (multiple > 99)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '积分倍数最大 99');
        const dayType = [0, 1, 2].includes(Number(body?.dayType)) ? Number(body.dayType) : 0;
        let weekdays = '';
        let startDate = null;
        let endDate = null;
        if (dayType === 1) {
            const list = (Array.isArray(body?.weekdays) ? body.weekdays : String(body?.weekdays ?? '').split(','))
                .map((x) => Number(x)).filter((n) => n >= 1 && n <= 7);
            if (!list.length)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '会员日请至少勾选一个星期');
            weekdays = [...new Set(list)].sort().join(',');
        }
        else if (dayType === 2) {
            startDate = this.dateStr(body?.startDate);
            endDate = this.dateStr(body?.endDate);
            if (!startDate || !endDate)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写积分生效的开始与结束日期');
            if (startDate > endDate)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '开始日期不能晚于结束日期');
        }
        const storeScope = Number(body?.storeScope) === 2 ? 2 : 1;
        const storeIds = storeScope === 2 ? this.ids(body?.storeIds) : [];
        if (storeScope === 2 && !storeIds.length) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '指定门店时至少选一个门店');
        }
        storeIds.forEach((n) => (0, context_1.assertStoreAccess)(n));
        const fields = {
            store_scope: storeScope,
            store_ids: storeIds.join(','),
            name,
            member_category_ids: this.ids(body?.memberCategoryIds).join(','),
            scope_type: scopeType,
            scope_ids: scopeIds.join(','),
            earn_mode: earnMode,
            earn_rate: Math.round(earnRate * 10000) / 10000,
            earn_multiple: Math.round(multiple * 100) / 100,
            day_type: dayType,
            weekdays,
            start_date: startDate,
            end_date: endDate,
            min_amount: Math.max(0, Math.round((Number(body?.minAmount) || 0) * 100) / 100),
            no_points: body?.noPoints ? 1 : 0,
            priority: Math.max(0, Math.min(9999, Number(body?.priority) || 100)),
            status: Number(body?.status) === 0 ? 0 : 1,
            remark: String(body?.remark ?? '').trim().slice(0, 200),
            updated_at: new Date(),
        };
        if (id) {
            const cur = await this.db.one('SELECT id FROM points_rule WHERE id=? AND is_deleted=0', [id]);
            if (!cur)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '积分规则不存在');
            await this.db.update('points_rule', id, fields);
            return { id };
        }
        const newId = await this.db.insert('points_rule', { ...fields, created_at: new Date() });
        return { id: newId };
    }
    async setRuleStatus(id, status) {
        await this.db.execute('UPDATE points_rule SET status=?, updated_at=NOW() WHERE id=? AND is_deleted=0', [status, id]);
        return { id, status };
    }
    async removeRule(id) {
        await this.db.execute('UPDATE points_rule SET is_deleted=1, updated_at=NOW() WHERE id=?', [id]);
        return { id };
    }
    async listDeduct() {
        const rows = await this.db.query('SELECT * FROM points_deduct_rule WHERE is_deleted=0 ORDER BY priority DESC, id DESC');
        const catIds = new Set();
        rows.forEach((r) => this.ids(r.member_category_ids).forEach((x) => catIds.add(x)));
        const catMap = await this.categoryMap([...catIds]);
        return {
            records: rows.map((r) => this.deductVo(r, catMap)),
            globalPointsPerYuan: await this.globalPointsPerYuan(),
        };
    }
    async saveDeduct(id, body) {
        const name = String(body?.name ?? '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '规则名称不能为空');
        if (name.length > 30)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '规则名称最多 30 个字');
        const perYuan = Number(body?.pointsPerYuan);
        if (!Number.isFinite(perYuan) || perYuan <= 0) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '「多少积分抵 1 元」要填大于 0 的整数');
        }
        if (perYuan > 1000000)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '兑换比例过大，请检查');
        const minPoints = Math.max(0, Math.floor(Number(body?.minPoints) || 0));
        let maxRatio = Number(body?.maxRatio);
        if (!Number.isFinite(maxRatio) || maxRatio <= 0 || maxRatio > 100)
            maxRatio = 100;
        const maxAmount = Math.max(0, Math.round((Number(body?.maxAmount) || 0) * 100) / 100);
        const storeScope = Number(body?.storeScope) === 2 ? 2 : 1;
        const storeIds = storeScope === 2 ? this.ids(body?.storeIds) : [];
        if (storeScope === 2 && !storeIds.length) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '指定门店时至少选一个门店');
        }
        storeIds.forEach((n) => (0, context_1.assertStoreAccess)(n));
        const fields = {
            store_scope: storeScope,
            store_ids: storeIds.join(','),
            name,
            member_category_ids: this.ids(body?.memberCategoryIds).join(','),
            points_per_yuan: Math.round(perYuan),
            min_points: minPoints,
            max_ratio: Math.round(maxRatio * 100) / 100,
            max_amount: maxAmount,
            priority: Math.max(0, Math.min(9999, Number(body?.priority) || 100)),
            status: Number(body?.status) === 0 ? 0 : 1,
            remark: String(body?.remark ?? '').trim().slice(0, 200),
            updated_at: new Date(),
        };
        if (id) {
            const cur = await this.db.one('SELECT id FROM points_deduct_rule WHERE id=? AND is_deleted=0', [id]);
            if (!cur)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '抵现规则不存在');
            await this.db.update('points_deduct_rule', id, fields);
            return { id };
        }
        const newId = await this.db.insert('points_deduct_rule', { ...fields, created_at: new Date() });
        return { id: newId };
    }
    async setDeductStatus(id, status) {
        await this.db.execute('UPDATE points_deduct_rule SET status=?, updated_at=NOW() WHERE id=? AND is_deleted=0', [status, id]);
        return { id, status };
    }
    async removeDeduct(id) {
        await this.db.execute('UPDATE points_deduct_rule SET is_deleted=1, updated_at=NOW() WHERE id=?', [id]);
        return { id };
    }
    async scopeNames(scopeType, ids) {
        const list = this.ids(ids);
        if (!list.length)
            return { records: [] };
        const table = SCOPE_TABLE[Number(scopeType)];
        if (!table)
            return { records: [] };
        const rows = await this.db.query(`SELECT id, name FROM ${table} WHERE id IN (${list.map(() => '?').join(',')})`, list);
        return { records: rows.map((r) => ({ id: Number(r.id), name: r.name })) };
    }
    async posContext(memberId, dbLike) {
        const db = (dbLike ?? this.db);
        const member = await db.one('SELECT id,name,card_no,points,member_category_id FROM member WHERE id=? AND is_deleted=0', [memberId]);
        if (!member)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
        const storeId = (0, context_1.currentStoreId)();
        const catId = Number(member.member_category_id) || 0;
        const deduct = await this.resolveDeduct(storeId, catId, db);
        const ruleDay = await this.todayMemberDay(storeId, catId, db);
        const catDay = await this.categoryMemberDay(catId, db);
        const multiple = Math.max(1, Number(ruleDay.multiple) || 1, Number(catDay.pointsMultiple) || 1);
        return {
            memberId: Number(member.id),
            memberName: member.name,
            points: Number(member.points) || 0,
            deduct,
            memberDay: {
                isMemberDay: !!ruleDay.isMemberDay || !!catDay.active,
                multiple,
                ruleName: catDay.active ? catDay.label : ruleDay.ruleName,
                category: catDay,
            },
        };
    }
    async categoryMemberDay(memberCategoryId, dbLike) {
        if (!memberCategoryId)
            return { enabled: false, active: false, label: '', discountRate: 0, priceLevel: 0, pointsMultiple: 1 };
        const db = (dbLike ?? this.db);
        const row = await db.one(`SELECT member_day_enabled, member_day_weekdays, member_day_monthdays,
              member_day_discount, member_day_price_level, member_day_points_multiple
         FROM member_category WHERE id=? AND is_deleted=0`, [memberCategoryId]);
        return (0, member_pricing_1.memberDayOf)(row);
    }
    async resolveDeduct(storeId, memberCategoryId, dbLike) {
        const db = (dbLike ?? this.db);
        const rows = await db.query('SELECT * FROM points_deduct_rule WHERE is_deleted=0 AND status=1 ORDER BY priority DESC, id DESC');
        const hit = rows.find((r) => this.storeOk(r, storeId) && this.categoryOk(r, memberCategoryId));
        if (hit) {
            return {
                ruleId: Number(hit.id),
                name: hit.name,
                pointsPerYuan: Math.max(1, Number(hit.points_per_yuan) || 100),
                minPoints: Number(hit.min_points) || 0,
                maxRatio: Number(hit.max_ratio) || 100,
                maxAmount: Number(hit.max_amount) || 0,
                isDefault: false,
            };
        }
        const perYuan = await this.globalPointsPerYuan(db);
        return {
            ruleId: 0, name: '系统默认', pointsPerYuan: perYuan,
            minPoints: 0, maxRatio: 100, maxAmount: 0, isDefault: true,
        };
    }
    async todayMemberDay(storeId, memberCategoryId, dbLike) {
        const db = (dbLike ?? this.db);
        const rows = await db.query('SELECT name,earn_multiple,day_type FROM points_rule WHERE is_deleted=0 AND status=1 AND day_type<>0 ORDER BY priority DESC, id DESC');
        const hit = rows.find((r) => this.storeOk(r, storeId) && this.categoryOk(r, memberCategoryId) && this.dayOk(r)
            && Number(r.earn_multiple) > 1 && Number(r.no_points) !== 1);
        if (!hit)
            return { isMemberDay: false, multiple: 1, ruleName: '' };
        return { isMemberDay: true, multiple: Number(hit.earn_multiple), ruleName: hit.name };
    }
    async earnForOrder(dbLike, order) {
        const db = (dbLike ?? this.db);
        const items = await db.query(`SELECT i.product_id, i.qty, i.subtotal, i.product_name,
              p.category_id, p.brand_id, p.supplier_id, p.allow_points
         FROM sales_order_item i LEFT JOIN product p ON p.id=i.product_id
        WHERE i.order_id=?`, [order.id]);
        if (!items.length)
            return { points: 0, details: [] };
        const goodsTotal = items.reduce((s, i) => s.plus(new decimal_js_1.default(i.subtotal ?? 0)), new decimal_js_1.default(0));
        let factor = new decimal_js_1.default(1);
        if (goodsTotal.gt(0) && order.payable_amount !== undefined && order.payable_amount !== null) {
            const payable = new decimal_js_1.default(order.payable_amount);
            if (payable.lt(goodsTotal))
                factor = payable.div(goodsTotal);
        }
        const effectiveTotal = goodsTotal.mul(factor);
        let categoryId = 0;
        if (order.member_id) {
            const m = await db.one('SELECT member_category_id FROM member WHERE id=?', [order.member_id]);
            categoryId = Number(m?.member_category_id) || 0;
        }
        const storeId = Number(order.store_id) || (0, context_1.currentStoreId)();
        const rules = await this.activeRules(db, storeId, categoryId, effectiveTotal);
        const baseRate = new decimal_js_1.default(await this.configNumber('points_earn_rate', '1', db));
        const catDay = await this.categoryMemberDay(categoryId, db);
        const dayMultiple = catDay.active ? Math.max(1, Number(catDay.pointsMultiple) || 1) : 1;
        let total = new decimal_js_1.default(0);
        const details = [];
        for (const it of items) {
            const subtotal = new decimal_js_1.default(it.subtotal ?? 0).mul(factor);
            if (Number(it.allow_points) === 0) {
                details.push({ productId: Number(it.product_id), name: it.product_name, points: 0, rule: '商品不参与积分' });
                continue;
            }
            const hit = rules.find((r) => this.scopeHit(r, it));
            if (hit && Number(hit.no_points) === 1) {
                details.push({ productId: Number(it.product_id), name: it.product_name, points: 0, rule: `${hit.name}（不积分）` });
                continue;
            }
            let points;
            if (hit) {
                const rate = new decimal_js_1.default(hit.earn_rate ?? 0);
                points = Number(hit.earn_mode) === 2
                    ? new decimal_js_1.default(it.qty ?? 0).mul(rate).mul(factor)
                    : subtotal.mul(rate);
            }
            else {
                points = subtotal.mul(baseRate);
            }
            const multiple = Math.max(1, hit ? Number(hit.earn_multiple ?? 1) : 1, dayMultiple);
            points = points.mul(new decimal_js_1.default(multiple));
            total = total.plus(points);
            details.push({
                productId: Number(it.product_id), name: it.product_name,
                points: points.toDecimalPlaces(2).toNumber(),
                rule: [hit ? hit.name : '系统默认', multiple > 1 ? `×${multiple}` : ''].filter(Boolean).join(' '),
            });
        }
        return { points: total.floor().toNumber(), details, memberDay: catDay };
    }
    async activeRules(db, storeId, memberCategoryId, goodsTotal) {
        const rows = await db.query('SELECT * FROM points_rule WHERE is_deleted=0 AND status=1 ORDER BY priority DESC, id DESC');
        return rows.filter((r) => this.storeOk(r, storeId)
            && this.categoryOk(r, memberCategoryId)
            && this.dayOk(r)
            && goodsTotal.gte(new decimal_js_1.default(r.min_amount ?? 0)));
    }
    storeOk(r, storeId) {
        if (Number(r.store_scope) !== 2)
            return true;
        return this.ids(r.store_ids).includes(Number(storeId));
    }
    categoryOk(r, memberCategoryId) {
        const ids = this.ids(r.member_category_ids);
        if (!ids.length)
            return true;
        return ids.includes(Number(memberCategoryId));
    }
    dayOk(r, now = new Date()) {
        const type = Number(r.day_type);
        if (type === 0)
            return true;
        if (type === 1) {
            const wd = ((now.getDay() + 6) % 7) + 1;
            return this.ids(r.weekdays).includes(wd);
        }
        if (type === 2) {
            const today = this.dateStr(now);
            const start = this.dateStr(r.start_date);
            const end = this.dateStr(r.end_date);
            if (!start || !end || !today)
                return false;
            return today >= start && today <= end;
        }
        return false;
    }
    scopeHit(r, item) {
        const type = Number(r.scope_type);
        if (type === 1)
            return true;
        const ids = this.ids(r.scope_ids);
        if (!ids.length)
            return false;
        if (type === 2)
            return ids.includes(Number(item.category_id));
        if (type === 3)
            return ids.includes(Number(item.brand_id));
        if (type === 4)
            return ids.includes(Number(item.product_id));
        if (type === 5)
            return ids.includes(Number(item.supplier_id));
        return false;
    }
    async globalPointsPerYuan(dbLike) {
        const rate = await this.configNumber('points_deduct_rate', '0.01', dbLike);
        const r = Number(rate) || 0.01;
        return Math.max(1, Math.round(1 / r));
    }
    async configNumber(key, fallback, dbLike) {
        const db = (dbLike ?? this.db);
        const row = await db.one('SELECT config_value FROM sys_config WHERE config_key=?', [key]);
        const v = Number(row?.config_value);
        return Number.isFinite(v) ? v : Number(fallback);
    }
    ids(input) {
        const arr = Array.isArray(input) ? input : String(input ?? '').split(',');
        return [...new Set(arr.map((x) => Number(x)).filter((n) => n > 0))];
    }
    dateStr(v) {
        if (!v)
            return null;
        if (v instanceof Date) {
            const p = (n) => String(n).padStart(2, '0');
            return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
        }
        const s = String(v).trim();
        const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
        return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
    }
    async categoryMap(ids) {
        const map = new Map();
        if (!ids.length)
            return map;
        const rows = await this.db.query(`SELECT id,name FROM member_category WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
        rows.forEach((r) => map.set(Number(r.id), r.name));
        return map;
    }
    async attachNames(rows) {
        const need = {};
        const catIds = new Set();
        rows.forEach((r) => {
            const t = Number(r.scope_type);
            if (t >= 2 && t <= 5) {
                need[t] = need[t] || new Set();
                this.ids(r.scope_ids).forEach((id) => need[t].add(id));
            }
            this.ids(r.member_category_ids).forEach((id) => catIds.add(id));
        });
        const maps = {};
        for (const key of Object.keys(need)) {
            const t = Number(key);
            const idList = [...need[t]];
            const table = SCOPE_TABLE[t];
            const map = new Map();
            if (table && idList.length) {
                const rs = await this.db.query(`SELECT id,name FROM ${table} WHERE id IN (${idList.map(() => '?').join(',')})`, idList);
                rs.forEach((x) => map.set(Number(x.id), x.name));
            }
            maps[t] = map;
        }
        const catMap = await this.categoryMap([...catIds]);
        return rows.map((r) => {
            const t = Number(r.scope_type);
            const names = t >= 2 && t <= 5
                ? this.ids(r.scope_ids).map((id) => maps[t]?.get(id) ?? `#${id}`)
                : [];
            return {
                ...r,
                scopeNames: names,
                memberCategoryNames: this.ids(r.member_category_ids).map((id) => catMap.get(id) ?? `#${id}`),
            };
        });
    }
    ruleVo(r) {
        return {
            id: Number(r.id),
            name: r.name,
            scopeType: Number(r.scope_type) || 1,
            scopeIds: this.ids(r.scope_ids),
            scopeNames: r.scopeNames ?? [],
            memberCategoryIds: this.ids(r.member_category_ids),
            memberCategoryNames: r.memberCategoryNames ?? [],
            earnMode: Number(r.earn_mode) || 1,
            earnRate: Number(r.earn_rate) || 0,
            earnMultiple: Number(r.earn_multiple) || 1,
            dayType: Number(r.day_type) || 0,
            weekdays: this.ids(r.weekdays),
            startDate: this.dateStr(r.start_date),
            endDate: this.dateStr(r.end_date),
            minAmount: Number(r.min_amount) || 0,
            noPoints: Number(r.no_points) === 1,
            priority: Number(r.priority) || 0,
            status: Number(r.status),
            storeScope: Number(r.store_scope) || 1,
            storeIds: this.ids(r.store_ids),
            remark: r.remark ?? '',
            createdAt: r.created_at ?? null,
        };
    }
    deductVo(r, catMap) {
        return {
            id: Number(r.id),
            name: r.name,
            pointsPerYuan: Number(r.points_per_yuan) || 100,
            minPoints: Number(r.min_points) || 0,
            maxRatio: Number(r.max_ratio) || 100,
            maxAmount: Number(r.max_amount) || 0,
            priority: Number(r.priority) || 0,
            status: Number(r.status),
            storeScope: Number(r.store_scope) || 1,
            storeIds: this.ids(r.store_ids),
            memberCategoryIds: this.ids(r.member_category_ids),
            memberCategoryNames: this.ids(r.member_category_ids).map((id) => catMap.get(id) ?? `#${id}`),
            remark: r.remark ?? '',
        };
    }
};
exports.PointsService = PointsService;
exports.PointsService = PointsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], PointsService);
//# sourceMappingURL=points.service.js.map