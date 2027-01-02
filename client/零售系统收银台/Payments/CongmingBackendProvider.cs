using System;
using System.Text.Json;
using MiLiCashier.Data;

namespace MiLiCashier.Payments;

/// <summary>
/// 聪明付款（萤火虫）v1.3.0 —— 走**自家后台**的通道，不直连。
///
/// 为什么和大彩付不一样：
///   · 大彩付是收银机直连网关（参数在本机 appsettings.json），后台断了也能收；
///   · 聪明付款的签名密钥在后台（organization.channelConfig('CONGMINGPAY')），
///     收银台只有「通道码 + 付款码 + 金额」，交给 POST /api/payments/create，
///     由服务端 congming.channel.ts 调 /pay/micropay.do 并验签。
///
/// 所以这里必须联网 + 后台令牌可用；断网时如实说"聪明付款走服务端，现在连不上"，
/// **绝不能静默假成功**（那正是需求方最反感的「点了就结算、钱没到」）。
/// </summary>
public class CongmingBackendProvider : IPaymentProvider
{
    /// <summary>v1.7.5：显示名取后台下发的名称（现为「萤火虫」），后台改名这里跟着变。</summary>
    private static string Cn => PayLabels.Of(PayMethod.Aggregate, "congmingpay");

    public string Name => Cn;

    public PayResult Pay(PayRequest req)
    {
        try
        {
            if (!BackendAuth.Configured)
                return Fail(Cn + "走后台通道，但这台机现在没连上后台（未登录 / 没填后台地址）。"
                          + "请改用现金、大彩付或其他方式收款。");

            var amount = req.Amount <= 0m ? "0.00" : req.Amount.ToString("0.00");
            var body = new
            {
                channel = "congmingpay",
                orderNo = req.OutTradeNo ?? "",
                amount,
                storeId = AppConfig.Backend.StoreId,
                authCode = (req.AuthCode ?? "").Trim(),
                subject = req.Subject ?? ""
            };

            req.OnProgress?.Invoke("正在通过后台发起" + Cn + "，请顾客在手机上确认…");

            var d = BackendAuth.PostAsync("payments/create", body).GetAwaiter().GetResult();

            var status = Str(d, "status").ToUpperInvariant();
            var mode = Str(d, "mode");
            var tradeNo = Str(d, "tradeNo");
            var msg = Str(d, "message");

            /* 演示模式：后台没填正式商户号时会直接返回 SUCCESS —— 这种"成功"一分钱没到账，
               必须按失败处理，否则又是记账不走钱。 */
            if (string.Equals(mode, "demo", StringComparison.OrdinalIgnoreCase))
                return Fail("后台「" + Cn + "」还是演示模式（没填正式商户号 / 密钥），这一笔不会真收到钱。"
                          + "请让管理员在后台「收银设置 → 付款方式 → " + Cn + "」填正式参数，或改用其他付款方式。");

            if (status == "SUCCESS")
                return new PayResult
                {
                    Success = true,
                    Message = Cn + "成功",
                    TransactionId = tradeNo.Length > 0 ? tradeNo : (req.OutTradeNo ?? "")
                };

            if (status == "PAYING")
            {
                // 支付中：按失败返回，让收银员重扫一次；不做自动重试，避免重复扣款
                return Fail(string.IsNullOrWhiteSpace(msg)
                    ? "顾客还没确认付款（支付中）。请让顾客完成支付后再扫一次，或换其他方式。"
                    : msg);
            }

            return Fail(string.IsNullOrWhiteSpace(msg) ? Cn + "失败，请更换其他付款方式" : msg);
        }
        catch (Exception ex)
        {
            return Fail(Cn + "调用后台失败：" + ex.Message + "。请更换其他付款方式。");
        }
    }

    public PayResult Query(string outTradeNo)
    {
        try
        {
            if (!BackendAuth.Configured) return Fail("未连后台");
            var d = BackendAuth.GetAsync("payments/query?channel=congmingpay&tradeNo="
                                        + Uri.EscapeDataString(outTradeNo ?? "")).GetAwaiter().GetResult();
            var st = Str(d, "status").ToUpperInvariant();
            return new PayResult
            {
                Success = st == "SUCCESS",
                Message = StatusText(st, Str(d, "message")),
                TransactionId = outTradeNo ?? ""
            };
        }
        catch (Exception ex) { return Fail(ex.Message); }
    }

    /// <summary>退款：聪明付款的退款由后台通道处理（status: success / processing / failed）。
    /// 收银台目前没有单独的退款入口调用它，先保留实现，等退款流程接上来直接用。</summary>
    public PayResult Refund(string outTradeNo, decimal amount, PayMethod method = PayMethod.Aggregate, decimal orderAmount = 0)
    {
        try
        {
            if (!BackendAuth.Configured) return Fail("未连后台");
            var d = BackendAuth.PostAsync("payments/create", new
            {
                channel = "congmingpay",
                orderNo = outTradeNo ?? "",
                amount = (-Math.Abs(amount)).ToString("0.00"),   // 负数=退款（后端按此识别）
                storeId = AppConfig.Backend.StoreId
            }).GetAwaiter().GetResult();
            var st = Str(d, "status").ToUpperInvariant();
            return new PayResult
            {
                Success = st == "SUCCESS",
                Message = string.IsNullOrWhiteSpace(Str(d, "message")) ? "聪明付款退款已提交" : Str(d, "message"),
                TransactionId = outTradeNo ?? ""
            };
        }
        catch (Exception ex) { return Fail(ex.Message); }
    }

    private static string Str(JsonElement d, string name) =>
        d.ValueKind == JsonValueKind.Object && d.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String
            ? (v.GetString() ?? "") : "";

    private static string StatusText(string st, string msg) => st switch
    {
        "SUCCESS" => "支付成功",
        "PAYING" => string.IsNullOrWhiteSpace(msg) ? "支付中" : msg,
        _ => string.IsNullOrWhiteSpace(msg) ? "支付失败" : msg
    };

    private static PayResult Fail(string why) => new() { Success = false, Message = why };
}
