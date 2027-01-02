import { ProductStatusService } from './product-status.service';
export declare class ProductStatusController {
    private service;
    constructor(service: ProductStatusService);
    rules(): Promise<{
        confirmMode: string;
        rules: {
            status: number;
            label: string;
            canClose: boolean;
            enabled: boolean;
            autoTip: boolean;
            keepDays: number;
            nextStatus: number | null;
            aheadDays: number;
            remark: any;
        }[];
        statusCounts: any;
        pendingCount: number;
        pendingOverdue: number;
        meta: Record<number, {
            label: string;
            canBuy: boolean;
            canSell: boolean;
            remark: string;
        }>;
    }>;
    saveRules(body: any): Promise<{
        confirmMode: string;
        rules: {
            status: number;
            label: string;
            canClose: boolean;
            enabled: boolean;
            autoTip: boolean;
            keepDays: number;
            nextStatus: number | null;
            aheadDays: number;
            remark: any;
        }[];
        statusCounts: any;
        pendingCount: number;
        pendingOverdue: number;
        meta: Record<number, {
            label: string;
            canBuy: boolean;
            canSell: boolean;
            remark: string;
        }>;
    }>;
    scan(): Promise<{
        confirmMode: string;
        rules: {
            status: number;
            label: string;
            canClose: boolean;
            enabled: boolean;
            autoTip: boolean;
            keepDays: number;
            nextStatus: number | null;
            aheadDays: number;
            remark: any;
        }[];
        statusCounts: any;
        pendingCount: number;
        pendingOverdue: number;
        meta: Record<number, {
            label: string;
            canBuy: boolean;
            canSell: boolean;
            remark: string;
        }>;
        scanned: number;
        created: number;
        applied: number;
    }>;
    pending(q: any): Promise<{
        records: {
            id: number;
            productId: number;
            sku: any;
            productName: any;
            fromStatus: number;
            fromStatusLabel: string;
            toStatus: number;
            toStatusLabel: string;
            baseDate: string | null;
            idleDays: number;
            daysLeft: number;
            overdue: boolean;
            stock: number;
            stockAmount: number;
            salePrice: number;
            costPrice: number;
        }[];
        total: number;
        page: number;
        size: number;
    }>;
    confirm(id: string): Promise<{
        id: number;
        productId: number;
        toStatus: number;
    }>;
    ignore(id: string): Promise<{
        id: number;
    }>;
    confirmAll(body: any): Promise<{
        confirmed: number;
    }>;
    setStatus(body: any): Promise<{
        updated: number;
        status: number;
    }>;
}
