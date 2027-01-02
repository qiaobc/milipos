using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Serialization;
using MiLiCashier.Models;

namespace MiLiCashier.Data;

/// <summary>同步结果（界面/状态栏用）。</summary>
public sealed class ProductSyncResult
{
    public bool Ok { get; set; }
    public string Msg { get; set; } = "";

    /// <summary>本次写入本地的【可售】商品条数（不含禁售）。</summary>
    public int Count { get; set; }

    /// <summary>禁售商品条数（后台标了淘汰/停用的，只用于扫码提示）。</summary>
    public int BlockedCount { get; set; }

    /// <summary>指纹没变、直接跳过写入（省事也省时间）。</summary>
    public bool Skipped { get; set; }

    public string Ver { get; set; } = "";

    /// <summary>后台接口版本（v73 起后台会带回来，便于排查"接口是不是老版"）。</summary>
    public string ApiVer { get; set; } = "";

    /// <summary>失败原因分类（判定与文案见 <see cref="SyncDiagnosis"/>）。</summary>
    public SyncFailKind Kind { get; set; } = SyncFailKind.None;

    /// <summary>HTTP 状态码（0 = 根本没连上）。</summary>
    public int HttpStatus { get; set; }

    /// <summary>本机现有商品数（同步失败时提示"本机档案照常可用"用）。</summary>
    public int LocalCount { get; set; }
}

