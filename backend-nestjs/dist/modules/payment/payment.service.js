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
exports.PaymentService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const cache_1 = require("../../infra/cache");
const sequence_1 = require("../../infra/sequence");
const product_rules_1 = require("../../infra/product-rules");
const result_1 = require("../../common/result");
const store_policy_1 = require("../../common/store-policy");
const channel_1 = require("../../common/channel");
const context_1 = require("../../common/context");
const channel_factory_1 = require("./channel.factory");
const organization_service_1 = require("../organization/organization.service");
const inventory_core_service_1 = require("../supply/inventory-core.service");
const points_service_1 = require("../points/points.service");
const taimi_service_1 = require("../taimi/taimi.service");
const taimi_channels_1 = require("../taimi/taimi-channels");
const member_balance_1 = require("../../common/member-balance");
const fin_service_1 = require("../fin/fin.service");
const NOTIFY_CHANNELS = new Set(['jucai', 'congmingpay', 'wechat', 'alipay', 'card']);
let PaymentService = class PaymentService {
    db;
    cache;
    seq;
    channels;
    org;
    rules;
    invCore;
    points;
    taimi;
    fin;
    constructor(db, cache, seq, channels, org, rules, invCore, points, taimi, fin) {
        this.db = db;
        this.cache = cache;
        this.seq = seq;
        this.channels = channels;
        this.org = org;
        this.rules = rules;
        this.invCore = invCore;
        this.points = points;
        this.taimi = taimi;
        this.fin = fin;
    }
    remainOf(order) {
        return new decimal_js_1.default(order.payable_amount ?? 0)
            .sub(new decimal_js_1.default(order.paid_amount ?? 0))
            .toDecimalPlaces(2);
    }
    async createPayment(channel, orderNo, amount, storeId, opts) {
        const order = await this.loadOrderScoped(orderNo, storeId);
        this.assertOrderAmount(order, amount);
        const remain = this.remainOf(order);
        if (remain.lte(0))
            throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, '订单已收满，无需再付款');
        const ch = this.channels.get(channel);
        return ch.createPayment(orderNo, remain.toString(), Number(order.store_id), opts);
    }
    async createQr(channel, orderNo, amount, opts) {
        const ch = this.channels.get(channel);
        if (typeof ch.createQr !== 'function')
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该支付方式不支持二维码支付');
        const order = await this.loadOrderScoped(orderNo, (0, context_1.currentStoreId)());
        this.assertOrderAmount(order, amount);
        const remain = this.remainOf(order);
        if (remain.lte(0))
            throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, '订单已收满，无需再付款');
        return ch.createQr(orderNo, remain.toString(), Number(order.store_id) || 0, opts);
    }
    queryPayment(channel, tradeNo) {
        return this.channels.get(channel).query(tradeNo);
    }
    async loadOrderScoped(orderNo, storeId) {
        if (!orderNo)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '订单号不能为空');
        const order = await this.db.one('SELECT * FROM sales_order WHERE order_no=? LIMIT 1', [orderNo]);
        if (!order)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '订单不存在');
        const me = (0, context_1.currentUser)();
        if (me.isHeadquarters) {
            if (storeId > 0 && Number(order.store_id) !== Number(storeId)) {
                throw new result_1.BizException(result_1.Code.FORBIDDEN, '该订单不属于当前所选门店');
            }
        }
        else if (Number(order.store_id) !== Number((0, context_1.currentStoreId)())) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '该订单不属于本门店，拒绝访问');
        }
        return order;
    }
    assertOrderAmount(order, amount) {
        const payable = new decimal_js_1.default(order.payable_amount);
        const given = new decimal_js_1.default(amount ?? 0);
        if (!given.isFinite() || given.lte(0))
            throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, '支付金额不合法');
        if (given.gt(payable))
            throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, '支付金额超出订单应收金额');
    }
    async resolveFxAmount(channel, amount, extra) {
        const fxAmount = extra?.fxAmount != null ? Number(extra.fxAmount) : NaN;
        if (!Number.isFinite(fxAmount) || fxAmount <= 0)
            return { amount, extra };
        const row = await this.db.one(`SELECT code,name,fx_enabled,fx_currency,fx_rate FROM payment_method
        WHERE UPPER(code)=? AND is_deleted=0 LIMIT 1`, [String(channel || '').toUpperCase()]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '找不到这个收款方式，请刷新后重试');
        if (Number(row.fx_enabled) !== 1) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${row.name}」不是外币收款方式，请按人民币金额收款`);
        }
        const rate = Number(row.fx_rate || 0);
        if (!(rate > 0)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${row.name}」没有设置折算汇率，请先到收付款方式里补上`);
        }
        const cny = new decimal_js_1.default(fxAmount).mul(rate).toDecimalPlaces(2, decimal_js_1.default.ROUND_HALF_UP);
        return {
            amount: cny,
            extra: {
                ...(extra || {}), fxAmount, fxRate: rate,
                fxCurrency: row.fx_currency || '', fxName: row.name,
            },
        };
    }
    async confirmPay(orderId, channel, channelTradeNo, amount, extra) {
        (0, context_1.requirePerm)('pos:sell', '收款确认');
        channel = (0, channel_1.normalizeChannel)(channel);
        const fx = await this.resolveFxAmount(channel, amount, extra);
        amount = fx.amount;
        extra = fx.extra;
        const lockKey = `pos:pay:lock:${orderId}`;
        if (!this.cache.tryLock(lockKey, 10000)) {
            throw new result_1.BizException(result_1.Code.IDEMPOTENT_CONFLICT, '订单正在处理中，请稍后重试');
        }
        let pendingId = 0;
        try {
            pendingId = await this.recordPayPending(orderId, channel, channelTradeNo, amount);
            try {
                await this.db.transaction(async (tx) => {
                    const order = await tx.one('SELECT * FROM sales_order WHERE id=? FOR UPDATE', [orderId]);
                    if (!order)
                        throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '订单不存在');
                    const me = (0, context_1.currentUser)();
                    const scoped = (0, context_1.currentStoreId)();
                    if (me.isHeadquarters) {
                        if (scoped > 0 && Number(order.store_id) !== Number(scoped)) {
                            throw new result_1.BizException(result_1.Code.FORBIDDEN, '该订单不属于当前所选门店');
                        }
                    }
                    else if (Number(order.store_id) !== Number(scoped)) {
                        throw new result_1.BizException(result_1.Code.FORBIDDEN, '该订单不属于本门店，拒绝收款');
                    }
                    if (order.status === 2)
                        return;
                    if (order.status !== 1)
                        throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, '订单状态不允许支付');
                    const remain = new decimal_js_1.default(order.payable_amount).sub(new decimal_js_1.default(order.paid_amount ?? 0));
                    const isZeroOrder = new decimal_js_1.default(order.payable_amount).lte(0);
                    if (remain.lte(0) && !isZeroOrder)
                        return;
                    if (!(0, taimi_channels_1.isTaimiFamily)(channel) && (!amount.isFinite() || amount.lte(0))) {
                        throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, '支付金额不合法');
                    }
                    await this.settlePayment(tx, order, channel, channelTradeNo, amount, extra);
                });
            }
            catch (e) {
                if (pendingId) {
                    await this.db.execute('UPDATE payment_pending SET status=2, fail_reason=?, updated_at=NOW() WHERE id=?', [String(e?.message ?? e).slice(0, 200), pendingId]).catch(() => null);
                }
                throw e;
            }
            if (pendingId) {
                await this.db.execute('UPDATE payment_pending SET status=1, updated_at=NOW() WHERE id=?', [pendingId]).catch(() => null);
            }
            void this.fin.syncPaymentOfOrder(orderId).catch(() => null);
        }
        finally {
            this.cache.unlock(lockKey);
        }
    }
    async settlePayment(tx, order, channel, channelTradeNo, amount, extra) {
        channel = (0, channel_1.normalizeChannel)(channel);
        const payable = new decimal_js_1.default(order.payable_amount);
        const paidBefore = new decimal_js_1.default(order.paid_amount ?? 0);
        const remain = payable.sub(paidBefore);
        if (remain.lte(0) && !payable.lte(0))
            return;
        let applied = remain;
        let change = new decimal_js_1.default(0);
        if ((0, taimi_channels_1.isTaimiFamily)(channel)) {
            const dup = await tx.one("SELECT id FROM sales_payment WHERE order_id=? AND channel IN ('taimi','jingyoumi') AND status=1 LIMIT 1", [order.id]);
            if (dup)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '本单已扣过积分，剩余金额请改用其他付款方式');
            const r = await this.taimi.deduct(tx, order, String(extra?.taimiPhone || ''), remain, channel);
            channelTradeNo = r.bizNo;
            applied = new decimal_js_1.default(r.covered ?? 0);
            if (applied.lte(0))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '太米积分折算后不足抵扣，请改用其他付款方式');
            const note = `${r.channelName || '积分'} ${r.phone} 扣${r.points}分`;
            const head = String(order.remark || '').trim();
            let remark = note;
            if (head) {
                const room = 200 - note.length - 3;
                remark = room > 0 ? `${head.slice(0, room)} | ${note}` : note;
            }
            await tx.update('sales_order', order.id, { remark });
            order.remark = remark;
            if (!order.member_id) {
                const old = await tx.one('SELECT id, is_deleted FROM member WHERE phone=? ORDER BY (is_deleted=0) DESC, id LIMIT 1', [r.phone]);
                let memberId = Number(old?.id || 0);
                if (memberId && Number(old.is_deleted) !== 0) {
                    await tx.execute('UPDATE member SET is_deleted=0, status=1 WHERE id=?', [memberId]);
                }
                if (!memberId) {
                    const name = String(r.memberName || '').trim() || `积分会员${r.phone.slice(-4)}`;
                    memberId = await tx.insert('member', {
                        store_id: 0,
                        member_no: `M${r.phone}`,
                        name: name.slice(0, 50),
                        phone: r.phone,
                        card_type: 1,
                        register_source: String(r.channelName || '积分通道').slice(0, 20),
                        remark: `积分通道同步建档 会员ID ${r.memberId}`.slice(0, 200),
                        balance: 0, points: 0, total_consumption: 0, consumption_count: 0, status: 1,
                    });
                }
                order.member_id = memberId;
                await tx.update('sales_order', order.id, { member_id: memberId });
            }
        }
        const isBalance = channel === 'balance';
        if (isBalance && !order.member_id) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '储值支付需要先识别会员，请重新结算');
        }
        if (isBalance) {
            const bal = await (0, member_balance_1.memberBalanceOf)(tx, Number(order.member_id));
            const need = decimal_js_1.default.min(amount, remain);
            if (bal.lt(need)) {
                throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, `会员储值余额不足：当前 ¥${bal.toFixed(2)}，本单还需收 ¥${need.toFixed(2)}`);
            }
        }
        if (!(0, taimi_channels_1.isTaimiFamily)(channel)) {
            applied = decimal_js_1.default.min(amount, remain);
            change = amount.gt(remain) ? amount.sub(remain) : new decimal_js_1.default(0);
        }
        if (channelTradeNo && !(0, taimi_channels_1.isTaimiFamily)(channel)) {
            const dupPay = await tx.one('SELECT id FROM sales_payment WHERE order_id=? AND channel=? AND channel_trade_no=? AND status=1 LIMIT 1', [order.id, channel, channelTradeNo]);
            if (dupPay) {
                throw new result_1.BizException(result_1.Code.IDEMPOTENT_CONFLICT, '该笔通道交易已入账，请勿重复收款');
            }
        }
        const fxAmount = extra?.fxAmount != null ? Number(extra.fxAmount) : null;
        const fxSnapshot = fxAmount && fxAmount > 0
            ? { fx_currency: extra?.fxCurrency || null, fx_rate: extra?.fxRate != null ? String(extra.fxRate) : null, fx_amount: fxAmount.toFixed(2) }
            : {};
        const wallet = (0, channel_1.normalizeWallet)(extra?.wallet);
        await tx.insert('sales_payment', {
            store_id: order.store_id, order_id: order.id, pay_no: this.seq.payNo(),
            channel, channel_trade_no: channelTradeNo ?? null, wallet,
            amount: applied.toString(), refunded_amount: '0.00', status: 1, paid_at: new Date(),
            ...fxSnapshot,
        });
        if (isBalance && order.member_id) {
            await (0, member_balance_1.writeMemberBalance)(tx, {
                memberId: Number(order.member_id), storeId: Number(order.store_id),
                amount: applied.neg(), changeType: member_balance_1.BALANCE_CHANGE.CONSUME,
                relatedNo: order.order_no, remark: '储值支付',
                operatorId: context_1.requestContext.getStore()?.user?.userId ?? null,
            });
        }
        const paidNow = paidBefore.add(applied);
        if (paidNow.lt(payable.sub(new decimal_js_1.default('0.005')))) {
            await tx.update('sales_order', order.id, {
                payment_method: order.payment_method || channel,
                paid_amount: paidNow.toString(), change_amount: change.toString(),
            });
            return;
        }
        const items = await tx.query('SELECT * FROM sales_order_item WHERE order_id=?', [order.id]);
        const allowNegative = await (0, store_policy_1.allowNegativeForStore)(this.db, order.store_id, this.rules);
        const deducted = await this.invCore.deduct(tx, order.store_id, items, allowNegative);
        await this.invCore.writeSalesOutbound(tx, order.store_id, order.order_no, deducted);
        const costAgg = new Map();
        for (const d of deducted) {
            const pid = Number(d.item?.product_id || 0);
            if (!pid)
                continue;
            const cur = costAgg.get(pid) ?? { qty: new decimal_js_1.default(0), amount: new decimal_js_1.default(0) };
            cur.qty = cur.qty.add(d.qty);
            cur.amount = cur.amount.add(d.qty.mul(d.cost ?? 0));
            costAgg.set(pid, cur);
        }
        for (const [pid, agg] of costAgg) {
            if (agg.qty.lte(0))
                continue;
            const unit = agg.amount.div(agg.qty).toDecimalPlaces(2);
            await tx.execute('UPDATE sales_order_item SET cost_price=? WHERE order_id=? AND product_id=?', [unit.toString(), order.id, pid]);
        }
        await tx.update('sales_order', order.id, {
            status: 2, payment_method: order.payment_method || channel, paid_amount: payable.toString(),
            change_amount: change.toString(), refunded_amount: '0.00', paid_at: new Date(),
        });
        if (order.member_id) {
            const member = await tx.one('SELECT id, points FROM member WHERE id=? AND is_deleted=0 FOR UPDATE', [order.member_id]);
            if (!member)
                throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
            let points = Number(member.points ?? 0);
            const used = Number(order.points_used ?? 0);
            if (used > 0) {
                if (points < used)
                    throw new result_1.BizException(result_1.Code.POINTS_NOT_ENOUGH, '会员积分不足，无法完成积分抵扣');
                points -= used;
                await tx.insert('member_account_log', {
                    store_id: order.store_id, member_id: order.member_id,
                    account_type: 2, change_type: 2, amount: null, points: -used, times: null,
                    balance_after: null, points_after: points, related_no: order.order_no,
                    remark: '积分抵扣', created_at: new Date(),
                });
            }
            const earnRes = await this.points.earnForOrder(tx, order);
            const earn = Number(earnRes.points) || 0;
            if (earn > 0) {
                points += earn;
                await tx.insert('member_account_log', {
                    store_id: order.store_id, member_id: order.member_id,
                    account_type: 2, change_type: 3, amount: null, points: earn, times: null,
                    balance_after: null, points_after: points, related_no: order.order_no,
                    remark: '消费积分', created_at: new Date(),
                });
            }
            const pointsDelta = points - Number(member.points ?? 0);
            await tx.execute('UPDATE member SET total_consumption=total_consumption+?, consumption_count=consumption_count+1, points=points+? WHERE id=?', [payable.toString(), pointsDelta, order.member_id]);
        }
    }
    async handleNotify(channel, params) {
        if (!NOTIFY_CHANNELS.has(channel)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `支付方式 ${channel} 不支持异步回调`);
        }
        const ch = this.channels.get(channel);
        const orderNo = params.mchOrderNo || params.outTradeNo || params.out_trade_no || params.orderNo;
        const tradeNo = params.transactionId || params.tradeNo || params.trade_no || params.transaction_id || params.traceNo;
        const order = await this.db.one('SELECT * FROM sales_order WHERE order_no=? LIMIT 1', [orderNo]);
        if (!order)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '回调订单不存在');
        const verifyParams = { ...params };
        if (channel === 'jucai' || channel === 'congmingpay') {
            const { config } = await this.org.channelConfig(channel === 'jucai' ? 'JUCAI' : 'CONGMINGPAY', Number(order.store_id) || 0);
            if (channel === 'jucai')
                verifyParams.__config = config;
            else
                verifyParams.__secret = config.key || config.secret;
        }
        if (!params?.sign || !ch.verifyNotify(verifyParams, params.sign)) {
            throw new result_1.BizException(result_1.Code.SIGN_ERROR, '支付回调签名验证失败');
        }
        if (channel === 'jucai') {
            const rc = String(params.returnCode ?? params.return_code ?? '');
            if (rc && rc !== '000000' && rc !== '0') {
                throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, '支付未成功（' + rc + '）');
            }
        }
        if (channel === 'congmingpay') {
            const st = String(params.transStat ?? params.tradeStatus ?? params.trade_status ?? params.status ?? '').toUpperCase();
            const okStates = ['', 'SUCCESS', 'TRADE_SUCCESS', 'PAID', 'PAY_SUCCESS', '2', '3'];
            if (!okStates.includes(st)) {
                throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, `支付未成功（状态 ${st}），不予入账`);
            }
        }
        let amountStr = params.amount || params.total_fee || params.total_amount;
        if (channel === 'jucai' && amountStr)
            amountStr = new decimal_js_1.default(amountStr).div(100).toString();
        if (Number(order.status) !== 1)
            return { ok: true, idempotent: true };
        const remain = this.remainOf(order);
        if (remain.lte(0))
            return { ok: true, idempotent: true };
        const amount = amountStr ? new decimal_js_1.default(amountStr) : remain;
        if (!amount.isFinite() || amount.lte(0)) {
            throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, '回调金额不合法');
        }
        if (amount.lt(remain.sub(new decimal_js_1.default('0.01')))) {
            throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, `回调金额 ¥${amount.toFixed(2)} 小于剩余应收 ¥${remain.toFixed(2)}，请人工核对`);
        }
        if (amount.gt(remain.add(new decimal_js_1.default('0.01')))) {
            throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, `回调金额 ¥${amount.toFixed(2)} 大于剩余应收 ¥${remain.toFixed(2)}，已拦截，请人工核对`);
        }
        await this.confirmPayByNotify(order.id, channel, tradeNo, amount, (0, channel_1.normalizeWallet)(params.wayCode) ?? undefined);
    }
    async confirmPayByNotify(orderId, channel, tradeNo, amount, wallet) {
        channel = (0, channel_1.normalizeChannel)(channel);
        const lockKey = `pos:pay:lock:${orderId}`;
        if (!this.cache.tryLock(lockKey, 10000))
            throw new result_1.BizException(result_1.Code.IDEMPOTENT_CONFLICT, '订单正在处理中，请稍后重试');
        try {
            await this.db.transaction(async (tx) => {
                const order = await tx.one('SELECT * FROM sales_order WHERE id=? FOR UPDATE', [orderId]);
                if (!order)
                    throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '订单不存在');
                if (Number(order.status) === 2)
                    return;
                if (Number(order.status) !== 1)
                    throw new result_1.BizException(result_1.Code.ORDER_STATUS_ERROR, '订单状态不允许支付');
                await this.settlePayment(tx, order, channel, tradeNo, amount, { wallet });
            });
        }
        finally {
            this.cache.unlock(lockKey);
        }
    }
    async recordPayPending(orderId, channel, tradeNo, amount) {
        const no = String(tradeNo || '').trim();
        if (!no)
            return 0;
        try {
            const o = await this.db.one('SELECT order_no, store_id FROM sales_order WHERE id=?', [orderId]);
            if (!o)
                return 0;
            return await this.db.insert('payment_pending', {
                store_id: o.store_id, order_id: orderId, order_no: o.order_no,
                channel, channel_trade_no: no, amount: amount.toString(),
                status: 0, created_at: new Date(),
            });
        }
        catch {
            return 0;
        }
    }
    async reportWaiting(dto) {
        (0, context_1.requirePerm)('pos:sell', '支付结果上报');
        const channel = (0, channel_1.normalizeChannel)(String(dto?.channel || ''));
        const tradeNo = String(dto?.tradeNo || '').trim();
        if (!tradeNo)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '通道流水号不能为空');
        const order = Number(dto?.orderId) > 0
            ? await this.db.one('SELECT id, order_no, store_id, payable_amount FROM sales_order WHERE id=?', [Number(dto.orderId)])
            : await this.db.one('SELECT id, order_no, store_id, payable_amount FROM sales_order WHERE order_no=? LIMIT 1', [String(dto?.orderNo || '')]);
        if (!order)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '订单不存在');
        const scope = (0, context_1.currentStoreId)();
        if (scope > 0 && Number(order.store_id) !== Number(scope)) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '该订单不属于当前所选门店');
        }
        const amount = new decimal_js_1.default(dto?.amount ?? order.payable_amount ?? 0).toDecimalPlaces(2);
        const cancelled = String(dto?.result || '').toLowerCase() === 'cancelled';
        const status = cancelled ? 4 : 3;
        const why = String(dto?.hint
            || (cancelled ? '顾客在手机上取消了支付（通道已关闭这笔订单），没有收到钱' : '收银台等待超时，通道结果未确认（顾客可能仍在输入支付密码）')).slice(0, 200);
        const exist = await this.db.one('SELECT id, status FROM payment_pending WHERE channel=? AND channel_trade_no=? LIMIT 1', [channel, tradeNo]);
        if (exist) {
            if (Number(exist.status) !== 1) {
                await this.db.execute('UPDATE payment_pending SET status=?, fail_reason=?, updated_at=NOW() WHERE id=?', [status, why, exist.id]).catch(() => null);
            }
            return { id: Number(exist.id), created: false };
        }
        const id = await this.db.insert('payment_pending', {
            store_id: order.store_id, order_id: order.id, order_no: order.order_no,
            channel, channel_trade_no: tradeNo, amount: amount.gt(0) ? amount.toString() : '0.00',
            status, fail_reason: why, created_at: new Date(),
        });
        return { id, created: true };
    }
    async reconfirmPending(id) {
        (0, context_1.requirePerm)('pos:sell', '支付核对');
        const row = await this.db.one('SELECT * FROM payment_pending WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '核对记录不存在');
        const scoped = (0, context_1.currentStoreId)();
        if (scoped > 0 && Number(row.store_id) !== Number(scoped)) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '该记录不属于当前所选门店');
        }
        if (Number(row.status) === 1)
            return { status: 'PAID', message: '这笔已经记账，无需再核对' };
        const channel = (0, channel_1.normalizeChannel)(String(row.channel || ''));
        const tradeNo = String(row.channel_trade_no || '').trim();
        if (!tradeNo)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这条记录没有通道流水号，无法查通道');
        let q;
        try {
            q = await this.channels.get(channel).query(tradeNo);
        }
        catch (e) {
            await this.db.execute('UPDATE payment_pending SET fail_reason=?, updated_at=NOW() WHERE id=?', [`通道查询失败：${String(e?.message || e).slice(0, 150)}`, id]).catch(() => null);
            throw new result_1.BizException(result_1.Code.CHANNEL_ERROR, `通道查询失败：${e?.message || e}`);
        }
        const st = String(q?.status || '').toUpperCase();
        if (st === 'SUCCESS') {
            await this.confirmPay(Number(row.order_id), channel, tradeNo, new decimal_js_1.default(row.amount ?? 0), { fromReconfirm: true });
            await this.db.execute('UPDATE payment_pending SET status=1, fail_reason=NULL, updated_at=NOW() WHERE id=?', [id]).catch(() => null);
            return { status: 'PAID', message: '通道已确认收款，已补记账（订单余额同步更新）' };
        }
        if (st === 'PAYING' || st === 'PROCESSING') {
            await this.db.execute('UPDATE payment_pending SET fail_reason=?, updated_at=NOW() WHERE id=?', ['通道仍在支付中（顾客可能还在输密码），稍后再点核对', id]).catch(() => null);
            return { status: 'PAYING', message: '通道仍在支付中，稍后再核对一次' };
        }
        if (st === 'CANCELLED' || st === 'NOTFOUND') {
            const label = st === 'CANCELLED' ? '顾客已取消支付（通道已关闭这笔订单）' : '通道查不到这笔支付记录';
            await this.db.execute('UPDATE payment_pending SET status=2, fail_reason=?, updated_at=NOW() WHERE id=?', [`${label}，这笔没收到钱，需要重新收款`, id]).catch(() => null);
            return { status: st, message: `${label}，这笔没收到钱，需要重新收款` };
        }
        await this.db.execute('UPDATE payment_pending SET status=2, fail_reason=?, updated_at=NOW() WHERE id=?', [`通道返回「${q?.message || st || '未知'}」，这笔没收到钱，需要重新收款`, id]).catch(() => null);
        return { status: 'FAILED', message: q?.message || '通道查无此单或已关闭，需要重新收款' };
    }
    async listPayPending(status, page = 1, size = 20) {
        (0, context_1.requirePerm)('pos:sell');
        const where = ['1=1'];
        const params = [];
        const scoped = (0, context_1.currentStoreId)();
        if (scoped > 0) {
            where.push('store_id=?');
            params.push(scoped);
        }
        if (status != null) {
            where.push('status=?');
            params.push(status);
        }
        const w = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM payment_pending WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT * FROM payment_pending WHERE ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            records: rows.map((r) => ({
                id: Number(r.id), orderId: Number(r.order_id), orderNo: r.order_no,
                channel: r.channel, channelTradeNo: r.channel_trade_no,
                amount: Number(r.amount), status: Number(r.status),
                statusText: ['预登记', '已记账', '记账失败待核对', '等待超时结果未确认', '顾客已取消/订单已关闭'][Number(r.status)] ?? '未知',
                failReason: r.fail_reason ?? undefined, createdAt: r.created_at,
            })),
            total, page, size,
        };
    }
    async channelRefund(channel, tradeNo, refundNo, amount, storeId = 0) {
        return this.channels.get(channel).refund(tradeNo, refundNo, amount, storeId);
    }
    async channelQueryRefund(channel, refundNo, storeId = 0) {
        const ch = this.channels.get(channel);
        if (!ch || typeof ch.queryRefund !== 'function') {
            return { status: 'PROCESSING', message: '该通道不支持退款结果查询，请到通道后台人工确认' };
        }
        try {
            return await ch.queryRefund(refundNo, storeId);
        }
        catch (e) {
            return { status: 'PROCESSING', message: e?.message || '退款查询失败' };
        }
    }
    async configNumber(db, key, fallback) {
        const row = await db.one('SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=? LIMIT 1', [key]);
        const v = Number(row?.config_value);
        return new decimal_js_1.default(Number.isFinite(v) ? v : fallback);
    }
};
exports.PaymentService = PaymentService;
exports.PaymentService = PaymentService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        cache_1.CacheService,
        sequence_1.SequenceService,
        channel_factory_1.ChannelFactory,
        organization_service_1.OrganizationService,
        product_rules_1.ProductRulesService,
        inventory_core_service_1.InventoryCoreService,
        points_service_1.PointsService,
        taimi_service_1.TaimiService,
        fin_service_1.FinService])
], PaymentService);
//# sourceMappingURL=payment.service.js.map