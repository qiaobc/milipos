using System;
using System.Net.Http;
using System.Text;
using System.Text.Json;

namespace MiLiCashier.Data;

/// <summary>
/// 权限拉取（v1.0.102）：登录成功后调用 Refresh()，结果写入 Session.Perms。
///
/// ERP 端点：GET /api/pos/perms
/// 返回：{ perms:string[], can_view_flow:bool, can_return:bool, can_gift:bool, holdClearAuthMode:string }
///
/// 断网 / 鉴权失败时保留上次值（不抛异常，不挡登录流程）。
/// </summary>
public static class PermsStore
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(8) };

    /// <summary>上一次拉取的人话结果（状态栏排查用）。</summary>
    public static string LastMsg { get; private set; } = "";

    /// <summary>登录成功后调用，把权限写入 Session.Perms。</summary>
    public static void Refresh(string role)
    {
        if (UiSettings.ShotDefaults) { LastMsg = "截图模式：不拉权限"; return; }
        if (!BackendAuth.Configured) { LastMsg = "还没连接后台，权限暂不可用"; return; }

        try
        {
            var url = BackendAuth.Api("pos/perms");
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            using var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object
                || !root.TryGetProperty("code", out var c) || c.GetInt32() != 0)
            {
                LastMsg = "权限接口返回异常";
                return;
            }

            var data = root.TryGetProperty("data", out var d) ? d : default;
            if (data.ValueKind != JsonValueKind.Object)
            {
                LastMsg = "权限接口 data 段缺失";
                return;
            }

            Session.Perms = CashierPerms.FromErp(data, role);
            var pm = Session.Perms;
            LastMsg = $"权限已同步（改价={pm.PriceChange} 折扣={pm.Discount} 改量={pm.QtyChange} 删行={pm.RemoveItem} "
                    + $"清空={pm.CartClear} 挂单={pm.Hold} 赠送={pm.Gift} 退货={pm.Refund} 流水={pm.Records} "
                    + $"折扣下限={pm.Limits.MaxDiscountRate}% 改价上限={pm.Limits.MaxPriceChangeRate}%）";

            // 顺带拿一次收银台配置：电子秤秤码规则（13/18 位、前缀、重量单位）按后台「商品设置」走，
            // 否则后台改了规则、收银台还按老规则拆码，秤上扫出来就是错重量。
            TryLoadPosConfig();
        }
        catch (Exception ex)
        {
            LastMsg = "权限没拉到（" + Short(ex.Message) + "）";
        }
    }

    /// <summary>拉 /api/pos/config，把电子秤规则写进 ScaleBarcode 静态配置（失败保持上次值）。</summary>
    private static void TryLoadPosConfig()
    {
        try
        {
            var url = BackendAuth.Api("pos/config");
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            using var resp = Http.Send(req);
            using var doc = JsonDocument.Parse(resp.Content.ReadAsStringAsync().GetAwaiter().GetResult());
            if (!doc.RootElement.TryGetProperty("data", out var data)) return;
            if (!data.TryGetProperty("map", out var map) || map.ValueKind != JsonValueKind.Object) return;

            string? S(string k) => map.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
            var check = map.TryGetProperty("scale_check", out var c)
                        && (c.ValueKind == JsonValueKind.True || (c.ValueKind == JsonValueKind.String && c.GetString() == "true"));
            ScaleBarcode.Apply(S("scale_rule"), S("scale_rule18"), S("scale_prefix"), S("scale_unit"), check);
        }
        catch
        {
            // 配置拉不到不影响收银：继续用上次值 / 默认规则
        }
    }

    /// <summary>清空授权方式缓存（切换账号时用）。</summary>
    public static void Clear() => LastMsg = "";

    private static string Short(string s)
    {
        var t = (s ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
        return t.Length <= 40 ? t : t.Substring(0, 40) + "…";
    }
}
