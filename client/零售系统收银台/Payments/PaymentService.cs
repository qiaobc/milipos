using System.Collections.Generic;

namespace MiLiCashier.Payments;

/// <summary>
/// 支付路由：按支付方式把请求分派到对应通道。
/// 直连（微信/支付宝，降本）与聚合（多通道，省心）并存，配置化切换、互不影响。
/// </summary>
public class PaymentService
{
    private readonly Dictionary<PayMethod, IPaymentProvider> _providers = new();

    /// <summary>v1.3.0：按后台通道码登记的通道（jucai / congmingpay / …）。
    /// 巨彩付与聪明付款在枚举里都是 Aggregate，靠这张表分流。</summary>
    private readonly Dictionary<string, IPaymentProvider> _byChannel = new(System.StringComparer.OrdinalIgnoreCase);

    public void Register(PayMethod method, IPaymentProvider provider) => _providers[method] = provider;

    /// <summary>按通道码登记（小写比较）。同名时覆盖。</summary>
    public void RegisterChannel(string key, IPaymentProvider provider)
    {
        key = (key ?? "").Trim();
        if (key.Length > 0) _byChannel[key] = provider;
    }

    public PayResult Pay(PayRequest req)
    {
        var t0 = System.DateTime.Now;
        PayResult r;

        // v1.3.0：给了通道码就优先用它 —— 巨彩付 / 聪明付款各走各的网关
        var key = (req.ChannelKey ?? "").Trim();
        if (key.Length > 0 && _byChannel.TryGetValue(key, out var byKey))
            r = byKey.Pay(req);
        else if (_providers.TryGetValue(req.Method, out var p))
            r = p.Pay(req);
        else
            r = new PayResult { Success = false, Message = "未配置该支付通道" };

        // v96 设备日志：支付发起与结果（通道 / 金额 / 单号 / 耗时）——
        // 顾客说"我付了但你们没收到"时，这条日志是第一条要看的证据。
        try
        {
            Data.FileLog.Device(r.Success ? "支付成功" : "支付未成功",
                "通道=" + req.Method + " | 金额=" + req.Amount.ToString("0.00")
                + " | 单号=" + req.OutTradeNo
                + (req.AuthCode.Length > 0 ? " | 付款码=" + Mask(req.AuthCode) : "")
                + " | 耗时=" + (int)(System.DateTime.Now - t0).TotalMilliseconds + "ms"
                + (r.TransactionId.Length > 0 ? " | 通道流水=" + r.TransactionId : "")
                + " | 返回=" + r.Message);
        }
        catch { }
        return r;
    }

    public PayResult Query(PayMethod method, string outTradeNo) =>
        _providers.TryGetValue(method, out var p) ? p.Query(outTradeNo)
                                                  : new PayResult { Success = false, Message = "未配置" };

    public PayResult Refund(PayMethod method, string outTradeNo, decimal amount, decimal orderAmount = 0)
    {
        var r = _providers.TryGetValue(method, out var p)
            ? p.Refund(outTradeNo, amount, method, orderAmount)
            : new PayResult { Success = false, Message = "未配置" };

        // v96 设备日志：退款是"钱往外走"的动作，成败都要留痕（谁退的由收银日志记，这里记通道结果）
        try
        {
            Data.FileLog.Device(r.Success ? "退款成功" : "退款未成功",
                "通道=" + method + " | 退款额=" + amount.ToString("0.00")
                + (orderAmount > 0 ? " | 原单额=" + orderAmount.ToString("0.00") : "")
                + " | 单号=" + outTradeNo
                + " | 返回=" + r.Message);
        }
        catch { }
        return r;
    }

    /// <summary>付款码脱敏：只留后 4 位（日志里不该出现完整付款码）。</summary>
    private static string Mask(string code)
    {
        code = (code ?? "").Trim();
        return code.Length <= 4 ? "****" : "****" + code.Substring(code.Length - 4);
    }

    /// <summary>按当前 appsettings.json（UseMock）装配好通道的支付服务实例，供主窗口与记录/退款窗口复用。</summary>
    public static PaymentService CreateConfigured()
    {
        var svc = new PaymentService();
        if (AppConfig.UseMock)
        {
            svc.Register(PayMethod.WeChat, new MockPaymentProvider());
            svc.Register(PayMethod.AliPay, new MockPaymentProvider());
            svc.Register(PayMethod.UnionPay, new MockPaymentProvider());
            svc.Register(PayMethod.Aggregate, new MockPaymentProvider());
            svc.Register(PayMethod.Balance, new MockPaymentProvider());
        }
        else
        {
            svc.Register(PayMethod.WeChat, new JuCaiFuProvider());
            svc.Register(PayMethod.AliPay, new JuCaiFuProvider());
            svc.Register(PayMethod.UnionPay, new JuCaiFuProvider());
            svc.Register(PayMethod.Aggregate, new JuCaiFuProvider());
            svc.Register(PayMethod.Balance, new MockPaymentProvider()); // 会员余额走本地库
        }

        /* v1.3.0（需求方 2026-12-21）：聪明付款接上。
           它家通道在**我们自己后台**里（payment/channels/congming.channel.ts：条码/预支付/查询/退款都有），
           收银台只管把通道码 + 付款码 + 金额交给 /api/payments/create，签名和密钥都在服务端。
           以前这里没有它 → 「聪明付款」那格被判定"没接入"，永远点不动。 */
        svc.RegisterChannel("congmingpay", new CongmingBackendProvider());
        return svc;
    }
}
