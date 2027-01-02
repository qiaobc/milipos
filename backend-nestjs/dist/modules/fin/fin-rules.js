"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FIN_ACCOUNT_TITLE = exports.FIN_BIZ_TITLE = exports.FIN_BIZ = exports.FIN_DIRECTION = void 0;
exports.accountOfChannel = accountOfChannel;
exports.accountTitle = accountTitle;
exports.toCents = toCents;
exports.fromCents = fromCents;
exports.dayOf = dayOf;
exports.periodOf = periodOf;
exports.entriesOfPayment = entriesOfPayment;
exports.entriesOfRefund = entriesOfRefund;
exports.entriesOfRecharge = entriesOfRecharge;
exports.reverseOf = reverseOf;
exports.aggregate = aggregate;
exports.reconcile = reconcile;
exports.reconcileSummary = reconcileSummary;
exports.FIN_DIRECTION = { IN: 1, OUT: 2 };
exports.FIN_BIZ = {
    SALE_PAY: 'SALE_PAY',
    SALE_REFUND: 'SALE_REFUND',
    MEMBER_RECHARGE: 'MEMBER_RECHARGE',
    RECHARGE_GIFT: 'RECHARGE_GIFT',
    STORE_DEPOSIT: 'STORE_DEPOSIT',
    STORE_INCOME: 'STORE_INCOME',
    STORE_EXPENSE: 'STORE_EXPENSE',
    REVERSAL: 'REVERSAL',
};
exports.FIN_BIZ_TITLE = {
    SALE_PAY: '销售收款',
    SALE_REFUND: '销售退款',
    MEMBER_RECHARGE: '会员充值',
    RECHARGE_GIFT: '充值赠送',
    STORE_DEPOSIT: '门店存款',
    STORE_INCOME: '门店收入',
    STORE_EXPENSE: '门店支出',
    REVERSAL: '红字冲销',
};
exports.FIN_ACCOUNT_TITLE = {
    CASH: '现金',
    BANK: '银行/刷卡',
    WECHAT: '微信',
    ALIPAY: '支付宝',
    JUCAI: '巨彩付',
    CONGMINGPAY: '聪明付',
    TAIMI: '太米积分',
    JINGYOUMI: '鲸有米',
    MEMBER_BALANCE: '会员储值余额',
    MEMBER_POINTS: '会员积分',
    COUPON: '优惠券抵扣',
    GIFT_CARD: '礼品卡',
    FX: '外币收款',
    OTHER: '其他通道',
};
const CHANNEL_ACCOUNT = {
    cash: 'CASH',
    card: 'BANK',
    bank: 'BANK',
    bankcard: 'BANK',
    wechat: 'WECHAT',
    wxpay: 'WECHAT',
    alipay: 'ALIPAY',
    jucai: 'JUCAI',
    congmingpay: 'CONGMINGPAY',
    taimi: 'TAIMI',
    jingyoumi: 'JINGYOUMI',
    balance: 'MEMBER_BALANCE',
    member_balance: 'MEMBER_BALANCE',
    points: 'MEMBER_POINTS',
    coupon: 'COUPON',
    giftcard: 'GIFT_CARD',
    gift_card: 'GIFT_CARD',
    usd: 'FX',
    other: 'OTHER',
};
function accountOfChannel(channel) {
    const key = String(channel || 'cash').trim().toLowerCase();
    return CHANNEL_ACCOUNT[key] || 'OTHER';
}
function accountTitle(account) {
    return exports.FIN_ACCOUNT_TITLE[String(account || '')] || String(account || '');
}
function toCents(v) {
    const n = Number(v ?? 0);
    if (!Number.isFinite(n))
        return 0;
    return Math.round(n * 100);
}
function fromCents(cents) {
    const n = Number(cents || 0);
    const sign = n < 0 ? '-' : '';
    const abs = Math.abs(Math.round(n));
    return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
function dayOf(d) {
    const dt = d instanceof Date ? d : new Date(d || Date.now());
    const t = Number.isNaN(dt.getTime()) ? new Date() : dt;
    const p = (n) => String(n).padStart(2, '0');
    return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
}
function periodOf(d) {
    return dayOf(d).slice(0, 7);
}
function entriesOfPayment(p) {
    const cents = toCents(p.amount);
    if (!cents)
        return [];
    const at = p.paidAt ? new Date(p.paidAt) : new Date();
    return [{
            storeId: Number(p.storeId || 0),
            bizType: exports.FIN_BIZ.SALE_PAY,
            bizNo: String(p.payNo),
            bizId: Number(p.id || 0),
            lineNo: 1,
            account: accountOfChannel(p.channel),
            direction: exports.FIN_DIRECTION.IN,
            amount: fromCents(cents),
            memberId: p.memberId == null ? null : Number(p.memberId),
            channel: String(p.channel || ''),
            period: periodOf(at),
            occurredAt: at,
            remark: `销售单 ${p.orderNo || ''}`.slice(0, 200),
        }];
}
function entriesOfRefund(r) {
    const cents = toCents(r.amount);
    if (!cents)
        return [];
    const at = r.refundedAt ? new Date(r.refundedAt) : new Date();
    return [{
            storeId: Number(r.storeId || 0),
            bizType: exports.FIN_BIZ.SALE_REFUND,
            bizNo: String(r.refundNo),
            bizId: Number(r.id || 0),
            lineNo: 1,
            account: accountOfChannel(r.channel),
            direction: exports.FIN_DIRECTION.OUT,
            amount: fromCents(cents),
            memberId: r.memberId == null ? null : Number(r.memberId),
            channel: String(r.channel || ''),
            period: periodOf(at),
            occurredAt: at,
            remark: `退款给 ${r.orderNo || '原单'}`.slice(0, 200),
        }];
}
function entriesOfRecharge(m) {
    const at = m.createdAt ? new Date(m.createdAt) : new Date();
    const out = [];
    const paid = toCents(m.amount);
    if (paid) {
        out.push({
            storeId: Number(m.storeId || 0),
            bizType: exports.FIN_BIZ.MEMBER_RECHARGE,
            bizNo: String(m.rechargeNo),
            bizId: Number(m.id || 0),
            lineNo: 1,
            account: accountOfChannel(m.channel),
            direction: exports.FIN_DIRECTION.IN,
            amount: fromCents(paid),
            memberId: Number(m.memberId || 0),
            channel: String(m.channel || ''),
            period: periodOf(at),
            occurredAt: at,
            remark: '会员充值实收',
        });
    }
    const gift = toCents(m.giftAmount);
    if (gift) {
        out.push({
            storeId: Number(m.storeId || 0),
            bizType: exports.FIN_BIZ.RECHARGE_GIFT,
            bizNo: String(m.rechargeNo),
            bizId: Number(m.id || 0),
            lineNo: 2,
            account: 'MEMBER_BALANCE',
            direction: exports.FIN_DIRECTION.OUT,
            amount: fromCents(gift),
            memberId: Number(m.memberId || 0),
            channel: String(m.channel || ''),
            period: periodOf(at),
            occurredAt: at,
            remark: '充值赠送（不计营业额）',
        });
    }
    return out;
}
function reverseOf(src, reason = '冲销') {
    const at = src.occurredAt ? new Date(src.occurredAt) : new Date();
    return {
        storeId: Number(src.storeId || 0),
        bizType: exports.FIN_BIZ.REVERSAL,
        bizNo: `${src.bizNo}-R${src.lineNo}`.slice(0, 64),
        bizId: Number(src.bizId || 0),
        lineNo: Number(src.lineNo || 1),
        account: src.account,
        direction: Number(src.direction) === exports.FIN_DIRECTION.IN ? exports.FIN_DIRECTION.OUT : exports.FIN_DIRECTION.IN,
        amount: fromCents(toCents(src.amount)),
        memberId: src.memberId == null ? null : Number(src.memberId),
        channel: src.channel || '',
        period: periodOf(at),
        occurredAt: at,
        remark: `${reason} ${src.bizType} ${src.bizNo}`.slice(0, 200),
    };
}
function aggregate(rows) {
    const map = new Map();
    for (const r of rows) {
        const key = `${r.account}|${Number(r.direction)}`;
        map.set(key, (map.get(key) || 0) + toCents(r.amount));
    }
    return map;
}
function reconcile(source, ledger) {
    const a = aggregate(source);
    const b = aggregate(ledger);
    const keys = Array.from(new Set([...a.keys(), ...b.keys()])).sort();
    return keys.map((key) => {
        const [account, dir] = key.split('|');
        const src = a.get(key) || 0;
        const led = b.get(key) || 0;
        return {
            account,
            accountTitle: accountTitle(account),
            direction: Number(dir),
            directionTitle: Number(dir) === exports.FIN_DIRECTION.IN ? '流入' : '流出',
            sourceAmount: fromCents(src),
            ledgerAmount: fromCents(led),
            diffCents: src - led,
            diffAmount: fromCents(src - led),
            ok: src === led,
        };
    });
}
function reconcileSummary(rows) {
    const bad = rows.filter((r) => r.diffCents !== 0);
    return {
        rowCount: rows.length,
        diffCount: bad.length,
        diffTotal: fromCents(bad.reduce((s, r) => s + Math.abs(r.diffCents), 0)),
        balanced: bad.length === 0,
    };
}
//# sourceMappingURL=fin-rules.js.map