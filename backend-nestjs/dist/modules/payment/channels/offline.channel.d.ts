import { PaymentChannel, RefundResult } from '../channel.interface';
export declare class OfflineChannel implements PaymentChannel {
    private readonly code;
    private readonly label;
    constructor(code: string, label: string);
    channelCode(): string;
    createPayment(): Promise<Record<string, any>>;
    query(): Promise<{
        status: string;
    }>;
    refund(): Promise<RefundResult>;
    queryRefund(): Promise<RefundResult>;
    verifyNotify(): boolean;
}
