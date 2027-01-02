"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.BALANCE_CHANGE = void 0;
exports.memberBalanceOf = memberBalanceOf;
exports.writeMemberBalance = writeMemberBalance;
exports.reverseMemberLedgerRow = reverseMemberLedgerRow;
const decimal_js_1 = __importDefault(require("decimal.js"));
const result_1 = require("./result");
exports.BALANCE_CHANGE = {
    RECHARGE: 1,
    CONSUME: 2,
    REFUND: 3,
    ADJUST: 4,
    REVERSAL: 6,
    INIT: 9,
    COUPON_MALL: 10,
};
async function memberBalanceOf(db, memberId) {
    const row = await db.one('SELECT COALESCE(SUM(amount),0) s FROM member_account_log WHERE member_id=? AND account_type=1', [memberId]);
    return new decimal_js_1.default(row?.s ?? 0).toDecimalPlaces(2);
}
async function writeMemberBalance(db, opts) {
    const amount = new decimal_js_1.default(opts.amount).toDecimalPlaces(2);
    if (amount.isZero()) {
        return { balanceAfter: await memberBalanceOf(db, opts.memberId), balanceBefore: await memberBalanceOf(db, opts.memberId) };
    }
    const member = await db.one('SELECT id, name, balance FROM member WHERE id=? AND is_deleted=0 FOR UPDATE', [opts.memberId]);
    if (!member)
        throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在，无法记储值账');
    const before = await memberBalanceOf(db, opts.memberId);
    const after = before.add(amount).toDecimalPlaces(2);
    if (!opts.allowNegative && after.lt(0)) {
        throw new result_1.BizException(result_1.Code.PAY_AMOUNT_ERROR, `会员储值余额不足：当前 ¥${before.toFixed(2)}，本笔需扣 ¥${amount.abs().toFixed(2)}`);
    }
    await db.insert('member_account_log', {
        store_id: opts.storeId, member_id: opts.memberId,
        account_type: 1, change_type: opts.changeType,
        amount: amount.toString(), points: null, times: null,
        balance_after: after.toFixed(2), points_after: null,
        related_no: opts.relatedNo ?? null, remark: opts.remark,
        operator_id: opts.operatorId ?? null, created_at: new Date(),
    });
    await db.execute('UPDATE member SET balance=? WHERE id=?', [after.toFixed(2), opts.memberId]);
    return { balanceAfter: after, balanceBefore: before };
}
async function reverseMemberLedgerRow(db, opts) {
    const orig = await db.one('SELECT * FROM member_account_log WHERE id=? FOR UPDATE', [opts.logId]);
    if (!orig)
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '原流水不存在，无法冲正');
    if (Number(orig.change_type) === exports.BALANCE_CHANGE.REVERSAL) {
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '冲正流水不能再冲正，如仍需更正请另记一笔业务');
    }
    const done = await db.one('SELECT id FROM member_account_log WHERE reverse_of=? LIMIT 1', [opts.logId]);
    if (done)
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, `该笔流水已冲正过（冲正流水 #${done.id}），不能重复冲正`);
    const memberId = Number(orig.member_id);
    const accountType = Number(orig.account_type);
    const reason = (opts.reason ?? '').trim();
    const remark = `冲正#${opts.logId}：${reason || '记账有误'}`;
    if (accountType === 1) {
        const neg = new decimal_js_1.default(orig.amount ?? 0).neg().toDecimalPlaces(2);
        const member = await db.one('SELECT id FROM member WHERE id=? AND is_deleted=0 FOR UPDATE', [memberId]);
        if (!member)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在，无法冲正');
        const before = await memberBalanceOf(db, memberId);
        const after = before.add(neg).toDecimalPlaces(2);
        const ins = await db.insert('member_account_log', {
            store_id: Number(orig.store_id), member_id: memberId,
            account_type: 1, change_type: exports.BALANCE_CHANGE.REVERSAL,
            amount: neg.toString(), points: null, times: null,
            balance_after: after.toFixed(2), points_after: null,
            related_no: orig.related_no ?? null, remark,
            operator_id: opts.operatorId ?? null, reverse_of: opts.logId, created_at: new Date(),
        });
        await db.execute('UPDATE member SET balance=? WHERE id=?', [after.toFixed(2), memberId]);
        return { logId: Number(ins ?? 0), accountType: 1, amount: neg.toString(), points: null, balanceAfter: after.toFixed(2) };
    }
    if (accountType === 2) {
        const negPts = -Number(orig.points ?? 0);
        const member = await db.one('SELECT id, points FROM member WHERE id=? AND is_deleted=0 FOR UPDATE', [memberId]);
        if (!member)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在，无法冲正');
        const after = Number(member.points ?? 0) + negPts;
        const ins = await db.insert('member_account_log', {
            store_id: Number(orig.store_id), member_id: memberId,
            account_type: 2, change_type: exports.BALANCE_CHANGE.REVERSAL,
            amount: null, points: negPts, times: null,
            balance_after: null, points_after: after,
            related_no: orig.related_no ?? null, remark,
            operator_id: opts.operatorId ?? null, reverse_of: opts.logId, created_at: new Date(),
        });
        await db.execute('UPDATE member SET points=? WHERE id=?', [after, memberId]);
        return { logId: Number(ins ?? 0), accountType: 2, amount: null, points: negPts, pointsAfter: after };
    }
    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该类型流水不支持冲正');
}
//# sourceMappingURL=member-balance.js.map