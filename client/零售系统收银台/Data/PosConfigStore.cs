using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Text;
using System.Text.Json;

namespace MiLiCashier.Data;

/// <summary>
/// 收银台配置同步（v1.0.103）：GET/PUT /api/pos/config
///
/// ERP 返回两套数据：
///   - map：所有配置的当前值（已合并用户覆盖），key→value
///   - list：配置元数据（param_key/value_type/min/max/options/remark）
///
/// 收银台只关心 map 里自己用的那几项，不维护完整 list。
/// 保存时按 UiSettings 当前值批量推送到 ERP。
///
/// 缓存位置：AppDb.Meta "pos_config_map"
/// </summary>
public static class PosConfigStore
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };
    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };

    /// <summary>配置 map：param_key → 当前值。</summary>
    public static Dictionary<string, object> Map { get; private set; } = new();

    /// <summary>上一次拉取的人话结果。</summary>
    public static string LastMsg { get; private set; } = "";

    /// <summary>启动时拉一次，之后设置保存时同步回写。</summary>
    public static void Refresh()
    {
        if (UiSettings.ShotDefaults) { LastMsg = "截图模式：不拉配置"; return; }
        if (!BackendAuth.Configured) { LastMsg = "未连接后台"; return; }

        try
        {
            var url = BackendAuth.Api("pos/config");
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            using var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object
                || !root.TryGetProperty("code", out var c) || c.GetInt32() != 0)
            {
                LastMsg = "配置接口异常";
                return;
            }

            var data = root.TryGetProperty("data", out var d) ? d : default;
            if (data.ValueKind != JsonValueKind.Object) { LastMsg = "配置 data 缺失"; return; }

            // 取 map 段
            if (!data.TryGetProperty("map", out var mapEl) || mapEl.ValueKind != JsonValueKind.Object)
            {
                LastMsg = "配置 map 缺失";
                return;
            }

            Map = new Dictionary<string, object>();
            foreach (var prop in mapEl.EnumerateObject())
            {
                Map[prop.Name] = ElementToValue(prop.Value);
            }

            // 写入本机缓存
            try
            {
                var cache = JsonSerializer.Serialize(Map, Json);
                AppDb.MetaSet("pos_config_map", cache);
            }
            catch { }

            LastMsg = "配置已同步（" + Map.Count + " 项）";
        }
        catch (Exception ex)
        {
            LastMsg = "配置没拉到（" + Short(ex.Message) + "）";
        }
    }

    /// <summary>保存 UiSettings 变更到 ERP。</summary>
    public static bool SaveFromUiSettings(UiSettings ui)
    {
        if (!BackendAuth.Configured) return false;

        try
        {
            // 映射 UiSettings → ERP param_key
            var items = new List<object>();

            // 商品显示设置
            items.Add(new { key = "goods_show_price", value = ui.ShowPrice });
            items.Add(new { key = "goods_show_spec", value = ui.ShowSpec });
            items.Add(new { key = "goods_show_sku", value = ui.ShowSku });
            items.Add(new { key = "goods_show_member_price", value = ui.ShowMemberPrice });
            items.Add(new { key = "goods_show_stock", value = ui.ShowStock });

            // 购物车设置
            items.Add(new { key = "cart_show_barcode", value = ui.CartShowBarcode });

            // 保存
            var url = BackendAuth.Api("pos/config");
            var body = JsonSerializer.Serialize(new { items }, Json);
            using var req = new HttpRequestMessage(HttpMethod.Put, url);
            BackendAuth.Apply(req);
            req.Content = new StringContent(body, Encoding.UTF8, "application/json");
            using var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            if (resp.IsSuccessStatusCode)
            {
                LastMsg = "设置已同步到后台";
                return true;
            }
            else
            {
                LastMsg = "设置同步失败";
                return false;
            }
        }
        catch (Exception ex)
        {
            LastMsg = "设置同步异常：" + Short(ex.Message);
            return false;
        }
    }

    /// <summary>从 JsonElement 提取 C# 值。</summary>
    private static object ElementToValue(JsonElement el)
    {
        switch (el.ValueKind)
        {
            case JsonValueKind.True: return true;
            case JsonValueKind.False: return false;
            case JsonValueKind.Number:
                if (el.TryGetInt64(out var l)) return l;
                if (el.TryGetDecimal(out var d)) return d;
                return el.GetRawText();
            case JsonValueKind.String: return el.GetString() ?? "";
            default: return el.GetRawText();
        }
    }

    /// <summary>取配置值（带类型转换）。</summary>
    public static T Get<T>(string key, T defaultVal = default!)
    {
        if (Map.TryGetValue(key, out var v))
        {
            try
            {
                if (typeof(T) == typeof(bool)) return (T)(object)(v is bool b && b);
                if (typeof(T) == typeof(int)) return (T)(object)(v is int i ? i : Convert.ToInt32(v));
                if (typeof(T) == typeof(string)) return (T)(object)(v?.ToString() ?? "");
                return default!;
            }
            catch { return default!; }
        }
        return default!;
    }

    private static string Short(string s)
    {
        var t = (s ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
        return t.Length <= 30 ? t : t.Substring(0, 30) + "…";
    }
}
