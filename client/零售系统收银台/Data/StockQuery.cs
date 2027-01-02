using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;

namespace MiLiCashier.Data;

/// <summary>
/// 后台「实时库存」里的一行（来自 api/stock.php?action=query）。
///
/// ★ 库存口径（与后台 pages/stock.php 完全一致，改这里要一起改）：
///   Stock       = **本店**库存（pos_shop_stock.stock，收银员关心的是这个）
///   StockTotal  = 全店合计（pos_product.stock，由后台 pos_shop_stock_sync_total 维护）
///   本店没建过库存行的商品（从没入过库）后台按 0 给，不是查不到。
/// </summary>
public sealed class StockRow
{
    [JsonPropertyName("sku")]         public string Sku { get; set; } = "";
    [JsonPropertyName("barcode")]     public string Barcode { get; set; } = "";
    [JsonPropertyName("name")]        public string Name { get; set; } = "";
    [JsonPropertyName("cat")]         public string Cat { get; set; } = "";
    [JsonPropertyName("unit")]        public string Unit { get; set; } = "";
    [JsonPropertyName("spec")]        public string Spec { get; set; } = "";
    [JsonPropertyName("sale_cents")]  public int SaleCents { get; set; }
    [JsonPropertyName("stock")]       public decimal Stock { get; set; }
    [JsonPropertyName("stock_warn")]  public decimal StockWarn { get; set; }
    [JsonPropertyName("stock_total")] public decimal StockTotal { get; set; }
    [JsonPropertyName("life")]        public string Life { get; set; } = "";
    [JsonPropertyName("life_name")]   public string LifeName { get; set; } = "";
    [JsonPropertyName("updated_at")]  public string UpdatedAt { get; set; } = "";

    // ---- 界面上显示用的（模型自己算好，XAML 里只管绑）----

    public string SkuText => string.IsNullOrEmpty(Sku) ? "—" : Sku;
    public string BarcodeText => string.IsNullOrEmpty(Barcode) ? "—" : Barcode;
    public string CatText => string.IsNullOrEmpty(Cat) ? "未分类" : Cat;
    public string UnitText => string.IsNullOrEmpty(Unit) ? "件" : Unit;
    public string SpecText => (Spec ?? "").Trim();

    /// <summary>单位 + 规格，如「瓶 · 550ml」。</summary>
    public string SubText
    {
        get
        {
            var u = UnitText;
            var s = SpecText;
            if (s.Length > 0) return u + " · " + s;
            return u;
        }
    }

    public string PriceText => "￥" + (SaleCents / 100m).ToString("0.00");

    public string StockText => Num.Fmt(Stock);
    public string StockTotalText => Num.Fmt(StockTotal);
    public string WarnText => StockWarn > 0 ? Num.Fmt(StockWarn) : "—";

    /// <summary>低库存（设了预警线且已到线以下）→ 列表里整行标黄。</summary>
    public bool IsLow => StockWarn > 0 && Stock <= StockWarn;

    /// <summary>生命周期里「不正常」的才显示（淘汰 / 停购 / 停用），正常的不占地方。</summary>
    public string LifeText =>
        (Life.Length > 0 && Life != "normal" && Life != "draft")
            ? (string.IsNullOrEmpty(LifeName) ? Life : LifeName)
            : "";
}

/// <summary>一次查询的结果（Ok=false 时看 Msg，界面直接显这句人话）。</summary>
public sealed class StockQueryResult
{
    public bool Ok { get; set; }
    public string Msg { get; set; } = "";
    public List<StockRow> Rows { get; set; } = new();
    public int Total { get; set; }
    public bool HasMore { get; set; }
    public bool Ambiguous { get; set; }
    public string ShopName { get; set; } = "";
    public SyncFailKind Kind { get; set; } = SyncFailKind.None;
}

