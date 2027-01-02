import Decimal from 'decimal.js';
import { DbLike } from '../infra/db';
import { BizException, Code } from './result';

/**
 * 会员储值余额账（account_type=1）。
 *
 * 记账口径（与供应商往来账一致）：
 *  - 每一笔余额变动都落一行「带正负号」的流水：充值/退款退回记正数，消费/扣减记负数；
 *  - 不再用 UPDATE member SET balance=balance±? 的加减写法，余额字段只是流水汇总的快照，
 *    每次记账后按 SUM(amount) 回写，流水与余额永远一致，查账时可直接对流水。
 *
 * change_type：1 充值 / 2 消费 / 3 退款退回 / 4 手工调整 / 6 冲正 / 9 期初结转
 *
 * 铁律（账不能擦）：
 *  - 流水一旦入库，不 UPDATE、不 DELETE，只增；
 *  - 记错了就再写一条「冲正」流水，金额/积分取原流水的相反数，reverse_of 指向原流水 ID；
 *  - 是否已冲正靠 reverse_of 反查，不改原流水状态，所以历史永远可追溯。
 */
export const BALANCE_CHANGE = {
  RECHARGE: 1,
  CONSUME: 2,
  REFUND: 3,
  ADJUST: 4,
  REVERSAL: 6,
  INIT: 9,
  /** 券集市：顾客手机端用储值余额买券 */
  COUPON_MALL: 10,
} as const;

/** 当前储值余额 = 流水汇总（账以流水为准） */
export async function memberBalanceOf(db: DbLike, memberId: number): Promise<Decimal> {
  const row = await db.one<any>(
    'SELECT COALESCE(SUM(amount),0) s FROM member_account_log WHERE member_id=? AND account_type=1',
    [memberId],
  );
  return new Decimal(row?.s ?? 0).toDecimalPlaces(2);
}

export interface BalanceWriteOptions {
  memberId: number;
  storeId: number;
  /** 带符号金额：正数=加钱（充值/退回），负数=扣钱（消费/扣减） */
  amount: Decimal;
  changeType: number;
  relatedNo?: string | null;
  remark: string;
  operatorId?: number | null;
  /** 允许扣成负数（默认不允许，余额不足直接拦截） */
  allowNegative?: boolean;
}

/**
 * 写一笔储值流水并把余额快照回写成流水汇总值。
 * 必须是调用方事务内的写入，保证「订单 / 库存 / 余额」同生共死。
 */
export async function writeMemberBalance(
  db: DbLike, opts: BalanceWriteOptions,
): Promise<{ balanceAfter: Decimal; balanceBefore: Decimal }> {
  const amount = new Decimal(opts.amount).toDecimalPlaces(2);
  if (amount.isZero()) {
    return { balanceAfter: await memberBalanceOf(db, opts.memberId), balanceBefore: await memberBalanceOf(db, opts.memberId) };
  }
  const member = await db.one<any>(
    'SELECT id, name, balance FROM member WHERE id=? AND is_deleted=0 FOR UPDATE', [opts.memberId],
  );
  if (!member) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在，无法记储值账');
  const before = await memberBalanceOf(db, opts.memberId);
  const after = before.add(amount).toDecimalPlaces(2);
  if (!opts.allowNegative && after.lt(0)) {
    throw new BizException(
      Code.PAY_AMOUNT_ERROR,
      `会员储值余额不足：当前 ¥${before.toFixed(2)}，本笔需扣 ¥${amount.abs().toFixed(2)}`,
    );
  }
  await db.insert('member_account_log', {
    store_id: opts.storeId, member_id: opts.memberId,
    account_type: 1, change_type: opts.changeType,
    amount: amount.toString(), points: null, times: null,
    balance_after: after.toFixed(2), points_after: null,
    related_no: opts.relatedNo ?? null, remark: opts.remark,
    operator_id: opts.operatorId ?? null, created_at: new Date(),
  });
  // 余额快照 = 流水汇总（不写 balance=balance±，避免与流水脱账）
  await db.execute('UPDATE member SET balance=? WHERE id=?', [after.toFixed(2), opts.memberId]);
  return { balanceAfter: after, balanceBefore: before };
}

