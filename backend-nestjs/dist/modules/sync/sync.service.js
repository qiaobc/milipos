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
exports.SyncService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const cache_1 = require("../../infra/cache");
const sequence_1 = require("../../infra/sequence");
const product_rules_1 = require("../../infra/product-rules");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const rounding_1 = require("../../common/rounding");
const store_policy_1 = require("../../common/store-policy");
const member_pricing_1 = require("../../common/member-pricing");
const store_price_1 = require("../../common/store-price");
const stock_cost_1 = require("../../common/stock-cost");
const inventory_core_service_1 = require("../supply/inventory-core.service");
const product_status_service_1 = require("../product-status/product-status.service");
const fin_service_1 = require("../fin/fin.service");
const fin_rules_1 = require("../fin/fin-rules");
const HUNDRED = new decimal_js_1.default(100);
let SyncService = class SyncService {
    db;
    cache;
    seq;
    rules;
    invCore;
    fin;
    constructor(db, cache, seq, rules, invCore, fin) {
        this.db = db;
        this.cache = cache;
        this.seq = seq;
        this.rules = rules;
        this.invCore = invCore;
        this.fin = fin;
    }
    async pushOfflineOrders(orders) {
        const storeId = (0, context_1.currentStoreId)();
        let accepted = 0, duplicated = 0, failed = 0;
        const details = [];
        for (const order of orders) {
            try {
                if (!order?.externalNo)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '离线单号不能为空');
                const exist = await this.db.one('SELECT id FROM sync_offline_order WHERE store_id=? AND external_no=? LIMIT 1', [storeId, order.externalNo]);
                if (exist) {
                    duplicated++;
                    details.push({ externalNo: order.externalNo, status: 'duplicated' });
                    continue;
                }
                await this.db.insert('sync_offline_order', {
                    store_id: storeId,
                    external_no: order.externalNo,
                    payload: JSON.stringify(order),
                    sync_status: 0,
                    created_at: new Date(),
                });
                accepted++;
                details.push({ externalNo: order.externalNo, status: 'accepted' });
            }
            catch {
                failed++;
                details.push({ externalNo: order.externalNo, status: 'failed' });
            }
        }
        return { accepted, duplicated, failed, details };
    }
    async processQueue(limit = 50, opts = {}) {
        const storeId = (0, context_1.currentStoreId)();
        const rows = await this.db.query(opts.force
            ? 'SELECT * FROM sync_offline_order WHERE store_id=? AND sync_status IN (0,3) ORDER BY id LIMIT ?'
            : 'SELECT * FROM sync_offline_order WHERE store_id=? AND sync_status=0 ORDER BY id LIMIT ?', [storeId, limit]);
        let succeeded = 0, failed = 0;
        const details = [];
        for (const row of rows) {
            try {
                const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
                await this.materializeOrder(storeId, payload, row.external_no, opts);
                await this.db.update('sync_offline_order', row.id, {
                    sync_status: 1, synced_at: new Date(), fail_reason: null,
                });
                succeeded++;
                details.push({ externalNo: row.external_no, status: 'synced' });
            }
            catch (e) {
                await this.db.update('sync_offline_order', row.id, {
                    sync_status: 3, fail_reason: String(e?.message ?? e).slice(0, 300), retry_count: Number(row.retry_count || 0) + 1,
                });
                failed++;
                details.push({ externalNo: row.external_no, status: 'failed', reason: String(e?.message ?? e) });
            }
        }
        return { total: rows.length, succeeded, failed, details };
    }
    async listQueue(q = {}) {
        (0, context_1.requirePerm)('pos:sync', '离线单队列');
        const storeId = (0, context_1.currentStoreId)();
        const page = Math.max(1, Number(q.page) || 1);
        const size = Math.min(Math.max(Number(q.size) || 20, 5), 200);
        const where = ['o.store_id=?'];
        const args = [storeId];
        const st = q.status === '' || q.status == null ? null : Number(q.status);
        if (st != null && Number.isFinite(st)) {
            where.push('o.sync_status=?');
            args.push(st);
        }
        const kw = String(q.keyword || '').trim();
        if (kw) {
            where.push('o.external_no LIKE ?');
            args.push(`%${kw}%`);
        }
        if (q.start) {
            where.push('o.created_at >= ?');
            args.push(`${q.start} 00:00:00`);
        }
        if (q.end) {
            where.push('o.created_at <= ?');
            args.push(`${q.end} 23:59:59`);
        }
        const w = where.join(' AND ');
        const total = await this.db.one(`SELECT COUNT(*) c FROM sync_offline_order o WHERE ${w}`, args);
        const rows = await this.db.query(`SELECT o.id, o.external_no externalNo, o.sync_status syncStatus, o.fail_reason failReason,
              o.retry_count retryCount, o.synced_at syncedAt,
              DATE_FORMAT(o.created_at,'%Y-%m-%d %H:%i:%s') createdAt,
              o.payload
         FROM sync_offline_order o WHERE ${w}
        ORDER BY o.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, args);
        const stat = await this.db.query('SELECT sync_status syncStatus, COUNT(*) c FROM sync_offline_order WHERE store_id=? GROUP BY sync_status', [storeId]);
        const list = rows.map((r) => {
            let brief = {};
            try {
                const p = typeof r.payload === 'string' ? JSON.parse(r.payload) : (r.payload || {});
                brief = {
                    itemCount: Array.isArray(p.items) ? p.items.length : 0,
                    payable: Number(p.payableAmount ?? p.paidAmount ?? 0),
                    channel: p.channel || '',
                    memberId: p.memberId ?? null,
                    bizTime: p.bizTime || p.createdAt || p.paidAt || null,
                };
            }
            catch {
                brief = {};
            }
            return {
                id: Number(r.id), externalNo: r.externalNo, syncStatus: Number(r.syncStatus),
                failReason: r.failReason || '', retryCount: Number(r.retryCount || 0),
                syncedAt: r.syncedAt, createdAt: r.createdAt, ...brief,
            };
        });
        const map = { 0: 0, 1: 0, 2: 0, 3: 0 };
        for (const s of stat)
            map[Number(s.syncStatus)] = Number(s.c || 0);
        return { total: Number(total?.c || 0), page, size, list, stat: map };
    }
    async forceSync(externalNos) {
        (0, context_1.requirePerm)('pos:sync', '离线单强制同步');
        const storeId = (0, context_1.currentStoreId)();
        const list = (externalNos || []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 100);
        if (!list.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择要强制同步的离线单');
        await this.db.execute(`UPDATE sync_offline_order SET sync_status=0
        WHERE store_id=? AND sync_status=3 AND external_no IN (${list.map(() => '?').join(',')})`, [storeId, ...list]);
        return this.processQueue(list.length, { force: true });
    }
    async retryFailed(externalNos) {
        const storeId = (0, context_1.currentStoreId)();
        (0, context_1.requirePerm)('pos:sell', '离线单重投');
        let sql = 'UPDATE sync_offline_order SET sync_status=0, fail_reason=NULL WHERE store_id=? AND sync_status=3';
        const params = [storeId];
        const list = (externalNos || []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 200);
        if (list.length) {
            sql += ` AND external_no IN (${list.map(() => '?').join(',')})`;
            params.push(...list);
        }
        const r = await this.db.execute(sql, params);
        const reset = Number(r?.affectedRows ?? 0);
        const done = await this.processQueue(Math.max(reset, 50));
        return { reset, ...done };
    }
    async materializeOrder(storeId, payload, externalNo, opts = {}) {
        const items = Array.isArray(payload?.items) ? payload.items : [];
        if (!items.length)
            throw new result_1.BizException(result_1.Code.CART_EMPTY, '离线单明细为空');
        const force = !!opts.force;
        const legacyPriceNotes = [];
        let costMode;
        const bizTime = this.pickBizTime(payload);
        const lockKey = `pos:offline:${externalNo}`;
        if (!this.cache.tryLock(lockKey, 10000)) {
            throw new result_1.BizException(result_1.Code.IDEMPOTENT_CONFLICT, '该离线单正在处理中');
        }
        try {
            let payInfo = null;
            await this.db.transaction(async (tx) => {
                const exist = await tx.one('SELECT id FROM sales_order WHERE store_id=? AND external_no=? LIMIT 1', [storeId, externalNo]);
                if (exist)
                    return;
                const user = (0, context_1.currentUser)();
                (0, context_1.requirePerm)('pos:sell', '离线单同步');
                const limits = user.limits;
                const memberId = payload?.memberId ? Number(payload.memberId) : null;
                let original = new decimal_js_1.default(0);
                let totalQty = 0;
                const lines = [];
                for (const it of items) {
                    const p = await tx.one('SELECT * FROM product WHERE id=? AND is_deleted=0 AND (store_id=0 OR store_id=?)', [it.productId, storeId]);
                    if (!p)
                        throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, `商品不存在：${it.productId}`);
                    const archiveSale = p.sale_price;
                    const archiveMember = p.member_price;
                    await (0, store_price_1.applyStorePrices)(tx, storeId, [p]);
                    const pMeta = product_status_service_1.PRODUCT_STATUS_META[Number(p.status ?? 0)];
                    if (!pMeta?.canSell && !force) {
                        const label = pMeta?.label ?? (Number(p.status) === 0 ? '未设置状态' : '未知状态');
                        throw new result_1.BizException(result_1.Code.PRODUCT_OFF_SHELF, `商品「${p.name}」当前为「${label}」，不允许销售`);
                    }
                    const qty = new decimal_js_1.default(it.qty ?? 0);
                    if (qty.lte(0))
                        continue;
                    const allowDec = Number(p.allow_decimal_qty) === 1;
                    if (!force) {
                        if (!allowDec && !qty.isInteger()) {
                            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `商品「${p.name}」按件销售，数量必须为整数`);
                        }
                        if (allowDec && qty.decimalPlaces() > 3) {
                            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `商品「${p.name}」数量最多 3 位小数`);
                        }
                    }
                    const cappedMember = memberId ? (0, member_pricing_1.memberPriceCap)(p.member_price, p.sale_price) : null;
                    const basePrice = cappedMember ?? new decimal_js_1.default(p.sale_price);
                    let price = basePrice;
                    if (it.unitPrice != null) {
                        const given = new decimal_js_1.default(it.unitPrice);
                        if (!given.isFinite() || given.lt(0))
                            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `货价不合法：${p.name}`);
                        const isArchiveMember = memberId && p.member_price != null && !cappedMember
                            && given.eq(new decimal_js_1.default(p.member_price));
                        const isLegacyArchive = !isArchiveMember && given.lt(basePrice)
                            && ((archiveSale != null && given.eq(new decimal_js_1.default(archiveSale)))
                                || (archiveMember != null && given.eq(new decimal_js_1.default(archiveMember))));
                        if (!given.eq(basePrice) && !isArchiveMember && !isLegacyArchive) {
                            (0, context_1.requirePerm)('pos:price', '离线单改价');
                            if (basePrice.gt(0)) {
                                const diffRate = given.minus(basePrice).abs().div(basePrice).mul(HUNDRED);
                                if (limits.maxPriceChangeRate <= 0) {
                                    throw new result_1.BizException(result_1.Code.FORBIDDEN, `当前角色不允许改价：${p.name}`);
                                }
                                if (diffRate.gt(limits.maxPriceChangeRate)) {
                                    throw new result_1.BizException(result_1.Code.FORBIDDEN, `「${p.name}」离线单改价幅度 ${diffRate.toDecimalPlaces(2)}% 超过角色上限 ${limits.maxPriceChangeRate}%`);
                                }
                            }
                            price = given;
                        }
                        else if (isLegacyArchive && !given.eq(basePrice)) {
                            price = given;
                            legacyPriceNotes.push(`${p.name} 按缓存旧价 ${given.toFixed(2)}（门店现价 ${basePrice.toFixed(2)}）`);
                        }
                    }
                    const rate = it.discountRate != null ? new decimal_js_1.default(it.discountRate) : HUNDRED;
                    if (rate.lt(HUNDRED)) {
                        (0, context_1.requirePerm)('pos:discount', '离线单打折');
                        if (rate.lte(0))
                            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `折扣率必须大于 0：${p.name}`);
                        if (limits.maxDiscountRate > 0 && rate.lt(limits.maxDiscountRate)) {
                            throw new result_1.BizException(result_1.Code.FORBIDDEN, `「${p.name}」离线单折扣 ${rate.toDecimalPlaces(2)}% 低于角色允许的最低折扣 ${limits.maxDiscountRate}%`);
                        }
                    }
                    if (!costMode)
                        costMode = await (0, stock_cost_1.readStockCostMode)(tx, storeId);
                    const stockCost = await (0, stock_cost_1.stockCostOf)(tx, storeId, Number(p.id), costMode);
                    const cost = stockCost ?? new decimal_js_1.default(p.cost_price ?? 0);
                    if (cost.gt(0) && price.lt(cost)) {
                        (0, context_1.requirePerm)('pos:price:below-cost', '离线单低于成本价销售');
                        if (!limits.allowBelowCost)
                            throw new result_1.BizException(result_1.Code.FORBIDDEN, `当前角色不允许低于成本价销售：${p.name}`);
                    }
                    const subtotal = price.mul(qty).mul(rate).div(HUNDRED).toDecimalPlaces(2);
                    original = original.add(subtotal);
                    totalQty += qty.toNumber();
                    lines.push({ product: p, qty, price, rate, subtotal, cost: cost.gt(0) ? cost.toFixed(2) : null });
                }
                if (!lines.length)
                    throw new result_1.BizException(result_1.Code.CART_EMPTY, '离线单明细为空');
                const discount = new decimal_js_1.default(payload?.discountAmount ?? 0);
                if (!discount.isFinite() || discount.lt(0))
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '优惠金额不能为负数');
                if (discount.gt(0)) {
                    (0, context_1.requirePerm)('pos:discount', '离线单整单折扣');
                    if (original.gt(0)) {
                        const afterRate = original.sub(discount).div(original).mul(HUNDRED);
                        if (limits.maxDiscountRate > 0 && afterRate.lt(limits.maxDiscountRate)) {
                            throw new result_1.BizException(result_1.Code.FORBIDDEN, `离线单整单折扣 ${afterRate.toDecimalPlaces(2)}% 低于角色允许的最低折扣 ${limits.maxDiscountRate}%`);
                        }
                    }
                }
                const rounding = new decimal_js_1.default(payload?.roundingAmount ?? 0);
                if (!rounding.isFinite())
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '抹零金额不合法');
                if (rounding.lt(0)) {
                    const rule = await (0, rounding_1.readRoundingRule)(this.db, storeId);
                    const carryAllowed = rule.enabled && (Number(rule.mode) === 3 || Number(rule.mode) === 4);
                    if (!carryAllowed)
                        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '抹零金额不能为负数');
                }
                if (rounding.gt(0))
                    (0, context_1.requirePerm)('pos:rounding', '离线单抹零');
                let pointsUsed = Math.max(0, Math.floor(Number(payload?.pointsUsed ?? 0)));
                let pointsAmount = new decimal_js_1.default(0);
                let pointsRate = new decimal_js_1.default(0.01);
                if (pointsUsed > 0) {
                    (0, context_1.requirePerm)('pos:points', '离线单积分抵扣');
                    if (!memberId)
                        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '使用积分抵扣需先识别会员');
                    pointsRate = await this.configNumber(tx, 'points_deduct_rate', 0.01);
                    const cur = await tx.one('SELECT points FROM member WHERE id=? AND is_deleted=0', [memberId]);
                    if (!cur)
                        throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
                    const avail = Math.max(0, Math.floor(Number(cur.points ?? 0)));
                    if (avail < pointsUsed) {
                        if (!force)
                            throw new result_1.BizException(result_1.Code.POINTS_NOT_ENOUGH, '会员积分不足，离线单无法同步');
                        pointsUsed = avail;
                    }
                    pointsAmount = new decimal_js_1.default(pointsUsed).mul(pointsRate).toDecimalPlaces(2);
                }
                const payable = original.sub(discount).sub(rounding).sub(pointsAmount).toDecimalPlaces(2);
                if (payable.lte(0))
                    throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, '应收金额必须大于0');
                const orderId = await tx.insert('sales_order', {
                    store_id: storeId,
                    order_no: this.seq.ticketNo(storeId),
                    external_no: externalNo,
                    shift_id: payload?.shiftId ?? null,
                    cashier_id: user.userId,
                    member_id: memberId,
                    order_type: payload?.orderType ?? 1,
                    source: payload?.source ?? 'POS-OFFLINE',
                    total_qty: totalQty,
                    original_amount: original.toString(),
                    discount_amount: discount.toString(),
                    rounding_amount: rounding.toString(),
                    payable_amount: payable.toString(),
                    refunded_amount: '0.00',
                    points_used: pointsUsed,
                    points_amount: pointsAmount.toString(),
                    points_rate: pointsRate.toString(),
                    status: 2,
                    sync_status: 1,
                    remark: (() => {
                        const base = String(payload?.remark ?? '离线订单同步');
                        const tip = legacyPriceNotes.length
                            ? `；缓存旧价：${Array.from(new Set(legacyPriceNotes)).slice(0, 3).join('、')}`
                            : '';
                        const txt = base + tip;
                        return force ? `${txt}（强制同步）`.slice(0, 200) : txt.slice(0, 200);
                    })(),
                    created_at: bizTime,
                });
                for (const l of lines) {
                    await tx.insert('sales_order_item', {
                        order_id: orderId, store_id: storeId, product_id: l.product.id,
                        product_name: l.product.name, barcode: l.product.barcode ?? null,
                        qty: l.qty.toString(), unit_price: l.price.toString(), discount_rate: l.rate.toString(),
                        subtotal: l.subtotal.toString(), cost_price: l.cost ?? null,
                        is_presale: l.product.is_presale ?? 0, refund_qty: '0.000',
                    });
                }
                const payNo = this.seq.payNo();
                const payId = await tx.insert('sales_payment', {
                    store_id: storeId, order_id: orderId, pay_no: payNo,
                    channel: payload?.channel ?? 'cash',
                    channel_trade_no: payload?.channelTradeNo ?? null,
                    amount: payable.toString(), refunded_amount: '0.00', status: 1, paid_at: bizTime,
                });
                const allowNegative = force ? true : await (0, store_policy_1.allowNegativeForStore)(this.db, storeId, this.rules);
                const itemRows = await tx.query('SELECT * FROM sales_order_item WHERE order_id=?', [orderId]);
                const deducted = await this.invCore.deduct(tx, storeId, itemRows, allowNegative);
                const orderNo = (await tx.one('SELECT order_no FROM sales_order WHERE id=?', [orderId]))?.order_no;
                await this.invCore.writeSalesOutbound(tx, storeId, orderNo, deducted);
                await tx.update('sales_order', orderId, {
                    status: 2, payment_method: payload?.channel ?? 'cash',
                    paid_amount: payable.toString(), change_amount: '0.00',
                    refunded_amount: '0.00', paid_at: bizTime,
                });
                if (memberId) {
                    const member = await tx.one('SELECT id, points FROM member WHERE id=? AND is_deleted=0 FOR UPDATE', [memberId]);
                    if (!member)
                        throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
                    let points = Number(member.points ?? 0);
                    if (pointsUsed > 0) {
                        if (points < pointsUsed)
                            throw new result_1.BizException(result_1.Code.POINTS_NOT_ENOUGH, '会员积分不足，离线单无法同步');
                        points -= pointsUsed;
                        await tx.insert('member_account_log', {
                            store_id: storeId, member_id: memberId,
                            account_type: 2, change_type: 2, amount: null, points: -pointsUsed, times: null,
                            balance_after: null, points_after: points, related_no: orderNo,
                            remark: '积分抵扣（离线单）', created_at: bizTime,
                        });
                    }
                    const earnRate = await this.configNumber(tx, 'points_earn_rate', 1);
                    const earn = payable.mul(earnRate).floor().toNumber();
                    if (earn > 0) {
                        points += earn;
                        await tx.insert('member_account_log', {
                            store_id: storeId, member_id: memberId,
                            account_type: 2, change_type: 3, amount: null, points: earn, times: null,
                            balance_after: null, points_after: points, related_no: orderNo,
                            remark: '消费积分（离线单）', created_at: bizTime,
                        });
                    }
                    await tx.execute('UPDATE member SET total_consumption=total_consumption+?, points=? WHERE id=?', [payable.toNumber(), points, memberId]);
                }
                payInfo = {
                    payId: Number(payId), payNo, orderNo,
                    payable: payable.toString(),
                    memberId,
                };
            });
            if (payInfo) {
                const info = payInfo;
                await this.fin.post((0, fin_rules_1.entriesOfPayment)({
                    id: info.payId,
                    payNo: info.payNo,
                    orderNo: info.orderNo,
                    storeId,
                    memberId: info.memberId,
                    channel: String(payload?.channel ?? 'cash'),
                    amount: info.payable,
                    paidAt: bizTime,
                })).catch(() => null);
            }
        }
        finally {
            this.cache.unlock(lockKey);
        }
    }
    pickBizTime(payload) {
        const raw = payload?.bizTime ?? payload?.createdAt ?? payload?.paidAt ?? payload?.paid_at;
        if (!raw)
            return new Date();
        const d = new Date(raw);
        if (Number.isNaN(d.getTime()))
            return new Date();
        const now = Date.now();
        const min = now - 30 * 24 * 3600 * 1000;
        if (d.getTime() > now + 5 * 60 * 1000)
            return new Date();
        if (d.getTime() < min)
            return new Date(min);
        return d;
    }
    async configNumber(db, key, fallback) {
        const row = await db.one('SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=? LIMIT 1', [key]);
        const v = Number(row?.config_value);
        return new decimal_js_1.default(Number.isFinite(v) ? v : fallback);
    }
    async status(externalNo) {
        const storeId = (0, context_1.currentStoreId)();
        if (externalNo) {
            return this.db.query(`SELECT external_no, sync_status, fail_reason, synced_at, created_at FROM sync_offline_order
         WHERE external_no=? AND store_id=?`, [externalNo, storeId]);
        }
        return this.db.query('SELECT sync_status, COUNT(*) c FROM sync_offline_order WHERE store_id=? GROUP BY sync_status', [storeId]);
    }
};
exports.SyncService = SyncService;
exports.SyncService = SyncService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        cache_1.CacheService,
        sequence_1.SequenceService,
        product_rules_1.ProductRulesService,
        inventory_core_service_1.InventoryCoreService,
        fin_service_1.FinService])
], SyncService);
//# sourceMappingURL=sync.service.js.map