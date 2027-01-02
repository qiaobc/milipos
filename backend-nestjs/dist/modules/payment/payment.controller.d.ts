import { PaymentService } from './payment.service';
import { PaymentReconcileService } from './payment-reconcile.service';
import { PaymentConfigCheckService } from './payment-config-check.service';
export declare class PaymentController {
    private service;
    private reconcile;
    private configCheck;
    constructor(service: PaymentService, reconcile: PaymentReconcileService, configCheck: PaymentConfigCheckService);
    create(body: {
        channel: string;
        orderNo: string;
        amount: string;
        storeId?: number;
        authCode?: string;
        subject?: string;
    }): Promise<Record<string, any>>;
    createQr(body: {
        channel: string;
        orderNo: string;
        amount: string;
        subject?: string;
        wayCode?: string;
    }): Promise<any>;
    query(channel: string, tradeNo: string): Promise<{
        status: string;
        amount?: string;
        wayCode?: string;
        message?: string;
        channelStatus?: string;
    }>;
    reportWaiting(body: {
        orderNo?: string;
        orderId?: number;
        channel: string;
        tradeNo: string;
        amount?: string | number;
        hint?: string;
        result?: string;
    }): Promise<{
        id: number;
        created: boolean;
    }>;
    listPending(q: any): Promise<{
        records: {
            id: number;
            orderId: number;
            orderNo: any;
            channel: any;
            channelTradeNo: any;
            amount: number;
            status: number;
            statusText: string;
            failReason: any;
            createdAt: any;
        }[];
        total: any;
        page: number;
        size: number;
    }>;
    reconfirmPending(body: {
        id?: number;
    }): Promise<{
        status: string;
        message: any;
    }>;
    reconcileAll(body: {
        limit?: number;
    }): Promise<{
        checked: number;
        paid: number;
        paying: number;
        closed: number;
        failed: number;
        errors: number;
    }>;
    configCheckAll(): Promise<{
        checked: number;
        errors: number;
        warns: number;
        items: import("./payment-config-check.service").ConfigCheckItem[];
    }>;
}
