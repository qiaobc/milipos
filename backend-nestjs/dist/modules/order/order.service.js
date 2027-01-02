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
exports.OrderService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const cache_1 = require("../../infra/cache");
const sequence_1 = require("../../infra/sequence");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const payment_service_1 = require("../payment/payment.service");
const operation_log_service_1 = require("../system/operation-log.service");
const promotion_pricing_service_1 = require("../promotion/promotion-pricing.service");
const product_status_service_1 = require("../product-status/product-status.service");
const member_pricing_1 = require("../../common/member-pricing");
const store_price_1 = require("../../common/store-price");
const stock_cost_1 = require("../../common/stock-cost");
const coupon_service_1 = require("../coupon/coupon.service");
const points_service_1 = require("../points/points.service");
const client_source_1 = require("../../common/client-source");
const rounding_1 = require("../../common/rounding");
const HUNDRED = new decimal_js_1.default(100);
let OrderService = class OrderService {
    db;
    cache;
    seq;
    paymentService;
    opLog;
    pricing;
    coupon;
    points;
    constructor(db, cache, seq, paymentService, opLog, pricing, coupon, points) {
        this.db = db;
        this.cache = cache;
        this.seq = seq;
        this.paymentService = paymentService;
        this.opLog = opLog;
        this.pricing = pricing;
        this.coupon = coupon;
        this.points = points;
    }
    async create(req) {
        const storeId = (0, context_1.currentStoreId)();
        const user = (0, context_1.currentUser)();
        (0, context_1.requirePerm)('pos:sell', '开单收款');
        if (!(storeId > 0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '未指定开单门店：请在收银台选择收银门店后再开单');
        void this.sweepStaleOrders();
        await this.assertStoreOpenForRetail(storeId);
        if (!req.items?.length)
            throw new result_1.BizException(result_1.Code.CART_EMPTY, '购物车为空');
        for (const it of req.items) {
            const pk = it?.pkg;
            if (!pk || !(Number(pk.factor) > 0))
                continue;
            const f = new decimal_js_1.default(Number(pk.factor));
            it.qty = new decimal_js_1.default(it.qty ?? 0).mul(f).toNumber();
            if (it.unitPrice != null)
                it.unitPrice = new decimal_js_1.default(it.unitPrice).div(f).toNumber();
        }
        const exist = await this.db.one('SELECT * FROM sales_order WHERE store_id=? AND external_no=? LIMIT 1', [storeId, req.externalNo]);
        if (exist)
            return this.detail(exist.id);
        const ctx = await this.prepareOrderContext(storeId, user, req);
        const orderId = await this.db.transaction(async (tx) => {
            let original = new decimal_js_1.default(0);
            let totalQty = 0;
            ctx.shiftId = await this.currentShiftId(tx, storeId, user?.userId ?? 0);
            for (const it of req.items) {
                const built = await this.buildOrderLine(tx, ctx, it);
                original = original.add(built.subtotal);
                totalQty += built.qtyNum;
            }
            const calc = await this.computePayable(tx, ctx, original, totalQty);
            const orderNo = await this.pickOrderNo(tx, ctx.storeId, req);
            const id = await tx.insert('sales_order', {
                store_id: ctx.storeId,
                order_no: orderNo,
                external_no: ctx.req.externalNo,
                shift_id: ctx.shiftId,
                cashier_id: ctx.user.userId,
                member_id: ctx.req.memberId ?? null,
                order_type: ctx.req.orderType ?? 1,
                source: ctx.req.source ?? 'POS',
                source_platform: String(ctx.req.sourcePlatform || '').slice(0, 32),
                total_qty: totalQty,
                original_amount: original.toString(),
                promotion_amount: calc.promoAmount.toString(),
                promotion_id: calc.orderPromo.promotionId ?? null,
                promotion_code: calc.orderPromo.code ?? '',
                coupon_instance_id: calc.couponInstanceId,
                coupon_code_id: calc.couponCodeId,
                coupon_amount: calc.couponDiscount.toString(),
                discount_amount: calc.discount.add(calc.memberDiscount).toString(),
                rounding_amount: calc.rounding.toString(),
                payable_amount: calc.payable.toString(),
                refunded_amount: '0.00',
                points_used: ctx.pointsUsed,
                points_amount: calc.pointsAmount.toString(),
                points_rate: ctx.pointsRate.toString(),
                member_day_tag: ctx.isMemberDayOn ? ctx.memberDayLabel : '',
                member_day_points_multiple: ctx.memberDayMultiple.toFixed(2),
                status: 1,
                sync_status: 1,
                remark: calc.remark,
                created_at: new Date(),
            });
            for (const l of ctx.lines) {
                await tx.insert('sales_order_item', {
                    order_id: id, store_id: ctx.storeId, product_id: l.product.id,
                    grade_id: l.gradeId, grade_name: l.gradeName,
                    product_name: l.itemName, barcode: l.itemBarcode,
                    qty: l.qty.toString(), unit_price: l.price.toString(), discount_rate: l.rate.toString(),
                    promotion_id: l.promo?.promotionId ?? null,
                    promotion_code: l.promo?.code ?? '',
                    promotion_name: l.promo ? `${l.promo.schemeName}` : '',
                    promo_saving: l.promo ? l.promo.saving.toString() : '0.00',
                    subtotal: l.subtotal.toString(), cost_price: l.cost.toString(),
                    is_presale: l.isPresale, refund_qty: '0.000',
                    is_prize: l.isPrize || 0, prize_rule: l.prizeRule || '',
                    package_id: l.pkg ? l.pkg.id : null,
                    package_name: l.pkg ? l.pkg.name : '',
                    qty_pkg: l.pkg
                        ? l.qty.div(new decimal_js_1.default(l.pkg.factor)).toDecimalPlaces(3).toString()
                        : null,
                });
                if (l.isPrize === 1) {
                    const keepCap = Number(l.product.prize_keep_cap || 0) === 1;
                    await tx.insert('prize_record', {
                        store_id: ctx.storeId,
                        shift_id: ctx.shiftId,
                        order_id: id,
                        order_no: orderNo,
                        cashier_id: ctx.user?.userId ?? 0,
                        product_id: l.product.id,
                        product_name: l.itemName,
                        barcode: l.itemBarcode,
                        prize_rule: l.prizeRule || '',
                        qty: l.qty.toString(),
                        unit_price: l.price.toString(),
                        amount: l.subtotal.toString(),
                        keep_cap: keepCap ? 1 : 0,
                        cap_qty: keepCap ? l.qty.toString() : '0.000',
                        unit_cost: l.cost.toString(),
                        supplier_id: l.product.prize_supplier_id || l.product.supplier_id || null,
                        cap_status: 1,
                        created_at: new Date(),
                    });
                }
            }
            for (const cid of calc.usedCouponIds) {
                await this.coupon.markUsed(tx, cid, id, orderNo, ctx.storeId);
            }
            if (calc.couponCodeId && calc.couponDiscount.gt(0)) {
                await this.coupon.markUsedByCode(tx, calc.couponCodeId, id, orderNo, ctx.storeId, ctx.req.memberId ?? null);
            }
            return id;
        });
        for (const a of ctx.audits) {
            await this.opLog.write({ module: 'POS', operation: a.label, params: { ...a, orderId, externalNo: req.externalNo } });
        }
        return this.detail(orderId);
    }
    async prepareOrderContext(storeId, user, req) {
        const limits = user.limits;
        let pointsRate = await this.pointsRate();
        const promo = await this.pricing.load(storeId);
        const rawPolicy = await (0, member_pricing_1.loadMemberPricePolicy)(this.db, req.memberId);
        const memberPolicy = rawPolicy && (0, member_pricing_1.policyAppliesToStore)(rawPolicy, storeId) ? rawPolicy : null;
        const isMemberDayOn = !!memberPolicy?.memberDay?.active;
        const memberDayLabel = isMemberDayOn ? (memberPolicy.memberDay.label || '会员日') : '';
        const memberDayMultiple = isMemberDayOn
            ? Math.max(1, Number(memberPolicy.memberDay.pointsMultiple) || 1) : 1;
        const pointsUsed = Math.max(0, Math.floor(Number(req.pointsUsed ?? 0)));
        let pointsAmount = new decimal_js_1.default(0);
        let memberCategoryId = 0;
        if (pointsUsed > 0) {
            (0, context_1.requirePerm)('pos:points', '积分抵扣');
            if (!req.memberId)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '使用积分抵扣需先识别会员');
            const member = await this.db.one('SELECT id, points, member_category_id FROM member WHERE id=? AND is_deleted=0 AND (store_id=? OR store_id=0)', [req.memberId, storeId]);
            if (!member)
                throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
            if (pointsUsed > Number(member.points ?? 0)) {
                throw new result_1.BizException(result_1.Code.POINTS_NOT_ENOUGH, `会员积分不足，当前 ${member.points ?? 0} 分`);
            }
            memberCategoryId = Number(member.member_category_id) || 0;
        }
        return {
            storeId, user, req, limits, pointsRate, promo, memberPolicy, isMemberDayOn,
            memberDayLabel, memberDayMultiple, pointsUsed, memberCategoryId,
            shiftId: null, audits: [], lines: [],
        };
    }
    async computePayable(tx, ctx, original, totalQty) {
        let pointsAmount = new decimal_js_1.default(0);
        const discount = new decimal_js_1.default(ctx.req.discountAmount ?? 0);
        const roundingFromClient = ctx.req.roundingAmount !== undefined && ctx.req.roundingAmount !== null;
        let rounding = new decimal_js_1.default(ctx.req.roundingAmount ?? 0);
        if (discount.lt(0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '优惠金额不能为负数');
        const roundRule = await (0, rounding_1.readRoundingRule)(this.db, ctx.storeId);
        let memberDiscount = new decimal_js_1.default(0);
        if (ctx.memberPolicy && ctx.memberPolicy.mode === 2) {
            memberDiscount = original.mul(HUNDRED.minus(ctx.memberPolicy.discountRate)).div(HUNDRED).toDecimalPlaces(2);
            if (memberDiscount.gt(0)) {
                ctx.audits.push({
                    action: 'member_discount',
                    label: ctx.isMemberDayOn ? `会员日折扣（${ctx.memberDayLabel}）` : '会员折扣',
                    before: original.toString(), after: memberDiscount.toString(),
                    categoryName: ctx.memberPolicy.categoryName, rate: ctx.memberPolicy.discountRate,
                    memberDay: ctx.isMemberDayOn ? ctx.memberDayLabel : '',
                });
            }
        }
        if (discount.gt(0)) {
            (0, context_1.requirePerm)('pos:discount', '整单折扣');
            if (original.gt(0)) {
                const afterRate = original.sub(discount).div(original).mul(HUNDRED);
                if (ctx.limits.maxDiscountRate > 0 && afterRate.lt(ctx.limits.maxDiscountRate)) {
                    throw new result_1.BizException(result_1.Code.FORBIDDEN, `整单折扣 ${afterRate.toDecimalPlaces(2)}% 低于角色允许的最低折扣 ${ctx.limits.maxDiscountRate}%`);
                }
            }
            ctx.audits.push({ action: 'discount', label: '整单折扣', before: original.toString(), after: discount.toString() });
        }
        if (rounding.gt(0)) {
            (0, context_1.requirePerm)('pos:rounding', '抹零');
            ctx.audits.push({ action: 'rounding', label: '抹零', amount: rounding.toString() });
        }
        else if (rounding.lt(0)) {
            const methodOk = !ctx.req.payMethod || (0, rounding_1.roundingAppliesTo)(roundRule, ctx.req.payMethod);
            const carryAllowed = roundRule.enabled && (Number(roundRule.mode) === 3 || Number(roundRule.mode) === 4) && methodOk;
            if (!carryAllowed)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '优惠金额不能为负数');
            ctx.audits.push({ action: 'rounding_carry', label: '四舍五入进位', amount: rounding.abs().toString() });
        }
        if (ctx.pointsUsed > 0) {
        }
        const orderPromo = ctx.promo.orderLevel(original, new decimal_js_1.default(totalQty), !!ctx.req.memberId);
        const promoAmount = orderPromo.discount.gt(0) ? orderPromo.discount : new decimal_js_1.default(0);
        if (promoAmount.gt(0)) {
            ctx.audits.push({
                action: 'promotion', label: '整单促销',
                before: original.toString(), after: promoAmount.toString(),
                promotionCode: orderPromo.code, schemeName: orderPromo.schemeName,
            });
        }
        const promoNotes = [...(orderPromo.gifts || []), ...(orderPromo.notes || [])];
        let couponDiscount = new decimal_js_1.default(0);
        let couponInstanceId = null;
        let couponCodeId = null;
        const usedCouponIds = [];
        const orderLines = ctx.lines.map((l) => ({
            productId: Number(l.product.id),
            categoryId: l.product.category_id != null ? Number(l.product.category_id) : null,
            brandId: l.product.brand_id != null ? Number(l.product.brand_id) : null,
            supplierId: l.product.supplier_id != null ? Number(l.product.supplier_id) : null,
            qty: l.qty.toNumber(),
            amount: l.subtotal,
        }));
        const couponIds = Array.isArray(ctx.req.couponInstanceIds) && ctx.req.couponInstanceIds.length
            ? ctx.req.couponInstanceIds.map((n) => Number(n)).filter((n) => n > 0)
            : (Number(ctx.req.couponInstanceId) > 0 ? [Number(ctx.req.couponInstanceId)] : []);
        if (couponIds.length) {
            const couponRemainOf = () => original.sub(memberDiscount).sub(promoAmount).sub(discount).sub(couponDiscount);
            for (const cid of couponIds) {
                const remain = couponRemainOf();
                if (remain.lte(0)) {
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '前面的券已把本单抵完，后面这张券没有可抵扣金额，请去掉多余的券');
                }
                const res = await this.coupon.resolveForOrder(tx, cid, ctx.req.memberId ?? null, orderLines, ctx.storeId, !!ctx.memberPolicy && ctx.memberPolicy.mode !== 0, remain);
                couponDiscount = couponDiscount.add(res.quote.discount);
                usedCouponIds.push(res.instanceId);
                if (!couponInstanceId)
                    couponInstanceId = res.instanceId;
                ctx.audits.push({
                    action: 'coupon', label: '核销优惠券',
                    couponInstanceId: res.instanceId, couponName: res.couponName,
                    amount: res.quote.discount.toString(), detail: res.quote.detail,
                });
            }
        }
        else if (ctx.req.couponCode) {
            const res = await this.coupon.resolveForOrderByCode(tx, String(ctx.req.couponCode), ctx.req.couponPassword ?? null, ctx.req.memberId ?? null, orderLines, ctx.storeId, !!ctx.memberPolicy && ctx.memberPolicy.mode !== 0);
            couponDiscount = res.quote.discount;
            couponCodeId = res.codeId;
            ctx.audits.push({
                action: 'coupon', label: '核销打印券',
                couponCode: res.code, couponName: res.couponName,
                amount: couponDiscount.toString(), detail: res.quote.detail,
            });
        }
        if (!roundingFromClient && (0, rounding_1.roundingAppliesTo)(roundRule, ctx.req.payMethod)) {
            const baseForRound = original.sub(memberDiscount).sub(promoAmount).sub(couponDiscount).sub(discount);
            rounding = (0, rounding_1.computeRounding)(baseForRound, roundRule);
            if (!rounding.eq(0)) {
                ctx.audits.push({
                    action: rounding.gt(0) ? 'rounding' : 'rounding_carry',
                    label: (rounding.gt(0) ? '自动抹零（' : '自动进位（') + (0, rounding_1.roundingModeText)(roundRule) + '）',
                    amount: rounding.abs().toString(),
                });
            }
        }
        if (ctx.pointsUsed > 0) {
            const deduct = await this.points.resolveDeduct(ctx.storeId, ctx.memberCategoryId, tx);
            ctx.pointsRate = new decimal_js_1.default(1).div(deduct.pointsPerYuan);
            if (deduct.minPoints > 0 && ctx.pointsUsed < deduct.minPoints) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `该会员卡积分抵现需满 ${deduct.minPoints} 分起兑`);
            }
            const beforePoints = original.sub(memberDiscount).sub(promoAmount).sub(couponDiscount).sub(discount).sub(rounding);
            pointsAmount = new decimal_js_1.default(ctx.pointsUsed).div(deduct.pointsPerYuan).toDecimalPlaces(2, decimal_js_1.default.ROUND_DOWN);
            let limit = beforePoints.mul(deduct.maxRatio).div(100).toDecimalPlaces(2, decimal_js_1.default.ROUND_DOWN);
            if (deduct.maxAmount > 0)
                limit = decimal_js_1.default.min(limit, new decimal_js_1.default(deduct.maxAmount));
            if (limit.lt(0))
                limit = new decimal_js_1.default(0);
            if (pointsAmount.gt(limit)) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `本单积分最多抵 ¥${limit.toFixed(2)}（${deduct.name}），请减少抵扣积分`);
            }
            ctx.audits.push({
                action: 'points', label: '积分抵扣',
                amount: pointsAmount.toString(), before: `0`, after: String(ctx.pointsUsed),
            });
        }
        const payable = original.sub(memberDiscount).sub(promoAmount).sub(couponDiscount).sub(discount).sub(rounding).sub(pointsAmount).toDecimalPlaces(2);
        const hasPrizeLine = ctx.lines.some((l) => l.isPrize === 1);
        if (payable.lt(0))
            throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, '应收金额不能为负');
        if (!hasPrizeLine && payable.lte(0) && couponDiscount.lte(0) && promoAmount.lte(0) && discount.add(memberDiscount).lte(0) && pointsAmount.lte(0)) {
            throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, '应收金额必须大于0');
        }
        if (payable.eq(0)) { }
        const remarkParts = [ctx.req.remark ?? ''];
        if (promoNotes.length)
            remarkParts.push('促销：' + promoNotes.join('；'));
        if (couponDiscount.gt(0))
            remarkParts.push(`优惠券抵扣 ¥${couponDiscount.toFixed(2)}`);
        const remark = remarkParts.filter(Boolean).join(' | ') || null;
        return {
            discount, memberDiscount, promoAmount, couponDiscount,
            couponInstanceId, couponCodeId, usedCouponIds,
            rounding, pointsAmount, payable, orderPromo, promoNotes, remark,
        };
    }
    async currentShiftId(tx, storeId, userId) {
        const openShift = await tx.one(`SELECT id FROM cashier_shift
        WHERE store_id=? AND cashier_id=? AND status=1
        ORDER BY id DESC LIMIT 1`, [storeId, userId ?? 0]).catch(() => null);
        return openShift?.id ?? null;
    }
    async assertStoreOpenForRetail(storeId) {
        const storeRow = await this.db.one('SELECT id, name, status, allow_retail FROM store WHERE id=? AND is_deleted=0 LIMIT 1', [storeId]);
        if (!storeRow)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '收银门店不存在，请重新选择门店');
        if (Number(storeRow.status) !== 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `门店「${storeRow.name}」已停用，不能开单`);
        if (Number(storeRow.allow_retail) !== 1) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `门店「${storeRow.name}」未开启「允许零售」，不能收银开单`);
        }
    }
    async buildOrderLine(tx, ctx, it) {
        const p = await tx.one('SELECT * FROM product WHERE id=? AND is_deleted=0 AND (store_id=0 OR store_id=?)', [it.productId, (0, context_1.currentStoreId)()]);
        if (!p)
            throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, '商品不存在或已下架');
        await (0, store_price_1.applyStorePrices)(tx, (0, context_1.currentStoreId)(), [p]);
        let grade = null;
        if (it.gradeId) {
            grade = await tx.one('SELECT * FROM product_grade WHERE id=? AND product_id=? AND status=1', [it.gradeId, p.id]);
            if (!grade)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${p.name}」的等级已停用或不存在，请重新扫码`);
        }
        const itemName = grade ? `${p.name} ${grade.name}` : p.name;
        const itemBarcode = grade ? String(grade.barcode ?? '') : (p.barcode ?? null);
        const pMeta = product_status_service_1.PRODUCT_STATUS_META[Number(p.status ?? 0)];
        if (!pMeta?.canSell) {
            const label = pMeta?.label ?? (Number(p.status) === 0 ? '未设置状态' : '未知状态');
            throw new result_1.BizException(result_1.Code.PRODUCT_OFF_SHELF, `商品「${p.name}」当前为「${label}」，不允许销售`);
        }
        const qty = new decimal_js_1.default(it.qty ?? 0);
        if (qty.lte(0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '商品数量必须大于 0');
        const allowDec = Number(p.allow_decimal_qty) === 1;
        if (!allowDec && !qty.isInteger()) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `商品「${p.name}」按件销售，数量必须为整数`);
        }
        if (allowDec && qty.decimalPlaces() > 3) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `商品「${p.name}」数量最多 3 位小数`);
        }
        const pkg = it.pkg && Number(it.pkg.factor) > 0 ? it.pkg : null;
        const pkgFactor = pkg ? new decimal_js_1.default(pkg.factor) : null;
        const memberPrice = !pkg && !grade && ctx.memberPolicy && ctx.memberPolicy.mode === 1
            ? (0, member_pricing_1.memberPriceOf)(p, ctx.memberPolicy.priceLevel)
            : null;
        const memberPriceFallback = ctx.req.memberId ? (0, member_pricing_1.memberPriceCap)(p.member_price, p.sale_price) : null;
        const basePrice = pkg
            ? new decimal_js_1.default(pkg.price ?? 0).div(pkgFactor)
            : (grade
                ? new decimal_js_1.default(grade.sale_price ?? 0)
                : (ctx.memberPolicy
                    ? (memberPrice ?? new decimal_js_1.default(p.sale_price))
                    : (memberPriceFallback ?? new decimal_js_1.default(p.sale_price))));
        let price = basePrice;
        let promoHit = null;
        const isGift = it.isGift === true;
        const giftKind = String(it.giftKind || (isGift ? 'promo' : '')).toLowerCase();
        if (isGift && giftKind === 'manual')
            (0, context_1.requirePerm)('pos:gift', '手工赠送');
        const isPrize = isGift && giftKind === 'prize';
        let prizeRule = '';
        if (isGift) {
            if (isPrize) {
                if (Number(p.is_prize ?? 0) !== 1) {
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${itemName}」不是兑奖商品，不能按兑奖出库`);
                }
                prizeRule = String(p.prize_rule || '');
                const param = new decimal_js_1.default(p.prize_param ?? 0);
                price = (prizeRule === 'plusbuy' || prizeRule === 'amount') ? param : new decimal_js_1.default(0);
                if (price.lt(0))
                    price = new decimal_js_1.default(0);
                const dailyLimit = Number(p.prize_daily_limit || 0);
                if (dailyLimit > 0) {
                    const done = await tx.one(`SELECT COALESCE(SUM(i.qty),0) q FROM sales_order_item i
               JOIN sales_order o ON o.id=i.order_id
              WHERE i.store_id=? AND i.product_id=? AND i.is_prize=1
                AND o.status<>4 AND o.created_at>=CURDATE() AND o.created_at<CURDATE()+INTERVAL 1 DAY`, [(0, context_1.currentStoreId)(), p.id]);
                    const used = new decimal_js_1.default(done?.q ?? 0).add(qty);
                    if (used.gt(dailyLimit)) {
                        throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${itemName}」今日兑奖已达上限 ${dailyLimit} 瓶（已兑 ${Number(done?.q ?? 0)}），请明天再兑`);
                    }
                }
            }
            else {
                price = new decimal_js_1.default(0);
            }
            ctx.audits.push({
                action: 'gift', label: isPrize ? '兑奖出库' : (giftKind === 'manual' ? '手工赠送' : '赠品'),
                productId: p.id, productName: itemName,
                before: basePrice.toString(), after: price.toString(),
            });
        }
        if (!isGift && it.unitPrice == null && !grade && !pkg) {
            promoHit = ctx.promo.priceOf({ productId: p.id, categoryId: p.category_id, brandId: p.brand_id, supplierId: p.supplier_id }, qty, !!ctx.req.memberId, basePrice, new decimal_js_1.default(p.sale_price ?? 0));
            if (promoHit)
                price = promoHit.price;
        }
        if (!isGift && it.unitPrice != null) {
            const given = new decimal_js_1.default(it.unitPrice);
            if (!given.isFinite() || given.lte(0)) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${itemName}」单价必须大于 0`);
            }
            const isArchiveMember = ctx.req.memberId && p.member_price != null
                && given.eq(new decimal_js_1.default(p.member_price)) && basePrice.lt(new decimal_js_1.default(p.member_price));
            if (!given.eq(basePrice) && !isArchiveMember) {
                (0, context_1.requirePerm)('pos:price', '改价');
                if (basePrice.gt(0)) {
                    const diffRate = given.minus(basePrice).abs().div(basePrice).mul(HUNDRED);
                    if (ctx.limits.maxPriceChangeRate <= 0) {
                        throw new result_1.BizException(result_1.Code.FORBIDDEN, `当前角色不允许改价：${itemName}`);
                    }
                    if (diffRate.gt(ctx.limits.maxPriceChangeRate)) {
                        throw new result_1.BizException(result_1.Code.FORBIDDEN, `「${itemName}」改价幅度 ${diffRate.toDecimalPlaces(2)}% 超过角色上限 ${ctx.limits.maxPriceChangeRate}%`);
                    }
                }
                price = given;
                ctx.audits.push({
                    action: 'change_price', label: '收银改价',
                    productId: p.id, productName: itemName,
                    before: basePrice.toString(), after: given.toString(),
                });
            }
            else if (isArchiveMember) {
                ctx.audits.push({
                    action: 'member_price_legacy', label: '会员价按零售价兜底',
                    productId: p.id, productName: itemName,
                    before: new decimal_js_1.default(p.member_price).toString(), after: basePrice.toString(),
                });
            }
        }
        if (!ctx.stockCostMode)
            ctx.stockCostMode = await (0, stock_cost_1.readStockCostMode)(tx, ctx.storeId);
        if (!ctx.stockCostCache)
            ctx.stockCostCache = new Map();
        const pidKey = Number(p.id);
        let stockCost = ctx.stockCostCache.get(pidKey);
        if (stockCost === undefined) {
            stockCost = await (0, stock_cost_1.stockCostOf)(tx, ctx.storeId, pidKey, ctx.stockCostMode);
            ctx.stockCostCache.set(pidKey, stockCost);
        }
        const cost = stockCost ?? new decimal_js_1.default(p.cost_price ?? 0);
        if (!isGift && !promoHit && cost.gt(0) && price.lt(cost)) {
            (0, context_1.requirePerm)('pos:price:below-cost', '低于成本价销售');
            if (!ctx.limits.allowBelowCost)
                throw new result_1.BizException(result_1.Code.FORBIDDEN, '当前角色不允许低于成本价销售');
            ctx.audits.push({
                action: 'below_cost', label: '低于成本价销售',
                productId: p.id, productName: itemName,
                before: cost.toString(), after: price.toString(),
            });
        }
        const rate = isGift ? HUNDRED : (it.discountRate != null ? new decimal_js_1.default(it.discountRate) : HUNDRED);
        if (rate.lt(HUNDRED)) {
            (0, context_1.requirePerm)('pos:discount', '打折');
            if (ctx.limits.maxDiscountRate > 0 && rate.lt(ctx.limits.maxDiscountRate)) {
                throw new result_1.BizException(result_1.Code.FORBIDDEN, `「${itemName}」折扣 ${rate.toDecimalPlaces(2)}% 低于角色允许的最低折扣 ${ctx.limits.maxDiscountRate}%`);
            }
            ctx.audits.push({
                action: 'discount', label: '单品打折',
                productId: p.id, productName: itemName, before: '100', after: rate.toString(),
            });
        }
        if (rate.lte(0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '折扣率必须大于 0');
        const subtotal = price.mul(qty).mul(rate).div(HUNDRED).toDecimalPlaces(2);
        if (promoHit) {
            ctx.audits.push({
                action: 'promotion', label: '促销生效',
                productId: p.id, productName: p.name,
                before: basePrice.toString(), after: price.toString(),
                promotionCode: promoHit.code, schemeName: promoHit.schemeName,
            });
        }
        ctx.lines.push({
            product: p, qty, price, rate, subtotal, cost,
            gradeId: grade ? Number(grade.id) : null,
            gradeName: grade ? String(grade.name) : null,
            itemName, itemBarcode,
            pkg: pkg ? { id: Number(pkg.id), name: String(pkg.name), factor: Number(pkg.factor) } : null,
            promo: promoHit,
            isPresale: it.presale != null ? (it.presale ? 1 : 0) : p.is_presale,
            isPrize: isPrize ? 1 : 0,
            prizeRule: isPrize ? prizeRule : '',
        });
        return { subtotal, qtyNum: qty.toNumber() };
    }
    async pay(orderId, channel, channelTradeNo, paidAmount, extra) {
        await this.paymentService.confirmPay(orderId, channel, channelTradeNo, new decimal_js_1.default(paidAmount), extra);
        return this.detail(orderId);
    }
    async cancelOrder(orderId, reason) {
        (0, context_1.requirePerm)('pos:sell', '取消订单');
        await this.db.transaction(async (tx) => {
            const o = await tx.one('SELECT * FROM sales_order WHERE id=? FOR UPDATE', [orderId]);
            if (!o)
                throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '订单不存在');
            (0, context_1.assertStoreAccess)(o.store_id);
            if (Number(o.status) === 4)
                return;
            if (Number(o.status) === 2 || new decimal_js_1.default(o.paid_amount ?? 0).gt(0)) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '订单已收款，不能取消，请走退货退款');
            }
            await this.coupon.revertByOrder(tx, Number(o.id));
            const remark = [o.remark, `取消原因：${reason || '收银员放弃本单'}`].filter(Boolean).join('；').slice(0, 200);
            await tx.execute("UPDATE sales_order SET status=4, remark=?, updated_at=NOW() WHERE id=? AND status IN (1,5)", [remark, orderId]);
        });
        return this.detail(orderId);
    }
    lastSweepAt = 0;
    async sweepStaleOrders() {
        if (Date.now() - this.lastSweepAt < 10 * 60 * 1000)
            return;
        this.lastSweepAt = Date.now();
        try {
            const rows = await this.db.query(`SELECT id FROM sales_order
          WHERE status=1 AND created_at < DATE_SUB(NOW(), INTERVAL 2 HOUR)
            AND (coupon_instance_id IS NOT NULL OR coupon_code_id IS NOT NULL)
          ORDER BY id LIMIT 200`);
            for (const r of rows) {
                await this.db.transaction(async (tx) => {
                    const o = await tx.one('SELECT * FROM sales_order WHERE id=? FOR UPDATE', [r.id]);
                    if (!o || Number(o.status) !== 1 || new decimal_js_1.default(o.paid_amount ?? 0).gt(0))
                        return;
                    await this.coupon.revertByOrder(tx, Number(o.id));
                    await tx.execute("UPDATE sales_order SET status=4, remark=CONCAT(IFNULL(remark,''),'；超时未支付自动取消') WHERE id=? AND status=1", [r.id]);
                });
            }
        }
        catch {
        }
    }
    async detail(id, db = this.db) {
        const o = await db.one(`SELECT o.*, s.name store_name, u.real_name cashier_name,
              m.member_no member_no, m.name member_name, m.phone member_phone, m.card_no member_card
       FROM sales_order o
       LEFT JOIN store s ON s.id=o.store_id
       LEFT JOIN sys_user u ON u.id=o.cashier_id
       LEFT JOIN member m ON m.id=o.member_id
       WHERE o.id=?`, [id]);
        if (!o)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '订单不存在');
        (0, context_1.assertStoreAccess)(o.store_id);
        const items = await db.query(`SELECT i.*, p.sku product_sku
       FROM sales_order_item i
       LEFT JOIN product p ON p.id=i.product_id
       WHERE i.order_id=? ORDER BY i.id`, [id]);
        const payments = await db.query('SELECT id, channel, amount, refunded_amount, status, paid_at, channel_trade_no FROM sales_payment WHERE order_id=? ORDER BY id', [id]);
        const vo = this.toVO(o, items);
        return {
            ...vo,
            cashierName: o.cashier_name || undefined,
            memberNo: o.member_no || undefined,
            memberName: o.member_name || undefined,
            memberPhone: o.member_phone || undefined,
            memberCardNo: o.member_card || undefined,
            payments: payments.map((p) => ({
                id: Number(p.id),
                channel: p.channel,
                amount: Number(p.amount),
                refundedAmount: Number(p.refunded_amount ?? 0),
                status: Number(p.status ?? 1),
                paidAt: p.paid_at ?? undefined,
                tradeNo: p.channel_trade_no || undefined,
            })),
        };
    }
    async getByOrderNo(orderNo) {
        const o = await this.db.one('SELECT * FROM sales_order WHERE order_no=? LIMIT 1', [orderNo]);
        if (!o)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '订单不存在');
        return this.detail(o.id);
    }
    async list(f = {}, page = 1, size = 20) {
        const storeId = (0, context_1.currentStoreId)();
        const where = ['1=1'];
        const params = [];
        const fStore = Number(f.storeId || 0) || 0;
        if (fStore > 0) {
            (0, context_1.assertStoreAccess)(fStore);
            where.push('o.store_id=?');
            params.push(fStore);
        }
        else if (storeId > 0) {
            where.push('o.store_id=?');
            params.push(storeId);
        }
        const scopeIds = (0, context_1.storeScopeIds)();
        if (scopeIds) {
            where.push('o.store_id IN (?)');
            params.push(scopeIds);
        }
        if (f.cashierId > 0) {
            where.push('o.cashier_id=?');
            params.push(Number(f.cashierId));
        }
        if (f.status != null) {
            where.push('o.status=?');
            params.push(Number(f.status));
        }
        if (f.paymentMethod) {
            where.push('o.payment_method=?');
            params.push(String(f.paymentMethod));
        }
        if (f.source) {
            where.push('o.source=?');
            params.push(String(f.source).toUpperCase());
        }
        if (f.sourcePlatform) {
            where.push('o.source_platform=?');
            params.push(String(f.sourcePlatform).slice(0, 32));
        }
        if (f.keyword) {
            where.push('(o.order_no LIKE ? OR o.external_no LIKE ?)');
            params.push(`%${f.keyword}%`, `%${f.keyword}%`);
        }
        if (f.dateFrom) {
            where.push('o.created_at >= ?');
            params.push(`${f.dateFrom} 00:00:00`);
        }
        if (f.dateTo) {
            where.push('o.created_at <= ?');
            params.push(`${f.dateTo} 23:59:59`);
        }
        if (Number.isFinite(Number(f.amountMin)) && f.amountMin !== undefined) {
            where.push('COALESCE(o.paid_amount,0) >= ?');
            params.push(Number(f.amountMin));
        }
        if (Number.isFinite(Number(f.amountMax)) && f.amountMax !== undefined) {
            where.push('COALESCE(o.paid_amount,0) <= ?');
            params.push(Number(f.amountMax));
        }
        if (f.product) {
            const kw = `%${f.product}%`;
            where.push(`EXISTS (SELECT 1 FROM sales_order_item i LEFT JOIN product p ON p.id=i.product_id
        WHERE i.order_id=o.id AND (i.product_name LIKE ? OR i.barcode LIKE ? OR p.sku LIKE ?))`);
            params.push(kw, kw, kw);
        }
        if (f.member) {
            const kw = `%${f.member}%`;
            where.push(`EXISTS (SELECT 1 FROM member m2 WHERE m2.id=o.member_id
        AND (m2.member_no LIKE ? OR m2.phone LIKE ? OR m2.name LIKE ? OR m2.card_no LIKE ?))`);
            params.push(kw, kw, kw, kw);
        }
        const w = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM sales_order o WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT o.*, s.name store_name, u.real_name cashier_name,
              m.member_no member_no, m.name member_name, m.phone member_phone
       FROM sales_order o
       LEFT JOIN store s ON s.id=o.store_id
       LEFT JOIN sys_user u ON u.id=o.cashier_id
       LEFT JOIN member m ON m.id=o.member_id
       WHERE ${w} ORDER BY o.created_at DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        const byOrder = new Map();
        if (rows.length) {
            const itemRows = await this.db.query(`SELECT i.*, p.sku product_sku
         FROM sales_order_item i
         LEFT JOIN product p ON p.id=i.product_id
         WHERE i.order_id IN (?) ORDER BY i.id`, [rows.map((r) => r.id)]);
            itemRows.forEach((i) => {
                const k = Number(i.order_id);
                if (!byOrder.has(k))
                    byOrder.set(k, []);
                byOrder.get(k).push(i);
            });
        }
        return { records: rows.map((r) => this.toVO(r, byOrder.get(Number(r.id)) || [])), total, page, size };
    }
    async paymentOptions() {
        const scope = (0, context_1.storeScopeIds)();
        const params = [];
        let where = "payment_method IS NOT NULL AND payment_method<>''";
        if (scope && scope.length) {
            where += ` AND store_id IN (${scope.map(() => '?').join(',')})`;
            params.push(...scope);
        }
        const rows = await this.db.query(`SELECT DISTINCT payment_method m FROM sales_order WHERE ${where} ORDER BY m`, params);
        const list = rows.map((r) => String(r.m));
        for (const c of ['cash', 'wechat', 'alipay', 'card', 'balance', 'jucai']) {
            if (!list.includes(c))
                list.push(c);
        }
        return list;
    }
    toVO(o, items) {
        const statusText = ['未知', '待支付', '已支付', '已退款', '已取消', '挂单'][o.status] ?? '未知';
        return {
            id: o.id, orderNo: o.order_no, externalNo: o.external_no,
            storeId: o.store_id, storeName: o.store_name || undefined,
            cashierId: o.cashier_id, cashierName: o.cashier_name || undefined,
            status: o.status, statusText,
            source: o.source || undefined,
            sourceText: (0, client_source_1.clientSourceFullText)(o.source, o.source_platform),
            sourcePlatform: o.source_platform || undefined,
            paymentMethod: o.payment_method ?? undefined,
            originalAmount: Number(o.original_amount),
            promotionAmount: Number(o.promotion_amount ?? 0),
            promotionId: o.promotion_id ?? undefined,
            promotionCode: o.promotion_code || undefined,
            discountAmount: Number(o.discount_amount),
            roundingAmount: Number(o.rounding_amount ?? 0),
            payableAmount: Number(o.payable_amount),
            paidAmount: o.paid_amount != null ? Number(o.paid_amount) : undefined,
            changeAmount: o.change_amount != null ? Number(o.change_amount) : undefined,
            refundedAmount: Number(o.refunded_amount ?? 0),
            pointsUsed: Number(o.points_used ?? 0),
            pointsAmount: Number(o.points_amount ?? 0),
            couponAmount: Number(o.coupon_amount ?? 0),
            couponInstanceId: o.coupon_instance_id ?? undefined,
            couponCodeId: o.coupon_code_id ?? undefined,
            remark: o.remark || undefined,
            totalQty: o.total_qty,
            memberId: o.member_id ?? undefined,
            memberDayTag: o.member_day_tag || undefined,
            memberDayPointsMultiple: o.member_day_points_multiple != null ? Number(o.member_day_points_multiple) : undefined,
            createdAt: o.created_at, paidAt: o.paid_at ?? undefined,
            items: items.map((i) => ({
                productId: i.product_id != null ? Number(i.product_id) : undefined,
                productCode: i.product_sku || undefined,
                productName: i.product_name, barcode: i.barcode || undefined, qty: Number(i.qty),
                refundQty: i.refund_qty != null ? Number(i.refund_qty) : 0,
                gradeId: i.grade_id != null ? Number(i.grade_id) : undefined,
                gradeName: i.grade_name || undefined,
                unitPrice: Number(i.unit_price), discountRate: i.discount_rate != null ? Number(i.discount_rate) : 100,
                subtotal: Number(i.subtotal),
                promotionCode: i.promotion_code || undefined,
                promotionName: i.promotion_name || undefined,
                promoSaving: i.promo_saving != null ? Number(i.promo_saving) : undefined,
                isPresale: i.is_presale,
            })),
        };
    }
    async pickOrderNo(tx, storeId, req) {
        const preferred = String(req.orderNo ?? '').trim();
        if (/^\d{21}$/.test(preferred)) {
            const dup = await tx.query('SELECT id FROM sales_order WHERE order_no=? LIMIT 1', [preferred]);
            if (!dup.length)
                return preferred;
        }
        return this.seq.ticketNo(storeId, req.deviceNo);
    }
    async pointsRate() {
        const row = await this.db.one(`SELECT config_value FROM sys_config WHERE store_id=0 AND config_key='points_deduct_rate' LIMIT 1`);
        const v = Number(row?.config_value);
        return new decimal_js_1.default(Number.isFinite(v) && v > 0 ? v : 0.01);
    }
};
exports.OrderService = OrderService;
exports.OrderService = OrderService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        cache_1.CacheService,
        sequence_1.SequenceService,
        payment_service_1.PaymentService,
        operation_log_service_1.OperationLogService,
        promotion_pricing_service_1.PromotionPricingService,
        coupon_service_1.CouponService,
        points_service_1.PointsService])
], OrderService);
//# sourceMappingURL=order.service.js.map