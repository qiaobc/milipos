using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MiLiCashier.Data;

/// <summary>促销单里的一行商品（后台下发）。金额单位都是「分」。</summary>
public sealed class PromoItem
{
    [JsonPropertyName("sku")]     public string Sku { get; set; } = "";
    [JsonPropertyName("barcode")] public string Barcode { get; set; } = "";
    [JsonPropertyName("name")]    public string Name { get; set; } = "";
    [JsonPropertyName("unit")]    public string Unit { get; set; } = "";

    /// <summary>参考原售价（分）。</summary>
    [JsonPropertyName("old")]     public int Old { get; set; }

    /// <summary>促销价（分）；0 = 不改价。</summary>
    [JsonPropertyName("price")]   public int Price { get; set; }

    /// <summary>活动期会员价（分）；0 = 未设。</summary>
    [JsonPropertyName("member")]  public int Member { get; set; }

    /// <summary>单笔限购件数；0 = 不限。</summary>
    [JsonPropertyName("limit")]   public int Limit { get; set; }

    /// <summary>赠品 / 换购件数。</summary>
    [JsonPropertyName("gift")]    public int Gift { get; set; }

    public decimal PriceYuan  => Price / 100m;
    public decimal OldYuan    => Old / 100m;
    public decimal MemberYuan => Member / 100m;
}

/// <summary>
/// 一条生效中的促销单（后台 <c>api/promo.php?action=active</c> 下发）。
///
/// ⚠️ <see cref="Rule"/> 是 <b>变量键、变类型</b>的字典：
///    键每种模式不同（price / rate / full / cut / min_qty / gift_sku …）；
///    值既有数字（price=800）也有字符串（gift_sku="010001"）。
///    所以**不能**用 Dictionary&lt;string,int&gt; —— 碰上 gift_sku 会直接抛 JsonException。
///    取值一律走 <see cref="Num"/> / <see cref="Money"/> / <see cref="Str"/>，别处不要直接索引。
///    金额类的键（price/full/cut/gift_price/exch_price/pile_amount）单位都是「分」。
/// </summary>
public sealed class PromoBill
{
    [JsonPropertyName("id")]         public int Id { get; set; }
    [JsonPropertyName("no")]         public string No { get; set; } = "";
    [JsonPropertyName("name")]       public string Name { get; set; } = "";
    [JsonPropertyName("mode")]       public string Mode { get; set; } = "";
    [JsonPropertyName("type")]       public string Type { get; set; } = "";
    [JsonPropertyName("scope")]      public string Scope { get; set; } = "all";
    [JsonPropertyName("scope_ids")]  public string ScopeIds { get; set; } = "";
    [JsonPropertyName("scope_skus")] public List<string> ScopeSkus { get; set; } = new();
    [JsonPropertyName("shop_ids")]   public string ShopIds { get; set; } = "";
    [JsonPropertyName("priority")]   public int Priority { get; set; }

    [JsonPropertyName("start_date")] public string StartDate { get; set; } = "";
    [JsonPropertyName("end_date")]   public string EndDate { get; set; } = "";
    [JsonPropertyName("week_days")]  public string WeekDays { get; set; } = "";
    [JsonPropertyName("start_time")] public string StartTime { get; set; } = "";
    [JsonPropertyName("end_time")]   public string EndTime { get; set; } = "";

    [JsonPropertyName("rule")]  public Dictionary<string, JsonElement> Rule { get; set; } = new();
    [JsonPropertyName("items")] public List<PromoItem> Items { get; set; } = new();

    /// <summary>
    /// 规则里**有没有**这个键。
    /// 为什么要单开一个：0 是合法值（如「买 2 赠 1」的促销价就是 0 元 = 第 2 件免费），
    /// 不能拿 <see cref="Num"/> 返回 0 去判断"有没有设"—— 那会把免费促销当成没设而跳过。
    /// </summary>
    public bool Has(string key) => Rule != null && Rule.ContainsKey(key);

    /// <summary>规则里取一个整数参数（键不存在 / 类型不对 → 返回 0，绝不抛异常）。</summary>
    public int Num(string key)
    {
        if (Rule == null || !Rule.TryGetValue(key, out var e)) return 0;
        try
        {
            if (e.ValueKind == JsonValueKind.Number && e.TryGetInt32(out var v)) return v;
            if (e.ValueKind == JsonValueKind.String && int.TryParse(e.GetString(), out var s)) return s;
            if (e.ValueKind == JsonValueKind.True) return 1;
        }
        catch { }
        return 0;
    }

    /// <summary>规则里取金额参数，换算成「元」。</summary>
    public decimal Money(string key) => Num(key) / 100m;

    /// <summary>规则里取字符串参数（如 gift_sku）。</summary>
    public string Str(string key)
    {
        if (Rule == null || !Rule.TryGetValue(key, out var e)) return "";
        try
        {
            if (e.ValueKind == JsonValueKind.String) return e.GetString() ?? "";
            if (e.ValueKind == JsonValueKind.Number) return e.ToString();
        }
        catch { }
        return "";
    }

    /// <summary>本行的指定商品集合（自编码），用于按单品匹配。</summary>
    public List<string> ItemSkus()
    {
        var list = new List<string>();
        foreach (var it in Items ?? new List<PromoItem>())
        {
            if (!string.IsNullOrWhiteSpace(it.Sku)) list.Add(it.Sku.Trim());
        }
        return list;
    }

