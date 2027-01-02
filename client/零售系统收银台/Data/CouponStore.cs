using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Text;
using System.Text.Json;

namespace MiLiCashier.Data;

/// <summary>后台下发的「会员名下的一张券」（对应 SupermarketERP mem_coupon）。</summary>
public sealed class CouponInfo
{
    /// <summary>ERP 主键（mem_coupon.id）——结算时传 coupon_ids 用它。</summary>
    public long Id { get; set; }
    /// <summary>券码（coupon_no）。</summary>
    public string Code { get; set; } = "";
    /// <summary>券模板名（tpl_name）。</summary>
    public string Name { get; set; } = "";
    /// <summary>券形态：1满减 2折扣 3赠品 4代金。</summary>
    public int Type { get; set; }
    public string TypeLabel { get; set; } = "";
    /// <summary>面额（元）：满减/代金券的减免额。</summary>
    public decimal Value { get; set; }
    /// <summary>折扣率（折扣券，0.85 = 8.5 折）。</summary>
    public decimal DiscountRate { get; set; }
    public string ValueLabel { get; set; } = "";
    /// <summary>使用门槛（元）。</summary>
    public decimal MinAmount { get; set; }
    /// <summary>折扣券单笔封顶（元，0 = 不封顶）。</summary>
    public decimal CapAmount { get; set; }
    /// <summary>到期日（yyyy-MM-dd；空 = 不限期）。</summary>
    public string ExpireDate { get; set; } = "";
    /// <summary>true = 限指定商品（goods_ids 非空）；false = 全场通用。</summary>
    public bool ProductScope { get; set; }
    public bool Stackable { get; set; } = true;

    /// <summary>本单可抵金额（ERP 按本单明细算好；0 = 抵不了）。</summary>
    public decimal Deduct { get; set; }
    /// <summary>不可用原因（ERP 口径；可用时是「可用」）。</summary>
    public string Reason { get; set; } = "";

    /// <summary>本单能不能用 —— 唯一判据是服务端算出的可抵额 &gt; 0（前台不自己判断）。</summary>
    public bool Usable => Deduct > 0m;
    public bool NotUsable => Deduct <= 0m;

    /// <summary>列表/弹窗上给收银员看的一行字。</summary>
    public string Display => Name
        + (ValueLabel.Length > 0 ? "（" + ValueLabel + "）" : "")
        + (ExpireDate.Length > 0 ? " 至" + ExpireDate : "");

    /// <summary>副行小字：适用范围 / 封顶，收银员一眼看清这券怎么用。</summary>
    public string Hint => (ProductScope ? "限指定商品" : "全场通用")
        + (Type == 2 && CapAmount > 0m ? $" · 最多抵 {CapAmount:0.##} 元" : "");

    /// <summary>第三行：可抵额（绿）/ 不可用原因（灰）。</summary>
    public string DeductText => Usable ? $"本单可抵 {Deduct:0.##} 元" : Reason;
}

