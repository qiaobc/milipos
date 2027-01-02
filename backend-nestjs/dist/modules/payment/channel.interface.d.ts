export interface RefundResult {
    status: 'SUCCESS' | 'PROCESSING' | 'FAILED';
    channelRefundNo?: string;
    message?: string;
}
export interface PaymentChannel {
    channelCode(): string;
    createPayment(orderNo: string, amount: string, storeId: number, opts?: any): Promise<Record<string, any>>;
    query(tradeNo: string): Promise<{
        status: string;
        amount?: string;
        wayCode?: string;
        message?: string;
        channelStatus?: string;
    }>;
    refund(tradeNo: string, refundNo: string, amount: string): Promise<RefundResult>;
    queryRefund(refundNo: string): Promise<RefundResult>;
    verifyNotify(params: Record<string, string>, sign?: string): boolean;
}
