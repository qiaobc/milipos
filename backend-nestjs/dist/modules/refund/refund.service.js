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
exports.RefundService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const cache_1 = require("../../infra/cache");
const sequence_1 = require("../../infra/sequence");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const payment_service_1 = require("../payment/payment.service");
const operation_log_service_1 = require("../system/operation-log.service");
const member_balance_1 = require("../../common/member-balance");
const doc_flow_1 = require("../../common/doc-flow");
const fin_service_1 = require("../fin/fin.service");
const channel_1 = require("../../common/channel");
const batch_service_1 = require("../supply/batch.service");
const AUTO_AUDIT = process.env.REFUND_AUTO_AUDIT !== 'false';
let RefundService = class RefundService {
    db;
    cache;
    seq;
    payment;
    opLog;
    fin;
    batch;
    constructor(db, cache, seq, payment, opLog, fin, batch) {
        this.db = db;
        this.cache = cache;
        this.seq = seq;
        this.payment = payment;
        this.opLog = opLog;
        this.fin = fin;
        this.batch = batch;
    }
    async refundable(orderId) {
        const o = await this.db.one('SELECT paid_amount, refunded_amount, store_id FROM sales_order WHERE id=?', [orderId]);
        if (!o)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '订单不存在');
        (0, context_1.assertStoreAccess)(o.store_id);
        return new decimal_js_1.default(o.paid_amount ?? 0).sub(o.refunded_amount ?? 0).toDecimalPlaces(2).toNumber();
    }
    async apply(body) {
        (0, context_1.requirePerm)('pos:refund', '退款');
        const orderId = Number(body.orderId);
        const extNo = body.externalRefundNo;
        if (!extNo)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '退款单号不能为空');
        const exist = await this.db.one('SELECT * FROM sales_refund WHERE external_refund_no=? LIMIT 1', [extNo]);
        if (exist)
            return this.detail(exist.id);
        const order = await this.db.one('SELECT * FROM sales_order WHERE id=?', [orderId]);
        if (!order || order.status !== 2)
            throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, '订单不可退款');
        (0, context_1.assertStoreAccess)(order.store_id);
        const remain = new decimal_js_1.default(order.paid_amount ?? 0).sub(order.refunded_amount ?? 0);
        const paidRatio = new decimal_js_1.default(order.payable_amount ?? 0).gt(0)
            ? new decimal_js_1.default(order.paid_amount ?? 0).div(new decimal_js_1.default(order.payable_amount)) : new decimal_js_1.default(1);
        let amount;
        let refundItems = [];
        if (body.refundType === 1) {
            amount = remain;
            const items = await this.db.query('SELECT * FROM sales_order_item WHERE order_id=?', [orderId]);
            const refundedMap = new Map();
            const prevItems = await this.db.query(`SELECT ri.order_item_id, SUM(ri.amount) amt FROM sales_refund_item ri
         JOIN sales_refund r ON r.id=ri.refund_id AND r.status IN (2,4,5)
         WHERE r.order_id=? GROUP BY ri.order_item_id`, [orderId]);
            for (const p of prevItems)
                refundedMap.set(p.order_item_id, new decimal_js_1.default(p.amt ?? 0));
            refundItems = items.map((i) => ({
                order_item_id: i.id, product_id: i.product_id, product_name: i.product_name,
                refund_qty: new decimal_js_1.default(i.qty).sub(i.refund_qty ?? 0).toString(),
                unit_price: i.unit_price,
                amount: decimal_js_1.default.max(new decimal_js_1.default(i.subtotal).mul(paidRatio).sub(refundedMap.get(i.id) ?? 0).toDecimalPlaces(2), new decimal_js_1.default(0)).toString(),
            }));
        }
        else {
            if (!body.items?.length)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '部分退需提供明细');
            amount = new decimal_js_1.default(0);
            for (const it of body.items) {
                const oi = await this.db.one('SELECT * FROM sales_order_item WHERE id=? AND order_id=?', [it.orderItemId, orderId]);
                if (!oi)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '退款明细对应的订单项不存在');
                const canRefund = new decimal_js_1.default(oi.qty).sub(oi.refund_qty ?? 0);
                const qty = new decimal_js_1.default(it.refundQty);
                if (qty.lte(0) || qty.gt(canRefund))
                    throw new result_1.BizException(result_1.Code.REFUND_AMOUNT_EXCEED, '退款数量超出可退范围');
                const unitPaid = new decimal_js_1.default(oi.subtotal).mul(paidRatio).div(new decimal_js_1.default(oi.qty));
                const amt = unitPaid.mul(qty).toDecimalPlaces(2);
                refundItems.push({
                    order_item_id: oi.id, product_id: oi.product_id, product_name: oi.product_name,
                    refund_qty: qty.toString(), unit_price: oi.unit_price, amount: amt.toString(),
                });
                amount = amount.add(amt);
            }
        }
        const stockOnlyRefund = amount.lte(0);
        if (amount.lt(0) || amount.gt(remain))
            throw new result_1.BizException(result_1.Code.REFUND_AMOUNT_EXCEED, '退款金额超出可退金额');
        if (stockOnlyRefund && Number(body.refundType) !== 1) {
            throw new result_1.BizException(result_1.Code.REFUND_AMOUNT_EXCEED, '退款金额必须大于 0（0 元单只能整单退库存）');
        }
        const autoAudit = AUTO_AUDIT && (0, context_1.hasPerm)('pos:refund:audit');
        const refundNo = this.seq.refundNo();
        const status = autoAudit ? 2 : 1;
        const pointsRefund = new decimal_js_1.default(order.paid_amount ?? 0).gt(0)
            ? new decimal_js_1.default(order.points_used ?? 0).mul(amount).div(new decimal_js_1.default(order.paid_amount)).floor().toNumber() : 0;
        const refundId = await this.db.transaction(async (tx) => {
            const locked = await tx.one('SELECT paid_amount, refunded_amount FROM sales_order WHERE id=? FOR UPDATE', [orderId]);
            const pending = await tx.one(`SELECT COALESCE(SUM(amount),0) s FROM sales_refund
          WHERE order_id=? AND status IN (1,2,4)`, [orderId]);
            const remainNow = new decimal_js_1.default(locked?.paid_amount ?? 0)
                .sub(locked?.refunded_amount ?? 0).sub(pending?.s ?? 0);
            if (amount.gt(remainNow)) {
                const inflight = await tx.one(`SELECT refund_no, status, amount FROM sales_refund
            WHERE order_id=? AND status IN (1,2,4) ORDER BY id DESC LIMIT 1`, [orderId]);
                if (inflight && remainNow.lte(0)) {
                    const stage = Number(inflight.status) === 1 ? '待审核'
                        : Number(inflight.status) === 2 ? '已通过未执行' : '通道处理中';
                    throw new result_1.BizException(result_1.Code.REFUND_AMOUNT_EXCEED, `该单已有在途退款单 ${inflight.refund_no}（${stage}，¥${Number(inflight.amount).toFixed(2)}），`
                        + '请到「退款管理」审核/执行这一张，不要重复申请');
                }
                throw new result_1.BizException(result_1.Code.REFUND_AMOUNT_EXCEED, `退款金额超出可退金额（含在途退款，最多可退 ¥${decimal_js_1.default.max(remainNow, 0).toFixed(2)}）`);
            }
            const id = await tx.insert('sales_refund', {
                store_id: order.store_id, refund_no: refundNo, external_refund_no: extNo,
                order_id: orderId, payment_id: null,
                refund_type: body.refundType === 1 ? 1 : 2,
                amount: amount.toString(), reason: body.reason ?? null,
                channel: order.payment_method ?? 'cash',
                points_refund: pointsRefund,
                status, audit_by: autoAudit ? (0, context_1.currentUser)().userId : null,
                audit_time: autoAudit ? new Date() : null,
                operator_id: (0, context_1.currentUser)().userId, created_at: new Date(),
            });
            for (const ri of refundItems) {
                await tx.insert('sales_refund_item', { ...ri, refund_id: id, refund_no: refundNo });
            }
            return id;
        });
        await (0, doc_flow_1.logDocTransition)(this.db, {
            kind: 'sales_refund',
            docNo: refundNo,
            docId: refundId,
            action: autoAudit ? 'approve' : 'submit',
            from: autoAudit ? 'submitted' : 'draft',
            to: autoAudit ? 'approved' : 'submitted',
            reason: autoAudit ? '申请时自动审核通过' : '提交退款申请',
            operatorId: (0, context_1.currentUser)().userId ?? null,
            operatorName: (0, context_1.currentUser)().realName || (0, context_1.currentUser)().username || '',
            storeId: Number(order.store_id || 0),
            source: 'legacy',
        });
        await this.opLog.write({
            module: 'POS', operation: autoAudit ? '退款并自动审核' : '申请退款（待审核）',
            params: { refundNo, orderNo: order.order_no, amount: amount.toString(), refundType: body.refundType, pointsRefund },
        });
        if (autoAudit)
            return this.execute(refundId);
        return this.detail(refundId);
    }
    async audit(id, pass, reason) {
        (0, context_1.requirePerm)('pos:refund:audit', '审核退款');
        const r = await this.db.one('SELECT * FROM sales_refund WHERE id=?', [id]);
        if (!r)
            throw new result_1.BizException(result_1.Code.REFUND_NOT_FOUND, '退款单不存在');
        (0, context_1.assertStoreAccess)(r.store_id);
        if (r.status !== 1)
            throw new result_1.BizException(result_1.Code.REFUND_STATUS_ERROR, '退款单状态不允许审核');
        await this.db.update('sales_refund', id, {
            status: pass ? 2 : 3,
            audit_by: (0, context_1.currentUser)().userId, audit_time: new Date(),
            fail_reason: pass ? null : (reason ?? '审核拒绝'),
        });
        await (0, doc_flow_1.logDocTransition)(this.db, {
            kind: 'sales_refund',
            docNo: String(r.refund_no),
            docId: id,
            action: pass ? 'approve' : 'void',
            from: 'submitted',
            to: pass ? 'approved' : 'voided',
            reason: pass ? '审核通过' : (reason ?? '审核拒绝'),
            operatorId: (0, context_1.currentUser)().userId ?? null,
            operatorName: (0, context_1.currentUser)().realName || (0, context_1.currentUser)().username || '',
            storeId: Number(r.store_id || 0),
            source: 'legacy',
        });
        await this.opLog.write({
            module: 'POS', operation: pass ? '审核通过退款' : '审核拒绝退款',
            params: { refundId: id, refundNo: r.refund_no, amount: r.amount, reason: reason ?? null },
        });
        return pass ? this.execute(id) : this.detail(id);
    }
    async execute(id) {
        if (!(0, context_1.hasPerm)('pos:refund') && !(0, context_1.hasPerm)('pos:refund:audit')) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '无操作权限：执行退款，请联系店长授权');
        }
        const lockKey = `pos:refund:lock:${id}`;
        if (!this.cache.tryLock(lockKey, 15000))
            throw new result_1.BizException(result_1.Code.IDEMPOTENT_CONFLICT, '退款正在处理中');
        try {
            const prep = await this.prepareRefund(id);
            if (prep.done)
                return this.detail(id);
            const r = prep.r;
            const channelResult = await this.runChannelRefunds(id, r, prep.needChannel);
            await this.db.transaction(async (tx) => {
                const cur = await tx.one('SELECT * FROM sales_refund WHERE id=? FOR UPDATE', [id]);
                if (!cur || cur.status === 5)
                    return;
                if (channelResult.status === 'PROCESSING') {
                    await tx.update('sales_refund', id, {
                        status: 4,
                        channel: cur.channel,
                        channel_refund_no: channelResult.channelRefundNo ?? cur.channel_refund_no ?? null,
                        fail_reason: '通道退款处理中，待通道确认后重新执行（此期间不要手工改单）',
                    });
                    return;
                }
                const order = await tx.one('SELECT * FROM sales_order WHERE id=? FOR UPDATE', [r.order_id]);
                if (!order)
                    throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '订单不存在');
                const amount = new decimal_js_1.default(cur.amount);
                let planRows = await tx.query('SELECT * FROM sales_refund_payment WHERE refund_id=? ORDER BY id FOR UPDATE', [id]);
                if (!planRows.length) {
                    planRows = await this.buildRefundPlan(tx, order, id, cur.refund_no, amount);
                }
                planRows = planRows.map((x) => ({ ...x, channel: (0, channel_1.normalizeChannel)(x.channel), amount: new decimal_js_1.default(x.amount ?? 0) }));
                const newRefunded = new decimal_js_1.default(order.refunded_amount ?? 0).add(amount);
                if (newRefunded.gt(new decimal_js_1.default(order.paid_amount ?? 0))) {
                    throw new result_1.BizException(result_1.Code.REFUND_AMOUNT_EXCEED, '退款金额超出订单实付，已拦截');
                }
                await this.restoreRefundStock(tx, id, order, r);
                const fullRefund = newRefunded.gte(new decimal_js_1.default(order.paid_amount ?? 0));
                await tx.update('sales_order', order.id, {
                    refunded_amount: newRefunded.toString(),
                    status: fullRefund ? 3 : order.status,
                });
                if (fullRefund) {
                    if (Number(order.coupon_instance_id) > 0) {
                        await tx.execute(`UPDATE coupon_instance SET status=1, used_at=NULL, order_id=NULL, order_no=NULL, used_store_id=NULL
                WHERE id=? AND status=2 AND order_id=?`, [order.coupon_instance_id, order.id]);
                    }
                    if (Number(order.coupon_code_id) > 0) {
                        await tx.execute(`UPDATE coupon_code SET status=1, used_at=NULL, order_id=NULL, order_no=NULL, used_store_id=NULL
                WHERE id=? AND status=2 AND order_id=?`, [order.coupon_code_id, order.id]);
                    }
                }
                await this.revertMemberOnRefund(tx, order, r, planRows, amount);
                for (const row of planRows) {
                    const payRow = await tx.one('SELECT * FROM sales_payment WHERE id=? FOR UPDATE', [row.payment_id]);
                    if (!payRow)
                        continue;
                    const refunded = new decimal_js_1.default(payRow.refunded_amount ?? 0).add(row.amount);
                    const fullyRefunded = refunded.gte(new decimal_js_1.default(payRow.amount ?? 0).sub(new decimal_js_1.default('0.005')));
                    await tx.update('sales_payment', payRow.id, {
                        refunded_amount: refunded.toDecimalPlaces(2).toString(),
                        status: fullyRefunded ? 3 : 4,
                    });
                }
                const mainRow = planRows.length
                    ? planRows.reduce((a, b) => (b.amount.gt(a.amount) ? b : a))
                    : null;
                const channelRefNos = planRows
                    .map((x) => x.channel_refund_no)
                    .filter(Boolean)
                    .join(',')
                    .slice(0, 100);
                const opUserId = Number((0, context_1.currentUser)().userId || 0);
                const opShift = opUserId
                    ? await tx.one(`SELECT id FROM cashier_shift WHERE store_id=? AND cashier_id=? AND status=1 ORDER BY id DESC LIMIT 1`, [Number(cur.store_id || 0), opUserId])
                    : null;
                await tx.update('sales_refund', id, {
                    status: channelResult.status === 'PROCESSING' ? 4 : 5,
                    channel: mainRow?.channel ?? cur.channel,
                    payment_id: mainRow?.payment_id ?? null,
                    channel_refund_no: channelRefNos
                        || channelResult.channelRefundNo
                        || (channelResult.status === 'PROCESSING' ? `PENDING-${cur.refund_no}` : cur.channel_refund_no ?? null),
                    refunded_at: new Date(),
                    ...(opShift ? { shift_id: Number(opShift.id) } : {}),
                });
                await (0, doc_flow_1.logDocTransition)(tx, {
                    kind: 'sales_refund',
                    docNo: String(cur.refund_no),
                    docId: id,
                    action: channelResult.status === 'PROCESSING' ? 'approve' : 'complete',
                    from: 'approved',
                    to: channelResult.status === 'PROCESSING' ? 'approved' : 'completed',
                    reason: channelResult.status === 'PROCESSING' ? '通道处理中，等待回调' : '退款已完成',
                    operatorId: (0, context_1.currentUser)().userId ?? null,
                    operatorName: (0, context_1.currentUser)().realName || (0, context_1.currentUser)().username || '',
                    storeId: Number(cur.store_id || 0),
                    source: 'legacy',
                });
            });
            void this.fin.syncRefundOf(id).catch(() => null);
            return this.detail(id);
        }
        catch (e) {
            const msg = String(e?.message ?? e ?? '退款失败').slice(0, 300);
            if (e instanceof result_1.BizException && e.code === result_1.Code.REFUND_CHANNEL_FAILED) {
                await this.db.update('sales_refund', id, { status: 6, fail_reason: e.message });
            }
            else {
                await this.db.update('sales_refund', id, { status: 6, fail_reason: msg })
                    .catch(() => null);
            }
            throw e;
        }
        finally {
            this.cache.unlock(lockKey);
        }
    }
    async detail(id) {
        const r = await this.db.one('SELECT * FROM sales_refund WHERE id=?', [id]);
        if (!r)
            throw new result_1.BizException(result_1.Code.REFUND_NOT_FOUND, '退款单不存在');
        (0, context_1.assertStoreAccess)(r.store_id);
        const items = await this.db.query('SELECT * FROM sales_refund_item WHERE refund_id=?', [id]);
        return this.vo(r, items);
    }
    async byExternal(extNo) {
        const r = await this.db.one('SELECT * FROM sales_refund WHERE external_refund_no=? LIMIT 1', [extNo]);
        if (!r)
            throw new result_1.BizException(result_1.Code.REFUND_NOT_FOUND, '退款单不存在');
        return this.detail(r.id);
    }
    async list(status, page = 1, size = 20) {
        const where = ['1=1'];
        const params = [];
        const scoped = (0, context_1.currentStoreId)();
        if (scoped > 0) {
            where.push('store_id=?');
            params.push(scoped);
        }
        const scopeIds = (0, context_1.storeScopeIds)();
        if (scopeIds) {
            where.push('store_id IN (?)');
            params.push(scopeIds);
        }
        if (status != null) {
            where.push('status=?');
            params.push(status);
        }
        const w = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM sales_refund WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT * FROM sales_refund WHERE ${w} ORDER BY created_at DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return { records: rows.map((r) => this.vo(r, [])), total, page, size };
    }
    async prepareRefund(id) {
        return this.db.transaction(async (tx) => {
            const r0 = await tx.one('SELECT * FROM sales_refund WHERE id=? FOR UPDATE', [id]);
            if (!r0)
                throw new result_1.BizException(result_1.Code.REFUND_NOT_FOUND, '退款单不存在');
            (0, context_1.assertStoreAccess)(r0.store_id);
            if (r0.status === 5)
                return { done: true };
            if (r0.status !== 2 && r0.status !== 4) {
                throw new result_1.BizException(result_1.Code.REFUND_STATUS_ERROR, '退款单状态不允许执行');
            }
            const order0 = await tx.one('SELECT * FROM sales_order WHERE id=? FOR UPDATE', [r0.order_id]);
            if (!order0)
                throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '订单不存在');
            const newRefunded = new decimal_js_1.default(order0.refunded_amount ?? 0).add(r0.amount);
            if (newRefunded.gt(new decimal_js_1.default(order0.paid_amount ?? 0))) {
                throw new result_1.BizException(result_1.Code.REFUND_AMOUNT_EXCEED, '退款金额超出订单实付，已拦截');
            }
            if (r0.status === 2)
                await tx.update('sales_refund', id, { status: 4 });
            let plan = await tx.query('SELECT * FROM sales_refund_payment WHERE refund_id=? ORDER BY id', [id]);
            if (!plan.length) {
                plan = await this.buildRefundPlan(tx, order0, id, r0.refund_no, new decimal_js_1.default(r0.amount));
            }
            const pend = plan.filter((x) => Number(x.status) !== 1);
            return { done: false, needChannel: pend.length > 0, r: r0, orderNo: order0.order_no, plan };
        });
    }
    async runChannelRefunds(id, r, needChannel) {
        let channelResult = { status: 'SUCCESS' };
        if (needChannel) {
            const rows = await this.db.query('SELECT * FROM sales_refund_payment WHERE refund_id=? ORDER BY id', [id]);
            let anyProcessing = false;
            for (const row of rows) {
                if (Number(row.status) === 1) {
                    channelResult = { status: 'SUCCESS', channelRefundNo: row.channel_refund_no };
                    continue;
                }
                if (Number(row.status) === 3) {
                    const idem = `${r.refund_no}-${row.id}`;
                    let q = await this.payment.channelQueryRefund(row.channel, idem, Number(r.store_id) || 0);
                    if (q.status === 'FAILED' && row.channel_refund_no && String(row.channel_refund_no) !== idem) {
                        q = await this.payment.channelQueryRefund(row.channel, String(row.channel_refund_no), Number(r.store_id) || 0);
                    }
                    if (q.status === 'SUCCESS') {
                        await this.db.execute('UPDATE sales_refund_payment SET status=1, channel_refund_no=?, fail_reason=NULL WHERE id=?', [q.channelRefundNo ?? row.channel_refund_no ?? null, row.id]);
                        channelResult = { status: 'SUCCESS', channelRefundNo: q.channelRefundNo ?? row.channel_refund_no };
                        continue;
                    }
                    if (q.status === 'FAILED') {
                        await this.db.execute('UPDATE sales_refund_payment SET status=2, fail_reason=? WHERE id=?', [String(q.message ?? '通道退款查询为失败').slice(0, 200), row.id]);
                        throw new result_1.BizException(result_1.Code.REFUND_CHANNEL_FAILED, `通道退款未成功（${row.channel} ¥${Number(row.amount).toFixed(2)}）：${q.message ?? '查询结果为失败'}，请人工核对后再重试`);
                    }
                    anyProcessing = true;
                    channelResult = { status: 'PROCESSING', channelRefundNo: row.channel_refund_no };
                    continue;
                }
                const one = await this.payment.channelRefund(row.channel, row.channel_trade_no ?? '', `${r.refund_no}-${row.id}`, String(row.amount), Number(r.store_id) || 0);
                if (one.status === 'FAILED') {
                    await this.db.execute('UPDATE sales_refund_payment SET status=2, fail_reason=? WHERE id=?', [String(one.message ?? '通道退款失败').slice(0, 200), row.id]);
                    throw new result_1.BizException(result_1.Code.REFUND_CHANNEL_FAILED, `通道退款失败（${row.channel} ¥${Number(row.amount).toFixed(2)}）：${one.message ?? ''}`);
                }
                if (one.status === 'PROCESSING')
                    anyProcessing = true;
                await this.db.execute('UPDATE sales_refund_payment SET status=?, channel_refund_no=?, fail_reason=NULL WHERE id=?', [one.status === 'PROCESSING' ? 3 : 1, one.channelRefundNo ?? null, row.id]);
                channelResult = { status: one.status, channelRefundNo: one.channelRefundNo };
            }
            if (anyProcessing) {
                channelResult = { status: 'PROCESSING', channelRefundNo: channelResult.channelRefundNo };
            }
        }
        return channelResult;
    }
    async restoreRefundStock(tx, id, order, r) {
        const refundItems = await tx.query('SELECT * FROM sales_refund_item WHERE refund_id=? FOR UPDATE', [id]);
        const batchMethod = await this.batch.method(tx);
        const restored = [];
        for (const ri of refundItems) {
            const oi = await tx.one('SELECT * FROM sales_order_item WHERE id=? AND order_id=? FOR UPDATE', [ri.order_item_id, r.order_id]);
            if (!oi)
                continue;
            const qty = new decimal_js_1.default(ri.refund_qty ?? 0);
            const segRows = await tx.query(`SELECT co.warehouse_id, ci.batch_no, ci.qty, ci.cost_price
           FROM stock_change_order co
           JOIN stock_change_item ci ON ci.change_id=co.id
          WHERE co.related_no=? AND co.type=3 AND ci.product_id=?
          ORDER BY co.id ASC, ci.id ASC`, [order.order_no, ri.product_id]);
            const segments = segRows.map((s) => ({
                warehouseId: Number(s.warehouse_id ?? 0) || 0,
                batchNo: s.batch_no ? String(s.batch_no) : null,
                qty: new decimal_js_1.default(s.qty ?? 0),
                price: new decimal_js_1.default(s.cost_price ?? 0),
            }));
            const fallbackWh = segments.length
                ? segments[0].warehouseId
                : await this.defaultWarehouseId(tx, order.store_id);
            const alloc = this.batch.allocBack(segments, qty, new decimal_js_1.default(oi.refund_qty ?? 0), {
                warehouseId: fallbackWh, price: new decimal_js_1.default(oi.cost_price ?? 0),
            });
            const byWh = new Map();
            for (const a of alloc)
                byWh.set(a.warehouseId, (byWh.get(a.warehouseId) ?? new decimal_js_1.default(0)).add(a.qty));
            for (const [wh, q] of byWh) {
                const up = await tx.execute(`INSERT INTO inventory (store_id, warehouse_id, product_id, quantity, locked_quantity, available_quantity, cost_price, safety_stock)
           VALUES (?,?,?,?,0,?,?,0)
           ON DUPLICATE KEY UPDATE quantity=quantity+VALUES(quantity), available_quantity=available_quantity+VALUES(available_quantity)`, [order.store_id, wh, ri.product_id, q.toString(), q.toString(), new decimal_js_1.default(oi.cost_price ?? 0).toString()]);
                if (!up.affectedRows) {
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `退货入库失败：商品 #${ri.product_id} 库存未能回写，已中止退款，请检查库存表`);
                }
            }
            const managed = await this.batch.managed(tx, Number(ri.product_id), batchMethod);
            for (const [idx, a] of alloc.entries()) {
                let batchNo = null;
                if (managed) {
                    batchNo = await this.batch.addBackAtCost(tx, {
                        storeId: Number(order.store_id), warehouseId: a.warehouseId, productId: Number(ri.product_id),
                        batchNo: a.batchNo, qty: a.qty, price: a.price, sourceType: 5, sourceNo: r.refund_no,
                        lineNo: Number(ri.id) * 10 + idx + 1,
                    });
                }
                restored.push({ ri, oi, warehouseId: a.warehouseId, batchNo, qty: a.qty, price: a.price });
            }
            await tx.update('sales_order_item', oi.id, {
                refund_qty: new decimal_js_1.default(oi.refund_qty ?? 0).add(ri.refund_qty).toString(),
            });
        }
        const byWarehouse = new Map();
        for (const x of restored) {
            if (!byWarehouse.has(x.warehouseId))
                byWarehouse.set(x.warehouseId, []);
            byWarehouse.get(x.warehouseId).push(x);
        }
        for (const [warehouseId, group] of byWarehouse) {
            const changeId = await tx.insert('stock_change_order', {
                store_id: order.store_id, change_no: this.seq.orderNo(order.store_id, 'XT'), type: 4,
                warehouse_id: warehouseId, related_no: r.refund_no,
                total_qty: group.reduce((s, x) => s.add(x.qty), new decimal_js_1.default(0)).toDecimalPlaces(3).toNumber(),
                total_amount: group.reduce((s, x) => s.add(x.qty.mul(x.price)), new decimal_js_1.default(0)).toDecimalPlaces(2).toFixed(2),
                status: 2, operator_id: (0, context_1.currentUser)().userId, remark: '销售退单入库', created_at: new Date(),
            });
            for (const x of group) {
                await tx.insert('stock_change_item', {
                    change_id: changeId, store_id: order.store_id, product_id: x.ri.product_id,
                    qty: x.qty.toString(), cost_price: x.price.toDecimalPlaces(2).toString(),
                    amount: x.qty.mul(x.price).toDecimalPlaces(2).toFixed(2),
                    batch_no: x.batchNo ?? null,
                });
            }
        }
    }
    async revertMemberOnRefund(tx, order, r, planRows, amount) {
        if (order.member_id) {
            const m = await tx.one('SELECT id, points FROM member WHERE id=? AND is_deleted=0 FOR UPDATE', [order.member_id]);
            if (m) {
                let pts = Number(m.points ?? 0);
                const backPoints = Number(r.points_refund ?? 0);
                if (backPoints > 0) {
                    pts += backPoints;
                    await tx.insert('member_account_log', {
                        store_id: order.store_id, member_id: order.member_id,
                        account_type: 2, change_type: 2, amount: null, points: backPoints, times: null,
                        balance_after: null, points_after: pts, related_no: r.refund_no,
                        remark: '退款退回抵扣积分', operator_id: (0, context_1.currentUser)().userId ?? null, created_at: new Date(),
                    });
                }
                const earnedRow = await tx.one(`SELECT COALESCE(SUM(points),0) p FROM member_account_log
           WHERE member_id=? AND account_type=2 AND change_type=3 AND related_no=?`, [order.member_id, order.order_no]);
                const earned = Number(earnedRow?.p ?? 0);
                const paid = new decimal_js_1.default(order.paid_amount ?? 0);
                const claw = paid.gt(0) && earned > 0
                    ? new decimal_js_1.default(earned).mul(amount).div(paid).floor().toNumber() : 0;
                const clawReal = Math.min(claw, pts);
                if (clawReal > 0) {
                    pts -= clawReal;
                    await tx.insert('member_account_log', {
                        store_id: order.store_id, member_id: order.member_id,
                        account_type: 2, change_type: 3, amount: null, points: -clawReal, times: null,
                        balance_after: null, points_after: pts, related_no: r.refund_no,
                        remark: '退款扣回消费积分', operator_id: (0, context_1.currentUser)().userId ?? null, created_at: new Date(),
                    });
                }
                await tx.execute('UPDATE member SET total_consumption=GREATEST(total_consumption-?,0), points=? WHERE id=?', [amount.toNumber(), pts, order.member_id]);
            }
            const balanceBack = planRows
                .filter((x) => (0, channel_1.isBalanceChannel)(x.channel))
                .reduce((s, x) => s.add(x.amount), new decimal_js_1.default(0));
            if (balanceBack.gt(0)) {
                await (0, member_balance_1.writeMemberBalance)(tx, {
                    memberId: Number(order.member_id), storeId: Number(order.store_id),
                    amount: balanceBack, changeType: member_balance_1.BALANCE_CHANGE.REFUND,
                    relatedNo: r.refund_no, remark: '储值退款退回',
                    operatorId: (0, context_1.currentUser)().userId ?? null,
                });
            }
        }
    }
    async defaultWarehouseId(db, storeId) {
        const w = await db.one('SELECT id FROM warehouse WHERE store_id=? ORDER BY id LIMIT 1', [storeId]);
        return w?.id ?? 1;
    }
    async buildRefundPlan(tx, order, refundId, refundNo, amount) {
        const pays = await tx.query('SELECT * FROM sales_payment WHERE order_id=? AND status IN (1,4) ORDER BY id', [order.id]);
        if (!pays.length) {
            if (amount.lte(0))
                return [];
            throw new result_1.BizException(result_1.Code.REFUND_STATUS_ERROR, '订单没有可退的支付流水，无法退款');
        }
        const used = await tx.query(`SELECT rp.payment_id, COALESCE(SUM(rp.amount),0) s
         FROM sales_refund_payment rp
         JOIN sales_refund r ON r.id=rp.refund_id
        WHERE r.order_id=? AND rp.refund_id<>? AND r.status IN (1,2,4)
        GROUP BY rp.payment_id`, [order.id, refundId]);
        const usedMap = new Map();
        for (const u of used)
            usedMap.set(Number(u.payment_id), new decimal_js_1.default(u.s ?? 0));
        const free = pays
            .map((p) => ({
            pay: p,
            avail: new decimal_js_1.default(p.amount ?? 0)
                .sub(new decimal_js_1.default(p.refunded_amount ?? 0))
                .sub(usedMap.get(Number(p.id)) ?? new decimal_js_1.default(0))
                .toDecimalPlaces(2),
        }))
            .filter((x) => x.avail.gt(0));
        const totalFree = free.reduce((s, x) => s.add(x.avail), new decimal_js_1.default(0));
        if (totalFree.lt(amount)) {
            throw new result_1.BizException(result_1.Code.REFUND_AMOUNT_EXCEED, `支付渠道可退额度不足（各渠道合计可退 ¥${totalFree.toFixed(2)}，本次需退 ¥${amount.toFixed(2)}）`);
        }
        const plan = [];
        let left = amount;
        free.forEach((x, i) => {
            if (left.lte(0))
                return;
            const isLast = i === free.length - 1;
            let take = isLast ? left : amount.mul(x.avail).div(totalFree).toDecimalPlaces(2);
            if (take.gt(x.avail))
                take = x.avail;
            if (take.gt(left))
                take = left;
            if (take.gt(0)) {
                plan.push({ pay: x.pay, amount: take });
                left = left.sub(take);
            }
        });
        if (left.gt(0) && plan.length) {
            plan[plan.length - 1].amount = plan[plan.length - 1].amount.add(left);
        }
        const rows = [];
        for (const it of plan) {
            const id = await tx.insert('sales_refund_payment', {
                store_id: order.store_id, refund_id: refundId, refund_no: refundNo,
                payment_id: it.pay.id, channel: it.pay.channel,
                channel_trade_no: it.pay.channel_trade_no ?? null,
                amount: it.amount.toString(), status: 0, created_at: new Date(),
            });
            rows.push({
                id, refund_id: refundId, payment_id: it.pay.id, channel: it.pay.channel,
                channel_trade_no: it.pay.channel_trade_no ?? null, amount: it.amount, status: 0,
            });
        }
        return rows;
    }
    vo(r, items) {
        const statusText = ['未知', '申请中', '已通过', '已拒绝', '退款中', '已退款', '退款失败'][r.status] ?? '未知';
        return {
            id: r.id, refundNo: r.refund_no, externalRefundNo: r.external_refund_no,
            orderId: r.order_id, refundType: r.refund_type, amount: Number(r.amount),
            reason: r.reason ?? undefined, channel: r.channel,
            status: r.status, statusText,
            pointsRefund: r.points_refund,
            refundedAt: r.refunded_at ?? undefined, createdAt: r.created_at,
            items: items.map((i) => ({
                orderItemId: i.order_item_id, productName: i.product_name ?? undefined,
                refundQty: Number(i.refund_qty), unitPrice: Number(i.unit_price), amount: Number(i.amount),
            })),
        };
    }
};
exports.RefundService = RefundService;
exports.RefundService = RefundService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        cache_1.CacheService,
        sequence_1.SequenceService,
        payment_service_1.PaymentService,
        operation_log_service_1.OperationLogService,
        fin_service_1.FinService,
        batch_service_1.BatchService])
], RefundService);
//# sourceMappingURL=refund.service.js.map