    /// <summary>取某自编码对应的明细行（没有则 null）。</summary>
    public PromoItem? ItemOf(string sku)
    {
        if (string.IsNullOrWhiteSpace(sku)) return null;
        foreach (var it in Items ?? new List<PromoItem>())
        {
            if (string.Equals((it.Sku ?? "").Trim(), sku.Trim(), StringComparison.Ordinal)) return it;
        }
        return null;
    }
}

/// <summary>
/// 生效促销的本地读取口（v1.0.67）。
///
/// 数据来自后台 <c>api/promo.php?action=active</c>；后台只下发
/// 「已审核 + 此刻在活动期内 + 覆盖本店」的单。
///
/// 两条底线（与 <see cref="NoticeStore"/> / <see cref="ScreenAdStore"/> 一致）：
///   ① 断网也要能算 —— 缓存上一次的生效清单，并在本地**再判一次时间窗**
///      （缓存可能是几小时前的，那条促销可能已经过期了 —— 过期就不能再算了）；
///   ② 失败一律静默 —— 不弹窗、不挡收银，只把 <see cref="LastMsg"/> 记一句人话。
/// </summary>
// ================= v3：SupermarketERP 对接层（替代已废弃的 promo.php） =================
// ERP 不按门店下发「已生效促销清单」，只提供：
//   ① GET /api/pos/promotions  —— 当前生效的促销【定义】（活动横幅 + 离线缓存用）
//   ② POST /api/pos/promotion/calc —— 给定购物车，返回【权威试算结果】（金额以服务端为准）
// 收银台：定义拉来展示横幅并本地缓存；每单的具体让利由 calc 试算，绝不在本地重算 ERP 算法（防算错钱）。

/// <summary>ERP 下发的「当前生效」促销定义。</summary>
public sealed class ErpPromo
{
    [JsonPropertyName("id")]            public int Id { get; set; }
    [JsonPropertyName("promo_no")]      public string PromoNo { get; set; } = "";
    [JsonPropertyName("name")]          public string Name { get; set; } = "";
    [JsonPropertyName("promo_type")]    public int PromoType { get; set; }       // 1特价 2折扣 3满减 4赠品 5换购
    [JsonPropertyName("type_name")]     public string TypeName { get; set; } = "";
    [JsonPropertyName("sub_type")]      public int SubType { get; set; }
    [JsonPropertyName("scope_type")]    public int ScopeType { get; set; }       // 1全场 2分类 3指定商品
    [JsonPropertyName("scope_name")]    public string ScopeName { get; set; } = "";
    [JsonPropertyName("scope_ids")]     public string ScopeIds { get; set; } = "";
    [JsonPropertyName("full_amount")]   public decimal FullAmount { get; set; }
    [JsonPropertyName("reduce_amount")] public decimal ReduceAmount { get; set; }
    [JsonPropertyName("discount_rate")] public decimal DiscountRate { get; set; }
    [JsonPropertyName("gift_sku_id")]   public int GiftSkuId { get; set; }
    [JsonPropertyName("gift_qty")]      public decimal GiftQty { get; set; }
    [JsonPropertyName("buy_sku_id")]    public int BuySkuId { get; set; }
    [JsonPropertyName("buy_qty")]       public decimal BuyQty { get; set; }
    [JsonPropertyName("buy_price")]     public decimal BuyPrice { get; set; }
    [JsonPropertyName("limit_qty")]     public decimal LimitQty { get; set; }
    [JsonPropertyName("member_only")]   public bool MemberOnly { get; set; }
    [JsonPropertyName("member_cat_id")] public int MemberCatId { get; set; }
    [JsonPropertyName("begin_date")]    public string BeginDate { get; set; } = "";
    [JsonPropertyName("end_date")]      public string EndDate { get; set; } = "";
    [JsonPropertyName("week_days")]     public string WeekDays { get; set; } = "";
    [JsonPropertyName("begin_time")]    public string BeginTime { get; set; } = "";
    [JsonPropertyName("end_time")]      public string EndTime { get; set; } = "";
    [JsonPropertyName("priority")]      public int Priority { get; set; }
    [JsonPropertyName("remark")]        public string Remark { get; set; } = "";
    [JsonPropertyName("items")]         public List<ErpPromoItem> Items { get; set; } = new();
}

public sealed class ErpPromoItem
{
    [JsonPropertyName("promotion_id")] public int PromotionId { get; set; }
    [JsonPropertyName("sku_id")]       public int SkuId { get; set; }
    [JsonPropertyName("sku_code")]     public string SkuCode { get; set; } = "";
    [JsonPropertyName("sku_name")]     public string SkuName { get; set; } = "";
    [JsonPropertyName("promo_price")]  public decimal PromoPrice { get; set; }
    [JsonPropertyName("discount_rate")] public decimal DiscountRate { get; set; }
    [JsonPropertyName("limit_qty")]    public decimal LimitQty { get; set; }
}