/// <summary>
/// 库存查询客户端（工作台 → 库存查询）。
///
/// 走的是后台实时数据 —— 本机商品档案里**没有**库存（后台下发时 stock 恒为 0），
/// 所以断网查不了，这时给人话提示，不装作"库存 0"。
/// </summary>
public static class StockQuery
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(15) };

    private static readonly JsonSerializerOptions Json = new()
    {
        PropertyNameCaseInsensitive = true,
    };

    /// <summary>每页条数（后台硬上限 100）。</summary>
    public const int PageSize = 30;

    /// <summary>
    /// 查一次。
    /// </summary>
    /// <param name="code">条码 / 自编码 / 商品名（空 = 全部）。</param>
    /// <param name="exact">true = 精确匹配（扫码直查单条）；false = 模糊（列表筛选）。</param>
    public static async Task<StockQueryResult> QueryAsync(string code, bool exact, int offset, int limit = PageSize,
        CancellationToken ct = default)
    {
        var res = new StockQueryResult();
        code = (code ?? "").Trim();

        // 还没激活后台（登录页右下角「服务器设置」没填过）→ 别发一个必定失败的请求
        if (!BackendAuth.Configured)
        {
            res.Kind = SyncFailKind.NotReady;
            res.Msg = "这台收银机还没连接后台：请在登录页右下角点「服务器设置」，填后台网址和管理员账号后激活。";
            return res;
        }

        var qs = "stock.php?action=query&limit=" + limit + "&offset=" + offset
               + (exact ? "&exact=1" : "")
               + (code.Length > 0 ? "&code=" + Uri.EscapeDataString(code) : "");

        HttpResponseMessage resp;
        string txt;
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, BackendAuth.Api(qs));
            BackendAuth.Apply(req);
            resp = await Http.SendAsync(req, ct).ConfigureAwait(true);
            txt = await resp.Content.ReadAsStringAsync().ConfigureAwait(true);
        }
        catch (Exception ex)
        {
            var d = SyncDiagnosis.FromException(ex.GetType().Name, AppConfig.Backend.Url, 0);
            res.Kind = d.Kind;
            res.Msg = d.Msg;
            return res;
        }

        if (!resp.IsSuccessStatusCode)
        {
            // 后台还没传带这个接口的部署包 → 404 返回一页 HTML
            res.Msg = txt.TrimStart().StartsWith("<")
                ? "后台还没有「库存查询」接口（HTTP " + (int)resp.StatusCode + "）：请先把新版后台部署包传上去"
                : "后台返回 HTTP " + (int)resp.StatusCode;
            return res;
        }

        try
        {
            var dto = JsonSerializer.Deserialize<StockQueryDto>(txt, Json);
            if (dto == null)
            {
                res.Msg = "后台返回的数据解析不了";
                return res;
            }
            if (!dto.Ok)
            {
                res.Msg = string.IsNullOrEmpty(dto.Msg) ? "后台拒绝了这次查询" : dto.Msg;
                return res;
            }
            res.Ok = true;
            res.Rows = dto.Rows ?? new List<StockRow>();
            res.Total = dto.Total;
            res.HasMore = dto.HasMore;
            res.Ambiguous = dto.Ambiguous;
            res.ShopName = dto.Shop ?? "";
        }
        catch
        {
            res.Msg = "后台返回的数据解析不了";
        }
        return res;
    }
}

/* ---------------- api/stock.php?action=query 的响应报文 ---------------- */

internal sealed class StockQueryDto
{
    [JsonPropertyName("ok")]        public bool Ok { get; set; }
    [JsonPropertyName("msg")]       public string? Msg { get; set; }
    [JsonPropertyName("shop")]      public string? Shop { get; set; }
    [JsonPropertyName("rows")]      public List<StockRow>? Rows { get; set; }
    [JsonPropertyName("total")]     public int Total { get; set; }
    [JsonPropertyName("has_more")]  public bool HasMore { get; set; }
    [JsonPropertyName("ambiguous")] public bool Ambiguous { get; set; }
}
