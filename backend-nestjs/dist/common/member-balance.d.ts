import Decimal from 'decimal.js';
import { DbLike } from '../infra/db';
export declare const BALANCE_CHANGE: {
    readonly RECHARGE: 1;
    readonly CONSUME: 2;
    readonly REFUND: 3;
    readonly ADJUST: 4;
    readonly REVERSAL: 6;
    readonly INIT: 9;
    readonly COUPON_MALL: 10;
};
export declare function memberBalanceOf(db: DbLike, memberId: number): Promise<Decimal>;
export interface BalanceWriteOptions {
    memberId: number;
    storeId: number;
    amount: Decimal;
    changeType: number;
    relatedNo?: string | null;
    remark: string;
    operatorId?: number | null;
    allowNegative?: boolean;
}
export declare function writeMemberBalance(db: DbLike, opts: BalanceWriteOptions): Promise<{
    balanceAfter: Decimal;
    balanceBefore: Decimal;
}>;
export interface ReversalOptions {
    logId: number;
    reason: string;
    operatorId?: number | null;
}
export declare function reverseMemberLedgerRow(db: DbLike, opts: ReversalOptions): Promise<{
    logId: number;
    accountType: number;
    amount: string | null;
    points: number | null;
    balanceAfter?: string;
    pointsAfter?: number;
}>;
