using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using MiLiCashier.Models;

namespace MiLiCashier.Data;

/// <summary>建档上传结果（给状态栏/日志用）。</summary>
public sealed class ProductPushResult
{
    public bool Ok { get; set; }
    public string Msg { get; set; } = "";

    /// <summary>本次成功条数。</summary>
    public int OkCount { get; set; }

    /// <summary>本次失败条数（留在队列里下次再传）。</summary>
    public int FailCount { get; set; }

    /// <summary>后台最终使用的自编码（可能与本机先算的不一样，见 <see cref="ProductPushResult.SkuChanged"/>）。</summary>
    public string Sku { get; set; } = "";

    /// <summary>后台是不是换了自编码（本机要跟着改）。</summary>
    public bool SkuChanged { get; set; }

    /// <summary>后台已经有这个条码的商品了（不重复建档）。</summary>
    public bool Dup { get; set; }

    /// <summary>
    /// 后台给这件货的商品主键（goods_sku.id）。
    /// ★ 必须落回本机：结算上报是按 sku_id 认商品的，本机新建档的 SkuId 是 0，
    ///   不回写的话这单的商品行会被上报端整行跳过 —— 后台看不到这件货、库存也不动。
    /// </summary>
    public long SkuId { get; set; }
}

/// <summary>按条码从后台商品库读回来的档案（"名称能读到就自动填上"那一环）。</summary>
public sealed class ProductLookupResult
{
    public bool Ok { get; set; }
    public string Msg { get; set; } = "";

    /// <summary>后台商品库里有没有这个条码。</summary>
    public bool Found { get; set; }

    public string Sku { get; set; } = "";
    public string Barcode { get; set; } = "";
    public string Name { get; set; } = "";
    public decimal PriceSale { get; set; }
    public decimal PriceCost { get; set; }
    public int CatId { get; set; }
    public string CatCode { get; set; } = "";
    public string CatName { get; set; } = "";
    public string Unit { get; set; } = "";
    public string Spec { get; set; } = "";
    public string Life { get; set; } = "";

    // ---- v1.0.52：建档窗能预填的其它字段 ----
    public string ShortName { get; set; } = "";
    public string Brand { get; set; } = "";
    public string Mnemonic { get; set; } = "";
    public string PackUnit { get; set; } = "";
    public decimal PriceMember { get; set; }
}

