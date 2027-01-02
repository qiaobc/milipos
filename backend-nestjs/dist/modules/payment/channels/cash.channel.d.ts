import { PaymentChannel, RefundResult } from '../channel.interface';
export declare class CashChannel implements PaymentChannel {
    channelCode(): string;
    createPayment(orderNo: string, amount: string): Promise<{
        channel: string;
        orderNo: string;
        amount: string;
        payable: boolean;
        tip: string;
    }>;
    query(): Promise<{
        status: string;
    }>;
    refund(): Promise<RefundResult>;
    queryRefund(): Promise<RefundResult>;
    verifyNotify(): boolean;
}
