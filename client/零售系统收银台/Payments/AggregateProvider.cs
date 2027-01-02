using System;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace MiLiCashier.Payments;

/// <summary>
/// 聚合支付对接骨架（收钱吧 / 拉卡拉 / 富友等通用形态）。
/// 流程：统一下单 → 返回收款码/支付链接 → 轮询或接收回调确认到账。
/// 具体字段与签名方式以你选用的服务商文档为准，这里用常见的 MD5/HMAC 签名示例。
/// 把 appsettings.json 的 Payment.MerchantId / ApiKey / BaseUrl 填好，并把 UseMock 设为 false 即可启用。
///
/// 注意：下方 Pay() 仅演示"构造请求 + 签名"，真实联调时取消注释里的 HttpClient 调用并按返回解析。
/// </summary>
public class AggregateProvider : IPaymentProvider
{
    public string Name => "Aggregate";

    public PayResult Pay(PayRequest req)
    {
        var cfg = AppConfig.Payment;
        if (string.IsNullOrEmpty(cfg.MerchantId) || string.IsNullOrEmpty(cfg.ApiKey))
            return new PayResult { Success = false, Message = "聚合支付未配置商户号/密钥（请填 appsettings.json）" };

        var nonce = Guid.NewGuid().ToString("N");
        var body = new
        {
            merchant_id = cfg.MerchantId,
            out_trade_no = req.OutTradeNo,
            total_amount = (int)(req.Amount * 100), // 单位：分
            pay_type = MapPayType(req.Method),
            nonce_str = nonce,
            timestamp = DateTimeOffset.Now.ToUnixTimeSeconds()
        };
        var json = JsonSerializer.Serialize(body);
        var sign = Sign(json + cfg.ApiKey); // 真实场景按服务商要求拼接并签名

        // 真实联调（示例）：POST 到服务商下单接口，解析返回的收款码/状态
        // using var http = new HttpClient();
        // var resp = await http.PostAsync(cfg.BaseUrl + "/api/pay/unifiedorder",
        //     new StringContent(json, Encoding.UTF8, "application/json"));
        // var result = await resp.Content.ReadAsStringAsync();

        return new PayResult
        {
            Success = true,
            Message = "聚合下单请求已构造（真实环境将返回收款码）",
            TransactionId = req.OutTradeNo
        };
    }

    public PayResult Query(string outTradeNo) => new() { Success = true, Message = "聚合查询（待对接）" };
    public PayResult Refund(string outTradeNo, decimal amount, PayMethod method = PayMethod.Aggregate, decimal orderAmount = 0) => new() { Success = true, Message = "聚合退款（待对接）" };

    private static string MapPayType(PayMethod m) => m switch
    {
        PayMethod.WeChat => "WECHAT",
        PayMethod.AliPay => "ALIPAY",
        PayMethod.UnionPay => "UNIONPAY",
        _ => "AGGREGATE"
    };

    private static string Sign(string s)
    {
        using var md5 = MD5.Create();
        var sb = new StringBuilder();
        foreach (var b in md5.ComputeHash(Encoding.UTF8.GetBytes(s)))
            sb.Append(b.ToString("x2"));
        return sb.ToString();
    }
}
