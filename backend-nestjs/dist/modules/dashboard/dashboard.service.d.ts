import { DbService } from '../../infra/db';
type RangeKey = 'today' | 'yesterday' | 'week' | 'month' | 'custom';
export declare class DashboardService {
    private db;
    constructor(db: DbService);
    private hqStoreIdCache;
    private hqStoreId;
    private dt;
    private storeWhere;
    private resolvePeriod;
    private salesOf;
    overview(range?: RangeKey, start?: string, end?: string): Promise<{
        range: RangeKey;
        label: string;
        from: string;
        to: string;
        storeId: number;
        sales: {
            orderCount: number;
            originalAmount: number;
            discountAmount: number;
            payableAmount: number;
            paidAmount: number;
            refundAmount: number;
            netAmount: number;
            memberAmount: number;
            offlineAmount: number;
            onlineAmount: number;
            avgTicket: number;
            grossProfit: number;
            grossRate: number;
        };
        compare: {
            netAmountPct: number;
            orderCountPct: number;
            avgTicketPct: number;
            grossRatePct: number;
            prevNetAmount: number;
        };
        member: {
            totalCount: number;
            newCount: number;
            consumeAmount: number;
            balanceTotal: number;
            rechargeAmount: number;
            rechargeTotal: number;
        };
        wholesale: {
            orderCount: number;
            amount: number;
            grossProfit: number;
            grossRate: number;
        };
    }>;
    alerts(): Promise<{
        expiringSoon: number;
        expired: number;
        lowStock: number;
        outOfStock: number;
        negativeStock: number;
        newProduct: number;
        offShelf: number;
        promoActive: number;
        birthdayToday: number;
        birthdaySoon: number;
        pendingRefund: number;
        scope: string;
    }>;
    pending(): Promise<{
        purchaseOrder: number;
        purchaseReceipt: number;
        purchaseReturn: number;
        distributionRequest: number;
        distributionOrder: number;
        wholesaleOrder: number;
        refund: number;
        total: number;
    }>;
    top(dim?: string, days?: number): Promise<{
        name: any;
        amount: number;
        qty: number;
    }[]>;
    summary(): Promise<{
        todayOrderCount: number;
        todaySalesAmount: number;
        todayRefundAmount: number;
        memberCount: number;
        stockAlertCount: number;
        outOfStockCount: number;
    }>;
    trend7d(): Promise<{
        date: string;
        amount: number;
        count: number;
    }[]>;
    trendHours(range?: string): Promise<{
        range: string;
        date: string;
        unit: string;
        total: number;
        points: any[];
    }>;
    paymentMix(): Promise<{
        channel: any;
        wallet: any;
        label: string;
        count: number;
        amount: number;
    }[]>;
    private fmt;
    reminders(days?: number): Promise<{
        days: number;
        scope: string;
        expiring: {
            productId: number;
            productName: any;
            barcode: any;
            sku: any;
            spec: any;
            expireDate: string;
            daysLeft: number;
            qty: number;
            batchNo: any;
            batchCount: number;
            totalQty: number;
            receiptNo: any;
            warehouseName: any;
            receiveDate: string;
        }[];
        expiringCount: number;
        expiringSoonCount: number;
        expiredCount: number;
        birthdays: {
            id: number;
            name: any;
            phone: any;
            birthday: string;
            daysLeft: number;
            levelName: any;
            points: number;
            balance: number;
            isToday: boolean;
        }[];
        birthdayCount: number;
        birthdayTodayCount: number;
        birthdaySoonCount: number;
    }>;
    private dateText;
}
export {};
