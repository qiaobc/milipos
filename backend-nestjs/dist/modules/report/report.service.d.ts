import { DbService } from '../../infra/db';
export declare class ReportService {
    private db;
    constructor(db: DbService);
    private scopeStore;
    private q;
    private one;
    salesSummary(q: any): Promise<{
        from: string;
        to: string;
        totals: {
            orderCount: number;
            qty: number;
            original: number;
            discount: number;
            promotion: number;
            payable: number;
            paid: number;
            refund: number;
            avgTicket: number;
            avgQty: number;
            memberOrders: number;
            memberPaid: number;
            totalSaving: number;
        };
        daily: any[];
        payment: {
            channel: any;
            wallet: any;
            label: string;
            count: number;
            amount: number;
        }[];
    }>;
    salesAnalysis(q: any): Promise<{
        from: string;
        to: string;
        by: string;
        rows: {
            name: any;
            productId: number | undefined;
            qty: number;
            amount: number;
            promo: number;
            profit: number;
            margin: number;
        }[];
        totalAmount: number;
        totalProfit: number;
    } | {
        from: string;
        to: string;
        by: string;
        rows: any[];
        totalAmount: number;
    }>;
    private analysisOut;
    memberAnalysis(q: any): Promise<{
        from: string;
        to: string;
        memberTotal: number;
        memberBalance: number;
        memberPoints: number;
        newMembers: number;
        activeMembers: number;
        memberPaid: number;
        guestPaid: number;
        memberOrders: number;
        guestOrders: number;
        memberRatio: number;
        rechargeAmount: number;
        rechargeCount: number;
        balancePayAmount: number;
        balancePayCount: number;
        topMembers: {
            id: number;
            name: any;
            cardNo: any;
            phone: any;
            orders: number;
            paid: number;
        }[];
    }>;
    inventoryMonthly(q: any): Promise<{
        month: string;
        start: string;
        end: string;
        rows: {
            productId: number;
            name: any;
            sku: any;
            barcode: any;
            unit: any;
            beginQty: number;
            inQty: number;
            outQty: number;
            endQty: number;
            inAmount: number;
            outAmount: number;
            currentQty: number;
        }[];
        totals: {
            beginQty: number;
            inQty: number;
            outQty: number;
            endQty: number;
            inAmount: number;
            outAmount: number;
        };
        activeRows: number;
    }>;
    private range;
    private dateStr;
    private thisMonth;
    private eachDay;
    private n;
}