/// <summary>
/// 扫码建档的「上传后台」链路（v100）。
///
/// 设计要点（照着 v82 订单上报那套来，理由一样）：
///   · **本机先落地**：建档那一刻就写进本机商品档案、马上能卖 —— 收银台是离线优先的，
///     不能因为后台连不上就让收银员建不了档、卖不了货。
///   · **上传是后台线程 + 待传队列**：断网/后台没升级/密钥不对 都不丢，联网后自动补传。
///   · **同步商品时不丢本机新建的档**：后台下发的档案是"整体替换"本机表的，
///     没上传成功的本机新建档要是被顺手抹掉，收银员会看到"刚建的货凭空消失"。
///     所以 <see cref="PendingProducts"/> 会在同步之后把它们补回去。
///
/// ★ v1.0.99：接口从米粒旧后台的 <c>api/products.php</c> 换成 SupermarketERP 的
///   <c>POST /api/pos/goods/quick-create</c>（建档）和 <c>GET /api/pos/product/by-code</c>（按条码查名称）。
///   ERP 是 Fastify + /api/pos/* 路由，**根本没有 .php 路由** —— 旧地址打过去只会 404，
///   本机建档的商品永远传不到后台（队列里排一辈子）。金额单位也从「分」换成「元」（ERP 就是元）。
/// </summary>
public static class ProductUploader
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(20) };
    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };

    private static readonly object Gate = new();

    /// <summary>上次上传的结果（诊断页/设置页直接读，别再自己发一次请求）。</summary>
    public static (int Ok, int Fail, string Msg) Last { get; private set; } = (0, 0, "");

    /// <summary>本机还有几条建档没传上后台。</summary>
    public static int Pending() => AppDb.ProductPendingCount();

    /// <summary>能不能连后台（没激活就压根别发请求）。</summary>
    public static bool Configured => BackendAuth.Configured;

    /// <summary>把一件刚建好档的商品排进上传队列（本机档案已经写好了才调这里）。</summary>
    public static void Queue(Product p)
    {
        // ★ v1.0.106：报文组装与写队列分开 catch，并且**失败一定写设备日志**。
        //   以前是一整句 `try { AppDb.ProductEnqueue(p.Sku, BuildPayload(p)); } catch { }`，
        //   结果 ProductPushDto 的 JSON 属性名冲突（is_fresh 撞名，见该类的注释）让
        //   BuildPayload 必抛，异常被无声吃掉 —— 收银员看到的是"建档成功"，后台却一件也收不到，
        //   现场连一句可查的日志都没有（2026-10-14 事故：查后端请求日志才发现一次请求都没发出去）。
        //   建档失败不影响本机卖货，但**必须留痕**，否则这类缺陷只能靠客户投诉才被发现。
        string payload;
        try
        {
            payload = BuildPayload(p);
        }
        catch (Exception ex)
        {
            FileLog.Device("建档入队失败", "报文组装异常：商品=" + (p?.Sku ?? "") + " " + (p?.Name ?? "")
                + " | " + ex.GetType().Name + ": " + ex.Message);
            return;
        }

        try
        {
            AppDb.ProductEnqueue(p.Sku, payload);
        }
        catch (Exception ex)
        {
            // 写不进队列不影响本机卖货：下次同步商品时会按 barcode 让后台补建（见 Sync 后的补传）
            FileLog.Device("建档入队失败", "写本机队列异常：商品=" + (p?.Sku ?? "") + " | " + ex.Message);
        }
    }

    /// <summary>
    /// 补传队列（可重复调用，幂等）。
    /// 上传成功的出队；失败的留在队列里，下次启动 / 下次建档 / 手动同步时再试。
    /// </summary>
    public static ProductPushResult Flush(int max = 20)
    {
        var res = new ProductPushResult();
        if (!Configured)
        {
            res.Msg = "这台收银机还没连接后台，新建的商品档案先存在本机，连上后台后会自动补传。";
            return res;
        }

        List<KeyValuePair<string, string>> items;
        try { items = AppDb.ProductPeek(Math.Max(1, max)); }
        catch { return res; }

        if (items.Count == 0)
        {
            res.Ok = true;
            res.Msg = "";
            return res;
        }

        foreach (var it in items)
        {
            var sku = it.Key;
            try
            {
                var resp = CreateOne(it.Value);
                if (resp == null)
                {
                    res.FailCount++;
                    AppDb.ProductFail(sku, "后台返回的数据解析不了");
                    continue;
                }

                // 自编码被别的门店占了（并发建档/重传）：摘掉 sku_code 让后台自己生成一个，
                // 采纳它回来自编码（老 PHP 后台是同一种处理，别把队里这条卡成永远重试）。
                if (resp.Code != 0 && (resp.Msg ?? "").Contains("已存在"))
                {
                    var retry = RebuildWithoutSku(it.Value);
                    if (retry != null)
                    {
                        var resp2 = CreateOne(retry);
                        if (resp2 != null) resp = resp2;
                    }
                }

                if (resp.Code != 0)
                {
                    res.FailCount++;
                    AppDb.ProductFail(sku, resp.Msg ?? "后台拒绝了这次建档");
                    continue;
                }

                res.OkCount++;
                res.Sku = (resp.Sku ?? "").Length > 0 ? resp.Sku! : sku;
                res.SkuId = resp.SkuId;
                res.Dup = resp.Dup;

                // ★ 把后台给的商品主键落回本机（见 ProductPushResult.SkuId 的说明）：
                //   不回写，这件货一卖出，结算上报就会因为 sku_id=0 把整行跳过。
                if (resp.SkuId > 0)
                {
                    try
                    {
                        var row = AppDb.ProductGet(sku);
                        if (row != null && row.SkuId != resp.SkuId)
                        {
                            row.SkuId = resp.SkuId;
                            AppDb.UpsertProduct(row);
                        }
                    }
                    catch { /* 回写失败不挡上传：下次同步商品会带真 id 下来 */ }
                }

                // 后台换了自编码（别的门店占了这个码）→ 本机跟着改，否则下次同步会出现"两件一样的货"
                var finalSku = (resp.Sku ?? "").Trim();
                if (finalSku.Length > 0 && !string.Equals(finalSku, sku, StringComparison.OrdinalIgnoreCase))
                {
                    res.SkuChanged = true;
                    AppDb.RenameProductSku(sku, finalSku);
                    var moved = AppDb.ProductGet(sku);
                    if (moved != null)
                    {
                        moved.Sku = finalSku;
                        AppDb.ProductRekey(sku, finalSku, BuildPayload(moved));
                        continue;
                    }
                }
                AppDb.ProductDone(sku);
            }
            catch (Exception ex)
            {
                res.FailCount++;
                AppDb.ProductFail(sku, Short(ex.Message));
            }
        }

        res.Ok = res.FailCount == 0;
        res.Msg = res.OkCount > 0
            ? $"已上传后台 {res.OkCount} 个新建档案" + (res.FailCount > 0 ? $"（{res.FailCount} 个没传上，稍后自动重试）" : "")
            : (res.FailCount > 0 ? "新建档案还没传上后台，联网后会自动重试" : "");
        if (res.Dup) res.Msg += "（后台已有同条码商品，未重复建档）";

        lock (Gate) Last = (res.OkCount, res.FailCount, res.Msg);
        return res;
    }

    /// <summary>
    /// 按条码从后台商品库读名称/价格（建档窗打开时调一次）。
    ///
    /// 典型场景：后台刚建了这件货、收银台还没点「同步商品」—— 本机档案里当然没有，
    /// 但库里其实有。能读到就把名称、价格、类别都填好，收银员只核对一眼，不用手打。
    /// 走 ERP <c>GET /api/pos/product/by-code</c>（v1.0.99 前是 products.php?action=lookup，
    /// ERP 没这个路由，查询永远失败，名称只能手工打）。
    /// </summary>
    public static ProductLookupResult Lookup(string barcode)
    {
        var r = new ProductLookupResult();
        var code = ProductLookup.Normalize(barcode);
        if (code.Length == 0) { r.Msg = "条码是空的。"; return r; }
        if (!Configured) { r.Msg = "没连后台，名称请手工填。"; return r; }

        try
        {
            var url = BackendAuth.Api("pos/product/by-code")
                    + "?code=" + Uri.EscapeDataString(code)
                    + "&warehouse_id=" + AppConfig.Backend.WarehouseId;
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            using var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            // 404 打到旧部署/反向代理会返回一页 HTML → 解析必然失败，转成人话
            if (!resp.IsSuccessStatusCode && txt.TrimStart().StartsWith("<"))
            {
                r.Msg = "后台还没有商品查询接口，名称请手工填。";
                return r;
            }

            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object ||
                !root.TryGetProperty("code", out var c) || c.GetInt32() != 0)
            {
                var m = root.ValueKind == JsonValueKind.Object && root.TryGetProperty("msg", out var mm)
                    ? mm.GetString() : null;
                r.Msg = m ?? "后台查询失败。";
                return r;
            }

            r.Ok = true;
            var data = root.TryGetProperty("data", out var d) ? d : default;
            if (data.ValueKind != JsonValueKind.Object) { r.Msg = "后台查询失败。"; return r; }

            r.Found = data.TryGetProperty("found", out var f) && f.GetBoolean();
            var prod = data.TryGetProperty("product", out var pe) && pe.ValueKind == JsonValueKind.Object
                ? pe : default;
            if (r.Found && prod.ValueKind == JsonValueKind.Object)
            {
                r.Sku = Str(prod, "sku_code");
                r.Barcode = Str(prod, "bar_code");
                r.Name = Str(prod, "name");
                r.PriceSale = Dec(prod, "sale_price");          // ERP 的价本来就是「元」，别再 /100
                r.PriceCost = Dec(prod, "purchase_price");
                r.PriceMember = Dec(prod, "member_price");
                // cat_id 同 /pos/products：IFNULL 提升成 DECIMAL，mysql2 返字符串，两种都要认
                r.CatId = (int)LongOf(prod, "cat_id");
                r.CatName = Str(prod, "category_name");
                r.Unit = Str(prod, "unit");
                r.Spec = Str(prod, "spec");
                r.ShortName = Str(prod, "short_name");
                // 后台档案里没有的项（助记码/品牌/包装单位）留空 —— ApplyLookup 只填空着的
            }
            if (!r.Found) r.Msg = "后台商品库里也没有这个条码，名称请手工填。";
            return r;
        }
        catch (Exception ex)
        {
            r.Msg = "连接后台失败（" + Short(ex.Message) + "），名称请手工填。";
            return r;
        }
    }

    /// <summary>队列里还没传上去的那些商品（同步商品之后要把它们补回本机表，别被整体替换抹掉）。</summary>
    public static List<Product> PendingProducts()
    {
        var list = new List<Product>();
        try
        {
            foreach (var it in AppDb.ProductPeek(500))
            {
                var p = ParsePayload(it.Value);
                if (p != null) list.Add(p);
            }
        }
        catch
        {
            // 读不到就算了：这种情况下同步本身多半也没成功，本机档案还在
        }
        return list;
    }

    /// <summary>启动时 / 手动同步商品时补传一次（不抛异常，失败只留排障信息）。</summary>
    public static void FlushQuiet()
    {
        try { Flush(); } catch { }
    }

    // ---------------- 内部 ----------------

    /// <summary>
    /// 建档报文 = ERP quick-create 的请求体（字段一一对应，金额是**元**）。
    /// </summary>
    private static string BuildPayload(Product p) => JsonSerializer.Serialize(MergeLegacy(new ProductPushDto
    {
        SkuCode = p.Sku ?? "",
        BarCode = p.Barcode ?? "",
        Name = p.Name ?? "",
        CategoryId = p.CatId,
        CategoryName = p.CatName ?? "",
        SalePrice = p.PriceSale,
        PurchasePrice = p.PriceCost,
        MemberPrice = p.PriceMember,
        Spec = p.Spec ?? "",
        Unit = p.Unit ?? "",
        // manage_type 编码与 ERP goods_sku 列注释一致：1=普通 2=称重生鲜 3=服务类
        ManageType = p.PriceMode == "weight" ? 2 : (p.PriceMode == "service" ? 3 : 1),
        Origin = p.Origin ?? "",
        IsFresh = p.IsFresh ? 1 : 0,
        ShortName = p.ShortName ?? "",
    }));

    /// <summary>
    /// 把一份报文规范成 ERP 认得的形状：老 PHP 后台的分单位字段折成元、
    /// 老字段名（sku/barcode/cat_id）映射到新名字。新报文原样过。
    /// 队列里可能躺着 v1.0.98 及以前入队的旧报文，补传时不能因为它们就永远传不上。
    /// </summary>
    private static ProductPushDto MergeLegacy(ProductPushDto d)
    {
        if (string.IsNullOrWhiteSpace(d.SkuCode)) d.SkuCode = (d.SkuLegacy ?? "").Trim();
        if (string.IsNullOrWhiteSpace(d.BarCode)) d.BarCode = (d.BarcodeLegacy ?? "").Trim();
        if (d.CategoryId <= 0) d.CategoryId = d.CatIdLegacy;
        if (d.SalePrice <= 0m) d.SalePrice = d.SaleCents / 100m;
        if (d.PurchasePrice <= 0m) d.PurchasePrice = d.CostCents / 100m;
        if (d.MemberPrice <= 0m) d.MemberPrice = d.MemberCents / 100m;
        if (d.ManageType <= 0)
            d.ManageType = d.PriceModeLegacy == "weight" ? 2 : (d.PriceModeLegacy == "service" ? 3 : 1);
        // is_fresh 不需要折：新旧报文用的是同一个键名，已经落在 d.IsFresh 上。
        return d;
    }

    /// <summary>POST 一次 ERP 的 quick-create。</summary>
    private static ErpEnvelope? CreateOne(string productJson)
    {
        ProductPushDto dto;
        try
        {
            dto = MergeLegacy(JsonSerializer.Deserialize<ProductPushDto>(productJson, Json) ?? new ProductPushDto());
        }
        catch
        {
            return null;
        }
        dto.WarehouseId = AppConfig.Backend.WarehouseId;   // 仓库以 flush 时点的配置为准
        dto.StoreId = AppConfig.Backend.StoreId;           // 门店同理：建档归装机门店，不靠后台猜

        using var req = new HttpRequestMessage(HttpMethod.Post, BackendAuth.Api("pos/goods/quick-create"));
        BackendAuth.Apply(req);
        req.Content = new StringContent(JsonSerializer.Serialize(dto, Json), Encoding.UTF8, "application/json");

        var resp = Http.Send(req);
        var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

        // 404 打到旧部署/反向代理会返回一页 HTML → 解析必然失败，转成人话
        if (!resp.IsSuccessStatusCode && txt.TrimStart().StartsWith("<"))
            throw new InvalidOperationException("后台还没有「前台建档」接口（HTTP " + (int)resp.StatusCode
                + "）：请确认后端已升级到最新版");

        var env = JsonSerializer.Deserialize<ErpEnvelope>(txt, Json);
        if (env == null) return null;

        var r = new ErpEnvelope { Code = env.Code, Msg = env.Msg, Data = env.Data };
        if (env.Data?.Duplicated == true)
        {
            // 后端幂等命中：这个条码后台早建过，直接把它那条的 sku_id 拿回来用，
            // 不能当失败重传（老后端这里会返 4006 唯一键冲突，队列就一直卡着）。
            r.Dup = true;
            r.Msg = "后台已有同条码商品，未重复建档";
        }

        // 条码已被占用（ERP 返 409「条码 xxx 已被商品「yyy」占用」）：
        // 后台已经有这件货了 → 不算失败、别重传（本地那份照常留，小票/档案都对）。
        if (r.Code != 0 && ((int)resp.StatusCode == 409 || (r.Msg ?? "").Contains("已被")))
        {
            r.Code = 0;
            r.Msg = "后台已有同条码商品，未重复建档";
            r.Dup = true;
        }
        return r;
    }

    /// <summary>摘掉 sku_code 重发一份（自编码被占时让后台自己生成）。</summary>
    private static string? RebuildWithoutSku(string productJson)
    {
        try
        {
            var dto = MergeLegacy(JsonSerializer.Deserialize<ProductPushDto>(productJson, Json) ?? new ProductPushDto());
            dto.SkuCode = "";
            return JsonSerializer.Serialize(dto, Json);
        }
        catch { return null; }
    }

    /// <summary>队列报文 → Product（同步后补回本机表用；老格式自动折金额）。</summary>
    private static Product? ParsePayload(string payload)
    {
        try
        {
            var d = MergeLegacy(JsonSerializer.Deserialize<ProductPushDto>(payload, Json) ?? new ProductPushDto());
            if (d == null || string.IsNullOrWhiteSpace(d.SkuCode)) return null;
            return new Product
            {
                Sku = (d.SkuCode ?? "").Trim(),
                Barcode = (d.BarCode ?? "").Trim(),
                Name = (d.Name ?? "").Trim(),
                CatId = d.CategoryId,
                CatName = (d.CategoryName ?? "").Trim(),
                PriceSale = d.SalePrice,
                PriceCost = d.PurchasePrice,
                PriceMember = d.MemberPrice,
                Unit = string.IsNullOrWhiteSpace(d.Unit) ? "件" : d.Unit!.Trim(),
                Spec = (d.Spec ?? "").Trim(),
                Origin = (d.Origin ?? "").Trim(),
                ShortName = (d.ShortName ?? "").Trim(),
                PriceMode = d.ManageType == 2 ? "weight" : (d.ManageType == 3 ? "service" : "normal"),
                IsBulk = d.ManageType == 2,
                IsFresh = d.IsFresh != 0,
                Status = 1,
                Life = "draft",
                // ★ 这两列本机也落库（主界面显示/搜索用），不补回来的话
                //   「同步商品」把本机表整体替换后，刚建的档案品牌/助记码就没了。
                Brand = (d.BrandLegacy ?? "").Trim(),
                Mnemonic = (d.MnemonicLegacy ?? "").Trim(),
            };
        }
        catch { return null; }
    }

    private static string Str(JsonElement p, string name)
        => p.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? (v.GetString() ?? "").Trim() : "";

    /// <summary>取小数（ERP 的 DOUBLE 列返数字；DECIMAL 提升的列会返字符串，两种都认）。</summary>
    private static decimal Dec(JsonElement p, string name)
    {
        if (!p.TryGetProperty(name, out var v)) return 0m;
        if (v.ValueKind == JsonValueKind.Number && v.TryGetDecimal(out var n)) return n;
        if (v.ValueKind == JsonValueKind.String &&
            decimal.TryParse((v.GetString() ?? "").Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var s))
            return s;
        return 0m;
    }

    /// <summary>取整数主键（数字/字符串都认，原因同 ProductStore.LongOf）。</summary>
    private static long LongOf(JsonElement p, string name)
    {
        if (!p.TryGetProperty(name, out var v)) return 0;
        if (v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var n)) return n;
        if (v.ValueKind == JsonValueKind.String &&
            long.TryParse((v.GetString() ?? "").Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var s))
            return s;
        return 0;
    }

    private static string Short(string s)
    {
        var t = (s ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
        return t.Length <= 60 ? t : t.Substring(0, 60) + "…";
    }
}

