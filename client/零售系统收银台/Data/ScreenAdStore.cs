using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MiLiCashier.Data;

/// <summary>副屏「猜您喜欢」里的一条推荐商品（后台按促销单算好下发）。</summary>
public sealed class ScreenRecoItem
{
    /// <summary>商品名（后台全名）。</summary>
    public string Name = "";

    /// <summary>显示用简称（后台 short_name，留空则等于名称）。</summary>
    public string Short = "";

    public string Unit = "";

    /// <summary>促销标签（"9折" / "特价" / "满减" / "满赠"）。</summary>
    public string Tag = "";

    /// <summary>促销价（分）。</summary>
    public int Price;

    /// <summary>原价（分）；0 = 不显示划线价。</summary>
    public int Old;

    /// <summary>显示名（简称优先）。</summary>
    public string Display => string.IsNullOrWhiteSpace(Short) ? Name : Short;

    public decimal PriceYuan => Price / 100m;
    public decimal OldYuan => Old / 100m;
}

/// <summary>
/// 顾客副屏（客显）内容的本地读取口（v1.0.66）。
///
/// 数据来自后台 <c>api/screen.php?action=get</c>：广告图（绝对 URL）+ 广告语 + 推荐商品。
///
/// 设计上守两条底线（与 <see cref="NoticeStore"/> 同一套路）：
///   ① **后台拉不到也要能播** —— 广告图会<b>下到本机缓存</b>（%LOCALAPPDATA%\MiLiCashier\ads\），
///      断网时照样轮播上次那几张；广告语/推荐商品同理留缓存；
///   ② 失败一律静默 —— 不弹窗、不影响收银，只把 <see cref="LastMsg"/> 记一句人话供排障看。
///
/// ★ 广告图为什么必须落盘：副屏是"店里的大屏"，网络抖一下就白屏很难看；
///   而且后台的图走的是 <c>api/screen.php?action=media</c>，图片本身不大（建议 1MB 内），
///   一次下载长期复用。
/// </summary>
public static class ScreenAdStore
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(25) };
    // ⚠ IncludeFields 必须开：ScreenRecoItem 用的是 public 字段（不是属性），
    //   System.Text.Json 默认只认属性 —— 不开这个，后台下发的推荐商品会整条反序列化成空对象
    //   （名字空、价格 0），副屏「猜您喜欢」看着像坏了，而且**不报任何错**。
    private static readonly JsonSerializerOptions Json = new()
    {
        PropertyNameCaseInsensitive = true,
        IncludeFields = true,
    };

    private const string KCfg   = "screen_cfg";     // 后台下发的内容（含图片远程 URL / 广告语 / 推荐）
    private const string KFiles = "screen_files";   // 远程 URL → 本机文件名 的映射

    /// <summary>当前用于显示的广告图（本机缓存文件路径；缓存没下下来时回退成远程 URL）。</summary>
    public static List<string> Ads { get; private set; } = new();

    /// <summary>广告语（多条）。空列表 = 副屏用默认文案。</summary>
    public static List<string> Slogans { get; private set; } = new();

    /// <summary>推荐商品（后台已随机抽取）。</summary>
    public static List<ScreenRecoItem> Reco { get; private set; } = new();

    /// <summary>内容指纹（后台给，用来判断要不要重下图片）。</summary>
    public static string Version { get; private set; } = "";

    /// <summary>上一次拉取的人话结果（成功/失败都填）。</summary>
    public static string LastMsg { get; private set; } = "";

    /// <summary>副屏默认广告语（后台一条都没配时用）。</summary>
    public const string DefaultSlogan = "欢迎光临，谢谢惠顾。";

    /// <summary>图片缓存目录。</summary>
    private static string AdDir
    {
        get
        {
            var dir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "MiLiCashier", "ads");
            try { Directory.CreateDirectory(dir); } catch { }
            return dir;
        }
    }

    /// <summary>
    /// 启动时同步读本机缓存（不联网）。副屏一开就能有内容，不必等后台。
    /// </summary>
    public static void LoadCache()
    {
        try
        {
            var raw = AppDb.MetaGet(KCfg, "");
            if (string.IsNullOrWhiteSpace(raw)) return;

            var dto = JsonSerializer.Deserialize<ScreenCacheDto>(raw, Json);
            if (dto == null) return;

            Version  = dto.Ver ?? "";
            Slogans  = dto.Slogans ?? new List<string>();
            Reco     = dto.Reco ?? new List<ScreenRecoItem>();
            Ads      = ResolveAds(dto.Ads ?? new List<string>());
            if (Ads.Count == 0 && (dto.Ads?.Count ?? 0) > 0)
                Ads = dto.Ads!;                       // 缓存文件丢了也别让广告位空着，退回远程 URL
            LastMsg = "已读取本机缓存";
        }
        catch
        {
            // 缓存坏了就当没有，后面 Refresh 会重建
        }
    }

    /// <summary>
    /// 副屏「猜您喜欢」一次要几条。
    ///
    /// 副屏只同时摆 3 张卡、每 7.8 秒轮换一次，池子太小（等于 3）换来换去
    /// 只是顺序变、看着像闪屏（CustomerScreenWindow.RotateReco 里对 ≤3 直接不动）。
    /// 所以向后台多要几条（12），由副屏自己随机轮播。
    /// </summary>
    public const int RecoLimit = 12;

    /// <summary>上一次拉推荐时用的会员（0=散客）。定时静默刷新要沿用，否则会员一走推荐就散了。</summary>
    private static long _memberId;

    /// <summary>
    /// 从后台拉一次（联网）。失败不抛异常，保留上一次的内容。
    /// 建议在后台线程调用（会同步下载图片）。
    /// </summary>
    /// <param name="memberId">
    /// 当前会员的 ERP 主键（0=散客）。
    /// 传了会员，后台按他最近半年的购买频次 + 常买品类排推荐；
    /// 没会员就是促销池随机 —— 这就是「猜您喜欢」的两档。
    /// </param>
    public static void Refresh(long memberId = 0)
    {
        if (ShotMode)
        {
            LastMsg = "截图模式：不联网拉副屏内容";
            return;
        }

        if (!BackendAuth.Configured)
        {
            LastMsg = "还没连接后台，副屏内容暂不可用";
            return;
        }

        try
        {
            // 数据源改成 ERP 的 /api/pos/screen（老后台的 screen.php 在新 ERP 里没有，
            // 原来这一路永远是拉不到的，副屏只能播本机缓存）。
            _memberId = memberId > 0 ? memberId : 0;
            var url = BackendAuth.Api("pos/screen")
                    + "?member_id=" + _memberId
                    + "&limit=" + RecoLimit
                    + "&shop_code=" + Uri.EscapeDataString((AppConfig.Backend.ShopCode ?? "").Trim());

            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            if (!resp.IsSuccessStatusCode && txt.TrimStart().StartsWith("<"))
                throw new InvalidOperationException("后台还没有副屏接口（HTTP " + (int)resp.StatusCode + "），请把后台升级到带「副屏内容」的版本");

            var dto = JsonSerializer.Deserialize<ScreenRespDto>(txt, Json);
            if (dto == null) throw new InvalidOperationException("后台返回的副屏内容解析不了");
            if (!dto.Ok) { LastMsg = dto.Msg ?? "后台拒绝下发副屏内容。"; return; }

            var data = dto.Data ?? new ScreenDataDto();
            var remoteAds = data.Ads ?? new List<string>();

            // 图片落盘（只下没下过的）
            var files = ReadFileMap();
            DownloadAds(remoteAds, files);

            Ads     = ResolveAds(remoteAds);
            Slogans = data.Slogans ?? new List<string>();
            Reco    = data.Reco ?? new List<ScreenRecoItem>();
            Version = data.Ver ?? "";

            // 写回本机缓存（广告语/推荐/远程 URL 表 + 文件映射）
            AppDb.MetaSet(KCfg, JsonSerializer.Serialize(new ScreenCacheDto
            {
                Ver = Version,
                Ads = remoteAds,
                Slogans = Slogans,
                Reco = Reco,
            }, Json));
            AppDb.MetaSet(KFiles, JsonSerializer.Serialize(files));

            CleanupOrphans(files);

            LastMsg = $"副屏内容已更新（{Ads.Count} 张广告图 / {Slogans.Count} 条广告语 / {Reco.Count} 个推荐）";
        }
        catch (Exception ex)
        {
            LastMsg = "副屏内容没拉到（" + Short(ex.Message) + "）";
        }
    }

    /// <summary>静默刷新：不抛异常（定时器/后台线程走这个）。</summary>
    /// <param name="memberId">不传 = 沿用上次那个会员（定时刷新不该把会员身份刷掉）。</param>
    public static void RefreshQuiet(long memberId = -1)
    {
        try { Refresh(memberId < 0 ? _memberId : memberId); } catch { }
    }

    /// <summary>
    /// 告诉副屏「换会员了」：会员识别/清除时调一次，推荐立刻跟着换人。
    /// 只是记下身份 + 触发一次后台拉取，拉不到也不影响收银（Refresh 自己静默）。
    /// </summary>
    public static void SetMember(long memberId)
    {
        _memberId = memberId > 0 ? memberId : 0;
        try { System.Threading.Tasks.Task.Run(() => RefreshQuiet(_memberId)); } catch { }
    }

    /* ---------------- 截图自检专用（真机不走这里） ---------------- */

    /// <summary>
    /// ⚠️ 截图模式必须把联网整条路堵死：<see cref="Refresh"/> 会往本机库写 <c>screen_cfg</c> /
    /// <c>screen_files</c>、还会往 %LOCALAPPDATA% 下图片 —— 那是在改需求方机器上的真实状态，
    /// 与「截图只填内存样例、不碰真实存档」的一贯做法相悖（同 UiSettings.ShotDefaults 的用意）。
    /// </summary>
    private static bool ShotMode => UiSettings.ShotDefaults;

    /// <summary>截图自检：把样例内容直接塞进内存（不联网、不写任何缓存）。</summary>
    internal static void ShotSeed(List<string> ads, List<string> slogans, List<ScreenRecoItem> reco)
    {
        Ads     = ads     ?? new List<string>();
        Slogans = slogans ?? new List<string>();
        Reco    = reco    ?? new List<ScreenRecoItem>();
        Version = "shot";
        LastMsg = "截图样例";
    }

    /// <summary>
    /// 截图自检：钉住「后台报文 → 前台对象」这一段。
    /// 这里最容易**静默**出事：<see cref="ScreenRecoItem"/> 用的是 public 字段而不是属性，
    /// System.Text.Json 默认只认属性 —— 少一个 <c>IncludeFields</c>，整条推荐商品就变成空对象
    /// （名字空串、价格 0），不抛异常、不报错，只是副屏「猜您喜欢」看着像坏了。
    /// </summary>
    internal static string ShotSelfCheck()
    {
        var sb = new StringBuilder();
        sb.AppendLine("== V166 顾客副屏 ==");

        // ① 与 api/screen.php 的 get 返回**逐字对齐**的样例（字段名错了这条就会红）
        const string sample =
            "{\"ok\":true,\"data\":{\"ads\":[\"http://demo/api/screen.php?action=media&f=ad1.png\"]," +
            "\"slogans\":[\"欢迎光临，谢谢惠顾。\",\"全场满 100 减 20\"]," +
            "\"reco\":[{\"id\":7,\"name\":\"可口可乐 330ml\",\"short\":\"可乐\",\"unit\":\"瓶\"," +
            "\"tag\":\"8.5折\",\"price\":298,\"old\":350}],\"ver\":\"a1b2c3d4e5f6\"}}";

        var dto = JsonSerializer.Deserialize<ScreenRespDto>(sample, Json);
        var r   = dto?.Data?.Reco?.FirstOrDefault();

        sb.AppendLine("ok=" + (dto?.Ok == true));
        sb.AppendLine("广告图=" + (dto?.Data?.Ads?.Count ?? -1) + " 张 / 广告语=" + (dto?.Data?.Slogans?.Count ?? -1) + " 条 / 推荐=" + (dto?.Data?.Reco?.Count ?? -1) + " 个");
        sb.AppendLine("ver=" + (dto?.Data?.Ver ?? "(空)"));
        sb.AppendLine("推荐·名称=" + (r?.Name ?? "(空)") + " | 简称=" + (r?.Short ?? "(空)") + " | 显示名=" + (r?.Display ?? "(空)") + " | 单位=" + (r?.Unit ?? "(空)") + " | 标签=" + (r?.Tag ?? "(空)"));
        sb.AppendLine("推荐·促销价=" + (r?.Price ?? -1) + "分 = " + (r?.PriceYuan.ToString("0.00") ?? "(空)") + "元 | 原价=" + (r?.Old ?? -1) + "分");
        sb.AppendLine("字段没丢（IncludeFields 生效）=" + (r != null && r.Name.Length > 0 && r.Tag.Length > 0 && r.Price == 298 && r.Old == 350));
        sb.AppendLine("简称优先=" + (r?.Display == "可乐"));
        sb.AppendLine("分转元=" + (r?.PriceYuan == 2.98m));
        sb.AppendLine("默认广告语=" + DefaultSlogan);

        // ② 副屏挑选：本机到底有几块屏（单屏机上「启用双屏」必须安静不显示）
        try
        {
            var all = System.Windows.Forms.Screen.AllScreens;
            sb.AppendLine("本机显示器数=" + (all?.Length ?? 0) + " → 副屏=" + (CustomerScreenWindow.PickSecondaryScreen() == null ? "无（静默不显示）" : "有"));
        }
        catch (Exception ex) { sb.AppendLine("枚举显示器失败：" + ex.Message); }

        return sb.ToString();
    }

    /* ---------------- 内部 ---------------- */

    private static List<string> ResolveAds(List<string> remote)
    {
        var files = ReadFileMap();
        var list = new List<string>();
        foreach (var u in remote)
        {
            if (string.IsNullOrWhiteSpace(u)) continue;
            if (files.TryGetValue(u, out var f))
            {
                var p = Path.Combine(AdDir, f);
                if (File.Exists(p)) { list.Add(p); continue; }
            }
            list.Add(u);   // 还没下下来 / 缓存被清了 → 先用远程 URL 顶着
        }
        return list;
    }

    private static Dictionary<string, string> ReadFileMap()
    {
        try
        {
            var raw = AppDb.MetaGet(KFiles, "");
            if (string.IsNullOrWhiteSpace(raw)) return new Dictionary<string, string>();
            return JsonSerializer.Deserialize<Dictionary<string, string>>(raw, Json)
                   ?? new Dictionary<string, string>();
        }
        catch
        {
            return new Dictionary<string, string>();
        }
    }

    /// <summary>把后台的广告图下到本机（已存在的跳过）。</summary>
    private static void DownloadAds(List<string> remote, Dictionary<string, string> files)
    {
        foreach (var u in remote)
        {
            if (string.IsNullOrWhiteSpace(u)) continue;
            if (files.TryGetValue(u, out var known) && File.Exists(Path.Combine(AdDir, known))) continue;

            try
            {
                var ext = ExtOf(u);
                var name = Hash(u) + ext;
                var bytes = Http.GetByteArrayAsync(u).GetAwaiter().GetResult();
                if (bytes == null || bytes.Length == 0) continue;

                var tmp = Path.Combine(AdDir, name + ".tmp");
                File.WriteAllBytes(tmp, bytes);
                var dst = Path.Combine(AdDir, name);
                if (File.Exists(dst)) File.Delete(dst);
                File.Move(tmp, dst);
                files[u] = name;
            }
            catch
            {
                // 单张下不下来不影响其余；下次 Refresh 再试
            }
        }
    }

    /// <summary>清掉不再被引用的缓存图（后台删了/换了图，本机别越攒越多）。</summary>
    private static void CleanupOrphans(Dictionary<string, string> files)
    {
        try
        {
            var keep = new HashSet<string>(files.Values, StringComparer.OrdinalIgnoreCase);
            foreach (var p in Directory.GetFiles(AdDir))
            {
                var n = Path.GetFileName(p);
                if (keep.Contains(n)) continue;
                try { File.Delete(p); } catch { }
            }
        }
        catch
        {
            // 清不掉无所谓，不影响显示
        }
    }

    private static string Hash(string s)
    {
        using var sha = SHA1.Create();
        var h = sha.ComputeHash(Encoding.UTF8.GetBytes(s));
        var sb = new StringBuilder();
        for (int i = 0; i < 8; i++) sb.Append(h[i].ToString("x2"));
        return "ad_" + sb;
    }

    private static string ExtOf(string url)
    {
        try
        {
            var q = url.IndexOf('?');
            var path = q >= 0 ? url.Substring(0, q) : url;
            var ext = Path.GetExtension(path).ToLowerInvariant();
            if (ext == ".png" || ext == ".jpg" || ext == ".jpeg" || ext == ".gif" || ext == ".webp" || ext == ".bmp")
                return ext;
        }
        catch { }
        return ".png";
    }

    private static string Short(string s)
    {
        var t = (s ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
        return t.Length <= 60 ? t : t.Substring(0, 60) + "…";
    }
}

/* ---------------- 报文（与 api/screen.php 一一对应） ---------------- */

/// <summary>本机缓存的内容（不落远程 URL 之外的东西）。</summary>
internal sealed class ScreenCacheDto
{
    [JsonPropertyName("ver")] public string? Ver { get; set; }
    [JsonPropertyName("ads")] public List<string>? Ads { get; set; }
    [JsonPropertyName("slogans")] public List<string>? Slogans { get; set; }
    [JsonPropertyName("reco")] public List<ScreenRecoItem>? Reco { get; set; }
}

internal sealed class ScreenRespDto
{
    [JsonPropertyName("ok")] public bool Ok { get; set; }
    [JsonPropertyName("msg")] public string? Msg { get; set; }
    [JsonPropertyName("data")] public ScreenDataDto? Data { get; set; }
}

internal sealed class ScreenDataDto
{
    [JsonPropertyName("ads")] public List<string>? Ads { get; set; }
    [JsonPropertyName("slogans")] public List<string>? Slogans { get; set; }
    [JsonPropertyName("reco")] public List<ScreenRecoItem>? Reco { get; set; }
    [JsonPropertyName("ver")] public string? Ver { get; set; }
}