/// <summary>本单已经用掉的一张券（核销在 ERP 结算事务里做，小票/上报都要用它）。</summary>
public sealed class UsedCoupon
{
    /// <summary>ERP 主键（mem_coupon.id）——结算报文 coupon_ids 用它。</summary>
    public long CouponId { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    /// <summary>这张券在本单抵了多少（元）。</summary>
    public decimal Amount { get; set; }
    public string OrderNo { get; set; } = "";
}

/// <summary>
/// 优惠券：调用 SupermarketERP「会员本单可用券」接口（v1.0.98 起，原 api/coupon.php 已随
/// 旧 PHP 后台一起废弃 —— ERP 没有这个路由，老代码查出来永远是空列表）。
///
/// 三条铁律：
///   1) **能不能用、能抵多少，一律服务端算**（/member/usable-coupons 按本单明细逐张试算），
///      前台只展示、不重算 —— 免得前后台两套算法，口径对不上就得改两边。
///   2) 核销不在这里做：券的核销在 ERP 结算（/pos/checkout）事务里原子完成
///      （calcCoupons + writeOffCoupons），前台上报时传 coupon_ids 即可。
///   3) 连不上后台不算致命：返回空列表让界面按「没有券」处理，**绝不阻塞收银**。
/// </summary>
public static class CouponStore
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };

    /// <summary>券服务器连通状态（供前台提示用）。</summary>
    public static bool? ServerOnline { get; private set; } = null;

    /// <summary>
    /// 查某会员名下「本单可用」的券（每张带可抵额 + 不可用原因）。
    /// </summary>
    /// <param name="memberId">ERP 会员主键（Member.ErpId）；≤0 = 本机会员/散客，返回空列表。</param>
    /// <param name="lines">本单明细（门槛、指定商品券要靠它算基数）。</param>
    public static List<CouponInfo> List(long memberId, IEnumerable<CartLine>? lines)
    {
        var res = new List<CouponInfo>();
        if (memberId <= 0) return res;                       // 本机/散会员没有 ERP 主键，查不了
        if (!BackendAuth.Configured) { ServerOnline = false; return res; }

        // items 与上报结算同口径：只送能映射到 sku_id 的行（手工金额行 / 未同步商品送不了，
        // 后台按送到的行算基数 —— 预览和落单看到的是同一批行，不会一个能抵一个不能抵）。
        var items = new List<object>();
        if (lines != null)
        {
            foreach (var l in lines)
            {
                if (l == null || l.Qty == 0m) continue;
                if (l.Sku == Cart.ManualSku) continue;
                var skuId = AppDb.ProductGet(l.Sku)?.SkuId ?? 0L;
                if (skuId <= 0) continue;
                items.Add(new Dictionary<string, object?>
                {
                    ["sku_id"]  = skuId,
                    ["qty"]     = (double)l.Qty,
                    ["amount"]  = l.Amount,
                    ["source"]  = l.IsGift ? "gift" : "sale",
                });
            }
        }

        var url = BackendAuth.Api($"member/usable-coupons/{memberId}")
                + "?items=" + Uri.EscapeDataString(JsonSerializer.Serialize(items));

        string txt;
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            var resp = Http.Send(req);
            txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            ServerOnline = resp.IsSuccessStatusCode;
            if (!resp.IsSuccessStatusCode) return res;
        }
        catch
        {
            ServerOnline = false;
            return res;
        }

        try
        {
            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return res;
            if (root.TryGetProperty("code", out var code) && code.ValueKind == JsonValueKind.Number
                && code.GetInt32() != 0) return res;
            if (!root.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Array) return res;
            foreach (var el in data.EnumerateArray()) res.Add(Parse(el));
        }
        catch
        {
            // 解析坏了就当没有，别把异常抛给收银界面
        }
        return res;
    }

    // ---- 内部 ----

    private static CouponInfo Parse(JsonElement el)
    {
        var type     = (int)Num(el, "coupon_type");
        var amount   = Num(el, "amount");          // 元（ERP 直接给 DOUBLE，不是分！）
        var rate     = Num(el, "discount_rate");   // 0.85
        var min      = Num(el, "min_amount");
        var cap      = Num(el, "max_discount");
        var goodsIds = Str(el, "goods_ids");

        var info = new CouponInfo
        {
            Id           = (long)Num(el, "id"),
            Code         = Str(el, "coupon_no"),
            Name         = Str(el, "tpl_name"),
            Type         = type,
            DiscountRate = rate,
            Value        = amount,
            MinAmount    = min,
            CapAmount    = cap,
            ExpireDate   = DatePart(Str(el, "end_at")),
            ProductScope = goodsIds.Length > 0,
            Stackable    = Num(el, "stackable", 1m) != 0m,
            Deduct       = Num(el, "deduct"),
            Reason       = Str(el, "reason"),
        };
        info.TypeLabel = type switch
        {
            1 => "满减券",
            2 => "折扣券",
            3 => "赠品券",
            4 => "代金券",
            _ => "优惠券",
        };
        info.ValueLabel = type switch
        {
            1 => $"满 {min:0.##} 减 {amount:0.##} 元",
            2 => $"{rate * 10m:0.#} 折" + (cap > 0m ? $"（最多抵 {cap:0.##} 元）" : ""),
            3 => "指定商品免费",
            4 => $"{amount:0.##} 元",
            _ => "",
        };
        return info;
    }

    /// <summary>"2026-12-31 00:00:00" / "2026-12-31T23:59:59.000Z" → "2026-12-31"。</summary>
    private static string DatePart(string s)
    {
        s = (s ?? "").Trim();
        return s.Length >= 10 ? s.Substring(0, 10) : "";
    }

    private static string Str(JsonElement el, string name)
    {
        if (el.ValueKind == JsonValueKind.Object && el.TryGetProperty(name, out var v))
        {
            if (v.ValueKind == JsonValueKind.String) return v.GetString() ?? "";
            if (v.ValueKind == JsonValueKind.Number) return v.ToString();
        }
        return "";
    }

    private static decimal Num(JsonElement el, string name, decimal def = 0m)
    {
        if (el.ValueKind != JsonValueKind.Object || !el.TryGetProperty(name, out var v)) return def;
        if (v.ValueKind == JsonValueKind.Number && v.TryGetDecimal(out var n)) return n;
        if (v.ValueKind == JsonValueKind.String && decimal.TryParse(v.GetString(), out var s)) return s;
        return def;
    }
}
