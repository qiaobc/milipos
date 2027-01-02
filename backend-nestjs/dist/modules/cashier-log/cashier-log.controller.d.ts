import { CashierLogService } from './cashier-log.service';
export declare class CashierLogController {
    private service;
    constructor(service: CashierLogService);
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
