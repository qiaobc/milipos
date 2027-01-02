import { RefundService } from './refund.service';
export declare class RefundController {
    private service;
    constructor(service: RefundService);
    refundable(orderId: string): Promise<number>;
    apply(body: any): Promise<{
        id: any;
        refundNo: any;
        externalRefundNo: any;
        orderId: any;
        refundType: any;
        amount: number;
        reason: any;
        channel: any;
        status: any;
        statusText: string;
        pointsRefund: any;
        refundedAt: any;
        createdAt: any;
        items: {
            orderItemId: any;
            productName: any;
            refundQty: number;
            unitPrice: number;
            amount: number;
        }[];
    }>;
    audit(id: string, body: {
        pass: boolean;
        reason?: string;
    }): Promise<{
        id: any;
        refundNo: any;
        externalRefundNo: any;
        orderId: any;
        refundType: any;
        amount: number;
        reason: any;
        channel: any;
        status: any;
        statusText: string;
        pointsRefund: any;
        refundedAt: any;
        createdAt: any;
        items: {
            orderItemId: any;
            productName: any;
            refundQty: number;
            unitPrice: number;
            amount: number;
        }[];
    }>;
    execute(id: string): Promise<{
        id: any;
        refundNo: any;
        externalRefundNo: any;
        orderId: any;
        refundType: any;
        amount: number;
        reason: any;
        channel: any;
        status: any;
        statusText: string;
        pointsRefund: any;
        refundedAt: any;
        createdAt: any;
        items: {
            orderItemId: any;
            productName: any;
            refundQty: number;
            unitPrice: number;
            amount: number;
        }[];
    }>;
    byExternal(extNo: string): Promise<{
        id: any;
        refundNo: any;
        externalRefundNo: any;
        orderId: any;
        refundType: any;
        amount: number;
        reason: any;
        channel: any;
        status: any;
        statusText: string;
        pointsRefund: any;
        refundedAt: any;
        createdAt: any;
        items: {
            orderItemId: any;
            productName: any;
            refundQty: number;
            unitPrice: number;
            amount: number;
        }[];
    }>;
    detail(id: string): Promise<{
        id: any;
        refundNo: any;
        externalRefundNo: any;
        orderId: any;
        refundType: any;
        amount: number;
        reason: any;
        channel: any;
        status: any;
        statusText: string;
        pointsRefund: any;
        refundedAt: any;
        createdAt: any;
        items: {
            orderItemId: any;
            productName: any;
            refundQty: number;
            unitPrice: number;
            amount: number;
        }[];
    }>;
    list(status?: string, page?: string, size?: string): Promise<{
        records: {
            id: any;
            refundNo: any;
            externalRefundNo: any;
            orderId: any;
            refundType: any;
            amount: number;
            reason: any;
            channel: any;
            status: any;
            statusText: string;
            pointsRefund: any;
            refundedAt: any;
            createdAt: any;
            items: {
                orderItemId: any;
                productName: any;
                refundQty: number;
                unitPrice: number;
                amount: number;
            }[];
        }[];
        total: any;
        page: number;
        size: number;
    }>;
}