/* ---------------- 与 ERP /pos/goods/quick-create 对应的报文 ---------------- */

/// <summary>
/// 建档报文 = ERP <c>POST /pos/goods/quick-create</c> 的请求体。
/// 金额一律**元**（ERP 存 DOUBLE，本来就是元）；老 PHP 后台是分，别照抄 /100。
/// </summary>
internal sealed class ProductPushDto
{
    [JsonPropertyName("sku_code")] public string? SkuCode { get; set; }
    [JsonPropertyName("bar_code")] public string? BarCode { get; set; }
    [JsonPropertyName("name")] public string? Name { get; set; }
    [JsonPropertyName("category_id")] public int CategoryId { get; set; }
    [JsonPropertyName("category_name")] public string? CategoryName { get; set; }
    [JsonPropertyName("sale_price")] public decimal SalePrice { get; set; }
    [JsonPropertyName("purchase_price")] public decimal PurchasePrice { get; set; }
    [JsonPropertyName("member_price")] public decimal MemberPrice { get; set; }
    [JsonPropertyName("spec")] public string? Spec { get; set; }
    [JsonPropertyName("unit")] public string? Unit { get; set; }
    /// <summary>1=普通 2=称重生鲜 3=服务类（ERP goods_sku.manage_type 列注释）。</summary>
    [JsonPropertyName("manage_type")] public int ManageType { get; set; } = 1;
    [JsonPropertyName("origin")] public string? Origin { get; set; }
    /// <summary>
    /// 是否生鲜。
    /// ⚠️ 别再加一个同名的"老字段兼容"属性（v1.0.106 血泪）：
    ///   老 PHP 后台与 ERP 用的**就是同一个键名** is_fresh，加第二个属性映射到同一个名字，
    ///   System.Text.Json 会在构造类型元数据时直接抛
    ///   「The JSON property name for 'ProductPushDto.is_fresh' collides with another property」——
    ///   序列化和反序列化**两边都抛**。这个异常被 Queue 的 bare catch 吞掉后表现为
    ///   「本机建档成功、后台永远收不到」（2026-10-14 现场：收银台日志有 goods.create、
    ///   本机 Products 有该商品但 SkuId=0、ProductQueue 空、后端一次 quick-create 请求都没有）。
    ///   旧报文里的 is_fresh（0/1）本来就落在这个属性上，无需另设兼容字段。
    /// </summary>
    [JsonPropertyName("is_fresh")] public int IsFresh { get; set; }
    [JsonPropertyName("short_name")] public string? ShortName { get; set; }
    [JsonPropertyName("warehouse_id")] public int WarehouseId { get; set; }
    /// <summary>
    /// 门店 id（v1.0.21）。收银台建档必须落到装机门店：
    /// 原来不带这个字段，后台按登录账号门店兜底 —— 总部账号在门店机上建的档会留成
    /// store_id=0 的总部共享档案，门店后台自己的商品列表里反而没有它。
    /// </summary>
    [JsonPropertyName("store_id")] public int StoreId { get; set; }
    [JsonPropertyName("init_stock")] public int InitStock { get; set; }

