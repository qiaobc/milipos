import { PaymentChannel, RefundResult } from '../channel.interface';
import { OrganizationService } from '../../organization/organization.service';
export declare class JucaiChannel implements PaymentChannel {
    private org;
    private http;
    private readonly logger;
    private warnedNoNotify;
    constructor(org: OrganizationService);
    channelCode(): string;
    private notifyUrlOf;
    private config;
    private sign;
    private signed;
    private isDemo;
    createPayment(orderNo: string, amount: string, storeId: number, opts?: any): Promise<{
        channel: string;
        mode: string;
        orderNo: string;
        amount: string;
        status: string;
        tradeNo: string;
        message: string;
        wayCode?: undefined;
        raw?: undefined;
    } | {
        channel: string;
        status: string;
        tradeNo: any;
        wayCode: string;
        raw: any;
        mode?: undefined;
        orderNo?: undefined;
        amount?: undefined;
        message?: undefined;
    } | {
        channel: string;
        status: string;
        tradeNo: any;
        wayCode: string;
        raw: any;
        message: string;
        mode?: undefined;
        orderNo?: undefined;
        amount?: undefined;
    } | {
        channel: string;
        status: string;
        tradeNo: string;
        raw: any;
        message: string;
        mode?: undefined;
        orderNo?: undefined;
        amount?: undefined;
        wayCode?: undefined;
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
        tradeNo: any;
        raw: any;
        message: string;
        mode?: undefined;
    }>;
    query(tradeNo: string): Promise<{
        status: string;
        amount: undefined;
        tradeNo: string;
        wayCode?: undefined;
        message?: undefined;
        channelStatus?: undefined;
    } | {
        status: string;
        amount: string | undefined;
        wayCode: string;
        tradeNo?: undefined;
        message?: undefined;
        channelStatus?: undefined;
    } | {
        status: string;
        message: string;
        wayCode: string;
        amount?: undefined;
        tradeNo?: undefined;
        channelStatus?: undefined;
    } | {
        status: string;
        channelStatus: string;
        message: string;
        amount?: undefined;
        tradeNo?: undefined;
        wayCode?: undefined;
    }>;
    refund(tradeNo: string, refundNo: string, amount: string, storeId?: number): Promise<RefundResult>;
    queryRefund(refundNo: string, storeId?: number): Promise<RefundResult>;
    verifyNotify(params: Record<string, string>, sign?: string): boolean;
    private isPaying;
    private msg;
    private today;
}
