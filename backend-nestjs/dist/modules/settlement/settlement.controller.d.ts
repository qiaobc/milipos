import { SettlementService } from './settlement.service';
export declare class SettlementController {
    private service;
    constructor(service: SettlementService);
    ledger(partyType?: string, partyId?: string, keyword?: string, startDate?: string, endDate?: string, page?: string, size?: string, allStores?: string): Promise<{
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
    balances(partyType?: string, allStores?: string): Promise<{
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
    statements(partyType?: string, status?: string, keyword?: string, page?: string, size?: string, allStores?: string): Promise<{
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
    statementDetail(id: string): Promise<{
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
    settleStatement(id: string, body: any): Promise<{
        id: number;
        statementNo: any;
        status: number;
        settleAmount: number;
        balanceAfter: number;
        remark: any;
    }>;
}