/// <summary>服务端试算结果（已收敛为收银台可直接落地的结构）。</summary>
public sealed class PromoSnapshot
{
    /// <summary>按购物车行号(client_id) 汇总的行级优惠额（特价/折扣）；限购拆行会合并到同一行号。</summary>
    public Dictionary<int, decimal> LineCutByClient = new();
    /// <summary>
    /// 按购物车行号(client_id) 汇总的**会员价优惠额**（零售价 − 会员价）× 数量。
    ///
    /// ★ 为什么必须单独回贴（2026-10-13 修）：ERP 的 goods_amount 里**已经含会员价**
    ///   （落账 amount = 会员价 × 数量，origin_price 留零售价）。收银台购物车却恒按
    ///   档案零售价入车（Cart.AddOrMerge 用 PriceSale），以前只回贴了促销折让、
    ///   没回贴这一笔 → 屏幕应收比 ERP 权威应收高出一截：
    ///     ① 现金/扫码单：后台营收系统性偏低（会员单全中）；
    ///     ② 余额支付单：ERP 按会员价重算应收，「储值支付不能超过应收」直接拒单卡队列。
    ///   实测：零售 69.90 的两行货带会员，屏幕 64.90 vs ERP 60.90，差 4.00 正好是会员折让。
    /// </summary>
    public Dictionary<int, decimal> MemberCutByClient = new();
    /// <summary>
    /// 按购物车行号(client_id) 的促销「印章」字：特价「特」、折扣「折」、减现「减」、
    /// 赠送「赠」、换购「换」、赠券「券」、抓堆「堆」；只享会员价的行盖「会」。
    /// 由服务端试算结果原样回贴，收银台只负责显示，不自己猜促销类型。
    /// </summary>
    public Dictionary<int, string> StampByClient = new();
    /// <summary>订单级减免（满减，参与应收）。</summary>
    public decimal OrderCut;
    /// <summary>促销改价后的本单商品总额（不含满减、不含赠品行；与 ERP goods_amount 对应）。</summary>
    public decimal GoodsAmount;
    /// <summary>促销让利合计（信息性，报表/小票用）。</summary>
    public decimal Saved;
    public List<PromoHitBrief> Hits = new();
    public List<PromoGiftBrief> Gifts = new();
    public List<string> Alerts = new();
    public string OrderNote = "";
    /// <summary>本次试算对应的购物车指纹（行号/商品/数量/会员）；不匹配当前购物车时只能离线复用、不可当权威。</summary>
    public string Sig = "";
}

public sealed class PromoHitBrief { public string Name = ""; public string Type = ""; public decimal Cut; }
public sealed class PromoGiftBrief { public long SkuId; public string Name = ""; public string Unit = ""; public decimal Qty; public string PromoName = ""; public string Barcode = ""; }

/// <summary>试算入参：购物车每行 → ERP 试算需要的字段。</summary>
public sealed class PromoCalcItem
{
    /// <summary>购物车行号（CartLine.Id），原样透传给服务端、再随试算结果回贴。</summary>
    public int ClientId { get; set; }
    public long SkuId { get; set; }
    public decimal Qty { get; set; }
    public decimal Price { get; set; }
    public decimal LineDiscountPercent { get; set; } = 100m;
}

