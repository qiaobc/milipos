/** 支付通道适配器接口：所有通道实现此接口即可插拔 */
export interface RefundResult {
  status: 'SUCCESS' | 'PROCESSING' | 'FAILED';
  channelRefundNo?: string;
  message?: string;
}

export interface PaymentChannel {
  channelCode(): string;
  createPayment(orderNo: string, amount: string, storeId: number, opts?: any): Promise<Record<string, any>>;
  /**
   * 查单。status 语义（1.35.1 起统一）：
   *   SUCCESS   已收款
   *   PAYING    等顾客输密码中（不能判死）
   *   CANCELLED 顾客取消 / 订单已关闭 / 撤销 / 超时未付 —— 明确不会再付，收银台立即停等
   *   NOTFOUND  通道查不到这笔单
   *   FAILED    通道明确失败
   *   REFUNDED  已退款
   * wayCode 是通道认出来的钱包（WECHAT/ALIPAY/UNIONPAY），部分通道不返回（如萤火虫），
   * 此时留空，由收银台按付款码前缀判断（1.35.0）。channelStatus 是通道原始状态码，留给后台排查。
   */
  query(tradeNo: string): Promise<{ status: string; amount?: string; wayCode?: string; message?: string; channelStatus?: string }>;
  refund(tradeNo: string, refundNo: string, amount: string): Promise<RefundResult>;
  queryRefund(refundNo: string): Promise<RefundResult>;
  verifyNotify(params: Record<string, string>, sign?: string): boolean;
}
