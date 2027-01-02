using System;
using System.Net.Http;
using System.Text.Json;

namespace MiLiCashier.Data;

/// <summary>
/// 今日经营概况（v1.0.102）：GET /api/pos/today
///
/// 返回：{ order_count:int, sale_amount:float, return_amount:float }
///
/// 主窗口顶部显示「今日：X 单 / ¥XXXX.XX」，每 5 分钟刷新一次。
/// 断网 / 失败时保留上次值，不报错。
/// </summary>
public static class TodayStore
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(8) };

    public record TodayData(int OrderCount, decimal SaleAmount, decimal ReturnAmount);

    public static TodayData? Last { get; private set; }
    public static string LastMsg { get; private set; } = "";

    /// <summary>启动时拉一次，之后每 5 分钟刷新。</summary>
    public static void Refresh()
    {
        if (UiSettings.ShotDefaults) return;
        if (!BackendAuth.Configured) { LastMsg = "未连接后台"; return; }

        try
        {
            var url = BackendAuth.Api("pos/today");
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            using var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object
                || !root.TryGetProperty("code", out var c) || c.GetInt32() != 0)
            {
                LastMsg = "今日数据接口异常";
                return;
            }

            var data = root.TryGetProperty("data", out var d) ? d : default;
            if (data.ValueKind != JsonValueKind.Object) { LastMsg = "今日数据格式异常"; return; }

            var orders = data.TryGetProperty("order_count", out var oc) && oc.ValueKind == JsonValueKind.Number
                ? oc.GetInt32() : 0;
            var sales = data.TryGetProperty("sale_amount", out var sa) && sa.ValueKind == JsonValueKind.Number
                ? sa.GetDecimal() : 0m;
            var returns = data.TryGetProperty("return_amount", out var ra) && ra.ValueKind == JsonValueKind.Number
                ? ra.GetDecimal() : 0m;

            Last = new TodayData(orders, sales, returns);
            LastMsg = $"今日 {orders} 单 / 销售 ¥{sales:F2} / 退货 ¥{returns:F2}";
        }
        catch (Exception ex)
        {
            LastMsg = "今日数据没拉到（" + Short(ex.Message) + "）";
        }
    }

    /// <summary>
    /// v1.0.20：本机刚收完一单——顶部「今日」当场 +1，不等 5 分钟后的那次后台拉取。
    /// 这单此时往往还排在上传队列里（要等下一轮上报，最多 60 秒），
    /// 若只靠后台接口，收银员收完钱抬头看见的还是旧数字，会以为"没记上"。
    /// </summary>
    public static void AddLocal(decimal amount)
    {
        var d = Last;
        Last = d == null
            ? new TodayData(1, amount, 0m)
            : new TodayData(d.OrderCount + 1, d.SaleAmount + amount, d.ReturnAmount);
        LastMsg = $"今日 {Last.OrderCount} 单 / 销售 ¥{Last.SaleAmount:F2}（含本机刚收的 1 单，已入本机账）";
    }

    /// <summary>格式化显示字符串，供主窗口顶部显示。</summary>
    public static string DisplayText => Last switch
    {
        null => "",
        var d => d.OrderCount > 0
            ? $"今日 {d.OrderCount} 单  ¥{d.SaleAmount - d.ReturnAmount:F2}"
            : "今日 0 单",
    };

    private static string Short(string s)
    {
        var t = (s ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
        return t.Length <= 30 ? t : t.Substring(0, 30) + "…";
    }
}
