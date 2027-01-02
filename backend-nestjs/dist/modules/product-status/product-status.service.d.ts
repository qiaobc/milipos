import { OnModuleInit } from '@nestjs/common';
import { DbService } from '../../infra/db';
export declare const PRODUCT_STATUS_META: Record<number, {
    label: string;
    canBuy: boolean;
    canSell: boolean;
    remark: string;
}>;
export declare const CONFIRM_MODE_KEY = "productStatusConfirmMode";
export declare class ProductStatusService implements OnModuleInit {
    private db;
    private readonly logger;
    private scanTimer?;
    constructor(db: DbService);
    onModuleInit(): void;
    describe(): Promise<{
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
    pendingList(q: any, page?: number, size?: number): Promise<{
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
    confirm(id: number): Promise<{
        id: number;
        productId: number;
        toStatus: number;
    }>;
    ignore(id: number): Promise<{
        id: number;
    }>;
    confirmAll(q: any): Promise<{
        confirmed: number;
    }>;
    setStatus(productIds: number[], status: number): Promise<{
        updated: number;
        status: number;
    }>;
    private changeStatus;
    private fmtDate;
}
