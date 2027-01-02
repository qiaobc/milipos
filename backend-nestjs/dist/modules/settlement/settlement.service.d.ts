import { DbService } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
export declare class SettlementService {
    private db;
    private seq;
    constructor(db: DbService, seq: SequenceService);
    private storeScope;
    listLedger(opts: {
        partyType?: number;
        partyId?: number;
        keyword?: string;
        startDate?: string;
        endDate?: string;
        page?: number;
        size?: number;
        allStores?: boolean;
    }): Promise<{
        records: {
            id: number;
            ownerStoreId: number;
            ownerStoreName: any;
            partyType: number;
            partyTypeText: string;
            partyId: number;
            partyName: any;
            changeType: number;
            changeTypeText: string;
            amount: number;
            balanceAfter: number;
            relatedNo: any;
            statementNo: any;
            remark: any;
            createdAt: any;
        }[];
        total: number;
        page: number;
        size: number;
    }>;
    listBalances(partyType?: number, allStores?: boolean): Promise<{
        partyType: number;
        partyTypeText: string;
        partyId: number;
        partyName: any;
        balance: number;
        debitTotal: number;
        creditTotal: number;
        flowCount: number;
        lastAt: any;
    }[]>;
    listStatements(opts: {
        partyType?: number;
        status?: number;
        keyword?: string;
        page?: number;
        size?: number;
        allStores?: boolean;
    }): Promise<{
        records: {
            id: number;
            statementNo: any;
            partyType: number;
            partyTypeText: string;
            partyId: number;
            partyName: any;
            periodStart: string;
            periodEnd: string;
            totalAmount: number;
            deductAmount: number;
            settleAmount: number;
            status: number;
            statusText: string;
            settledAt: any;
            createdAt: any;
        }[];
        total: number;
        page: number;
        size: number;
    }>;
    private statementVO;
    statementDetail(id: number): Promise<{
        items: {
            id: number;
            relatedNo: any;
            bizDate: string | undefined;
            amount: number;
            remark: any;
        }[];
        id: number;
        statementNo: any;
        partyType: number;
        partyTypeText: string;
        partyId: number;
        partyName: any;
        periodStart: string;
        periodEnd: string;
        totalAmount: number;
        deductAmount: number;
        settleAmount: number;
        status: number;
        statusText: string;
        settledAt: any;
        createdAt: any;
    }>;
    createStatement(body: any): Promise<{
        partyType: number;
        partyTypeText: string;
        partyId: number;
        partyName: string;
        periodStart: any;
        periodEnd: any;
        storeId: number;
        flowCount: number;
        totalAmount: any;
        deductAmount: number;
        settleAmount: any;
        items: {
            id: number;
            relatedNo: any;
            bizDate: string;
            amount: number;
            remark: string;
        }[];
    }>;
    private parseLedgerIds;
    settleStatement(id: number, body: any): Promise<{
        id: number;
        statementNo: any;
        status: number;
        settleAmount: number;
        balanceAfter: number;
        remark: any;
    }>;
    private partyName;
    private writeLedger;
}
