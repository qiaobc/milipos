import { DbService } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
export declare class ShiftService {
    private db;
    private seq;
    constructor(db: DbService, seq: SequenceService);
    list(q: any): Promise<{
        total: number;
        page: number;
        size: number;
        stat: {
            shiftCount: any;
            orderCount: any;
            totalAmount: number;
            cashAmount: number;
            refundCash: number;
            diff: number;
        };
        list: {
            id: number;
            shiftNo: any;
            cashierId: number;
            cashierName: any;
            openTime: any;
            closeTime: any;
            openAmount: number;
            closeAmount: number | null;
            cashAmount: number;
            rechargeCash: number;
            refundCash: number;
            diff: number | null;
            orderCount: number;
            totalAmount: number;
            status: number;
            remark: any;
        }[];
    }>;
    byCashier(q: any): Promise<{
        start: string;
        end: string;
        list: {
            date: string;
            cashierId: number;
            cashierName: any;
            orderCount: number;
            paidAmount: number;
            refundedAmount: number;
            cashAmount: number;
            noShiftCount: number;
        }[];
    }>;
    cashiers(): Promise<{
        id: number;
        name: any;
    }[]>;
    open(body: any): Promise<{
        id: number;
        shiftNo: any;
        openTime: any;
        openAmount: number;
        reused: boolean;
    }>;
    close(id: number, body: any): Promise<{
        ok: boolean;
        orderCount: number;
        totalAmount: number;
        cashAmount: number;
        rechargeCash: number;
        salesCash: number;
        refundCash: number;
    }>;
    current(): Promise<{
        id: number;
        shiftNo: any;
        openTime: any;
        openAmount: number;
    } | null>;
    private dayStr;
    private dateKey;
}
