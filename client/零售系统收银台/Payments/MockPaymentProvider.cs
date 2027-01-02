using System;

namespace MiLiCashier.Payments;

/// <summary>
/// 模拟支付通道：把"开单 → 支付 → 确认"全流程跑通，不接真实资金。
/// 接真实支付时，新建 WeChatDirectProvider / AggregateProvider 实现 IPaymentProvider 替换即可。
/// </summary>
public class MockPaymentProvider : IPaymentProvider
{
    public string Name => "Mock";

    public PayResult Pay(PayRequest req)
    {
        // TODO: 替换为真实调用（直连或聚合）
        return new PayResult
        {
            Success = true,
            Message = "支付成功(模拟)",
            TransactionId = "MOCK" + Guid.NewGuid().ToString("N").Substring(0, 12)
        };
    }

    public PayResult Query(string outTradeNo) =>
        new() { Success = true, Message = "已支付(模拟)", TransactionId = outTradeNo };

    public PayResult Refund(string outTradeNo, decimal amount, PayMethod method = PayMethod.Aggregate, decimal orderAmount = 0) =>
        new() { Success = true, Message = $"退款成功(模拟) {amount:C}" };
}
