using System;
using System.Collections.Generic;
using System.Globalization;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MiLiCashier.Data;

/// <summary>
/// 小票「为您推荐」的数据源（v1.0.128）。
///
    /// ★ 与副屏「猜您喜欢」不是一个东西：
    ///   副屏由 <see cref="ScreenAdStore"/> 管（实时、跟着会员换人，
    ///   数据源 /pos/screen，推荐池参数 promo.recommend.*）；
///   这里管的是**打印到纸上**的那一块（出票瞬间取一次、副本随票走，
///   数据源 /pos/recommend，开关是 receipt.recommend.*）。
///   两条路共用同一套推荐算法，但开关分开 —— 老板可能只想印纸不想上副屏推广。
///
/// 三条底线（与打印一条命）：
///   ① 断网 / 超时 / 后台没升级 → 一律返回空，票面退回没推荐区的老样子，
///      **绝不因为拉不到推荐就让这一单打不出票**；
///   ② 开关管辖权在后台：返回 false 时调用方一个字都不该画；
///   ③ 只在 FirePrint 的后台线程里调，UI 线程一次都不碰。
/// </summary>
public static class ReceiptRecoStore
{
    // 3 秒：出票在等，不能为了"多印两行广告"让客人在台前干等。
    // 后台正常响应几十毫秒，3 秒足够覆盖局域网抖动。
    private static readonly HttpClient Http = new(new HttpClientHandler { UseProxy = false })
    {
        Timeout = TimeSpan.FromSeconds(3)
    };

    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };

    /// <summary>上次失败的原因（给人看的，排障用；成功时为空）。</summary>
    public static string LastMsg { get; private set; } = "";

    /// <summary>推荐项原始数据（最后拉到的一次，仅供自检脚本断言）。</summary>
    public static List<RecoLine> Last { get; private set; } = new();

    /// <summary>后台是否开了「小票打印推荐」（最后一次询问的结果）。</summary>
    public static bool LastEnabled { get; private set; }

    /// <summary>后台是否开了电子小票。</summary>
    public static bool LastElec { get; private set; }

    /* ----------------- 后台报文（DTO 用属性 + 大小写不敏感） ----------------- */

    private sealed class RecoItemDto
    {
        public string? Sku_name { get; set; }
        public string? Name { get; set; }
        public string? Tag { get; set; }
        public string? Unit { get; set; }
        public decimal? Price { get; set; }
        public decimal? Old_price { get; set; }
    }

    private sealed class RecoDataDto
    {
        public int Enable { get; set; }
        public string? Title { get; set; }
        public int Count { get; set; }
        public int Show_price { get; set; }
        public int Elec_enable { get; set; }
        public string? Ereceipt_token { get; set; }
        public List<RecoItemDto>? Items { get; set; }
    }

    private sealed class RecoRespDto
    {
        public int Code { get; set; }
        public string? Msg { get; set; }
        public RecoDataDto? Data { get; set; }
    }

    /**
     * 出票前问后台要一次推荐内容，直接回填进 <paramref name="d"/>。
     *
     * <param name="d">小票快照（会写 Recos / RecoTitle / RecoShowPrice / EReceiptUrl）。</param>
     * <param name="memberId">本单会员（0 = 散客 → 后台按促销随机抽）。</param>
     * <param name="localOn">本机设置里的开关（false 时**连后台都不问**，省一次请求）。</param>
     *
     * 为什么允许前台本地再关一次：有的门店打印机纸卷短，店长不想多印这几行。
     * 这是**二次开关**，只能把后台已经给的东西关掉，不能反过来
     * （后台关着时这里再怎么开也没有 —— Attach 拿到的就是空列表）。
     */
    public static void Attach(ReceiptData d, long memberId, bool localOn)
    {
        try
        {
            if (d == null) return;
            if (!localOn) { d.Recos.Clear(); return; }
            if (UiSettings.ShotDefaults) { d.Recos.Clear(); return; }   // 截图自检：不联网
            if (!BackendAuth.Configured) { LastMsg = "还没连接后台"; d.Recos.Clear(); return; }

            var no = (d.TicketNo ?? "").Trim();
            var url = BackendAuth.Api("pos/recommend")
                    + "?member_id=" + (memberId > 0 ? memberId.ToString(CultureInfo.InvariantCulture) : "0")
                    + (no.Length > 0 ? "&order_no=" + Uri.EscapeDataString(no) : "");

            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            var dto = JsonSerializer.Deserialize<RecoRespDto>(txt, Json);
            var data = dto?.Data;
            if (dto == null || dto.Code != 0 || data == null)
            {
                LastMsg = dto?.Msg ?? "后台没有返回推荐内容";
                d.Recos.Clear();
                return;
            }

            LastEnabled = data.Enable == 1;
            LastElec = data.Elec_enable == 1;

            var items = new List<RecoLine>();
            if (data.Items != null)
            {
                foreach (var it in data.Items)
                {
                    var name = (it?.Sku_name ?? it?.Name ?? "").Trim();
                    if (name.Length == 0) continue;
                    items.Add(new RecoLine
                    {
                        Name = name,
                        Tag = (it?.Tag ?? "").Trim(),
                        Unit = (it?.Unit ?? "").Trim(),
                        Price = it?.Price ?? 0m,
                        OldPrice = it?.Old_price ?? 0m,
                    });
                }
            }

            Last = items;
            if (!LastEnabled) { d.Recos.Clear(); return; }

            d.Recos.Clear();
            d.Recos.AddRange(items);
            if (!string.IsNullOrWhiteSpace(data.Title)) d.RecoTitle = data.Title!;
            d.RecoShowPrice = data.Show_price != 0;

            // 电子小票链接：用前台自己连后台的地址拼，而不是后台返回的绝对 URL ——
            // 收银机连的可能是内网地址（192.168.x.x），那种链接顾客手机永远扫不开。
            var token = (data.Ereceipt_token ?? "").Trim();
            d.EReceiptUrl = (LastElec && no.Length > 0 && token.Length > 0)
                ? BackendAuth.BaseUrl + "/#/ereceipt/" + Uri.EscapeDataString(no) + "?t=" + Uri.EscapeDataString(token)
                : "";

            // v1.5.2：二维码用途是「评价」时，先把本单带令牌的评价地址要来存着 ——
            //   评价页是凭 no + t 校验的，只填 /review.html 扫出来会说「链接已失效」。
            if (CashierConfigStore.LastQrMode == "review" && no.Length > 0) ReviewUrl(no);

            LastMsg = "";
        }
        catch
        {
            // 拉不到推荐只是少了儿行字，不该拦住出票
            LastMsg = "拉取推荐失败（已跳过推荐区）";
            Last = new List<RecoLine>();
            LastEnabled = false;
            try { d?.Recos.Clear(); } catch { }
        }
    }

    /* ------------------- 本单评价二维码地址（带令牌，v1.5.2） ------------------- */

    private sealed class UrlDataDto { public string? Url { get; set; } }
    private sealed class UrlRespDto { public int Code { get; set; } public UrlDataDto? Data { get; set; } }

    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, string> ReviewCache = new();

    /// <summary>
    /// 本单评价地址（/api/pos/review-url?no=…，后台签发带令牌的地址）。
    /// 出票在等，所以：命中缓存直接返回；没命中就问一次，3 秒超时，失败返回 ""。
    /// 后台返回的域名若是内网/反代地址，统一换成本机连的 BaseUrl 域名，顾客手机才打得开。
    /// </summary>
    public static string ReviewUrl(string no)
    {
        no = (no ?? "").Trim();
        if (no.Length == 0) return "";
        if (ReviewCache.TryGetValue(no, out var hit)) return hit;
        try
        {
            if (!BackendAuth.Configured) return "";
            using var req = new HttpRequestMessage(HttpMethod.Get,
                BackendAuth.Api("pos/review-url") + "?no=" + Uri.EscapeDataString(no));
            BackendAuth.Apply(req);
            var txt = Http.Send(req).Content.ReadAsStringAsync().GetAwaiter().GetResult();
            var dto = JsonSerializer.Deserialize<UrlRespDto>(txt, Json);
            var u = (dto?.Data?.Url ?? "").Trim();
            if (dto == null || dto.Code != 0 || u.Length == 0) return "";

            // 把后台给的地址换成本机连的域名（保留 path / query）
            try
            {
                var got = new Uri(u);
                var mine = new Uri(BackendAuth.BaseUrl);
                if (!string.Equals(got.Authority, mine.Authority, StringComparison.OrdinalIgnoreCase))
                    u = mine.GetLeftPart(UriPartial.Authority) + got.PathAndQuery;
            }
            catch { }

            if (ReviewCache.Count > 300) ReviewCache.Clear();   // 简单限长，别越跑越占内存
            ReviewCache[no] = u;
            return u;
        }
        catch { return ""; }
    }
}