public static class PromoStore
{
    // internal：同文件的 PointRuleStore 复用同一个 HttpClient 与序列化选项（别各建各的）
    internal static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };
    internal static readonly JsonSerializerOptions Json = new()
    {
        PropertyNameCaseInsensitive = true,
    };

    private const string KCache = "promo_active";        // 旧缓存键（保留兼容，不再写入）
    private const string KCacheV3 = "promo_active_v3";   // v3：ERP 下发的生效定义缓存

    /// <summary>当前生效的促销单（旧本地引擎用，截图自检依赖；生产路径由 ActivePromos 替代）。</summary>
    public static List<PromoBill> Bills { get; private set; } = new();

    /// <summary>v3：ERP 下发的当前生效促销定义（活动横幅 + 离线展示）。</summary>
    public static List<ErpPromo> ActivePromos { get; private set; } = new();

    /// <summary>v3：上一次服务端试算快照（购物车预览用，离线时复用）。</summary>
    public static PromoSnapshot? LastCalc { get; set; } = null;

    /// <summary>v3：上一次成功试算对应的购物车指纹；与当前购物车指纹一致时无需再联网试算。</summary>
    public static string LastFetchSig { get; private set; } = "";

    /// <summary>后台给的内容指纹（没变就不必重算界面）。</summary>
    public static string Version { get; private set; } = "";

    /// <summary>上一次拉取的人话结果。</summary>
    public static string LastMsg { get; private set; } = "";

    /// <summary>启动时同步读本机缓存（不联网）。</summary>
    public static void LoadCache()
    {
        try
        {
            var raw = AppDb.MetaGet(KCacheV3, "");
            if (string.IsNullOrWhiteSpace(raw)) return;

            var list = JsonSerializer.Deserialize<List<ErpPromo>>(raw, Json);
            if (list == null) return;

            ActivePromos = FilterActive(list, DateTime.Now);
            LastMsg = "已读取本机促销缓存（" + ActivePromos.Count + " 条生效）";
        }
        catch
        {
            // 缓存坏了就当没有，Refresh 会重建
        }
    }

    /// <summary>从 ERP 拉一次当前生效的促销定义（联网）。失败不抛，保留上次内容。</summary>
    public static void Refresh()
    {
        if (ShotMode) { LastMsg = "截图模式：不联网拉促销"; return; }
        if (!BackendAuth.Configured) { LastMsg = "还没连接后台，促销暂不可用"; return; }

        try
        {
            var url = BackendAuth.Api("pos/promotions");
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            using var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            if (!resp.IsSuccessStatusCode)
                throw new InvalidOperationException("后台促销接口返回 HTTP " + (int)resp.StatusCode);

            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (!root.TryGetProperty("code", out var c) || c.GetInt32() != 0)
                throw new InvalidOperationException("后台拒绝下发促销："
                    + (root.TryGetProperty("msg", out var m) && m.ValueKind == JsonValueKind.String ? m.GetString() : "未知错误"));

            var data = root.TryGetProperty("data", out var d) ? d : default;
            var listEl = data.ValueKind == JsonValueKind.Object && data.TryGetProperty("list", out var lEl) ? lEl : default;
            var fetched = new List<ErpPromo>();
            if (listEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var e in listEl.EnumerateArray())
                {
                    var p = JsonSerializer.Deserialize<ErpPromo>(e.GetRawText(), Json);
                    if (p != null) fetched.Add(p);
                }
            }

            ActivePromos = FilterActive(fetched, DateTime.Now);
            AppDb.MetaSet(KCacheV3, JsonSerializer.Serialize(fetched, Json));
            LastMsg = "促销已更新（本店生效 " + ActivePromos.Count + " 条）";
        }
        catch (Exception ex)
        {
            LastMsg = "促销没拉到（" + Short(ex.Message) + "）";
        }
    }

    public static void RefreshQuiet() { try { Refresh(); } catch { } }

    /// <summary>当前生效、且此刻时间窗也命中的促销（活动横幅用）。</summary>
    public static List<ErpPromo> ActivePromosNow(DateTime now) => FilterActive(ActivePromos, now);

    /* ---------------- 服务端权威试算（购物车预览） ---------------- */

    /// <summary>
    /// 把当前购物车发给 ERP 算一遍（POST /api/pos/promotion/calc）。
    /// 只在购物车指纹变化时才真正联网，结果写入 <see cref="LastCalc"/> 供 <see cref="PromoEngine.ApplyErp"/> 同步复用。
    /// 返回 true 表示拿到了新的有效快照（调用方据此决定是否重绘界面）。
    /// </summary>
    public static bool FetchCalc(List<PromoCalcItem> items, long memberId, string sig)
    {
        if (ShotMode) { LastMsg = "截图模式：不试算"; return false; }
        if (!BackendAuth.Configured) { LastMsg = "还没连接后台，促销暂不可用"; return false; }

        if (items == null || items.Count == 0)
        {
            // 空车不用算：清空快照，避免上一单的优惠残留到空车
            LastCalc = null;
            LastFetchSig = sig;
            return false;
        }

        try
        {
            var body = new
            {
                items = items.Select(it => new
                {
                    sku_id = it.SkuId,
                    qty = it.Qty,
                    price = it.Price,
                    discount_rate = it.LineDiscountPercent / 100m,
                    client_id = it.ClientId,
                }).ToList(),
                member_id = memberId,
            };
            var data = BackendAuth.PostAsync("pos/promotion/calc", body).GetAwaiter().GetResult();
            LastCalc = MapCalc(data, sig);
            LastFetchSig = sig;
            _lastCalcErr = "";
            LastMsg = "促销试算完成（本单省 " + LastCalc.Saved.ToString("0.00") + "）";
            return true;
        }
        catch (Exception ex)
        {
            LastMsg = "促销试算没成功（" + Short(ex.Message) + "）";
            // ★ 促销失效必须留痕（2026-10-14）：
            //   一旦试算静默失败，收银台就按原价收款，而 ERP 结算时会按促销价重算，
            //   差额被后台当成「找零」记下来 —— 报表上只表现为「实收比应收多一点」，
            //   完全看不出根因是促销没生效（实测 438 单：收银台 75.50 / ERP 65.55）。
            //   写进设备日志，现场一句 grep 定位；相同错误只记一次，离线时不刷屏。
            if (LastMsg != _lastCalcErr)
            {
                _lastCalcErr = LastMsg;
                FileLog.Device("促销试算", LastMsg
                    + "；购物车仍按原价显示，后台应收会与实收不一致，请检查网络/后端连接");
            }
            return false;
        }
    }

    /// <summary>上一次写进设备日志的试算错误（相同错误不重复写，防止离线时刷屏）。</summary>
    private static string _lastCalcErr = "";

    /// <summary>把 ERP 试算返回（data 段）收敛成 <see cref="PromoSnapshot"/>。</summary>
    private static PromoSnapshot MapCalc(JsonElement data, string sig)
    {
        var snap = new PromoSnapshot { Sig = sig };

        if (data.TryGetProperty("promo_discount", out var od) && od.ValueKind == JsonValueKind.Number)
            snap.OrderCut = od.GetDecimal();
        if (data.TryGetProperty("promo_save", out var sv) && sv.ValueKind == JsonValueKind.Number)
            snap.Saved = sv.GetDecimal();
        if (data.TryGetProperty("goods_amount", out var ga) && ga.ValueKind == JsonValueKind.Number)
            snap.GoodsAmount = ga.GetDecimal();

        if (data.TryGetProperty("benefit_warn", out var bw) && bw.ValueKind == JsonValueKind.String)
        {
            var w = (bw.GetString() ?? "").Trim();
            if (w.Length > 0) snap.Alerts.Add(w);
        }

        // 行级优惠：按 client_id 汇总（限购拆行会回到同一 client_id）
        if (data.TryGetProperty("lines", out var linesEl) && linesEl.ValueKind == JsonValueKind.Array)
        {
            foreach (var l in linesEl.EnumerateArray())
            {
                int cid = l.TryGetProperty("client_id", out var cEl) && cEl.ValueKind == JsonValueKind.Number ? cEl.GetInt32() : 0;
                if (cid == 0) continue;
                decimal cut = l.TryGetProperty("promo_discount", out var cEl2) && cEl2.ValueKind == JsonValueKind.Number ? cEl2.GetDecimal() : 0m;
                if (cut != 0m)
                {
                    if (snap.LineCutByClient.TryGetValue(cid, out var old)) cut += old;
                    snap.LineCutByClient[cid] = decimal.Round(cut, 2, MidpointRounding.AwayFromZero);
                }
                // 会员价折让同样按 client_id 汇总（促销在会员价基础上继续让利，两笔都要回贴）
                decimal mcut = l.TryGetProperty("member_discount", out var mEl) && mEl.ValueKind == JsonValueKind.Number ? mEl.GetDecimal() : 0m;
                if (mcut != 0m)
                {
                    if (snap.MemberCutByClient.TryGetValue(cid, out var oldM)) mcut += oldM;
                    snap.MemberCutByClient[cid] = decimal.Round(mcut, 2, MidpointRounding.AwayFromZero);
                }
                // 印章字（服务端给，收银台照盖）：同号多行取第一枚，别把「特」和「会」叠一起
                string st = l.TryGetProperty("stamp", out var sEl) && sEl.ValueKind == JsonValueKind.String ? (sEl.GetString() ?? "") : "";
                if (st.Length > 0 && !snap.StampByClient.ContainsKey(cid)) snap.StampByClient[cid] = st;
            }
        }

        if (data.TryGetProperty("hits", out var hitsEl) && hitsEl.ValueKind == JsonValueKind.Array)
        {
            foreach (var h in hitsEl.EnumerateArray())
            {
                snap.Hits.Add(new PromoHitBrief
                {
                    Name = h.TryGetProperty("name", out var n) && n.ValueKind == JsonValueKind.String ? n.GetString() ?? "" : "",
                    Type = h.TryGetProperty("type_name", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() ?? "" : "",
                    Cut = h.TryGetProperty("discount", out var d2) && d2.ValueKind == JsonValueKind.Number ? d2.GetDecimal() : 0m,
                });
            }
        }

        if (data.TryGetProperty("gifts", out var giftsEl) && giftsEl.ValueKind == JsonValueKind.Array)
        {
            foreach (var g in giftsEl.EnumerateArray())
            {
                snap.Gifts.Add(new PromoGiftBrief
                {
                    SkuId = g.TryGetProperty("sku_id", out var s) && s.ValueKind == JsonValueKind.Number ? s.GetInt64() : 0L,
                    Name = g.TryGetProperty("sku_name", out var gn) && gn.ValueKind == JsonValueKind.String ? gn.GetString() ?? "" : "",
                    Unit = g.TryGetProperty("unit", out var gu) && gu.ValueKind == JsonValueKind.String ? gu.GetString() ?? "" : "",
                    Qty = g.TryGetProperty("qty", out var gq) && gq.ValueKind == JsonValueKind.Number ? gq.GetDecimal() : 0m,
                    PromoName = g.TryGetProperty("promo_name", out var gp) && gp.ValueKind == JsonValueKind.String ? gp.GetString() ?? "" : "",
                });
            }
        }

        return snap;
    }

    /* ---------------- 生效判定 ---------------- */

    /// <summary>
    /// 本地再判一次时间窗（日期区间 + 星期 + 时段）。
    ///
    /// 为什么后台判过了还要判：缓存里的清单可能是几小时甚至几天前拉的，
    /// 那条促销很可能已经过了 end_date —— 拿过期促销给顾客打折，是要赔钱的。
    /// </summary>
    public static bool ActiveNow(PromoBill b, DateTime now)
    {
        var d = now.ToString("yyyy-MM-dd");
        if (!string.IsNullOrWhiteSpace(b.StartDate) && string.CompareOrdinal(d, b.StartDate) < 0) return false;
        if (!string.IsNullOrWhiteSpace(b.EndDate)   && string.CompareOrdinal(d, b.EndDate)   > 0) return false;

        if (!string.IsNullOrWhiteSpace(b.WeekDays))
        {
            int w = ((int)now.DayOfWeek == 0) ? 7 : (int)now.DayOfWeek;   // 1=周一 … 7=周日
            bool ok = false;
            foreach (var one in b.WeekDays.Split(','))
            {
                if (int.TryParse(one.Trim(), out var v) && v == w) { ok = true; break; }
            }
            if (!ok) return false;
        }

        var hm = now.ToString("HH:mm");
        if (!string.IsNullOrWhiteSpace(b.StartTime) && string.CompareOrdinal(hm, b.StartTime) < 0) return false;
        if (!string.IsNullOrWhiteSpace(b.EndTime)   && string.CompareOrdinal(hm, b.EndTime)   > 0) return false;
        return true;
    }

    private static List<PromoBill> FilterActive(List<PromoBill> src, DateTime now)
    {
        var outList = new List<PromoBill>();
        foreach (var b in src ?? new List<PromoBill>())
        {
            if (b != null && ActiveNow(b, now)) outList.Add(b);
        }
        return outList;
    }

    /// <summary>本地再判一次 ERP 促销定义的时间窗（日期区间 + 星期 + 时段）。</summary>
    public static bool ActiveNow(ErpPromo b, DateTime now)
    {
        var d = now.ToString("yyyy-MM-dd");
        if (!string.IsNullOrWhiteSpace(b.BeginDate) && string.CompareOrdinal(d, b.BeginDate) < 0) return false;
        if (!string.IsNullOrWhiteSpace(b.EndDate)   && string.CompareOrdinal(d, b.EndDate)   > 0) return false;

        if (!string.IsNullOrWhiteSpace(b.WeekDays))
        {
            int w = ((int)now.DayOfWeek == 0) ? 7 : (int)now.DayOfWeek;   // 1=周一 … 7=周日
            bool ok = false;
            foreach (var one in b.WeekDays.Split(','))
            {
                if (int.TryParse(one.Trim(), out var v) && v == w) { ok = true; break; }
            }
            if (!ok) return false;
        }

        var hm = now.ToString("HH:mm");
        if (!string.IsNullOrWhiteSpace(b.BeginTime) && string.CompareOrdinal(hm, b.BeginTime) < 0) return false;
        if (!string.IsNullOrWhiteSpace(b.EndTime)   && string.CompareOrdinal(hm, b.EndTime)   > 0) return false;
        return true;
    }

    private static List<ErpPromo> FilterActive(List<ErpPromo> src, DateTime now)
    {
        var outList = new List<ErpPromo>();
        foreach (var b in src ?? new List<ErpPromo>())
        {
            if (b != null && ActiveNow(b, now)) outList.Add(b);
        }
        return outList;
    }

    /* ---------------- 截图自检 ---------------- */

    private static bool ShotMode => UiSettings.ShotDefaults;
    internal static void ShotSeed(List<PromoBill> bills)
    {
        Bills   = bills ?? new List<PromoBill>();
        Version = "shot";
        LastMsg = "截图样例";
    }

    /// <summary>
    /// 截图自检：往内存里种一份「服务端试算返回」（data 段原样 JSON，不联网）。
    /// 用途是给 --promotest= 的促销截图铺一个已算好的结果 ——
    /// 生产路径的促销来自 ERP 试算快照（<see cref="LastCalc"/>），
    /// 截图模式不联网，不给快照就只能拍到"促销没生效"的假象。
    /// </summary>
    internal static void ShotSeedCalc(string dataJson)
    {
        using var doc = JsonDocument.Parse(dataJson);
        LastCalc = MapCalc(doc.RootElement, "shot");
        LastFetchSig = "shot";
        LastMsg = "截图样例（试算快照）";
    }

    /// <summary>
    /// 截图自检：钉住「后台报文 → 前台对象」这一段（字段名写错就红）。
    ///
    /// ★ 2026-10-08 教训：样例以前是**人手写的**（写的是"我们以为后台长什么样"），
    ///   结果后台把特价参数写成 rule.promo_price、前台读 rule.price，
    ///   自检照样全绿、线上却不生效 —— 验收手段和被测机制不同层。
    ///   现在样例改成**后台真实返回、一字不改**的报文（取自本地
    ///   api/promo.php?action=active 的实际输出）；后台再改坏字段名，这里立刻变红。
    /// </summary>
    internal static string ShotSelfCheck()
    {
        var sb = new StringBuilder();
        sb.AppendLine("== V167 促销下发 ==");

        /* 真实报文：全场满 10 减 3 + 农夫山泉特价 1.5（按单品；明细行未填促销价 → 靠单头 price） */
        const string sample =
            "{\"ok\":true,\"data\":{\"bills\":[" +
            "{\"id\":8,\"no\":\"PR20261008-002\",\"name\":\"全场满10减3\",\"mode\":\"cut_amount\"," +
            "\"type\":\"fullcut\",\"scope\":\"all\",\"scope_ids\":\"\",\"scope_skus\":[],\"shop_ids\":\"\"," +
            "\"priority\":0,\"start_date\":\"2026-10-01\",\"end_date\":\"2026-10-31\",\"week_days\":\"\"," +
            "\"start_time\":\"\",\"end_time\":\"\",\"rule\":{\"mode\":\"cut_amount\",\"kind\":\"fullcut\"," +
            "\"full\":1000,\"cut\":300},\"items\":[]}," +
            "{\"id\":7,\"no\":\"PR20261008-001\",\"name\":\"农夫山泉特价1.5\",\"mode\":\"price_item\"," +
            "\"type\":\"price\",\"scope\":\"product\",\"scope_ids\":\"1\",\"scope_skus\":[\"010001\"]," +
            "\"shop_ids\":\"\",\"priority\":0,\"start_date\":\"\",\"end_date\":\"\",\"week_days\":\"\"," +
            "\"start_time\":\"\",\"end_time\":\"\",\"rule\":{\"mode\":\"price_item\",\"kind\":\"price\",\"price\":150}," +
            "\"items\":[{\"sku\":\"010001\",\"barcode\":\"6921168509256\",\"name\":\"农夫山泉 550ml\"," +
            "\"unit\":\"瓶\",\"old\":200,\"price\":0,\"member\":0,\"limit\":0,\"gift\":0}]}" +
            "],\"ver\":\"f1c99ea9bda2\",\"shop_id\":1,\"server\":\"2026-10-08 11:41:21\"}}";

        /* 字符串型规则键（gift_sku）单独备一条 —— 真实报文里没有赠品 */
        const string giftSample =
            "{\"id\":91,\"no\":\"G1\",\"name\":\"满额赠送\",\"mode\":\"gift_amount\",\"scope\":\"all\"," +
            "\"rule\":{\"mode\":\"gift_amount\",\"kind\":\"gift\",\"full\":3000,\"gift_sku\":\"010001\",\"gift_qty\":1}}";

        var dto = JsonSerializer.Deserialize<PromoRespDto>(sample, Json);
        var bills = dto?.Data?.Bills ?? new List<PromoBill>();
        var b2 = bills.Count > 1 ? bills[1] : null;
        var it = b2?.ItemOf("010001");
        var bGift = JsonSerializer.Deserialize<PromoBill>(giftSample, Json);

        sb.AppendLine("ok=" + (dto?.Ok == true) + " / 单数=" + bills.Count + " / ver=" + (dto?.Data?.Ver ?? "(空)"));
        sb.AppendLine("① 满减：mode=" + (bills.Count > 0 ? bills[0].Mode : "(空)")
            + " 门槛=" + (bills.Count > 0 ? bills[0].Money("full").ToString("0.00") : "-")
            + " 减=" + (bills.Count > 0 ? bills[0].Money("cut").ToString("0.00") : "-"));
        sb.AppendLine("② 特价：mode=" + (b2?.Mode ?? "(空)")
            + " scope_skus=" + string.Join(",", b2?.ScopeSkus ?? new List<string>())
            + " 单价=" + (b2 != null ? b2.Money("price").ToString("0.00") : "-")
            + " 明细=" + (b2?.Items.Count ?? -1) + " 行");
        sb.AppendLine("   明细·" + (it?.Name ?? "(空)") + " 单位=" + (it?.Unit ?? "(空)")
            + " 原价=" + (it?.OldYuan.ToString("0.00") ?? "-") + " 行促销价=" + (it?.PriceYuan.ToString("0.00") ?? "-")
            + " 限购=" + (it?.Limit ?? -1));
        sb.AppendLine("★ 单头促销价读得到（真实报文 rule.price）= " + (b2 != null && b2.Money("price") == 1.5m)
            + "（明细未填价时必须靠它；读错键名 = 特价全部不生效）");
        sb.AppendLine("键不存在不抛异常（Num 兜底）= " + (bills.Count > 0 ? bills[0].Num("no_such_key") == 0 : false));
        sb.AppendLine("字符串型规则键也读得到（gift_sku）= " + (bGift != null && bGift.Str("gift_sku") == "010001"));
        sb.AppendLine("分转元=" + (bills.Count > 0 && bills[0].Money("cut") == 3m));
        sb.AppendLine("范围翻译（商品 id → 自编码）=" + (b2 != null && b2.ScopeSkus.Contains("010001")));
        sb.AppendLine("时间窗判定（今天在 10-01~10-31 内）=" + (bills.Count > 0 && ActiveNow(bills[0], new DateTime(2026, 10, 8, 12, 0, 0))));
        sb.AppendLine("时间窗判定（11-05 已过期）=" + (bills.Count > 0 && !ActiveNow(bills[0], new DateTime(2026, 11, 5, 12, 0, 0))));

        return sb.ToString();
    }

    private static string Short(string s)
    {
        var t = (s ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
        return t.Length <= 60 ? t : t.Substring(0, 60) + "…";
    }
}

/* ---------------- 报文（与 api/promo.php 一一对应） ---------------- */

internal sealed class PromoCacheDto
{
    [JsonPropertyName("ver")]   public string? Ver { get; set; }
    [JsonPropertyName("bills")] public List<PromoBill>? Bills { get; set; }
}

internal sealed class PromoRespDto
{
    [JsonPropertyName("ok")]   public bool Ok { get; set; }
    [JsonPropertyName("msg")]  public string? Msg { get; set; }
    [JsonPropertyName("data")] public PromoDataDto? Data { get; set; }
}

internal sealed class PromoDataDto
{
    [JsonPropertyName("bills")]   public List<PromoBill>? Bills { get; set; }
    [JsonPropertyName("ver")]     public string? Ver { get; set; }
    [JsonPropertyName("shop_id")] public int ShopId { get; set; }
}

/* =====================================================================
 * 积分抵现规则（GET /api/pos/point-rule）
 * ---------------------------------------------------------------------
 * 为什么单独缓存：结算窗要「输多少分 → 马上显示抵多少元、应付变多少」，
 * 不可能每敲一位数字就联网试算一次（10 秒超时卡在 UI 上会冻住结算窗）。
 * 规则拉一次缓存本机，屏幕金额按缓存规则估；权威抵扣仍在 checkout
 * 由服务端重算（ERP calcPointDeduct 与这里的估算同源同向：
 * 起抵门槛、上限比例、每分抵额、一律朝「不多抵」向下取整）。
 * ===================================================================== */

/// <summary>ERP 下发的积分抵现规则 + 当前会员可用积分。</summary>
public sealed class PointRuleSnapshot
{
    /// <summary>系统是否开启积分抵现（0=没开，界面直接不显示积分区）。</summary>
    [JsonPropertyName("enable_deduct")] public int EnableDeduct { get; set; } = 1;

    /// <summary>多少分抵 1 元（如 100 分 = 1 元）。</summary>
    [JsonPropertyName("per_yuan")] public int PerYuan { get; set; } = 100;

    /// <summary>起抵积分：不够这个数一分都不能抵。</summary>
    [JsonPropertyName("min_points")] public int MinPoints { get; set; }

    /// <summary>单笔最多抵「应收」的比例（0~1）。</summary>
    [JsonPropertyName("max_rate")] public decimal MaxRate { get; set; } = 1m;

    /// <summary>会员当前可用积分（ERP 已支持两位小数）。</summary>
    [JsonPropertyName("member_points")] public decimal MemberPoints { get; set; }

    /// <summary>会员等级是否允许积分抵现（0=不支持）。</summary>
    [JsonPropertyName("member_allow")] public int MemberAllow { get; set; } = 1;

    /// <summary>等级折现比例上限（0=不额外限制；与 ERP calcPointDeduct 同口径）。</summary>
    [JsonPropertyName("member_rate")] public decimal MemberRate { get; set; }

    /// <summary>能不能在本机显示 / 使用积分抵现。</summary>
    public bool Usable => EnableDeduct == 1 && MemberAllow == 1 && MemberPoints > 0m;

    /// <summary>
    /// 本单最多可抵的积分（按应收与上限比例估）。
    /// 上限口径与 ERP 一致：全局 max_rate 与等级 member_rate 取更严的一个。
    /// </summary>
    public decimal MaxPointsFor(decimal payable)
    {
        if (!Usable) return 0m;
        var rate = MaxRate;
        if (MemberRate > 0m && MemberRate < 1m) rate = Math.Min(rate, MemberRate);
        var maxDeduct = Math.Max(0m, payable) * rate;
        var maxPts = Math.Floor(maxDeduct * Math.Max(1, PerYuan));
        return Math.Min(maxPts, MemberPoints);
    }
}

/// <summary>积分规则的本机缓存与拉取（PromoStore 同款模式：MetaGet/MetaSet + 失败保留旧值）。</summary>
public static class PointRuleStore
{
    private const string KCache = "point_rule_v1";

    /// <summary>最近一次拿到的规则快照（断网时用本机缓存兜底）。</summary>
    public static PointRuleSnapshot? Last { get; private set; }

    /// <summary>上一次拉取的人话结果（状态栏排查用）。</summary>
    public static string LastMsg { get; private set; } = "";

    /// <summary>启动时同步读本机缓存（不联网）。</summary>
    public static void LoadCache()
    {
        try
        {
            var raw = AppDb.MetaGet(KCache, "");
            if (string.IsNullOrWhiteSpace(raw)) return;
            Last = JsonSerializer.Deserialize<PointRuleSnapshot>(raw, PromoStore.Json);
            LastMsg = "已读取本机积分规则缓存";
        }
        catch
        {
            // 缓存坏了就当没有，Refresh 会重建
        }
    }

    /// <summary>从 ERP 拉一次积分规则（联网）。失败不抛，保留上次内容。</summary>
    public static void Refresh(long memberId)
    {
        if (UiSettings.ShotDefaults) { LastMsg = "截图模式：不联网拉积分规则"; return; }
        if (!BackendAuth.Configured) { LastMsg = "还没连接后台，积分规则暂不可用"; return; }

        try
        {
            var url = BackendAuth.Api("pos/point-rule" + (memberId > 0 ? "?member_id=" + memberId : ""));
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            using var resp = PromoStore.Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            if (!resp.IsSuccessStatusCode)
                throw new InvalidOperationException("后台积分规则接口返回 HTTP " + (int)resp.StatusCode);

            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (!root.TryGetProperty("code", out var c) || c.GetInt32() != 0)
                throw new InvalidOperationException("后台拒绝下发积分规则");
            if (!root.TryGetProperty("data", out var d))
                throw new InvalidOperationException("后台积分规则报文缺少 data");

            var snap = JsonSerializer.Deserialize<PointRuleSnapshot>(d.GetRawText(), PromoStore.Json);
            if (snap == null) throw new InvalidOperationException("积分规则解析失败");
            Last = snap;
            AppDb.MetaSet(KCache, JsonSerializer.Serialize(snap, PromoStore.Json));
            LastMsg = snap.Usable ? "积分抵现可用（每 " + snap.PerYuan + " 分抵 1 元）" : "本会员暂无可用积分";
        }
        catch (Exception ex)
        {
            LastMsg = "积分规则没拉到（" + (ex.Message.Length > 40 ? ex.Message[..40] : ex.Message) + "）";
        }
    }

    public static void RefreshQuiet(long memberId) { try { Refresh(memberId); } catch { } }

    /// <summary>
    /// 本地估算积分抵扣（与 ERP calcPointDeduct 同向：起抵门槛、余额封顶、
    /// 单笔上限、抵扣额一律向下取到分 —— 宁可少估也不让屏幕比后台「便宜」）。
    /// </summary>
    /// <returns>(实际可用积分, 抵扣金额)。不可用 / 不够起抵都是 (0,0)。</returns>
    public static (decimal usePoints, decimal deduct) Estimate(PointRuleSnapshot? rule, decimal payable, decimal wantPoints)
    {
        if (rule == null || !rule.Usable) return (0m, 0m);
        var want = Math.Floor(Math.Max(0m, wantPoints));
        if (want <= 0m) return (0m, 0m);
        if (want < rule.MinPoints) return (0m, 0m);

        var use = Math.Min(want, Math.Min(rule.MemberPoints, rule.MaxPointsFor(payable)));
        use = Math.Floor(use);
        if (use <= 0m) return (0m, 0m);

        var deduct = Math.Floor(use / Math.Max(1, rule.PerYuan) * 100m) / 100m;
        if (deduct < 0.01m) return (0m, 0m);
        return (use, deduct);
    }
}
