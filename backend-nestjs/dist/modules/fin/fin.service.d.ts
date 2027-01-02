import { DbService } from '../../infra/db';
import { LedgerEntry } from './fin-rules';
export declare class FinService {
    private readonly db;
    private readonly log;
    private readyAt;
    constructor(db: DbService);
    private ensure;
    private ensureFailTable;
    post(entries: LedgerEntry[], silent?: boolean): Promise<{
        created: number;
        dup: number;
        blocked: string[];
    }>;
    private recordFail;
    pendingList(q?: any): Promise<{
        list: any[];
        stat: {
            pending: number;
            done: number;
            ignored: number;
            total: number;
        };
    }>;
    pendingRetry(ids?: number[]): Promise<{
        total: number;
        created: number;
        failed: number;
    }>;
    pendingDiscard(id: number, reason: string): Promise<{
        id: number;
    }>;
    private closedPeriods;
    rebuild(q: {
        from?: string;
        to?: string;
        storeId?: number;
    }): Promise<{
        from: string;
        to: string;
        source: {
            pays: number;
            refunds: number;
            recharges: number;
        };
        created: number;
        dup: number;
        blocked: string[];
    }>;
    private postSafe;
    syncPaymentOfOrder(orderId: number): Promise<void>;
    syncRefundOf(ref: string | number): Promise<void>;
    syncRechargeOfNo(rechargeNo: string): Promise<void>;
    reverse(bizType: string, bizNo: string, reason?: string): Promise<{
        reversed: number;
    }>;
    list(q: any): Promise<{
        list: any[];
        total: number;
        page: number;
        size: number;
        summary: {
            inflow: string;
            outflow: string;
            net: string;
            netProfit: string;
        };
    }>;
    summary(q: any): Promise<{
        from: string;
        to: string;
        accounts: {
            account: any;
            accountTitle: string;
            direction: number;
            directionTitle: string;
            amount: string;
            count: number;
        }[];
        bizTypes: {
            bizType: any;
            bizTypeTitle: any;
            direction: number;
            amount: string;
            count: number;
        }[];
        totals: {
            inflow: string;
            outflow: string;
            net: string;
            entryCount: number;
        };
    }>;
    reconcile(q: any): Promise<{
        diffDocs: {
            sourceOnly: any[];
            ledgerOnly: any[];
        };
        rowCount: number;
        diffCount: number;
        diffTotal: string;
        balanced: boolean;
        from: string;
        to: string;
        rows: {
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
    }>;
    private diffDocs;
    periods(q: any): Promise<{
        list: {
            period: any;
            inflow: string;
            outflow: string;
            net: string;
            entryCount: number;
            status: number;
            statusTitle: string;
            closedBy: any;
            closedAt: any;
            diffAmount: string;
            note: any;
        }[];
        currentPeriod: string;
    }>;
    closePeriod(period: string, force?: boolean, note?: string): Promise<{
        period: string;
        balanced: boolean;
        diffTotal: string;
        note: string;
    }>;
    reopenPeriod(period: string, note: string): Promise<{
        period: string;
        status: number;
    }>;
    private rangeOf;
    private opLog;
}
