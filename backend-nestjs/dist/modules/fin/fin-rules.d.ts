export declare const FIN_DIRECTION: {
    readonly IN: 1;
    readonly OUT: 2;
};
export type FinDirection = (typeof FIN_DIRECTION)[keyof typeof FIN_DIRECTION];
export declare const FIN_BIZ: {
    readonly SALE_PAY: "SALE_PAY";
    readonly SALE_REFUND: "SALE_REFUND";
    readonly MEMBER_RECHARGE: "MEMBER_RECHARGE";
    readonly RECHARGE_GIFT: "RECHARGE_GIFT";
    readonly STORE_DEPOSIT: "STORE_DEPOSIT";
    readonly STORE_INCOME: "STORE_INCOME";
    readonly STORE_EXPENSE: "STORE_EXPENSE";
    readonly REVERSAL: "REVERSAL";
};
export declare const FIN_BIZ_TITLE: Record<string, string>;
export declare const FIN_ACCOUNT_TITLE: Record<string, string>;
export declare function accountOfChannel(channel: string | null | undefined): string;
export declare function accountTitle(account: string | null | undefined): string;
export declare function toCents(v: any): number;
export declare function fromCents(cents: number): string;
export declare function dayOf(d: Date | string | null | undefined): string;
export declare function periodOf(d: Date | string | null | undefined): string;
export interface LedgerEntry {
    storeId: number;
    bizType: string;
    bizNo: string;
    bizId: number;
    lineNo: number;
    account: string;
    direction: FinDirection;
    amount: string;
    memberId?: number | null;
    channel?: string;
    period: string;
    occurredAt: Date;
    remark?: string;
}
export declare function entriesOfPayment(p: {
    id: number;
    payNo: string;
    orderNo: string;
    storeId: number;
    memberId?: number | null;
    channel: string;
    amount: any;
    paidAt?: any;
    status?: any;
}): LedgerEntry[];
export declare function entriesOfRefund(r: {
    id: number;
    refundNo: string;
    orderNo?: string;
    storeId: number;
    memberId?: number | null;
    channel: string;
    amount: any;
    refundedAt?: any;
}): LedgerEntry[];
export declare function entriesOfRecharge(m: {
    id: number;
    rechargeNo: string;
    storeId: number;
    memberId: number;
    amount: any;
    giftAmount?: any;
    channel: string;
    createdAt?: any;
}): LedgerEntry[];
export declare function reverseOf(src: {
    storeId: number;
    bizType: string;
    bizNo: string;
    bizId: number;
    lineNo: number;
    account: string;
    direction: number;
    amount: any;
    memberId?: number | null;
    channel?: string;
    period: string;
    occurredAt: any;
}, reason?: string): LedgerEntry;
export declare function aggregate(rows: Array<{
    account: string;
    direction: any;
    amount: any;
}>): Map<string, number>;
export declare function reconcile(source: Array<{
    account: string;
    direction: any;
    amount: any;
}>, ledger: Array<{
    account: string;
    direction: any;
    amount: any;
}>): {
    account: string;
    accountTitle: string;
    direction: number;
    directionTitle: string;
    sourceAmount: string;
    ledgerAmount: string;
    diffCents: number;
    diffAmount: string;
    ok: boolean;
}[];
export declare function reconcileSummary(rows: Array<{
    diffCents: number;
}>): {
    rowCount: number;
    diffCount: number;
    diffTotal: string;
    balanced: boolean;
};
