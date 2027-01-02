using System;

namespace MiLiCashier.Payments;

/// <summary>支付方式。Balance = 会员储值卡余额支付；Cash = 现金（不走支付通道，本地记账 + 算找零）。</summary>
public enum PayMethod
{
    WeChat,
    AliPay,
    UnionPay,
    Aggregate, // 聚合收款（经巨彩付动态码）
    Balance,   // 会员储值余额
    Cash       // 现金：不经通道，仅本地记账（收银员收现、系统算找零）
}

public class PayRequest
{
    public string OutTradeNo { get; set; } = "";
    public decimal Amount { get; set; }
    public PayMethod Method { get; set; }
    /// <summary>顾客付款码（被扫 authCode）。仅被扫/条码支付需要；主扫与会员余额留空。</summary>
    public string AuthCode { get; set; } = "";

    /// <summary>
    /// 顾客账单上显示的「商品名称」（巨彩付下单报文的 subject / body 字段）。
    ///
    /// 收银员用它没有感知，但**顾客在微信/支付宝里翻账单看的就是它** ——
    /// 留空或写死成软件名，顾客就对不上自己买了什么（2026-09-21 需求方反馈）。
    /// 由 <see cref="PaySubject.Build(System.Collections.Generic.IEnumerable{MiLiCashier.CartLine})"/> 按本单商品生成。
    /// </summary>
    public string Subject { get; set; } = "";

    /// <summary>进度回调：轮询确认支付结果时实时上报友好提示（如“顾客正在支付中”），避免收银员误以为卡死。可为 null。</summary>
    public Action<string>? OnProgress { get; set; }

    /// <summary>
    /// v1.3.0：后台付款方式的原始通道码（jucai / congmingpay / …）。
    /// <para>为什么要它：巨彩付和聪明付款在 <see cref="PayMethod"/> 里都落成 Aggregate，
    /// 光看枚举分不出该走哪家网关 —— 走错就等于拿巨彩的凭证去扣聪明付的单。</para>
    /// <para>非空且 <see cref="PaymentService"/> 登记过同名通道时，优先用它。</para>
    /// </summary>
    public string ChannelKey { get; set; } = "";
}

public class PayResult
{
    public bool Success { get; set; }
    public string Message { get; set; } = "";
    public string TransactionId { get; set; } = "";
}

/// <summary>
/// 支付通道抽象。直连微信/支付宝、聚合支付、会员余额，都实现这个接口。
/// 真实接入时：直连用官方 .NET SDK（证书/签名/异步回调）；聚合用服务商统一 API。
/// </summary>
public interface IPaymentProvider
{
    string Name { get; }

    PayResult Pay(PayRequest req);
    PayResult Query(string outTradeNo);
    // method 用于退款时推导 wayCode；orderAmount 为原订单总额（元），退款报文需带上。
    PayResult Refund(string outTradeNo, decimal amount, PayMethod method = PayMethod.Aggregate, decimal orderAmount = 0);
}
