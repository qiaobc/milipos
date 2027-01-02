import { DbService } from '../../infra/db';
export declare class CashierLogService {
    private db;
    private tableState;
    private tableCheckedAt;
    constructor(db: DbService);
    ping(): Promise<{
        ok: boolean;
        tables: boolean;
    }>;
    private hasTable;
    saveBatch(logs: any[], ip?: string): Promise<{
        ok: boolean;
        created: number;
        dup: number;
        failed: any[];
        msg: string;
    }>;
    private cut;
    private num;
    private int;
    private riskOf;
    private time;
    private buildWhere;
    list(q: any): Promise<{
        total: number;
        page: number;
        size: number;
        list: {
            id: number;
            logNo: any;
            storeId: number;
            storeName: any;
            deviceNo: any;
            cashierCode: any;
            cashierName: any;
            ticketNo: any;
            orderNo: any;
            type: any;
            action: any;
            actionName: any;
            risk: number;
            riskText: string;
            sku: any;
            barcode: any;
            goodsName: any;
            qtyBefore: number;
            qtyAfter: number;
            priceBefore: number;
            priceAfter: number;
            totalBefore: number;
            totalAfter: number;
            diff: number;
            detail: any;
            extra: any;
            logAt: string;
            createdAt: string;
            ip: any;
        }[];
    }>;
    private decorate;
    private fmt;
    summary(q: any): Promise<{
        total: number;
        high: number;
        priceTimes: number;
        discountTimes: number;
        holdTimes: number;
        holdDropTimes: number;
        authTimes: number;
        diff: number;
        today: number;
        todayHigh: number;
    }>;
}
