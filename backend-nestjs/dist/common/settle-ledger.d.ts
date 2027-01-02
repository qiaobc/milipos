import Decimal from 'decimal.js';
export declare function addSettleLedger(tx: any, p: {
    storeId: number;
    partyType: number;
    partyId: number;
    changeType: number;
    amount: Decimal;
    relatedNo: string;
    remark?: string | null;
    statementNo?: string | null;
}): Promise<Decimal>;