    // ---- 老 PHP 后台（products.php）的字段：只为读队列里可能存在的旧报文 ----
    //   新报文不写它们（WhenWritingDefault：0/空就不出现），旧报文读得到、MergeLegacy 会折过去。
    [JsonPropertyName("sku"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] public string? SkuLegacy { get; set; }
    [JsonPropertyName("barcode"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] public string? BarcodeLegacy { get; set; }
    [JsonPropertyName("cat_id"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] public int CatIdLegacy { get; set; }
    [JsonPropertyName("sale_cents"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] public int SaleCents { get; set; }
    [JsonPropertyName("cost_cents"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] public int CostCents { get; set; }
    [JsonPropertyName("member_cents"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] public int MemberCents { get; set; }
    [JsonPropertyName("price_mode"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] public string? PriceModeLegacy { get; set; }
    // ⚠️ 这里曾经还有一个 [JsonPropertyName("is_fresh")] IsFreshLegacy —— 与上面的 IsFresh 撞名，
    //    见 IsFresh 上的注释。旧报文里的 is_fresh 已经由 IsFresh 直接读到，不必再要第二个属性。
    [JsonPropertyName("brand"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] public string? BrandLegacy { get; set; }
    [JsonPropertyName("mnemonic"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] public string? MnemonicLegacy { get; set; }
}

/// <summary>ERP 统一响应信封 {code, msg, data}。code=0 成功。</summary>
internal sealed class ErpEnvelope
{
    [JsonPropertyName("code")] public int Code { get; set; }
    [JsonPropertyName("msg")] public string? Msg { get; set; }
    [JsonPropertyName("data")] public ErpCreatedData? Data { get; set; }

    /// <summary>内部用：条码已被占用时置 true（见 CreateOne）。</summary>
    [JsonIgnore] public bool Dup { get; set; }

    // ---- 便捷访问（Flush 里直接读，免得每处判空）----
    [JsonIgnore] public string? Sku => Data?.SkuCode;
    /// <summary>
    /// 后台商品主键。⚠️ 后端 quick-create 返的是 <c>sku_id</c>，不是 <c>id</c>：
    /// 老代码只读 data.id，永远拿到 0，于是"建档成功"也从来不回写本机 SkuId
    /// （结算上报按 sku_id 认商品，等于这单的商品行被整行跳过）。两个键名都认。
    /// </summary>
    [JsonIgnore] public long SkuId => Data == null ? 0 : (Data.SkuId > 0 ? Data.SkuId : Data.Id);
}

/// <summary>quick-create 成功时带回的建档结果。</summary>
internal sealed class ErpCreatedData
{
    [JsonPropertyName("id")] public long Id { get; set; }
    /// <summary>后端真正的商品主键（jsh_pos.product.id）。</summary>
    [JsonPropertyName("sku_id")] public long SkuId { get; set; }
    [JsonPropertyName("sku_code")] public string? SkuCode { get; set; }
    /// <summary>true = 后台已存在同条码商品，本次没新建（幂等命中，不算失败）。</summary>
    [JsonPropertyName("duplicated")] public bool Duplicated { get; set; }
}