/// <summary>
/// 商品档案同步：GET SupermarketERP /api/pos/products（分页）→ 写进本机 SQLite 的 Products 表（整体替换）。
///
/// 断网 / 鉴权失败时：**保留本机上一次的档案**，只回报一行提示。
/// 收银台绝不因为同步失败就没法录商品 —— 这是离线优先的底线。
///
/// 与米粒原后台（products.php?action=sync 一次全量 + 指纹跳写）不同：
/// SupermarketERP 的 /api/pos/products 是分页按需取的，没有版本指纹，所以每次都整表刷新。
/// 商品字段也已对齐 ERP（sku_code→本地 Sku、sku_id→SkuId、sale_price 本就是元、manage_type→称重标记）。
/// </summary>
public static class ProductStore
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(25) };
    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };

    /// <summary>本地记录的档案指纹（存 SQLite 的 Meta 表）。ERP 无版本指纹，目前仅占位。</summary>
    public const string VerKey = "products_sync_ver";

    /// <summary>同步地址（界面报错时也把它带出来，一眼能看出是不是地址写错了）。</summary>
    public static string SyncUrl => BackendAuth.Api("pos/products");

    /// <summary>
    /// 同步一次。
    /// <paramref name="force"/> = true 时忽略指纹、强制重写本地库（手动点「同步商品」时用）。
    /// </summary>
    public static ProductSyncResult Sync(bool force = false)
    {
        var res = SyncInner(force);

        // v96 设备日志：每次同步都记一笔 —— 现场说"价格不对 / 商品看不到"，
        // 十有八九就是这一步没跑成，日志里有原因（后台连不上 / 接口老版 / 没激活）。
        FileLog.Device("商品档案同步",
            (res.Ok ? (res.Skipped ? "无需更新" : "成功") : "失败")
            + " | 本机商品=" + res.LocalCount
            + (res.Ok && !res.Skipped ? " / 本次写入=" + res.Count : "")
            + " | 后台=" + (AppConfig.Backend.Url ?? "")
            + (res.Msg.Length > 0 ? " | " + res.Msg : ""));
        return res;
    }

    /// <summary>同步的实际实现（外面包一层是为了一处集中记设备日志，不必在每个 return 前都写）。</summary>
    private static ProductSyncResult SyncInner(bool force = false)
    {
        var res = new ProductSyncResult { LocalCount = AppDb.ProductCount() };

        // 还没连后台（v83：没在初始化界面激活过）→ 直接给一句人话，别去发一个必定失败的请求
        if (!BackendAuth.Configured)
        {
            res.Kind = SyncFailKind.NotReady;
            res.Msg = "这台收银机还没连接后台：请在登录页右下角点「服务器设置」，填后台网址和管理员账号后激活。本机已有的商品档案照常可用。";
            return res;
        }

        var all = new List<Product>();
        int page = 1;
        const int pageSize = 500;
        int wid = AppConfig.Backend.WarehouseId;

        try
        {
            while (true)
            {
                // SupermarketERP：GET /api/pos/products?warehouse_id&page&page_size（分页）
                var url = BackendAuth.Api($"pos/products?warehouse_id={wid}&page={page}&page_size={pageSize}");
                using var req = new HttpRequestMessage(HttpMethod.Get, url);
                BackendAuth.Apply(req);
                using var resp = Http.Send(req);
                var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
                res.HttpStatus = (int)resp.StatusCode;

                if (!resp.IsSuccessStatusCode)
                {
                    var d = SyncDiagnosis.FromResponse((int)resp.StatusCode, txt, res.LocalCount);
                    res.Kind = d.Kind; res.Msg = d.Msg;
                    return res;
                }

                using var doc = JsonDocument.Parse(txt);
                var root = doc.RootElement;
                if (root.ValueKind != JsonValueKind.Object ||
                    !root.TryGetProperty("code", out var c) || c.GetInt32() != 0)
                {
                    var m = root.TryGetProperty("msg", out var mm) && mm.ValueKind == JsonValueKind.String
                        ? mm.GetString() : "后台返回异常";
                    res.Kind = SyncFailKind.Parse;
                    res.Msg = $"商品档案同步失败：{m}；{SyncDiagnosis.LocalHint(res.LocalCount)}";
                    return res;
                }

                var data = root.TryGetProperty("data", out var dEl) ? dEl : default;
                var listEl = data.ValueKind == JsonValueKind.Object && data.TryGetProperty("list", out var lEl) ? lEl : default;
                if (listEl.ValueKind != JsonValueKind.Array)
                {
                    res.Kind = SyncFailKind.Parse;
                    res.Msg = $"商品档案同步失败：后台返回的数据格式不对；{SyncDiagnosis.LocalHint(res.LocalCount)}";
                    return res;
                }

                foreach (var p in listEl.EnumerateArray())
                {
                    var prod = ParseErpProduct(p);
                    if (prod != null && prod.Sku.Length > 0) all.Add(prod);
                }

                bool hasMore = data.TryGetProperty("has_more", out var hm) && hm.ValueKind == JsonValueKind.True;
                int pages = data.TryGetProperty("pages", out var pe) && pe.TryGetInt32(out var pn) ? pn : 1;
                if (!hasMore || page >= pages) break;
                page++;
            }
        }
        catch (Exception ex)
        {
            var d = SyncDiagnosis.FromException(ex.GetType().Name, AppConfig.Backend.Url, res.LocalCount);
            res.Kind = d.Kind; res.Msg = d.Msg;
            return res;
        }

        if (all.Count == 0)
        {
            res.Ok = true;
            res.Msg = "后台还没有商品：先到 SupermarketERP 后台「商品」建档，再点一次「同步商品」";
            return res;
        }

        AppDb.ReplaceAllProducts(all);

        // v1.0.97：把类别落盘（建档窗的类别下拉用）。
        //   以前只有 Load 没有 Save，Meta 里那份永远是空的；而兜底推导又要求 CatId>0，
        //   两头一空，「扫码建档」必然失败——收银员点保存只看到一句滚到屏幕外的红字。
        // v1.0.99：来源一换成 GET /pos/categories 全量拉（含还没挂商品的空类别 + 分类码），
        //   商品推导降为兜底（老后台没这个接口 / 断网时用）。
        //   整体替换后旧类别可能已删除，所以两份都按「本次实况」重算，不是增量合并。
        try
        {
            var erpCats = FetchErpCategories();
            var derived = all
                .Where(p => p.CatId > 0 && !string.IsNullOrWhiteSpace(p.CatName))
                .GroupBy(p => p.CatId)
                .Select(g => new CatOption { Id = g.Key, Code = "", Name = g.First().CatName })
                .ToList();

            var merged = new List<CatOption>();
            var seen = new HashSet<int>();
            foreach (var c in erpCats.Concat(derived))   // ERP 那份优先（带 code 和层级）
            {
                if (c == null || c.Id <= 0 || !seen.Add(c.Id)) continue;
                merged.Add(c);
            }
            if (merged.Count > 0) ProductCats.Save(merged);
        }
        catch { /* 存不下不影响收银：建档下拉退回"从本机档案推导"那条路 */ }

        // ★ 整体替换会把「本机刚建、还没来得及传上后台」的新档案一起抹掉（后台那边还没有这件货）。
        //   它们正排在补传队列里，不补回本机库的话，收银员扫同一个条码会被第二次问"要不要建档"。
        var pendingBack = 0;
        try
        {
            foreach (var p in ProductUploader.PendingProducts())
                if (AppDb.UpsertProduct(p)) pendingBack++;
        }
        catch { /* 补不回来时本机档案会缺这几件货，但它们仍在队列里，重启后传上去、下次同步就回来了 */ }

        var synced = all.Count;
        res.Ok = true;
        res.Count = synced + pendingBack;
        res.Ver = "";
        res.Msg = "已同步商品档案 " + synced + " 个"
                  + (pendingBack > 0 ? $"；另有 {pendingBack} 个本机新建的档案还没传上后台，已保留" : "");
        return res;
    }

    /// <summary>
    /// 从后台拉全量商品类别（GET /api/pos/categories），拼好层级显示名。
    /// 返回空列表 = 没连后台 / 接口不在 / 没数据，调用方走「商品推导」兜底 —— 绝不抛。
    ///
    /// ★ 为什么要全量而不是只用商品里出现过的：后台建了「饮料」分类但还没商品挂进去，
    ///   收银台要建档时下拉里也该能选它（不然又得让人先去后台挂件货再同步）。
    /// ★ 层级显示名按 parent_id 拼（"食品饮料 / 饮料"）：大店里同名分类不止一个，
    ///   平铺展示分不清是哪个。Name 仍存**原始名** —— 建档时是按名字匹配后台分类的，
    ///   显示路径只是给人看的。
    /// </summary>
    private static List<CatOption> FetchErpCategories()
    {
        var outp = new List<CatOption>();
        try
        {
            if (!BackendAuth.Configured) return outp;
            var url = BackendAuth.Api("pos/categories");
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            using var resp = Http.Send(req);
            if (!resp.IsSuccessStatusCode) return outp;
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return outp;
            if (!root.TryGetProperty("code", out var c) || c.GetInt32() != 0) return outp;
            if (!root.TryGetProperty("data", out var d) || d.ValueKind != JsonValueKind.Array) return outp;

            var raw = new List<(int Id, int Parent, string Code, string Name)>();
            foreach (var el in d.EnumerateArray())
            {
                int id = (int)LongOf(el, "id");
                if (id <= 0) continue;
                int parent = (int)LongOf(el, "parent_id");
                string code = el.TryGetProperty("code", out var ce) && ce.ValueKind == JsonValueKind.String
                    ? (ce.GetString() ?? "").Trim() : "";
                string name = el.TryGetProperty("name", out var ne) && ne.ValueKind == JsonValueKind.String
                    ? (ne.GetString() ?? "").Trim() : "";
                if (name.Length == 0) continue;
                raw.Add((id, parent, code, name));
            }

            var byId = raw.ToDictionary(x => x.Id, x => x);
            foreach (var (id, parent, code, name) in raw)
            {
                var path = name;
                var cur = parent;
                for (int depth = 0; depth < 4 && cur > 0; depth++)   // 最多 4 层，防脏数据成环
                {
                    if (!byId.TryGetValue(cur, out var up)) break;
                    path = up.Name + " / " + path;
                    cur = up.Parent;
                }
                outp.Add(new CatOption { Id = id, Code = code, Name = name, Path = path });
            }
        }
        catch
        {
            // 拉不到就拉不到：商品推导那份兜底，建档下拉照常有内容
        }
        return outp;
    }

    /// <summary>把 SupermarketERP 商品档案的一行（JsonElement）映射成本机 Product。
    /// sku_code → Sku（本地主键），sku_id → SkuId（结算上报用），sale_price 本就是「元」。
    /// v1.0.99：sku_id / cat_id 走 <see cref="LongOf"/>（ERP 的 IFNULL 表达式会把 BIGINT
    /// 提升成 DECIMAL、mysql2 返字符串 '12'，只认数字会全解析成 0）；
    /// manage_type 走 <see cref="ManageTypeOf"/>（tinyint 编码 1普通/2称重生鲜/3服务类）。</summary>
    private static Product? ParseErpProduct(JsonElement p)
    {
        var sku = p.TryGetProperty("sku_code", out var sc) && sc.ValueKind == JsonValueKind.String ? (sc.GetString() ?? "").Trim() : "";
        if (sku.Length == 0) return null;
        string name = p.TryGetProperty("name", out var n) && n.ValueKind == JsonValueKind.String ? (n.GetString() ?? "").Trim() : sku;
        decimal sale = p.TryGetProperty("sale_price", out var sp) && sp.ValueKind == JsonValueKind.Number ? sp.GetDecimal() : 0m;
        decimal member = p.TryGetProperty("member_price", out var mp) && mp.ValueKind == JsonValueKind.Number ? mp.GetDecimal() : 0m;
        decimal cost = p.TryGetProperty("purchase_price", out var cp) && cp.ValueKind == JsonValueKind.Number ? cp.GetDecimal() : 0m;
        long skuId = LongOf(p, "sku_id");
        string barcode = p.TryGetProperty("bar_code", out var bc) && bc.ValueKind == JsonValueKind.String ? (bc.GetString() ?? "").Trim() : "";
        string catName = p.TryGetProperty("category_name", out var cn) && cn.ValueKind == JsonValueKind.String ? (cn.GetString() ?? "").Trim() : "未分类";
        // v1.0.97：cat_id 以前没解析（硬编码 0），导致「扫码建档」的类别下拉永远是空的 ——
        //   ProductCats 的兜底推导要求 CatId>0，Meta 那份又从来没人 Save，两头空。
        //   ERP 的 /pos/products 本行就返回 cat_id，接上即可。
        // v1.0.99：但 cat_id 是**字符串** '12' 不是数字 12 —— IFNULL(bigint,0) 被 MySQL 提升成
        //   DECIMAL、mysql2 默认把 DECIMAL 返成字符串。只认 ValueKind==Number 会全解析成 0，
        //   建档下拉照旧空（需求方 10-12 实测）。所以走 LongOf：数字/字符串都接。
        int catId = (int)LongOf(p, "cat_id");
        string unit = p.TryGetProperty("unit", out var u) && u.ValueKind == JsonValueKind.String ? (u.GetString() ?? "").Trim() : "件";
        string spec = p.TryGetProperty("spec", out var s) && s.ValueKind == JsonValueKind.String ? (s.GetString() ?? "").Trim() : "";
        // v1.0.99：manage_type 在 ERP 是 tinyint（1=普通 2=称重/生鲜 3=服务类，列注释原文），
        //   响应里是**数字**。以前按字符串解析 → 数字响应永远落 "normal"，
        //   库里的称重商品在收银台全按整数数量收（一斤草莓按 1 件计，金额差几倍）。
        string manage = ManageTypeOf(p);
        bool allowDisc = p.TryGetProperty("allow_discount", out var ad) && ad.ValueKind == JsonValueKind.Number ? ad.GetInt32() != 0 : true;
        // v3：补齐 ERP 已返回但此前未接的字段（库存 / 改价 / 舍零权限 / 多条码）
        decimal stock = p.TryGetProperty("stock_qty", out var sq) && sq.ValueKind == JsonValueKind.Number ? sq.GetDecimal() : 0m;
        bool allowPE = p.TryGetProperty("allow_price_edit", out var ape) && ape.ValueKind == JsonValueKind.Number ? ape.GetInt32() != 0 : true;
        bool frontPE = p.TryGetProperty("front_price_edit", out var fpe) && fpe.ValueKind == JsonValueKind.Number ? fpe.GetInt32() != 0 : true;
        bool allowR = p.TryGetProperty("allow_rounding", out var ar) && ar.ValueKind == JsonValueKind.Number ? ar.GetInt32() != 0 : true;
        int bcnt = p.TryGetProperty("barcode_count", out var bcEl) && bcEl.ValueKind == JsonValueKind.Number ? bcEl.GetInt32() : 0;
        // v1.0.117：兑奖三字段 —— 兑奖窗判定商品、按规则算钱全靠它们，后台 /pos/products 已下发（117）。
        //   漏解析的话本机档案永远 IsPrize=false，兑奖窗会把每件货都拦成「不是兑奖商品」。
        //   prize_param 后端已 CAST 成 DOUBLE（数字）；is_prize 是 TINYINT（数字）。
        bool isPrize = p.TryGetProperty("is_prize", out var ip) && ip.ValueKind == JsonValueKind.Number ? ip.GetInt32() != 0 : false;
        string prizeRule = p.TryGetProperty("prize_rule", out var pr) && pr.ValueKind == JsonValueKind.String ? (pr.GetString() ?? "").Trim() : "";
        decimal prizeParam = p.TryGetProperty("prize_param", out var ppEl) && ppEl.ValueKind == JsonValueKind.Number ? ppEl.GetDecimal() : 0m;
        // ★ v1.0.110 简称 + 拼音码：**以前后台下发了但这里没接**，导致
        //   ① 小票/卡片名用的是全称（简称白配）；② Mnemonic 恒为空串 →
        //   收银台「首字母检索」对真实门店数据完全无效（搜 ksf 搜不到康师傅）。
        //   后端 /pos/products 已随行下发 short_name / py_code（v1.0.110）。
        string shortName = p.TryGetProperty("short_name", out var sn) && sn.ValueKind == JsonValueKind.String ? (sn.GetString() ?? "").Trim() : "";
        string mnemonic = p.TryGetProperty("py_code", out var py) && py.ValueKind == JsonValueKind.String ? (py.GetString() ?? "").Trim() : "";
        return new Product
        {
            Sku = sku,
            SkuId = skuId,
            Barcode = barcode,
            Name = name,
            PriceSale = sale,
            PriceMember = member,
            PriceCost = cost,
            CatId = catId,
            CatName = catName.Length > 0 ? catName : "未分类",
            Unit = unit.Length > 0 ? unit : "件",
            Spec = spec,
            PriceMode = manage,
            IsBulk = manage == "weight",
            AllowDiscount = allowDisc,
            StockQty = stock,
            AllowPriceEdit = allowPE,
            FrontPriceEdit = frontPE,
            AllowRounding = allowR,
            BarcodeCount = bcnt,
            IsPrize = isPrize,
            PrizeRule = prizeRule,
            PrizeParam = prizeParam,
            ShortName = shortName,
            Mnemonic = mnemonic,
            Status = 1,
            Life = "",
        };
    }

    /// <summary>
    /// 从一行商品 JSON 里取整数主键（sku_id / cat_id）。
    /// ★ 数字和字符串都要认：ERP 的 BIGINT 列经 mysql2 出来后，
    ///   <c>IFNULL(s.category_id, 0)</c> 这类表达式会被 MySQL 提升成 DECIMAL，
    ///   mysql2 默认把 DECIMAL 返成**字符串**（cat_id='12'），而普通 SELECT 列返数字（sku_id=1）。
    ///   v1.0.99 实测：只认 <see cref="JsonValueKind.Number"/> 会把 cat_id 全解析成 0，
    ///   「扫码建档」的类别下拉直接空掉。两种形态都接，上游怎么改都不怕。
    /// </summary>
    private static long LongOf(JsonElement p, string name, long dflt = 0)
    {
        if (!p.TryGetProperty(name, out var v)) return dflt;
        if (v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var n)) return n;
        if (v.ValueKind == JsonValueKind.String &&
            long.TryParse((v.GetString() ?? "").Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var s))
            return s;
        return dflt;
    }

    /// <summary>
    /// manage_type → 本机计价方式码（normal / weight / service）。
    /// ERP 列是 tinyint：1=普通商品 2=称重生鲜 3=服务类（列注释原文）。
    /// 字符串形态也继续认（万一以后 ERP 改回下发 'weight' 这类码，两边都不炸）。
    /// </summary>
    private static string ManageTypeOf(JsonElement p)
    {
        if (!p.TryGetProperty("manage_type", out var v)) return "normal";
        if (v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var n))
            return n switch { 2 => "weight", 3 => "service", _ => "normal" };
        if (v.ValueKind == JsonValueKind.String)
        {
            var s = (v.GetString() ?? "").Trim();
            if (s.Length > 0) return s;
        }
        return "normal";
    }

    /// <summary>本机是否已有可录入的商品。</summary>
    public static bool HasLocalProducts() => AppDb.ProductCount() > 0;

    /// <summary>
    /// 按是否兑奖筛选本机商品（需求方需求：商品档案支持「只看兑奖 / 只看非兑奖 / 全部」）。
    /// onlyPrize = null 全部；true 只看兑奖；false 只看非兑奖。直接转发到 AppDb 查询。
    /// </summary>
    public static List<Product> ProductsByPrize(bool? onlyPrize = null) => AppDb.ProductsByPrize(onlyPrize);
}