export interface ReversalOptions {
  /** 要冲正的原流水 ID（member_account_log.id） */
  logId: number;
  reason: string;
  operatorId?: number | null;
}

/**
 * 冲正：不改、不删原流水，另写一条金额相反的流水，reverse_of 指回原流水。
 *
 * 规则：
 *  - 原流水必须存在，且不能是冲正流水本身（冲正不能再被冲正，要纠就再记一笔业务）；
 *  - 同一笔原流水只能被冲正一次（按 reverse_of 反查，天然幂等）；
 *  - 冲正允许把余额/积分冲成负数：错加的钱必须能扣回去，账对不对比余额好不好看重要；
 *  - 余额/积分快照按各自汇总回写，余额仍然 = 流水汇总。
 */
export async function reverseMemberLedgerRow(
  db: DbLike, opts: ReversalOptions,
): Promise<{ logId: number; accountType: number; amount: string | null; points: number | null; balanceAfter?: string; pointsAfter?: number }> {
  const orig = await db.one<any>('SELECT * FROM member_account_log WHERE id=? FOR UPDATE', [opts.logId]);
  if (!orig) throw new BizException(Code.PARAM_ERROR, '原流水不存在，无法冲正');
  if (Number(orig.change_type) === BALANCE_CHANGE.REVERSAL) {
    throw new BizException(Code.PARAM_ERROR, '冲正流水不能再冲正，如仍需更正请另记一笔业务');
  }
  const done = await db.one<any>('SELECT id FROM member_account_log WHERE reverse_of=? LIMIT 1', [opts.logId]);
  if (done) throw new BizException(Code.PARAM_ERROR, `该笔流水已冲正过（冲正流水 #${done.id}），不能重复冲正`);

  const memberId = Number(orig.member_id);
  const accountType = Number(orig.account_type);
  const reason = (opts.reason ?? '').trim();
  const remark = `冲正#${opts.logId}：${reason || '记账有误'}`;

  if (accountType === 1) {
    const neg = new Decimal(orig.amount ?? 0).neg().toDecimalPlaces(2);
    const member = await db.one<any>('SELECT id FROM member WHERE id=? AND is_deleted=0 FOR UPDATE', [memberId]);
    if (!member) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在，无法冲正');
    const before = await memberBalanceOf(db, memberId);
    const after = before.add(neg).toDecimalPlaces(2);
    const ins = await db.insert('member_account_log', {
      store_id: Number(orig.store_id), member_id: memberId,
      account_type: 1, change_type: BALANCE_CHANGE.REVERSAL,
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
    const member = await db.one<any>('SELECT id, points FROM member WHERE id=? AND is_deleted=0 FOR UPDATE', [memberId]);
    if (!member) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在，无法冲正');
    // 不能 Math.max(0, …)：会员已经把积分花掉了，冲正时截断到 0，
    // 积分快照就和流水汇总永久差一截（多发的那部分积分等于白送）。
    // 按本文件约定，积分/余额允许被冲成负数，事后靠充值/消费抹平。
    const after = Number(member.points ?? 0) + negPts;
    const ins = await db.insert('member_account_log', {
      store_id: Number(orig.store_id), member_id: memberId,
      account_type: 2, change_type: BALANCE_CHANGE.REVERSAL,
      amount: null, points: negPts, times: null,
      balance_after: null, points_after: after,
      related_no: orig.related_no ?? null, remark,
      operator_id: opts.operatorId ?? null, reverse_of: opts.logId, created_at: new Date(),
    });
    await db.execute('UPDATE member SET points=? WHERE id=?', [after, memberId]);
    return { logId: Number(ins ?? 0), accountType: 2, amount: null, points: negPts, pointsAfter: after };
  }

  throw new BizException(Code.PARAM_ERROR, '该类型流水不支持冲正');
}
