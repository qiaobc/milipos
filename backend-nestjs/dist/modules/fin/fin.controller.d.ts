import { FinService } from './fin.service';
export declare class FinController {
    private service;
    constructor(service: FinService);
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
    pending(q: any): Promise<{
        list: any[];
        stat: {
            pending: number;
            done: number;
            ignored: number;
            total: number;
        };
    }>;
    retryPending(body: any): Promise<{
        total: number;
        created: number;
        failed: number;
    }>;
    discardPending(body: any): Promise<{
        id: number;
    }>;
    rebuild(body: any): Promise<{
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
    reverse(body: any): Promise<{
        reversed: number;
    }>;
    close(body: any): Promise<{
        period: string;
        balanced: boolean;
        diffTotal: string;
        note: string;
    }>;
    reopen(body: any): Promise<{
        period: string;
        status: number;
    }>;
}
