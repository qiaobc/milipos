import { PaymentChannel, RefundResult } from '../channel.interface';
import { TaimiService } from '../../taimi/taimi.service';
export declare class JingyoumiChannel implements PaymentChannel {
    private taimi;
    constructor(taimi: TaimiService);
    channelCode(): string;
    createPayment(): Promise<Record<string, any>>;
    query(): Promise<{
        status: "SUCCESS";
    }>;
    refund(tradeNo: string, refundNo: string, amount: string): Promise<RefundResult>;
    queryRefund(): Promise<RefundResult>;
    verifyNotify(): boolean;
}
