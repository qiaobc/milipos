import { PaymentChannel, RefundResult } from '../channel.interface';
import { OrganizationService } from '../../organization/organization.service';
export declare class CongmingChannel implements PaymentChannel {
    private org;
    private http;
    private readonly logger;
    private warnedNoNotify;
    constructor(org: OrganizationService);
    channelCode(): string;
    private notifyUrlOf;
    private config;
    private sign;
    private isDemo;
    createPayment(orderNo: string, amount: string, storeId: number, opts?: any): Promise<{
        channel: string;
        mode: string;
        orderNo: string;
        amount: string;
        status: string;
        tradeNo: string;
        message: string;
        raw?: undefined;
    } | {
        channel: string;
        status: string;
        tradeNo: any;
        raw: any;
        mode?: undefined;
        orderNo?: undefined;
        amount?: undefined;
        message?: undefined;
    } | {
        channel: string;
        status: string;
        tradeNo: string;
        raw: any;
        message: string;
        mode?: undefined;
        orderNo?: undefined;
        amount?: undefined;
    }>;
    createQr(orderNo: string, amount: string, storeId?: number, opts?: any): Promise<{
        channel: string;
        mode: string;
        status: string;
        qrCode: string;
        tradeNo: string;
        raw?: undefined;
        message?: undefined;
    } | {
        channel: string;
        status: string;
        qrCode: any;
        tradeNo: string;
        raw: any;
        message: string;
        mode?: undefined;
    }>;
    query(tradeNo: string): Promise<{
        status: string;
        tradeNo: string;
        amount?: undefined;
        message?: undefined;
    } | {
        status: string;
        amount: any;
        tradeNo?: undefined;
        message?: undefined;
    } | {
        status: string;
        message: string;
        tradeNo?: undefined;
        amount?: undefined;
    }>;
    refund(tradeNo: string, refundNo: string, amount: string, storeId?: number): Promise<RefundResult>;
    queryRefund(refundNo: string, storeId?: number): Promise<RefundResult>;
    verifyNotify(params: Record<string, string>, sign?: string): boolean;
    private msg;
}
