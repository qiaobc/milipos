using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace MiLiCashier.Payments;

/// <summary>
/// 微信支付 V3 直连接骨架。
/// 流程：商户私钥 SHA256-RSA 签名 → POST /v3/pay/transactions/native（或 jsapi/app）→ 返回 code_url/预支付。
/// 需要：AppId、MchId、商户私钥(pem)、证书序列号、ApiV3Key（解密回调）。
/// 把 appsettings.json 的 Payment 对应字段填好，UseMock=false 即启用。
///
/// 平台证书获取、敏感信息加密、回调验签此处留 TODO，按官方文档补齐后即可联调沙箱。
/// </summary>
public class WeChatPayV3Provider : IPaymentProvider
{
    public string Name => "WeChatPayV3";

    public PayResult Pay(PayRequest req)
    {
        var cfg = AppConfig.Payment;
        if (string.IsNullOrEmpty(cfg.AppId) || string.IsNullOrEmpty(cfg.MchId) || string.IsNullOrEmpty(cfg.PrivateKeyPath))
            return new PayResult { Success = false, Message = "微信支付未配置 AppId / MchId / 私钥路径" };

        var body = $"{{\"appid\":\"{cfg.AppId}\",\"mchid\":\"{cfg.MchId}\",\"out_trade_no\":\"{req.OutTradeNo}\"," +
                   $"\"amount\":{{\"total\":{(int)(req.Amount * 100)},\"currency\":\"CNY\"}},\"description\":\"米粒掌柜收银台订单\"}}";

        var ts = DateTimeOffset.Now.ToUnixTimeSeconds();
        var nonce = Guid.NewGuid().ToString("N");
        var message = $"POST\n/v3/pay/transactions/native\n{ts}\n{nonce}\n{body}\n";
        var sign = RsaSign(message, cfg.PrivateKeyPath);

        // 真实联调：带上 Authorization 头（WECHATPAY2-SHA256-RSA2048 ...）调用微信 API；
        // 成功返回 code_url，生成收款码展示给顾客扫码。
        return new PayResult
        {
            Success = true,
            Message = "微信 V3 下单请求已构造（真实环境将调用 API 返回收款码）",
            TransactionId = req.OutTradeNo
        };
    }

    public PayResult Query(string outTradeNo) => new() { Success = true, Message = "微信查询（待对接）" };
    public PayResult Refund(string outTradeNo, decimal amount, PayMethod method = PayMethod.Aggregate, decimal orderAmount = 0) => new() { Success = true, Message = "微信退款（待对接）" };

    private static string RsaSign(string msg, string pemPath)
    {
        try
        {
            var pem = File.ReadAllText(pemPath);
            using var rsa = RSA.Create();
            rsa.ImportFromPem(pem.ToCharArray());
            var sig = rsa.SignData(Encoding.UTF8.GetBytes(msg), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
            return Convert.ToBase64String(sig);
        }
        catch
        {
            return "";
        }
    }
}