/* ---------------- 以下 DTO 为对接米粒原后台（products.php）所用，已不再使用，保留以免其它引用报错 ---------------- */

public sealed class ProductSyncDto
{
    [JsonPropertyName("ok")] public bool Ok { get; set; }
    [JsonPropertyName("msg")] public string? Msg { get; set; }
    [JsonPropertyName("ver")] public string? Ver { get; set; }
    [JsonPropertyName("api_ver")] public string? ApiVer { get; set; }
    [JsonPropertyName("count")] public int Count { get; set; }
    [JsonPropertyName("cats")] public List<ProductCatDto> Cats { get; set; } = new();
    [JsonPropertyName("products")] public List<ProductDto> Products { get; set; } = new();
    [JsonPropertyName("blocked_list")] public List<BlockedProductDto> Blocked { get; set; } = new();
}

public sealed class BlockedProductDto
{
    [JsonPropertyName("sku")] public string? Sku { get; set; }
    [JsonPropertyName("barcode")] public string? Barcode { get; set; }
    [JsonPropertyName("name")] public string? Name { get; set; }
    [JsonPropertyName("unit")] public string? Unit { get; set; }
    [JsonPropertyName("spec")] public string? Spec { get; set; }
    [JsonPropertyName("life")] public string? Life { get; set; }
    [JsonPropertyName("life_name")] public string? LifeName { get; set; }
    [JsonPropertyName("reason")] public string? Reason { get; set; }
}

