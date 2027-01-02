import { DbService } from '../../infra/db';
export declare class PrizeService {
    private db;
    constructor(db: DbService);
    private range;
    records(q: any): Promise<{
        total: number;
        sumQty: number;
        sumAmount: number;
        sumCap: number;
        page: number;
        pageSize: number;
        rows: {
            id: number;
            storeId: number;
            storeName: any;
            shiftId: number | null;
            orderId: number;
            orderNo: any;
            orderStatus: number;
            cashierId: number;
            cashierName: any;
            productId: number;
            productName: any;
            barcode: any;
            rule: any;
            ruleLabel: any;
            qty: number;
            unitPrice: number;
            amount: number;
            keepCap: boolean;
            capQty: number;
            capStatus: number;
            capStatusLabel: string;
            supplierId: number | null;
            supplierName: any;
            createdAt: any;
        }[];
    }>;
    summary(q: any): Promise<{
        cnt: number;
        qty: number;
        amount: number;
        capPending: number;
        capSettled: number;
        byProduct: {
            productId: number;
            productName: any;
            barcode: any;
            qty: number;
            amount: number;
            caps: number;
        }[];
        bySupplier: {
            supplierId: number | null;
            supplierName: any;
            capPending: number;
        }[];
    }>;
    deductions(q: any): Promise<{
        total: number;
        pendingAmount: number;
        settledAmount: number;
        page: number;
        pageSize: number;
        rows: {
            id: number;
            storeId: number;
            storeName: any;
            staffId: number;
            staffName: any;
            shiftId: number | null;
            shiftNo: any;
            source: number;
            sourceLabel: string;
            refQty: number;
            unitPrice: number;
            amount: number;
            reason: any;
            note: any;
            status: number;
            statusLabel: string;
            settledAt: any;
            createdAt: any;
        }[];
    }>;
    settleDeduction(id: number, status: number, note: string): Promise<{
        id: number;
        status: number;
        statusLabel: string;
    }>;
}
