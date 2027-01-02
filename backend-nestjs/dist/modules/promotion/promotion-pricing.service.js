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
exports.PromoContext = exports.PromotionPricingService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const HUNDRED = new decimal_js_1.default(100);
const PRICE_SCHEMES = new Set(['item_special', 'qty_special', 'multiple_special']);
const RATE_SCHEMES = new Set(['item_discount', 'qty_discount', 'supplier_discount']);
const ORDER_SCHEMES = new Set([
    'order_amount_discount', 'order_amount_cutoff', 'order_qty_cutoff',
    'order_amount_gift', 'brand_gift', 'cheapest_gift',
    'order_amount_exchange', 'brand_exchange',
    'order_qty_coupon', 'order_amount_coupon', 'merge_promotion',
]);
const MODE_NAMES = {
    special: '特价', discount: '折扣', cutoff: '减现', gift: '赠送',
    exchange: '换购', coupon: '赠券', merge: '融合',
};
const SCHEME_NAMES = {
    item_special: '指定商品特价', qty_special: '满一定件数后特价',
    combo_special: '组合特价', multiple_special: '逢倍数特价',
    item_discount: '指定折扣', qty_discount: '满一定件数后折扣',
    order_amount_discount: '单笔满金额折扣', supplier_discount: '按主供应商折扣',
    order_amount_cutoff: '单笔满金额减现', order_qty_cutoff: '单笔满件数减现',
    order_amount_gift: '单笔满金额赠送', brand_gift: '买指定品牌赠送',
    cheapest_gift: '最低价赠送(买N送M)',
    order_amount_exchange: '单笔满金额换购', brand_exchange: '买指定品牌换购',
    order_qty_coupon: '单笔满件数赠券', order_amount_coupon: '单笔满金额赠券',
    merge_promotion: '抓堆促销',
};
let PromotionPricingService = class PromotionPricingService {
    db;
    constructor(db) {
        this.db = db;
    }
    async load(storeId, now = new Date()) {
        const today = this.dateStr(now);
        const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const dow = now.getDay() === 0 ? 7 : now.getDay();
        const dom = now.getDate();
        const rows = await this.db.query(`SELECT id, code, mode, scheme, scope, store_id, member_stack,
              start_date, end_date, day_type, weekdays, monthdays, time_start, time_end,
              threshold_amount, threshold_qty, discount_rate, reduce_amount,
              gift_desc, gift_qty, coupon_desc, exchange_price, exchange_desc, multiple
         FROM promotion
        WHERE status=1 AND is_deleted=0 AND store_id IN (?,0)
          AND (start_date IS NULL OR start_date<=?) AND (end_date IS NULL OR end_date>=?)`, [storeId, today, today]);
        const promos = rows.filter((r) => {
            const ds = String(r.day_type || 'weekly');
            if (ds === 'weekly') {
                const list = String(r.weekdays || '').split(',').map((s) => s.trim()).filter(Boolean);
                if (list.length && !list.includes(String(dow)))
                    return false;
            }
            else {
                const list = String(r.monthdays || '').split(',').map((s) => s.trim()).filter(Boolean);
                if (list.length && !list.includes(String(dom)))
                    return false;
            }
            const ts = String(r.time_start || '00:00');
            const te = String(r.time_end || '23:59');
            if (hm < ts || hm > te)
                return false;
            return true;
        });
        if (!promos.length)
            return new PromoContext([], new Map());
        const ids = promos.map((p) => p.id);
        const marks = ids.map(() => '?').join(',');
        const items = await this.db.query(`SELECT promotion_id, product_id, promo_price, exchange_points, limit_qty, fee_rate, sale_price
         FROM promotion_item WHERE promotion_id IN (${marks})`, ids);
        const byPromo = new Map();
        for (const it of items) {
            if (!byPromo.has(it.promotion_id))
                byPromo.set(it.promotion_id, new Map());
            byPromo.get(it.promotion_id).set(Number(it.product_id), it);
        }
        return new PromoContext(promos, byPromo);
    }
    async quote(storeId, isMember, lines, now = new Date()) {
        const ctx = await this.load(storeId, now);
        let original = new decimal_js_1.default(0);
        let qtySum = new decimal_js_1.default(0);
        const out = [];
        for (const ln of lines) {
            const qty = new decimal_js_1.default(ln.qty ?? 0);
            const saleBase = new decimal_js_1.default(ln.salePrice ?? 0);
            const memberBase = ln.memberPrice != null && Number(ln.memberPrice) > 0
                ? new decimal_js_1.default(ln.memberPrice) : saleBase;
            const basePrice = isMember ? memberBase : saleBase;
            const hit = ctx.priceOf({ productId: Number(ln.productId), categoryId: ln.categoryId, brandId: ln.brandId, supplierId: ln.supplierId }, qty, isMember, memberBase, saleBase);
            const finalPrice = hit ? hit.price : basePrice;
            const amount = (hit ? hit.amount : basePrice.mul(qty)).toDecimalPlaces(2);
            original = original.add(amount);
            qtySum = qtySum.add(qty);
            out.push({
                productId: Number(ln.productId),
                qty: qty.toNumber(),
                salePrice: saleBase.toNumber(),
                memberPrice: ln.memberPrice != null ? Number(ln.memberPrice) : undefined,
                basePrice: basePrice.toNumber(),
                finalPrice: finalPrice.toNumber(),
                amount: amount.toNumber(),
                saved: basePrice.mul(qty).sub(amount).toDecimalPlaces(2).toNumber(),
                promotionId: hit?.promotionId,
                promotionCode: hit?.code,
                mode: hit?.mode,
                schemeName: hit?.schemeName,
                note: hit?.note,
            });
        }
        const ord = ctx.orderLevel(original, qtySum, isMember);
        return {
            isMember,
            lines: out,
            original: original.toNumber(),
            promotionDiscount: ord.discount.toNumber(),
            payable: original.sub(ord.discount).toDecimalPlaces(2).toNumber(),
            gifts: ord.gifts,
            notes: ord.notes,
            orderPromo: ord.code
                ? { code: ord.code, mode: ord.mode || '', schemeName: ord.schemeName || '' }
                : null,
        };
    }
    dateStr(d) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
};
exports.PromotionPricingService = PromotionPricingService;
exports.PromotionPricingService = PromotionPricingService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], PromotionPricingService);
class PromoContext {
    promos;
    itemsByPromo;
    constructor(promos, itemsByPromo) {
        this.promos = promos;
        this.itemsByPromo = itemsByPromo;
    }
    priceOf(p, qty, isMember, memberBase, saleBase) {
        let best = null;
        for (const promo of this.promos) {
            const scheme = String(promo.scheme || '');
            if (ORDER_SCHEMES.has(scheme))
                continue;
            if (scheme === 'combo_special')
                continue;
            if (!this.matchScope(promo, p))
                continue;
            const memberStack = Number(promo.member_stack) === 1;
            if (isMember && !memberStack)
                continue;
            const target = isMember && memberStack ? memberBase : saleBase;
            const item = this.itemsByPromo.get(promo.id)?.get(Number(p.productId));
            if (String(promo.scope) !== 'all' && !item)
                continue;
            const qtyTh = new decimal_js_1.default(promo.threshold_qty ?? 0);
            if ((scheme === 'qty_special' || scheme === 'qty_discount') && qty.lt(qtyTh))
                continue;
            const hit = this.calc(scheme, promo, item, qty, target);
            if (!hit)
                continue;
            if (!best || hit.price.lt(best.price)
                || (hit.price.eq(best.price) && hit.saving.gt(best.saving)))
                best = hit;
        }
        return best;
    }
    orderLevel(subtotal, qty, isMember = false) {
        let bestDiscount = new decimal_js_1.default(0);
        let best = null;
        const gifts = [];
        const notes = [];
        for (const promo of this.promos) {
            const scheme = String(promo.scheme || '');
            if (!ORDER_SCHEMES.has(scheme))
                continue;
            if (isMember && Number(promo.member_stack) !== 1)
                continue;
            const amtTh = new decimal_js_1.default(promo.threshold_amount ?? 0);
            const qtyTh = new decimal_js_1.default(promo.threshold_qty ?? 0);
            const rate = new decimal_js_1.default(promo.discount_rate ?? 0);
            const reduce = new decimal_js_1.default(promo.reduce_amount ?? 0);
            if (scheme === 'order_amount_discount' || scheme === 'order_amount_cutoff'
                || scheme === 'order_amount_gift' || scheme === 'order_amount_exchange'
                || scheme === 'order_amount_coupon') {
                if (amtTh.gt(0) && subtotal.lt(amtTh))
                    continue;
            }
            if (scheme === 'order_qty_cutoff' || scheme === 'order_qty_coupon') {
                if (qtyTh.gt(0) && qty.lt(qtyTh))
                    continue;
            }
            if (scheme === 'order_amount_discount' && rate.gt(0) && rate.lt(100)) {
                const d = subtotal.mul(HUNDRED.sub(rate)).div(HUNDRED).toDecimalPlaces(2);
                if (d.gt(bestDiscount)) {
                    bestDiscount = d;
                    best = { promotionId: promo.id, code: promo.code, mode: promo.mode, scheme, schemeName: SCHEME_NAMES[scheme] || scheme };
                }
            }
            else if ((scheme === 'order_amount_cutoff' || scheme === 'order_qty_cutoff') && reduce.gt(0)) {
                const d = decimal_js_1.default.min(reduce, subtotal);
                if (d.gt(bestDiscount)) {
                    bestDiscount = d;
                    best = { promotionId: promo.id, code: promo.code, mode: promo.mode, scheme, schemeName: SCHEME_NAMES[scheme] || scheme };
                }
            }
            else if (scheme === 'order_amount_gift' || scheme === 'brand_gift' || scheme === 'cheapest_gift') {
                gifts.push(`${MODE_NAMES[promo.mode] || ''}·${SCHEME_NAMES[scheme]}（${promo.code}）：${promo.gift_desc || '见促销单'}${Number(promo.gift_qty) > 0 ? ` × ${promo.gift_qty}` : ''}`);
            }
            else if (scheme === 'order_amount_exchange' || scheme === 'brand_exchange') {
                notes.push(`换购（${promo.code}）：${promo.exchange_desc || '见促销单'}${Number(promo.exchange_price) > 0 ? `，换购价 ${promo.exchange_price} 元` : ''}`);
            }
            else if (scheme === 'order_qty_coupon' || scheme === 'order_amount_coupon') {
                notes.push(`赠券（${promo.code}）：${promo.coupon_desc || '见促销单'}`);
            }
            else if (scheme === 'merge_promotion') {
                notes.push(`抓堆促销（${promo.code}）：${promo.gift_desc || '见促销单'}`);
            }
        }
        return {
            promotionId: best?.promotionId, code: best?.code, scheme: best?.scheme,
            mode: best?.mode, schemeName: best?.schemeName, discount: bestDiscount, gifts, notes,
        };
    }
    matchScope(promo, p) {
        const scope = String(promo.scope || '');
        if (scope === 'all')
            return true;
        return !!this.itemsByPromo.get(promo.id)?.get(Number(p.productId));
    }
    calc(scheme, promo, item, qty, target) {
        const base = {
            promotionId: promo.id, code: promo.code, mode: promo.mode, scheme,
            schemeName: SCHEME_NAMES[scheme] || scheme, scope: promo.scope,
            memberStack: Number(promo.member_stack) === 1,
        };
        const promoPrice = new decimal_js_1.default(item?.promo_price ?? 0);
        const rate = new decimal_js_1.default(promo.discount_rate ?? 0);
        if (PRICE_SCHEMES.has(scheme)) {
            if (promoPrice.lte(0))
                return null;
            if (scheme === 'multiple_special') {
                const mult = Math.max(1, Number(promo.multiple || 1));
                const promoQty = Math.floor(qty.toNumber() / mult);
                if (promoQty <= 0)
                    return null;
                const normalQty = qty.minus(promoQty);
                const amount = normalQty.mul(target).add(new decimal_js_1.default(promoQty).mul(promoPrice)).toDecimalPlaces(2);
                const price = amount.div(qty).toDecimalPlaces(4);
                return { ...base, price, amount, saving: target.mul(qty).sub(amount).toDecimalPlaces(2),
                    note: `每 ${mult} 件 1 件按 ${promoPrice} 元` };
            }
            const price = decimal_js_1.default.min(target, promoPrice);
            const amount = price.mul(qty).toDecimalPlaces(2);
            return { ...base, price, amount, saving: target.mul(qty).sub(amount).toDecimalPlaces(2) };
        }
        if (RATE_SCHEMES.has(scheme)) {
            if (rate.lte(0) || rate.gte(100))
                return null;
            const price = target.mul(rate).div(HUNDRED).toDecimalPlaces(4);
            const amount = price.mul(qty).toDecimalPlaces(2);
            return { ...base, price, amount, saving: target.mul(qty).sub(amount).toDecimalPlaces(2),
                note: `${rate} 折` };
        }
        return null;
    }
}
exports.PromoContext = PromoContext;
//# sourceMappingURL=promotion-pricing.service.js.map