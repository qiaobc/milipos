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
exports.PromotionService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const member_pricing_1 = require("../../common/member-pricing");
const store_price_1 = require("../../common/store-price");
const promotion_defs_1 = require("./promotion.defs");
const promotion_pricing_service_1 = require("./promotion-pricing.service");
const datetime_1 = require("../../common/datetime");
const HEAD_FIELDS = [
    'mode', 'scheme', 'scope', 'store_id', 'cust_group', 'remark',
    'start_date', 'end_date', 'day_type', 'weekdays', 'monthdays',
    'time_start', 'time_end', 'member_stack', 'member_day_limit', 'member_month_limit',
    'join_subsidy', 'join_coupon',
    'threshold_amount', 'threshold_qty', 'discount_rate', 'reduce_amount',
    'gift_desc', 'gift_qty', 'coupon_desc', 'exchange_price', 'exchange_desc', 'multiple',
];
let PromotionService = class PromotionService {
    db;
    pricing;
    constructor(db, pricing) {
        this.db = db;
        this.pricing = pricing;
    }
    async quote(body) {
        const storeId = (0, context_1.currentStoreId)();
        if (!(storeId > 0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '当前是总部账号，请先选择门店再试算');
        const memberId = Number(body?.memberId || 0) || undefined;
        const raw = Array.isArray(body?.items) ? body.items : [];
        if (!raw.length)
            throw new result_1.BizException(result_1.Code.CART_EMPTY, '购物车为空');
        const ids = [...new Set(raw.map((i) => Number(i.productId || 0)).filter((n) => n > 0))];
        if (!ids.length)
            throw new result_1.BizException(result_1.Code.CART_EMPTY, '购物车为空');
        const marks = ids.map(() => '?').join(',');
        const products = await this.db.query(`SELECT id, name, sale_price, member_price, member_price1, member_price2, member_price3,
              category_id, brand_id, supplier_id, cost_price
         FROM product WHERE id IN (${marks}) AND is_deleted=0`, ids);
        await (0, store_price_1.applyStorePrices)(this.db, storeId, products);
        const policy = await (0, member_pricing_1.loadMemberPricePolicy)(this.db, memberId);
        const usable = policy && (0, member_pricing_1.policyAppliesToStore)(policy, storeId) ? policy : null;
        const byId = new Map(products.map((p) => [Number(p.id), p]));
        const lines = raw
            .map((i) => {
            const p = byId.get(Number(i.productId || 0));
            if (!p)
                return null;
            const memRaw = (0, member_pricing_1.memberPriceCap)(p.member_price, p.sale_price);
            let memberPrice = memRaw != null ? Number(memRaw) : null;
            if (usable) {
                if (usable.mode === 1) {
                    const lv = (0, member_pricing_1.memberPriceOf)(p, usable.priceLevel);
                    memberPrice = lv ? lv.toNumber() : null;
                }
                else {
                    memberPrice = null;
                }
            }
            return {
                productId: Number(p.id),
                qty: Number(i.qty || 0),
                salePrice: p.sale_price,
                memberPrice,
                categoryId: p.category_id,
                brandId: p.brand_id,
                supplierId: p.supplier_id,
                cost: p.cost_price,
            };
        })
            .filter(Boolean);
        const result = await this.pricing.quote(storeId, !!memberId, lines);
        const names = new Map(products.map((p) => [Number(p.id), p.name]));
        return {
            ...result,
            memberDiscount: usable && usable.mode === 2
                ? { categoryName: usable.categoryName, rate: usable.discountRate }
                : null,
            lines: result.lines.map((l) => ({ ...l, name: names.get(l.productId) || '' })),
        };
    }
    modes() {
        return {
            modes: promotion_defs_1.PROMOTION_MODES,
            scopes: [
                { value: 'all', name: '全场' },
                { value: 'category', name: '按类别' },
                { value: 'brand', name: '按品牌' },
                { value: 'item', name: '按单品' },
            ],
            modes_filter: promotion_defs_1.PROMOTION_MODES.map((m) => ({ value: m.code, name: m.name })),
        };
    }
    assertPromoStore(storeId) {
        if (Number(storeId || 0) === 0)
            return;
        (0, context_1.assertStoreAccess)(storeId);
    }
    async list(q) {
        const storeId = (0, context_1.currentStoreId)();
        const page = Math.max(1, Number(q.page || 1));
        const size = Math.min(200, Math.max(1, Number(q.size || 20)));
        const where = ['p.is_deleted=0'];
        const params = [];
        const user = (0, context_1.currentUser)();
        if (!user.isHeadquarters) {
            where.push('(p.store_id=? OR p.store_id=0)');
            params.push(storeId);
        }
        else if (Number(storeId) > 0) {
            where.push('(p.store_id=? OR p.store_id=0)');
            params.push(Number(storeId));
        }
        else if (Number(q.storeId || 0) > 0) {
            where.push('p.store_id=?');
            params.push(Number(q.storeId));
        }
        if (q.code) {
            where.push('p.code LIKE ?');
            params.push(`%${String(q.code).trim()}%`);
        }
        if (q.mode) {
            where.push('p.mode=?');
            params.push(q.mode);
        }
        if (q.creator) {
            where.push('p.creator LIKE ?');
            params.push(`%${q.creator}%`);
        }
        if (q.auditStatus === '0' || q.auditStatus === '1') {
            where.push('p.status=?');
            params.push(Number(q.auditStatus));
        }
        if (q.effective === 'unaudit')
            where.push('p.status=0');
        else if (q.effective === 'active')
            where.push('p.status=1 AND p.start_date<=CURDATE() AND p.end_date>=CURDATE()');
        else if (q.effective === 'pending')
            where.push('p.status=1 AND p.start_date>CURDATE()');
        else if (q.effective === 'expired')
            where.push('p.status=1 AND p.end_date<CURDATE()');
        if (q.dateFrom) {
            where.push('p.created_at >= ?');
            params.push(q.dateFrom);
        }
        if (q.dateTo) {
            where.push('p.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
            params.push(q.dateTo);
        }
        if (q.startFrom) {
            where.push('p.start_date >= ?');
            params.push(q.startFrom);
        }
        if (q.startTo) {
            where.push('p.start_date<=?');
            params.push(q.startTo);
        }
        const w = where.join(' AND ');
        const totalRow = await this.db.one(`SELECT COUNT(*) c FROM promotion p WHERE ${w}`, params);
        const rows = await this.db.query(`SELECT p.*,
              DATE_FORMAT(p.start_date,'%Y-%m-%d') start_date,
              DATE_FORMAT(p.end_date,'%Y-%m-%d') end_date,
              IFNULL(s.name, IF(p.store_id=0,'全部门店','')) store_name,
              (SELECT COUNT(*) FROM promotion_item i WHERE i.promotion_id=p.id) item_count
         FROM promotion p LEFT JOIN store s ON s.id=p.store_id
        WHERE ${w} ORDER BY p.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return { records: rows.map((r) => this.vo(r)), total: Number(totalRow?.c || 0), page, size };
    }
    async conflicts(ids, excludeId) {
        const list = String(ids || '').split(',').map((s) => Number(s.trim())).filter((n) => n > 0);
        if (!list.length)
            return { ids: [] };
        const marks = list.map(() => '?').join(',');
        const rows = await this.db.query(`SELECT DISTINCT i.product_id FROM promotion_item i
         JOIN promotion p ON p.id=i.promotion_id
        WHERE i.product_id IN (${marks}) AND p.status IN (1,2,3) AND p.is_deleted=0
          AND p.end_date>=CURDATE() AND (?=0 OR p.id<>?)`, [...list, Number(excludeId || 0), Number(excludeId || 0)]);
        return { ids: rows.map((r) => Number(r.product_id)) };
    }
    async detail(id) {
        const row = await this.db.one(`SELECT p.*, DATE_FORMAT(p.start_date,'%Y-%m-%d') start_date, DATE_FORMAT(p.end_date,'%Y-%m-%d') end_date
         FROM promotion p WHERE p.id=? AND p.is_deleted=0`, [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '促销单不存在');
        this.assertPromoStore(row.store_id);
        const items = await this.db.query('SELECT * FROM promotion_item WHERE promotion_id=? ORDER BY sort,id', [id]);
        return { ...this.vo(row), items: items.map((i) => this.itemVo(i)) };
    }
    async create(body) {
        (0, context_1.requirePerm)('promotion:add', '新增促销单');
        const head = await this.buildHead(body, null);
        this.assertPromoStore(head.store_id);
        const items = Array.isArray(body?.items) ? body.items : [];
        this.validate(head, items);
        const code = await this.nextCode();
        const user = (0, context_1.currentUser)();
        const id = await this.db.insert('promotion', {
            ...head,
            code,
            status: 0,
            creator_id: user.userId,
            creator: user.realName || user.username,
        });
        await this.saveItems(id, items);
        return this.detail(id);
    }
    async update(id, body) {
        (0, context_1.requirePerm)('promotion:edit', '修改促销单');
        const cur = await this.db.one('SELECT * FROM promotion WHERE id=? AND is_deleted=0', [id]);
        if (!cur)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '促销单不存在');
        this.assertPromoStore(cur.store_id);
        if (Number(cur.status) === 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '促销单已审核，先反审核再修改');
        const head = await this.buildHead(body, cur);
        this.assertPromoStore(head.store_id);
        const items = Array.isArray(body?.items) ? body.items : [];
        this.validate(head, items);
        await this.db.update('promotion', id, head);
        await this.db.execute('DELETE FROM promotion_item WHERE promotion_id=?', [id]);
        await this.saveItems(id, items);
        return this.detail(id);
    }
    async audit(id, action) {
        (0, context_1.requirePerm)('promotion:audit', '审核促销单');
        const cur = await this.db.one('SELECT * FROM promotion WHERE id=? AND is_deleted=0', [id]);
        if (!cur)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '促销单不存在');
        this.assertPromoStore(cur.store_id);
        const user = (0, context_1.currentUser)();
        if (action === 'audit') {
            if (Number(cur.status) === 1)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该促销单已审核');
            const cnt = await this.db.one('SELECT COUNT(*) c FROM promotion_item WHERE promotion_id=?', [id]);
            if (!Number(cnt?.c || 0) && ['item_special', 'qty_special', 'combo_special', 'multiple_special', 'item_discount', 'qty_discount', 'brand_gift', 'cheapest_gift', 'brand_exchange', 'merge_promotion'].includes(cur.scheme)) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这种促销方式必须选商品明细，请先选商品');
            }
            await this.db.execute('UPDATE promotion SET status=1, audit_by=?, audit_name=?, audit_at=NOW() WHERE id=?', [user.userId, user.realName || user.username, id]);
        }
        else {
            if (Number(cur.status) !== 1)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该促销单还未审核');
            await this.db.execute('UPDATE promotion SET status=0, audit_by=0, audit_name=\'\', audit_at=NULL WHERE id=?', [id]);
        }
        return this.detail(id);
    }
    async remove(id) {
        (0, context_1.requirePerm)('promotion:del', '删除促销单');
        const cur = await this.db.one('SELECT * FROM promotion WHERE id=? AND is_deleted=0', [id]);
        if (!cur)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '促销单不存在');
        this.assertPromoStore(cur.store_id);
        if (Number(cur.status) === 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '已审核的促销单不能删除，先反审核');
        await this.db.execute('UPDATE promotion SET is_deleted=1 WHERE id=?', [id]);
        return { id };
    }
    async buildHead(body, cur) {
        const schemeCode = String(body?.scheme ?? cur?.scheme ?? '');
        const hit = (0, promotion_defs_1.findScheme)(schemeCode);
        if (!hit)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '促销方式不正确');
        const raw = {
            scheme: schemeCode,
            mode: hit.mode.code,
            scope: String(body?.scope ?? cur?.scope ?? (hit.scheme.scopes[0] || '')),
            store_id: Number(body?.storeId ?? body?.store_id ?? cur?.store_id ?? 0) || 0,
            cust_group: String(body?.custGroup ?? body?.cust_group ?? cur?.cust_group ?? ''),
            remark: String(body?.remark ?? cur?.remark ?? ''),
            start_date: String(body?.startDate ?? body?.start_date ?? cur?.start_date ?? '') || null,
            end_date: String(body?.endDate ?? body?.end_date ?? cur?.end_date ?? '') || null,
            day_type: String(body?.dayType ?? body?.day_type ?? cur?.day_type ?? 'weekly'),
            weekdays: Array.isArray(body?.weekdays) ? body.weekdays.join(',') : String(body?.weekdays ?? cur?.weekdays ?? '1,2,3,4,5,6,7'),
            monthdays: Array.isArray(body?.monthdays) ? body.monthdays.join(',') : String(body?.monthdays ?? cur?.monthdays ?? ''),
            time_start: String(body?.timeStart ?? body?.time_start ?? cur?.time_start ?? '00:00'),
            time_end: String(body?.timeEnd ?? body?.time_end ?? cur?.time_end ?? '23:59'),
            member_stack: toBool(body?.memberStack ?? body?.member_stack ?? cur?.member_stack) ? 1 : 0,
            member_day_limit: Number(body?.memberDayLimit ?? body?.member_day_limit ?? cur?.member_day_limit ?? 0) || 0,
            member_month_limit: Number(body?.memberMonthLimit ?? body?.member_month_limit ?? cur?.member_month_limit ?? 0) || 0,
            join_subsidy: toBool(body?.joinSubsidy ?? body?.join_subsidy ?? cur?.join_subsidy) ? 1 : 0,
            join_coupon: toBool(body?.joinCoupon ?? body?.join_coupon ?? cur?.join_coupon ?? 1) ? 1 : 0,
            threshold_amount: money(body?.thresholdAmount ?? body?.threshold_amount ?? cur?.threshold_amount),
            threshold_qty: money(body?.thresholdQty ?? body?.threshold_qty ?? cur?.threshold_qty),
            discount_rate: money(body?.discountRate ?? body?.discount_rate ?? cur?.discount_rate),
            reduce_amount: money(body?.reduceAmount ?? body?.reduce_amount ?? cur?.reduce_amount),
            gift_desc: String(body?.giftDesc ?? body?.gift_desc ?? cur?.gift_desc ?? ''),
            gift_qty: Number(body?.giftQty ?? body?.gift_qty ?? cur?.gift_qty ?? 0) || 0,
            coupon_desc: String(body?.couponDesc ?? body?.coupon_desc ?? cur?.coupon_desc ?? ''),
            exchange_price: money(body?.exchangePrice ?? body?.exchange_price ?? cur?.exchange_price),
            exchange_desc: String(body?.exchangeDesc ?? body?.exchange_desc ?? cur?.exchange_desc ?? ''),
            multiple: Number(body?.multiple ?? cur?.multiple ?? 1) || 1,
        };
        const head = {};
        for (const k of HEAD_FIELDS)
            head[k] = raw[k];
        return head;
    }
    validate(head, items) {
        if (!head.start_date || !head.end_date)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '起始日期与结束日期必填');
        if (head.end_date < head.start_date)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '结束日期不能早于起始日期');
        if (head.day_type === 'weekly' && !head.weekdays)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '按周促销至少要选一天促销日');
        if (head.day_type === 'monthly' && !head.monthdays)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '按月促销要填促销日期');
        if (head.scope && !['all', 'category', 'brand', 'item'].includes(head.scope)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '适用范围不合法');
        }
        const hit = (0, promotion_defs_1.findScheme)(head.scheme);
        if (hit.scheme.scopes.length && !head.scope)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择适用范围');
        if (hit.scheme.scopes.length && !hit.scheme.scopes.includes(head.scope)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${hit.scheme.name}」不支持该适用范围`);
        }
        if (head.discount_rate > 0 && (head.discount_rate >= 100 || head.discount_rate < 1)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '折扣率要填 1~99（如 70 表示 7 折）');
        }
        if (hit.scheme.needItems && !items.length) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${hit.scheme.name}」要先选促销商品，请到「促销明细」里挑商品`);
        }
        if (items.length) {
            for (const it of items) {
                const sale = Number(it.salePrice ?? it.sale_price ?? 0);
                const promo = Number(it.promoPrice ?? it.promo_price ?? 0);
                if (promo <= 0)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `商品「${it.name || ''}」的促销价必须大于 0`);
                if (promo > sale && sale > 0) {
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `商品「${it.name || ''}」的促销价不能高于零售价 ${sale}`);
                }
            }
        }
    }
    async saveItems(promotionId, items) {
        let sort = 0;
        for (const it of items) {
            sort += 1;
            const productId = Number(it.productId ?? it.product_id ?? 0) || 0;
            let p = null;
            if (productId) {
                p = await this.db.one('SELECT p.id,p.sku,p.barcode,p.name,p.spec,p.sale_price,p.cost_price,u.name unit FROM product p LEFT JOIN product_unit u ON u.id=p.unit_id WHERE p.id=?', [productId]);
            }
            await this.db.insert('promotion_item', {
                promotion_id: promotionId,
                product_id: productId,
                product_code: p?.sku ?? String(it.productCode ?? it.product_code ?? ''),
                barcode: p?.barcode ?? String(it.barcode ?? ''),
                name: p?.name ?? String(it.name ?? ''),
                unit: p?.unit ?? String(it.unit ?? ''),
                spec: p?.spec ?? String(it.spec ?? ''),
                ref_in_price: p ? money(p.cost_price) : money(it.refInPrice ?? it.ref_in_price),
                ref_gross: p ? money(Number(p.sale_price || 0) - Number(p.cost_price || 0)) : money(it.refGross ?? it.ref_gross),
                sale_price: p ? money(p.sale_price) : money(it.salePrice ?? it.sale_price),
                promo_price: money(it.promoPrice ?? it.promo_price),
                exchange_points: Number(it.exchangePoints ?? it.exchange_points ?? 0) || 0,
                limit_qty: money(it.limitQty ?? it.limit_qty),
                fee_rate: money(it.feeRate ?? it.fee_rate),
                sort,
            });
        }
    }
    async nextCode() {
        const d = new Date();
        const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
        const prefix = `PX0001${ymd}`;
        const row = await this.db.one('SELECT code FROM promotion WHERE code LIKE ? ORDER BY code DESC LIMIT 1', [`${prefix}%`]);
        const last = row?.code ? Number(String(row.code).slice(prefix.length)) || 0 : 0;
        return `${prefix}${String(last + 1).padStart(4, '0')}`;
    }
    vo(r) {
        const today = new Date();
        const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        const start = (0, datetime_1.ymdParsed)(r.start_date);
        const end = (0, datetime_1.ymdParsed)(r.end_date);
        let effective = '未生效';
        if (Number(r.status) !== 1)
            effective = '未审核';
        else if (start && ymd < start)
            effective = '未开始';
        else if (end && ymd > end)
            effective = '已结束';
        else
            effective = '生效中';
        return {
            id: Number(r.id),
            code: r.code,
            mode: r.mode,
            modeName: promotion_defs_1.MODE_NAME[r.mode] || r.mode,
            scheme: r.scheme,
            schemeName: (0, promotion_defs_1.findScheme)(r.scheme)?.scheme.name || r.scheme,
            scope: r.scope || '',
            storeId: Number(r.store_id || 0),
            storeName: r.store_name || (Number(r.store_id || 0) === 0 ? '全部门店' : ''),
            custGroup: r.cust_group || '',
            remark: r.remark || '',
            startDate: start,
            endDate: end,
            dayType: r.day_type,
            weekdays: r.weekdays,
            monthdays: r.monthdays,
            timeStart: r.time_start,
            timeEnd: r.time_end,
            memberStack: Number(r.member_stack) === 1,
            memberDayLimit: Number(r.member_day_limit || 0),
            memberMonthLimit: Number(r.member_month_limit || 0),
            joinSubsidy: Number(r.join_subsidy) === 1,
            joinCoupon: Number(r.join_coupon) === 1,
            thresholdAmount: Number(r.threshold_amount || 0),
            thresholdQty: Number(r.threshold_qty || 0),
            discountRate: Number(r.discount_rate || 0),
            reduceAmount: Number(r.reduce_amount || 0),
            giftDesc: r.gift_desc || '',
            giftQty: Number(r.gift_qty || 0),
            couponDesc: r.coupon_desc || '',
            exchangePrice: Number(r.exchange_price || 0),
            exchangeDesc: r.exchange_desc || '',
            multiple: Number(r.multiple || 1),
            status: Number(r.status || 0),
            effective,
            auditName: r.audit_name || '',
            auditAt: r.audit_at,
            creator: r.creator || '',
            createdAt: r.created_at,
            itemCount: Number(r.item_count || 0),
        };
    }
    itemVo(i) {
        return {
            id: Number(i.id),
            productId: Number(i.product_id || 0),
            productCode: i.product_code || '',
            barcode: i.barcode || '',
            name: i.name || '',
            unit: i.unit || '',
            spec: i.spec || '',
            refInPrice: Number(i.ref_in_price || 0),
            refGross: Number(i.ref_gross || 0),
            salePrice: Number(i.sale_price || 0),
            promoPrice: Number(i.promo_price || 0),
            exchangePoints: Number(i.exchange_points || 0),
            limitQty: Number(i.limit_qty || 0),
            feeRate: Number(i.fee_rate || 0),
        };
    }
};
exports.PromotionService = PromotionService;
exports.PromotionService = PromotionService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService, promotion_pricing_service_1.PromotionPricingService])
], PromotionService);
function toBool(v) {
    return v === true || v === 1 || v === '1' || v === 'true';
}
function money(v) {
    const n = new decimal_js_1.default(Number(v ?? 0) || 0);
    return n.toFixed(2);
}
//# sourceMappingURL=promotion.service.js.map