public sealed class ProductCatDto
{
    [JsonPropertyName("id")] public int Id { get; set; }
    [JsonPropertyName("code")] public string? Code { get; set; }
    [JsonPropertyName("name")] public string? Name { get; set; }
}

public sealed class ProductDto
{
    [JsonPropertyName("sku")] public string? Sku { get; set; }
    [JsonPropertyName("barcode")] public string? Barcode { get; set; }
    [JsonPropertyName("name")] public string? Name { get; set; }
    [JsonPropertyName("sale_cents")] public int SaleCents { get; set; }
    [JsonPropertyName("cost_cents")] public int CostCents { get; set; }
    [JsonPropertyName("cat_id")] public int CatId { get; set; }
    [JsonPropertyName("cat_name")] public string? CatName { get; set; }
    [JsonPropertyName("supplier")] public string? Supplier { get; set; }
    [JsonPropertyName("unit")] public string? Unit { get; set; }
    [JsonPropertyName("spec")] public string? Spec { get; set; }
    [JsonPropertyName("status")] public int Status { get; set; }
    [JsonPropertyName("updated_at")] public string? UpdatedAt { get; set; }
    [JsonPropertyName("is_prize")] public int IsPrize { get; set; }
    [JsonPropertyName("prize_rule")] public string? PrizeRule { get; set; }
    [JsonPropertyName("prize_param")] public decimal PrizeParam { get; set; }
    [JsonPropertyName("member_cents")] public int MemberCents { get; set; }
    [JsonPropertyName("origin")] public string? Origin { get; set; }
    [JsonPropertyName("short_name")] public string? ShortName { get; set; }
    [JsonPropertyName("brand")] public string? Brand { get; set; }
    [JsonPropertyName("mnemonic")] public string? Mnemonic { get; set; }
}
