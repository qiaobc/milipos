using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Media;

namespace MiLiCashier;

/// <summary>
/// 主题色叠加层：在「深色 / 白色」两套明暗之上，再叠一层**只含彩色键**的字典。
///
/// 为什么不做成 8 × 2 = 16 本整本色板：
///   Themes/Dark.xaml / Light.xaml 有 92 个色键，再复制 8 份意味着以后每加一个色键
///   要同步改 9 个地方，漏一处就是"某个弹窗永远是蓝色"。所以明暗仍由那两本管，
///   这里只覆盖**跟着主题色走的那些键**（59 个），剩下的 33 个是语义色（成功绿、
///   警告黄、危险红、微信/支付宝标志色），跟主题色无关，叠加层一律不碰。
///
/// 生效原理：App.xaml 的 MergedDictionaries 顺序是
///   [0] 明暗色板 Dark/Light  →  [1] 本叠加层  →  [2] Controls.xaml
///   WPF 里**后添加的字典覆盖先添加的同名键**，所以本层压住色板、控件样式再引用这些键，
///   全局自动跟着变（前提是界面用 {DynamicResource}，这是 v101 起的铁律）。
///
/// ★ v1.8.0（需求方 2026-12-28）：主题色从"米粒橙 / 科技蓝 / 田园绿 / 丹霞红 / 松石青"
///   五套换成**跟后台网页完全一样的 8 套马卡龙色**（薄荷青、樱花粉、薰衣草、海盐蓝、
///   抹茶绿、蜜桃橙、奶油黄、葡萄紫），key、中文名、色值都取自后台的 THEME_ACCENTS
///   与 style.css 的 html[data-accent]，两边改色必须同时改。
///   默认改为薄荷青（后台网页的默认主题），不再有"不加载叠加层"的特例 ——
///   因为基准色板 Themes/*.xaml 本身是科技蓝体系，不叠一层就不是薄荷青。
///
/// 配色不是手写拍脑袋的：用脚本保持每个色键的**明度不变、只换色相与饱和度**
/// （见 升级包\_tools\gen_client_accent.py），这样 8 套主题色之间的对比度完全一致 ——
/// 不会出现"绿色的主题里商品名看不见"这种事，因为文字底色的明度差没变。
/// </summary>
public static class AccentManager
{
    /// <summary>薄荷青：默认主题色，与后台网页的默认主题一致。</summary>
    public const string Mint = "mint";

    /// <summary>樱花粉。</summary>
    public const string Sakura = "sakura";

    /// <summary>薰衣草。</summary>
    public const string Lavender = "lavender";

    /// <summary>海盐蓝。</summary>
    public const string Sky = "sky";

    /// <summary>抹茶绿。</summary>
    public const string Matcha = "matcha";

    /// <summary>蜜桃橙（旧版「米粒橙」迁移到这里）。</summary>
    public const string Peach = "peach";

    /// <summary>奶油黄。</summary>
    public const string Butter = "butter";

    /// <summary>葡萄紫。</summary>
    public const string Grape = "grape";

    /// <summary>全部可选主题色（顺序 = 设置页显示顺序，与后台网页那排卡片同序）。</summary>
    public static readonly string[] All = { Mint, Sakura, Lavender, Sky, Matcha, Peach, Butter, Grape };

    private static string _current = Mint;

    /// <summary>当前主题色 key。</summary>
    public static string Current => _current;

    /// <summary>主题色的中文名（设置页卡片用），与后台 THEME_ACCENTS 的 name 一字不差。</summary>
    public static string DisplayName(string? accent) => Normalize(accent) switch
    {
        Sakura => "樱花粉",
        Lavender => "薰衣草",
        Sky => "海盐蓝",
        Matcha => "抹茶绿",
        Peach => "蜜桃橙",
        Butter => "奶油黄",
        Grape => "葡萄紫",
        _ => "薄荷青",
    };

    /// <summary>
    /// 老存档的 key 映射到新的一套色（v1.8.0 换色时用）：
    /// 老用户 ui_settings.json 里存着 orange / blue / green / red / teal，
    /// 直接丢弃会把人家的界面莫名变成薄荷青，按色系就近迁过去最不违和。
    /// </summary>
    private static readonly Dictionary<string, string> Legacy = new()
    {
        ["orange"] = Peach,      // 米粒橙 → 蜜桃橙
        ["blue"] = Sky,          // 科技蓝 → 海盐蓝
        ["green"] = Matcha,      // 田园绿 → 抹茶绿
        ["red"] = Sakura,        // 丹霞红 → 樱花粉
        ["teal"] = Mint,         // 松石青 → 薄荷青
    };

    /// <summary>
    /// 把任意输入规整成合法主题色名（认不出来一律回薄荷青）。
    /// 手改 ui_settings.json 写坏了也不会开出个没颜色的界面。
    /// </summary>
    public static string Normalize(string? accent)
    {
        var a = (accent ?? "").Trim().ToLowerInvariant();
        foreach (var k in All)
            if (a == k) return k;
        return Legacy.TryGetValue(a, out var mapped) ? mapped : Mint;
    }

    /// <summary>
    /// 应用主题色。**必须在 ThemeManager.Apply() 之后调**（叠加层要盖在色板之上）。
    /// 可反复调用，任何异常都吞掉 —— 换配色绝不能影响收银。
    /// </summary>
    public static void Apply(string? accent)
    {
        var a = Normalize(accent);

        try
        {
            var app = Application.Current;
            if (app == null)
            {
                _current = a;
                return;
            }

            var md = app.Resources.MergedDictionaries;
            var dict = Build(a, ThemeManager.IsDark);

            if (md.Count <= 2)
            {
                // 正常路径下 App.xaml 已预留了 [1] 这个坑位（Themes/Accents/Empty.xaml）。
                // 万一顺序对不上，插到 Controls.xaml 前面 —— 绝不能插到 [0]，那会盖掉明暗色板。
                md.Insert(Math.Min(1, md.Count), dict);
            }
            else
            {
                md[1] = dict;   // ★ 约定：第 1 本是主题色叠加层
            }

            _current = a;
        }
        catch
        {
            // 换配色失败就维持现状，收银照常
        }
    }

    /// <summary>按「主题色 + 当前明暗」造出那本覆盖字典（纯函数，自检也用它取值核对）。</summary>
    public static ResourceDictionary Build(string accent, bool dark)
    {
        var dict = new ResourceDictionary();
        if (!Palettes.TryGetValue(Normalize(accent), out var pair)) return dict;

        var map = dark ? pair.Dark : pair.Light;
        foreach (var kv in map)
        {
            try
            {
                var c = (Color)ColorConverter.ConvertFromString(kv.Value)!;
                dict[kv.Key] = new SolidColorBrush(c);
            }
            catch
            {
                // 一个色值解析不了就跳过这一个键，不能让整本字典废掉
            }
        }
        return dict;
    }

    /// <summary>取某个主题色在指定明暗下的某键色值（自检报告 / 预览小色块用）。</summary>
    public static string? HexOf(string accent, bool dark, string key)
    {
        if (!Palettes.TryGetValue(Normalize(accent), out var pair)) return null;
        var map = dark ? pair.Dark : pair.Light;
        return map.TryGetValue(key, out var v) ? v : null;
    }

    /// <summary>预览卡上那个大方块用哪个键：先找品牌色，没有就退到窗口底色。</summary>
    public static string PreviewHex(string accent, bool dark)
        => HexOf(accent, dark, "Brand") ?? HexOf(accent, dark, "BgApp") ?? "#0e9f8a";

    private sealed class Pair
    {
        public Dictionary<string, string> Dark { get; } = new();
        public Dictionary<string, string> Light { get; } = new();
    }

    private static readonly Dictionary<string, Pair> Palettes = new();

    /// <summary>
    /// 往配色表里塞一组值。脚本成对输出（先暗后亮），所以这里用一个 dark 标志位区分，
    /// 而不是靠"第一次调用是暗色、第二次是亮色"那种隐式约定 —— 那玩意一加配色就错位。
    /// </summary>
    private static void Add(string key, bool dark, Dictionary<string, string> map)
    {
        if (!Palettes.TryGetValue(key, out var p)) { p = new Pair(); Palettes[key] = p; }
        var dst = dark ? p.Dark : p.Light;
        foreach (var kv in map) dst[kv.Key] = kv.Value;
    }

    // ========================================================================
    //  配色表
    //  由 升级包\_tools\gen_client_accent.py 生成：以 Themes/*.xaml 的科技蓝为基准，
    //  保持每个色键的明度、只换色相（品牌三键直接取后台 --primary / --primary-dark）。
    //
    //  ⚠️ 必须包在静态构造里：C# 类体中只能放成员声明，直接写 Add(...) 语句会被
    //     当成字段声明解析（报"应输入标识符"，位置还指不到真正的原因，很难查）。
    //  ⚠️ 重新生成时整段替换，不要手改单个色值 —— 手改会和脚本产物对不上，下次重生成就丢。
    // ========================================================================
    static AccentManager()
    {

    // ---- 薄荷青 mint（深色）----
    Add("mint", true, new Dictionary<string, string>
    {
        ["BgApp"] = "#09201C",
        ["BgBar"] = "#0D2E29",
        ["BgPanel"] = "#153B34",
        ["BgCell"] = "#1C4941",
        ["BgHover"] = "#275B51",
        ["BgInset"] = "#10332D",
        ["BgSel"] = "#186351",
        ["LineC"] = "#26594F",
        ["LineSoft"] = "#1D4B42",
        ["ShadowC"] = "#000000",
        ["TxtMain"] = "#F0F4FC",
        ["TxtDim"] = "#91CCC1",
        ["TxtOff"] = "#66A396",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#0E9F8A",
        ["BrandHov"] = "#1FB8A2",
        ["BrandDeep"] = "#0B8474",
        ["Blue"] = "#0ED1BC",
        ["BlueHov"] = "#14EBCC",
        ["PayGo"] = "#14EBCC",
        ["PayGoHov"] = "#2CEED0",
        ["PayGoDown"] = "#0ED1BC",
        ["Teal"] = "#0ED1BC",
        ["PayOther"] = "#91B8AE",
        ["WifiBadgeBg"] = "#133C34",
        ["TealHov"] = "#14EBCC",
        ["FieldBg"] = "#133B34",
        ["FieldLine"] = "#285C52",
        ["FieldFg"] = "#E9FAF6",
        ["FieldHint"] = "#599689",
        ["BtnGhostBg"] = "#1E4B43",
        ["BtnGhostFg"] = "#C4E8E1",
        ["BtnGhostHov"] = "#2A6055",
        ["SelBg"] = "#186351",
        ["SelFg"] = "#FFFFFF",
        ["Overlay"] = "#CC000000",
        ["BgPressed"] = "#35786A",
        ["WashLight"] = "#33FFFFFF",
        ["IconBlue"] = "#4EF0CD",
        ["IconSky"] = "#86F5DF",
        ["IconPurple"] = "#87F0E7",
        ["Purple"] = "#87F0E7",
        ["DevCell"] = "#224A44",
        ["DevTxt"] = "#5D8F83",
        ["BrandWash"] = "#0D312A",
        ["GoodsCell"] = "#1C4A42",
        ["GoodsCellHov"] = "#27695C",
        ["GoodsLine"] = "#2D6257",
        ["GoodsName"] = "#F5F9FF",
        ["CartSelBg"] = "#27806C",
        ["CartSelFg"] = "#FFFFFF",
        ["PayCellBg"] = "#1E4B43",
        ["PayCellLine"] = "#346B62",
        ["PayCellOn"] = "#2CEED0",
        ["PayCellOnBg"] = "#18574A",
        ["PayCellOffBg"] = "#183630",
        ["PayCellOffFg"] = "#59827A",
        ["KeyCapBg"] = "#36685F",
        ["KeyCapFg"] = "#C8F0E6"
    });

    // ---- 薄荷青 mint（浅色）----
    Add("mint", false, new Dictionary<string, string>
    {
        ["BgApp"] = "#F4F5F7",
        ["BgBar"] = "#FFFFFF",
        ["BgPanel"] = "#FFFFFF",
        ["BgCell"] = "#EEF1F5",
        ["BgHover"] = "#E3E8F0",
        ["BgInset"] = "#FFFFFF",
        ["BgSel"] = "#E6FBF6",
        ["LineC"] = "#DCE0E6",
        ["LineSoft"] = "#EAEDF1",
        ["ShadowC"] = "#22000000",
        ["TxtMain"] = "#1D3731",
        ["TxtDim"] = "#58706B",
        ["TxtOff"] = "#99A8A4",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#0E9F8A",
        ["BrandHov"] = "#1FB8A2",
        ["BrandDeep"] = "#0B8474",
        ["Blue"] = "#0ED1BC",
        ["BlueHov"] = "#14EBCC",
        ["PayGo"] = "#14EBCC",
        ["PayGoHov"] = "#0ED1BC",
        ["PayGoDown"] = "#0CB8A7",
        ["Teal"] = "#0ED1BC",
        ["TealHov"] = "#14EBCC",
        ["PayOther"] = "#618B81",
        ["WifiBadgeBg"] = "#EEF1F5",
        ["FieldBg"] = "#FFFFFF",
        ["FieldLine"] = "#CADCD8",
        ["FieldFg"] = "#1D3731",
        ["FieldHint"] = "#99A8A4",
        ["BtnGhostBg"] = "#E8E9EC",
        ["BtnGhostFg"] = "#444444",
        ["BtnGhostHov"] = "#DCE0E6",
        ["SelBg"] = "#E6FBF6",
        ["SelFg"] = "#05996C",
        ["Overlay"] = "#66000000",
        ["BgPressed"] = "#D4E6E2",
        ["WashLight"] = "#22000000",
        ["IconBlue"] = "#14EBCC",
        ["IconSky"] = "#4EEFD4",
        ["IconPurple"] = "#62D1CE",
        ["Purple"] = "#62D1CE",
        ["DevCell"] = "#F1F3F6",
        ["DevTxt"] = "#9FB0AC",
        ["BrandWash"] = "#DDF2EF",
        ["GoodsCell"] = "#F2F5FA",
        ["GoodsCellHov"] = "#E2F7F3",
        ["GoodsLine"] = "#D1E5E1",
        ["GoodsName"] = "#0E2824",
        ["CartSelBg"] = "#D9FBF3",
        ["CartSelFg"] = "#017A59",
        ["PayCellBg"] = "#F7F9FC",
        ["PayCellLine"] = "#D1E5E1",
        ["PayCellOn"] = "#14EBCC",
        ["PayCellOnBg"] = "#E8FEF9",
        ["PayCellOffBg"] = "#F1F3F6",
        ["PayCellOffFg"] = "#A4B9B5",
        ["KeyCapBg"] = "#E3E8F0",
        ["KeyCapFg"] = "#58736D"
    });

    // ---- 樱花粉 sakura（深色）----
    Add("sakura", true, new Dictionary<string, string>
    {
        ["BgApp"] = "#201317",
        ["BgBar"] = "#2E1B21",
        ["BgPanel"] = "#3B252C",
        ["BgCell"] = "#492F38",
        ["BgHover"] = "#5B3C47",
        ["BgInset"] = "#331E26",
        ["BgSel"] = "#633749",
        ["LineC"] = "#593B46",
        ["LineSoft"] = "#4B303A",
        ["ShadowC"] = "#000000",
        ["TxtMain"] = "#F0F4FC",
        ["TxtDim"] = "#CCA9B6",
        ["TxtOff"] = "#A37F8D",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#D9648A",
        ["BrandHov"] = "#F283A7",
        ["BrandDeep"] = "#BF4C72",
        ["Blue"] = "#D15D7F",
        ["BlueHov"] = "#EB6C95",
        ["PayGo"] = "#EB6C95",
        ["PayGoHov"] = "#EE7BA2",
        ["PayGoDown"] = "#D15D7F",
        ["Teal"] = "#D15D7F",
        ["PayOther"] = "#B8A1AB",
        ["WifiBadgeBg"] = "#3C242D",
        ["TealHov"] = "#EB6C95",
        ["FieldBg"] = "#3B232C",
        ["FieldLine"] = "#5C3D48",
        ["FieldFg"] = "#FAF0F4",
        ["FieldHint"] = "#967280",
        ["BtnGhostBg"] = "#4B313A",
        ["BtnGhostFg"] = "#E8D3DB",
        ["BtnGhostHov"] = "#60404C",
        ["SelBg"] = "#633749",
        ["SelFg"] = "#FFFFFF",
        ["Overlay"] = "#CC000000",
        ["BgPressed"] = "#78505F",
        ["WashLight"] = "#33FFFFFF",
        ["IconBlue"] = "#F090B6",
        ["IconSky"] = "#F5B4CC",
        ["IconPurple"] = "#F0B2C2",
        ["Purple"] = "#F0B2C2",
        ["DevCell"] = "#4A323A",
        ["DevTxt"] = "#8F717E",
        ["BrandWash"] = "#3A242A",
        ["GoodsCell"] = "#4A2F38",
        ["GoodsCellHov"] = "#694250",
        ["GoodsLine"] = "#62434E",
        ["GoodsName"] = "#F5F9FF",
        ["CartSelBg"] = "#804B61",
        ["CartSelFg"] = "#FFFFFF",
        ["PayCellBg"] = "#4B313A",
        ["PayCellLine"] = "#6B4A56",
        ["PayCellOn"] = "#EE7BA2",
        ["PayCellOnBg"] = "#573240",
        ["PayCellOffBg"] = "#36242B",
        ["PayCellOffFg"] = "#826A73",
        ["KeyCapBg"] = "#684A55",
        ["KeyCapFg"] = "#F0D8E2"
    });

    // ---- 樱花粉 sakura（浅色）----
    Add("sakura", false, new Dictionary<string, string>
    {
        ["BgApp"] = "#F4F5F7",
        ["BgBar"] = "#FFFFFF",
        ["BgPanel"] = "#FFFFFF",
        ["BgCell"] = "#EEF1F5",
        ["BgHover"] = "#E3E8F0",
        ["BgInset"] = "#FFFFFF",
        ["BgSel"] = "#FBEFF4",
        ["LineC"] = "#DCE0E6",
        ["LineSoft"] = "#EAEDF1",
        ["ShadowC"] = "#22000000",
        ["TxtMain"] = "#37282E",
        ["TxtDim"] = "#706267",
        ["TxtOff"] = "#A89FA3",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#D9648A",
        ["BrandHov"] = "#F283A7",
        ["BrandDeep"] = "#BF4C72",
        ["Blue"] = "#D15D7F",
        ["BlueHov"] = "#EB6C95",
        ["PayGo"] = "#EB6C95",
        ["PayGoHov"] = "#D15D7F",
        ["PayGoDown"] = "#B8536F",
        ["Teal"] = "#D15D7F",
        ["TealHov"] = "#EB6C95",
        ["PayOther"] = "#8B727D",
        ["WifiBadgeBg"] = "#EEF1F5",
        ["FieldBg"] = "#FFFFFF",
        ["FieldLine"] = "#DCD1D6",
        ["FieldFg"] = "#37282E",
        ["FieldHint"] = "#A89FA3",
        ["BtnGhostBg"] = "#E8E9EC",
        ["BtnGhostFg"] = "#444444",
        ["BtnGhostHov"] = "#DCE0E6",
        ["SelBg"] = "#FBEFF4",
        ["SelFg"] = "#99426C",
        ["Overlay"] = "#66000000",
        ["BgPressed"] = "#E6DBE0",
        ["WashLight"] = "#22000000",
        ["IconBlue"] = "#EB6C95",
        ["IconSky"] = "#EF90B1",
        ["IconPurple"] = "#D1909D",
        ["Purple"] = "#D1909D",
        ["DevCell"] = "#F1F3F6",
        ["DevTxt"] = "#B0A6AA",
        ["BrandWash"] = "#FAE9EF",
        ["GoodsCell"] = "#F2F5FA",
        ["GoodsCellHov"] = "#F7EBEF",
        ["GoodsLine"] = "#E5D9DE",
        ["GoodsName"] = "#28191E",
        ["CartSelBg"] = "#FBE7F0",
        ["CartSelFg"] = "#7A3353",
        ["PayCellBg"] = "#F7F9FC",
        ["PayCellLine"] = "#E5D9DE",
        ["PayCellOn"] = "#EB6C95",
        ["PayCellOnBg"] = "#FEF1F6",
        ["PayCellOffBg"] = "#F1F3F6",
        ["PayCellOffFg"] = "#B9ADB1",
        ["KeyCapBg"] = "#E3E8F0",
        ["KeyCapFg"] = "#73636A"
    });

    // ---- 薰衣草 lavender（深色）----
    Add("lavender", true, new Dictionary<string, string>
    {
        ["BgApp"] = "#151420",
        ["BgBar"] = "#1F1D2E",
        ["BgPanel"] = "#29273B",
        ["BgCell"] = "#343149",
        ["BgHover"] = "#423F5B",
        ["BgInset"] = "#232133",
        ["BgSel"] = "#3D3B63",
        ["LineC"] = "#413E59",
        ["LineSoft"] = "#35334B",
        ["ShadowC"] = "#000000",
        ["TxtMain"] = "#F0F4FC",
        ["TxtDim"] = "#B0ADCC",
        ["TxtOff"] = "#8583A3",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#8172DC",
        ["BrandHov"] = "#A193F6",
        ["BrandDeep"] = "#6A5BC4",
        ["Blue"] = "#7C6AD1",
        ["BlueHov"] = "#8A79EB",
        ["PayGo"] = "#8A79EB",
        ["PayGoHov"] = "#9587EE",
        ["PayGoDown"] = "#7C6AD1",
        ["Teal"] = "#7C6AD1",
        ["PayOther"] = "#A4A3B8",
        ["WifiBadgeBg"] = "#28263C",
        ["TealHov"] = "#8A79EB",
        ["FieldBg"] = "#28263B",
        ["FieldLine"] = "#43405C",
        ["FieldFg"] = "#F2F1FA",
        ["FieldHint"] = "#787696",
        ["BtnGhostBg"] = "#36334B",
        ["BtnGhostFg"] = "#D7D5E8",
        ["BtnGhostHov"] = "#454360",
        ["SelBg"] = "#3D3B63",
        ["SelFg"] = "#FFFFFF",
        ["Overlay"] = "#CC000000",
        ["BgPressed"] = "#575478",
        ["WashLight"] = "#33FFFFFF",
        ["IconBlue"] = "#A19BF0",
        ["IconSky"] = "#C0BAF5",
        ["IconPurple"] = "#C3B8F0",
        ["Purple"] = "#C3B8F0",
        ["DevCell"] = "#38354A",
        ["DevTxt"] = "#76758F",
        ["BrandWash"] = "#26273C",
        ["GoodsCell"] = "#35324A",
        ["GoodsCellHov"] = "#494669",
        ["GoodsLine"] = "#484662",
        ["GoodsName"] = "#F5F9FF",
        ["CartSelBg"] = "#545180",
        ["CartSelFg"] = "#FFFFFF",
        ["PayCellBg"] = "#36334B",
        ["PayCellLine"] = "#514E6B",
        ["PayCellOn"] = "#9587EE",
        ["PayCellOnBg"] = "#383657",
        ["PayCellOffBg"] = "#282636",
        ["PayCellOffFg"] = "#6E6C82",
        ["KeyCapBg"] = "#504E68",
        ["KeyCapFg"] = "#DCDBF0"
    });

    // ---- 薰衣草 lavender（浅色）----
    Add("lavender", false, new Dictionary<string, string>
    {
        ["BgApp"] = "#F4F5F7",
        ["BgBar"] = "#FFFFFF",
        ["BgPanel"] = "#FFFFFF",
        ["BgCell"] = "#EEF1F5",
        ["BgHover"] = "#E3E8F0",
        ["BgInset"] = "#FFFFFF",
        ["BgSel"] = "#F0F0FB",
        ["LineC"] = "#DCE0E6",
        ["LineSoft"] = "#EAEDF1",
        ["ShadowC"] = "#22000000",
        ["TxtMain"] = "#2A2937",
        ["TxtDim"] = "#656370",
        ["TxtOff"] = "#A0A0A8",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#8172DC",
        ["BrandHov"] = "#A193F6",
        ["BrandDeep"] = "#6A5BC4",
        ["Blue"] = "#7C6AD1",
        ["BlueHov"] = "#8A79EB",
        ["PayGo"] = "#8A79EB",
        ["PayGoHov"] = "#7C6AD1",
        ["PayGoDown"] = "#6F5DB8",
        ["Teal"] = "#7C6AD1",
        ["TealHov"] = "#8A79EB",
        ["PayOther"] = "#76758B",
        ["WifiBadgeBg"] = "#EEF1F5",
        ["FieldBg"] = "#FFFFFF",
        ["FieldLine"] = "#D3D2DC",
        ["FieldFg"] = "#2A2937",
        ["FieldHint"] = "#A0A0A8",
        ["BtnGhostBg"] = "#E8E9EC",
        ["BtnGhostFg"] = "#444444",
        ["BtnGhostHov"] = "#DCE0E6",
        ["SelBg"] = "#F0F0FB",
        ["SelFg"] = "#4B4C99",
        ["Overlay"] = "#66000000",
        ["BgPressed"] = "#DDDCE6",
        ["WashLight"] = "#22000000",
        ["IconBlue"] = "#8A79EB",
        ["IconSky"] = "#A49AEF",
        ["IconPurple"] = "#A696D1",
        ["Purple"] = "#A696D1",
        ["DevCell"] = "#F1F3F6",
        ["DevTxt"] = "#A8A7B0",
        ["BrandWash"] = "#EDEBFA",
        ["GoodsCell"] = "#F2F5FA",
        ["GoodsCellHov"] = "#EDECF7",
        ["GoodsLine"] = "#DBDBE5",
        ["GoodsName"] = "#1C1A28",
        ["CartSelBg"] = "#EAE9FB",
        ["CartSelFg"] = "#3B3A7A",
        ["PayCellBg"] = "#F7F9FC",
        ["PayCellLine"] = "#DBDBE5",
        ["PayCellOn"] = "#8A79EB",
        ["PayCellOnBg"] = "#F3F3FE",
        ["PayCellOffBg"] = "#F1F3F6",
        ["PayCellOffFg"] = "#AFAEB9",
        ["KeyCapBg"] = "#E3E8F0",
        ["KeyCapFg"] = "#656573"
    });

    // ---- 海盐蓝 sky（深色）----
    Add("sky", true, new Dictionary<string, string>
    {
        ["BgApp"] = "#0E1820",
        ["BgBar"] = "#15222E",
        ["BgPanel"] = "#1D2E3B",
        ["BgCell"] = "#263949",
        ["BgHover"] = "#32495B",
        ["BgInset"] = "#182733",
        ["BgSel"] = "#294C63",
        ["LineC"] = "#314859",
        ["LineSoft"] = "#283C4B",
        ["ShadowC"] = "#000000",
        ["TxtMain"] = "#F0F4FC",
        ["TxtDim"] = "#9EB8CC",
        ["TxtOff"] = "#748FA3",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#3F8FD9",
        ["BrandHov"] = "#5AA9F2",
        ["BrandDeep"] = "#2F78BD",
        ["Blue"] = "#3983D1",
        ["BlueHov"] = "#449BEB",
        ["PayGo"] = "#449BEB",
        ["PayGoHov"] = "#57A7EE",
        ["PayGoDown"] = "#3983D1",
        ["Teal"] = "#3983D1",
        ["PayOther"] = "#9AADB8",
        ["WifiBadgeBg"] = "#1C2E3C",
        ["TealHov"] = "#449BEB",
        ["FieldBg"] = "#1C2D3B",
        ["FieldLine"] = "#334A5C",
        ["FieldFg"] = "#ECF4FA",
        ["FieldHint"] = "#678296",
        ["BtnGhostBg"] = "#283B4B",
        ["BtnGhostFg"] = "#CCDCE8",
        ["BtnGhostHov"] = "#364F60",
        ["SelBg"] = "#294C63",
        ["SelFg"] = "#FFFFFF",
        ["Overlay"] = "#CC000000",
        ["BgPressed"] = "#446278",
        ["WashLight"] = "#33FFFFFF",
        ["IconBlue"] = "#72BCF0",
        ["IconSky"] = "#9FD0F5",
        ["IconPurple"] = "#9EC4F0",
        ["Purple"] = "#9EC4F0",
        ["DevCell"] = "#2B3B4A",
        ["DevTxt"] = "#68808F",
        ["BrandWash"] = "#182D3C",
        ["GoodsCell"] = "#273A4A",
        ["GoodsCellHov"] = "#355369",
        ["GoodsLine"] = "#395062",
        ["GoodsName"] = "#F5F9FF",
        ["CartSelBg"] = "#3B6480",
        ["CartSelFg"] = "#FFFFFF",
        ["PayCellBg"] = "#283B4B",
        ["PayCellLine"] = "#40576B",
        ["PayCellOn"] = "#57A7EE",
        ["PayCellOnBg"] = "#264357",
        ["PayCellOffBg"] = "#1E2C36",
        ["PayCellOffFg"] = "#627482",
        ["KeyCapBg"] = "#415768",
        ["KeyCapFg"] = "#D1E4F0"
    });

    // ---- 海盐蓝 sky（浅色）----
    Add("sky", false, new Dictionary<string, string>
    {
        ["BgApp"] = "#F4F5F7",
        ["BgBar"] = "#FFFFFF",
        ["BgPanel"] = "#FFFFFF",
        ["BgCell"] = "#EEF1F5",
        ["BgHover"] = "#E3E8F0",
        ["BgInset"] = "#FFFFFF",
        ["BgSel"] = "#EBF5FB",
        ["LineC"] = "#DCE0E6",
        ["LineSoft"] = "#EAEDF1",
        ["ShadowC"] = "#22000000",
        ["TxtMain"] = "#232F37",
        ["TxtDim"] = "#5D6870",
        ["TxtOff"] = "#9CA4A8",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#3F8FD9",
        ["BrandHov"] = "#5AA9F2",
        ["BrandDeep"] = "#2F78BD",
        ["Blue"] = "#3983D1",
        ["BlueHov"] = "#449BEB",
        ["PayGo"] = "#449BEB",
        ["PayGoHov"] = "#3983D1",
        ["PayGoDown"] = "#3372B8",
        ["Teal"] = "#3983D1",
        ["TealHov"] = "#449BEB",
        ["PayOther"] = "#6A7E8B",
        ["WifiBadgeBg"] = "#EEF1F5",
        ["FieldBg"] = "#FFFFFF",
        ["FieldLine"] = "#CED7DC",
        ["FieldFg"] = "#232F37",
        ["FieldHint"] = "#9CA4A8",
        ["BtnGhostBg"] = "#E8E9EC",
        ["BtnGhostFg"] = "#444444",
        ["BtnGhostHov"] = "#DCE0E6",
        ["SelBg"] = "#EBF5FB",
        ["SelFg"] = "#267499",
        ["Overlay"] = "#66000000",
        ["BgPressed"] = "#D8E1E6",
        ["WashLight"] = "#22000000",
        ["IconBlue"] = "#449BEB",
        ["IconSky"] = "#72B6EF",
        ["IconPurple"] = "#7B9DD1",
        ["Purple"] = "#7B9DD1",
        ["DevCell"] = "#F1F3F6",
        ["DevTxt"] = "#A2AAB0",
        ["BrandWash"] = "#E4EFFA",
        ["GoodsCell"] = "#F2F5FA",
        ["GoodsCellHov"] = "#E7F0F7",
        ["GoodsLine"] = "#D6DFE5",
        ["GoodsName"] = "#141F28",
        ["CartSelBg"] = "#E1F1FB",
        ["CartSelFg"] = "#1C597A",
        ["PayCellBg"] = "#F7F9FC",
        ["PayCellLine"] = "#D6DFE5",
        ["PayCellOn"] = "#449BEB",
        ["PayCellOnBg"] = "#EDF7FE",
        ["PayCellOffBg"] = "#F1F3F6",
        ["PayCellOffFg"] = "#A9B2B9",
        ["KeyCapBg"] = "#E3E8F0",
        ["KeyCapFg"] = "#5E6B73"
    });

    // ---- 抹茶绿 matcha（深色）----
    Add("matcha", true, new Dictionary<string, string>
    {
        ["BgApp"] = "#132017",
        ["BgBar"] = "#1C2E21",
        ["BgPanel"] = "#263B2C",
        ["BgCell"] = "#304938",
        ["BgHover"] = "#3E5B46",
        ["BgInset"] = "#1F3325",
        ["BgSel"] = "#396343",
        ["LineC"] = "#3C5944",
        ["LineSoft"] = "#314B39",
        ["ShadowC"] = "#000000",
        ["TxtMain"] = "#F0F4FC",
        ["TxtDim"] = "#ABCCB5",
        ["TxtOff"] = "#81A38A",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#4D9E68",
        ["BrandHov"] = "#68B883",
        ["BrandDeep"] = "#3C8554",
        ["Blue"] = "#63D18C",
        ["BlueHov"] = "#72EB9A",
        ["PayGo"] = "#72EB9A",
        ["PayGoHov"] = "#81EEA4",
        ["PayGoDown"] = "#63D18C",
        ["Teal"] = "#63D18C",
        ["PayOther"] = "#A2B8A7",
        ["WifiBadgeBg"] = "#253C2B",
        ["TealHov"] = "#72EB9A",
        ["FieldBg"] = "#243B2B",
        ["FieldLine"] = "#3F5C47",
        ["FieldFg"] = "#F0FAF3",
        ["FieldHint"] = "#74967D",
        ["BtnGhostBg"] = "#324B3A",
        ["BtnGhostFg"] = "#D4E8DA",
        ["BtnGhostHov"] = "#41604A",
        ["SelBg"] = "#396343",
        ["SelFg"] = "#FFFFFF",
        ["Overlay"] = "#CC000000",
        ["BgPressed"] = "#52785D",
        ["WashLight"] = "#33FFFFFF",
        ["IconBlue"] = "#95F0AD",
        ["IconSky"] = "#B7F5C8",
        ["IconPurple"] = "#B5F0CC",
        ["Purple"] = "#B5F0CC",
        ["DevCell"] = "#334A3B",
        ["DevTxt"] = "#738F79",
        ["BrandWash"] = "#1B3123",
        ["GoodsCell"] = "#304A38",
        ["GoodsCellHov"] = "#44694E",
        ["GoodsLine"] = "#44624C",
        ["GoodsName"] = "#F5F9FF",
        ["CartSelBg"] = "#4E805B",
        ["CartSelFg"] = "#FFFFFF",
        ["PayCellBg"] = "#324B3A",
        ["PayCellLine"] = "#4C6B56",
        ["PayCellOn"] = "#81EEA4",
        ["PayCellOnBg"] = "#34573D",
        ["PayCellOffBg"] = "#25362A",
        ["PayCellOffFg"] = "#6B8271",
        ["KeyCapBg"] = "#4C6854",
        ["KeyCapFg"] = "#D9F0DF"
    });

    // ---- 抹茶绿 matcha（浅色）----
    Add("matcha", false, new Dictionary<string, string>
    {
        ["BgApp"] = "#F4F5F7",
        ["BgBar"] = "#FFFFFF",
        ["BgPanel"] = "#FFFFFF",
        ["BgCell"] = "#EEF1F5",
        ["BgHover"] = "#E3E8F0",
        ["BgInset"] = "#FFFFFF",
        ["BgSel"] = "#EFFBF2",
        ["LineC"] = "#DCE0E6",
        ["LineSoft"] = "#EAEDF1",
        ["ShadowC"] = "#22000000",
        ["TxtMain"] = "#28372C",
        ["TxtDim"] = "#637066",
        ["TxtOff"] = "#9FA8A1",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#4D9E68",
        ["BrandHov"] = "#68B883",
        ["BrandDeep"] = "#3C8554",
        ["Blue"] = "#63D18C",
        ["BlueHov"] = "#72EB9A",
        ["PayGo"] = "#72EB9A",
        ["PayGoHov"] = "#63D18C",
        ["PayGoDown"] = "#58B87C",
        ["Teal"] = "#63D18C",
        ["TealHov"] = "#72EB9A",
        ["PayOther"] = "#738B79",
        ["WifiBadgeBg"] = "#EEF1F5",
        ["FieldBg"] = "#FFFFFF",
        ["FieldLine"] = "#D2DCD4",
        ["FieldFg"] = "#28372C",
        ["FieldHint"] = "#9FA8A1",
        ["BtnGhostBg"] = "#E8E9EC",
        ["BtnGhostFg"] = "#444444",
        ["BtnGhostHov"] = "#DCE0E6",
        ["SelBg"] = "#EFFBF2",
        ["SelFg"] = "#469955",
        ["Overlay"] = "#66000000",
        ["BgPressed"] = "#DCE6DE",
        ["WashLight"] = "#22000000",
        ["IconBlue"] = "#72EB9A",
        ["IconSky"] = "#95EFB1",
        ["IconPurple"] = "#93D1AF",
        ["Purple"] = "#93D1AF",
        ["DevCell"] = "#F1F3F6",
        ["DevTxt"] = "#A6B0A9",
        ["BrandWash"] = "#E6F1EA",
        ["GoodsCell"] = "#F2F5FA",
        ["GoodsCellHov"] = "#EBF7EF",
        ["GoodsLine"] = "#DAE5DD",
        ["GoodsName"] = "#19281E",
        ["CartSelBg"] = "#E8FBEC",
        ["CartSelFg"] = "#367A44",
        ["PayCellBg"] = "#F7F9FC",
        ["PayCellLine"] = "#DAE5DD",
        ["PayCellOn"] = "#72EB9A",
        ["PayCellOnBg"] = "#F2FEF5",
        ["PayCellOffBg"] = "#F1F3F6",
        ["PayCellOffFg"] = "#ADB9B1",
        ["KeyCapBg"] = "#E3E8F0",
        ["KeyCapFg"] = "#647368"
    });

    // ---- 蜜桃橙 peach（深色）----
    Add("peach", true, new Dictionary<string, string>
    {
        ["BgApp"] = "#20130F",
        ["BgBar"] = "#2E1C16",
        ["BgPanel"] = "#3B261F",
        ["BgCell"] = "#493028",
        ["BgHover"] = "#5B3D34",
        ["BgInset"] = "#332019",
        ["BgSel"] = "#63362B",
        ["LineC"] = "#593C33",
        ["LineSoft"] = "#4B3129",
        ["ShadowC"] = "#000000",
        ["TxtMain"] = "#F0F4FC",
        ["TxtDim"] = "#CCABA0",
        ["TxtOff"] = "#A38076",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#D96F45",
        ["BrandHov"] = "#F28A61",
        ["BrandDeep"] = "#BF5A32",
        ["Blue"] = "#D16E3F",
        ["BlueHov"] = "#EB784A",
        ["PayGo"] = "#EB784A",
        ["PayGoHov"] = "#EE845D",
        ["PayGoDown"] = "#D16E3F",
        ["Teal"] = "#D16E3F",
        ["PayOther"] = "#B8A09B",
        ["WifiBadgeBg"] = "#3C241D",
        ["TealHov"] = "#EB784A",
        ["FieldBg"] = "#3B241D",
        ["FieldLine"] = "#5C3E35",
        ["FieldFg"] = "#FAF0ED",
        ["FieldHint"] = "#967369",
        ["BtnGhostBg"] = "#4B322A",
        ["BtnGhostFg"] = "#E8D3CD",
        ["BtnGhostHov"] = "#604037",
        ["SelBg"] = "#63362B",
        ["SelFg"] = "#FFFFFF",
        ["Overlay"] = "#CC000000",
        ["BgPressed"] = "#785146",
        ["WashLight"] = "#33FFFFFF",
        ["IconBlue"] = "#F09177",
        ["IconSky"] = "#F5B6A2",
        ["IconPurple"] = "#F0BCA1",
        ["Purple"] = "#F0BCA1",
        ["DevCell"] = "#4A342C",
        ["DevTxt"] = "#8F716A",
        ["BrandWash"] = "#3A261B",
        ["GoodsCell"] = "#4A3128",
        ["GoodsCellHov"] = "#694337",
        ["GoodsLine"] = "#62433A",
        ["GoodsName"] = "#F5F9FF",
        ["CartSelBg"] = "#804B3D",
        ["CartSelFg"] = "#FFFFFF",
        ["PayCellBg"] = "#4B322A",
        ["PayCellLine"] = "#6B4D42",
        ["PayCellOn"] = "#EE845D",
        ["PayCellOnBg"] = "#573228",
        ["PayCellOffBg"] = "#36251F",
        ["PayCellOffFg"] = "#826A63",
        ["KeyCapBg"] = "#684C43",
        ["KeyCapFg"] = "#F0D8D2"
    });

    // ---- 蜜桃橙 peach（浅色）----
    Add("peach", false, new Dictionary<string, string>
    {
        ["BgApp"] = "#F4F5F7",
        ["BgBar"] = "#FFFFFF",
        ["BgPanel"] = "#FFFFFF",
        ["BgCell"] = "#EEF1F5",
        ["BgHover"] = "#E3E8F0",
        ["BgInset"] = "#FFFFFF",
        ["BgSel"] = "#FBEEEC",
        ["LineC"] = "#DCE0E6",
        ["LineSoft"] = "#EAEDF1",
        ["ShadowC"] = "#22000000",
        ["TxtMain"] = "#372724",
        ["TxtDim"] = "#70625E",
        ["TxtOff"] = "#A89F9D",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#D96F45",
        ["BrandHov"] = "#F28A61",
        ["BrandDeep"] = "#BF5A32",
        ["Blue"] = "#D16E3F",
        ["BlueHov"] = "#EB784A",
        ["PayGo"] = "#EB784A",
        ["PayGoHov"] = "#D16E3F",
        ["PayGoDown"] = "#B86238",
        ["Teal"] = "#D16E3F",
        ["TealHov"] = "#EB784A",
        ["PayOther"] = "#8B716B",
        ["WifiBadgeBg"] = "#EEF1F5",
        ["FieldBg"] = "#FFFFFF",
        ["FieldLine"] = "#DCD1CE",
        ["FieldFg"] = "#372724",
        ["FieldHint"] = "#A89F9D",
        ["BtnGhostBg"] = "#E8E9EC",
        ["BtnGhostFg"] = "#444444",
        ["BtnGhostHov"] = "#DCE0E6",
        ["SelBg"] = "#FBEEEC",
        ["SelFg"] = "#99392B",
        ["Overlay"] = "#66000000",
        ["BgPressed"] = "#E6DBD8",
        ["WashLight"] = "#22000000",
        ["IconBlue"] = "#EB784A",
        ["IconSky"] = "#EF9677",
        ["IconPurple"] = "#D19F7E",
        ["Purple"] = "#D19F7E",
        ["DevCell"] = "#F1F3F6",
        ["DevTxt"] = "#B0A6A3",
        ["BrandWash"] = "#FAEBE5",
        ["GoodsCell"] = "#F2F5FA",
        ["GoodsCellHov"] = "#F7EBE8",
        ["GoodsLine"] = "#E5D9D6",
        ["GoodsName"] = "#281A15",
        ["CartSelBg"] = "#FBE6E2",
        ["CartSelFg"] = "#7A2E20",
        ["PayCellBg"] = "#F7F9FC",
        ["PayCellLine"] = "#E5D9D6",
        ["PayCellOn"] = "#EB784A",
        ["PayCellOnBg"] = "#FEF1EE",
        ["PayCellOffBg"] = "#F1F3F6",
        ["PayCellOffFg"] = "#B9ADAA",
        ["KeyCapBg"] = "#E3E8F0",
        ["KeyCapFg"] = "#73635F"
    });

    // ---- 奶油黄 butter（深色）----
    Add("butter", true, new Dictionary<string, string>
    {
        ["BgApp"] = "#201A0B",
        ["BgBar"] = "#2E2510",
        ["BgPanel"] = "#3B3018",
        ["BgCell"] = "#493C20",
        ["BgHover"] = "#5B4B2B",
        ["BgInset"] = "#332913",
        ["BgSel"] = "#63491E",
        ["LineC"] = "#59492A",
        ["LineSoft"] = "#4B3D21",
        ["ShadowC"] = "#000000",
        ["TxtMain"] = "#F0F4FC",
        ["TxtDim"] = "#CCBB96",
        ["TxtOff"] = "#A3906B",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#B0861C",
        ["BrandHov"] = "#CA9E30",
        ["BrandDeep"] = "#967016",
        ["Blue"] = "#D1A41D",
        ["BlueHov"] = "#EBB325",
        ["PayGo"] = "#EBB325",
        ["PayGoHov"] = "#EEB93B",
        ["PayGoDown"] = "#D1A41D",
        ["Teal"] = "#D1A41D",
        ["PayOther"] = "#B8AA94",
        ["WifiBadgeBg"] = "#3C2F16",
        ["TealHov"] = "#EBB325",
        ["FieldBg"] = "#3B2F16",
        ["FieldLine"] = "#5C4C2C",
        ["FieldFg"] = "#FAF4EA",
        ["FieldHint"] = "#96835E",
        ["BtnGhostBg"] = "#4B3E22",
        ["BtnGhostFg"] = "#E8DDC7",
        ["BtnGhostHov"] = "#604E2E",
        ["SelBg"] = "#63491E",
        ["SelFg"] = "#FFFFFF",
        ["Overlay"] = "#CC000000",
        ["BgPressed"] = "#78633A",
        ["WashLight"] = "#33FFFFFF",
        ["IconBlue"] = "#F0BB5B",
        ["IconSky"] = "#F5D38F",
        ["IconPurple"] = "#F0DA8F",
        ["Purple"] = "#F0DA8F",
        ["DevCell"] = "#4A3F25",
        ["DevTxt"] = "#8F7D61",
        ["BrandWash"] = "#312B12",
        ["GoodsCell"] = "#4A3D20",
        ["GoodsCellHov"] = "#69552C",
        ["GoodsLine"] = "#625131",
        ["GoodsName"] = "#F5F9FF",
        ["CartSelBg"] = "#80622E",
        ["CartSelFg"] = "#FFFFFF",
        ["PayCellBg"] = "#4B3E22",
        ["PayCellLine"] = "#6B5B38",
        ["PayCellOn"] = "#EEB93B",
        ["PayCellOnBg"] = "#57431D",
        ["PayCellOffBg"] = "#362D1A",
        ["PayCellOffFg"] = "#82755C",
        ["KeyCapBg"] = "#68593A",
        ["KeyCapFg"] = "#F0E2CB"
    });

    // ---- 奶油黄 butter（浅色）----
    Add("butter", false, new Dictionary<string, string>
    {
        ["BgApp"] = "#F4F5F7",
        ["BgBar"] = "#FFFFFF",
        ["BgPanel"] = "#FFFFFF",
        ["BgCell"] = "#EEF1F5",
        ["BgHover"] = "#E3E8F0",
        ["BgInset"] = "#FFFFFF",
        ["BgSel"] = "#FBF4E8",
        ["LineC"] = "#DCE0E6",
        ["LineSoft"] = "#EAEDF1",
        ["ShadowC"] = "#22000000",
        ["TxtMain"] = "#372E1F",
        ["TxtDim"] = "#70695A",
        ["TxtOff"] = "#A8A29A",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#B0861C",
        ["BrandHov"] = "#CA9E30",
        ["BrandDeep"] = "#967016",
        ["Blue"] = "#D1A41D",
        ["BlueHov"] = "#EBB325",
        ["PayGo"] = "#EBB325",
        ["PayGoHov"] = "#D1A41D",
        ["PayGoDown"] = "#B8931A",
        ["Teal"] = "#D1A41D",
        ["TealHov"] = "#EBB325",
        ["PayOther"] = "#8B7C64",
        ["WifiBadgeBg"] = "#EEF1F5",
        ["FieldBg"] = "#FFFFFF",
        ["FieldLine"] = "#DCD5CB",
        ["FieldFg"] = "#372E1F",
        ["FieldHint"] = "#A8A29A",
        ["BtnGhostBg"] = "#E8E9EC",
        ["BtnGhostFg"] = "#444444",
        ["BtnGhostHov"] = "#DCE0E6",
        ["SelBg"] = "#FBF4E8",
        ["SelFg"] = "#995D11",
        ["Overlay"] = "#66000000",
        ["BgPressed"] = "#E6DFD5",
        ["WashLight"] = "#22000000",
        ["IconBlue"] = "#EBB325",
        ["IconSky"] = "#EFC15B",
        ["IconPurple"] = "#D1C06B",
        ["Purple"] = "#D1C06B",
        ["DevCell"] = "#F1F3F6",
        ["DevTxt"] = "#B0AAA0",
        ["BrandWash"] = "#F4EEDF",
        ["GoodsCell"] = "#F2F5FA",
        ["GoodsCellHov"] = "#F7F1E4",
        ["GoodsLine"] = "#E5DFD3",
        ["GoodsName"] = "#282110",
        ["CartSelBg"] = "#FBEFDC",
        ["CartSelFg"] = "#7A4C0B",
        ["PayCellBg"] = "#F7F9FC",
        ["PayCellLine"] = "#E5DFD3",
        ["PayCellOn"] = "#EBB325",
        ["PayCellOnBg"] = "#FEF7EA",
        ["PayCellOffBg"] = "#F1F3F6",
        ["PayCellOffFg"] = "#B9B3A6",
        ["KeyCapBg"] = "#E3E8F0",
        ["KeyCapFg"] = "#736A5A"
    });

    // ---- 葡萄紫 grape（深色）----
    Add("grape", true, new Dictionary<string, string>
    {
        ["BgApp"] = "#1C1420",
        ["BgBar"] = "#281D2E",
        ["BgPanel"] = "#34273B",
        ["BgCell"] = "#403149",
        ["BgHover"] = "#513F5B",
        ["BgInset"] = "#2C2133",
        ["BgSel"] = "#523B63",
        ["LineC"] = "#4F3E59",
        ["LineSoft"] = "#42334B",
        ["ShadowC"] = "#000000",
        ["TxtMain"] = "#F0F4FC",
        ["TxtDim"] = "#C0ADCC",
        ["TxtOff"] = "#9683A3",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#9A5FB8",
        ["BrandHov"] = "#B57DD2",
        ["BrandDeep"] = "#82499E",
        ["Blue"] = "#B269D1",
        ["BlueHov"] = "#C579EB",
        ["PayGo"] = "#C579EB",
        ["PayGoHov"] = "#CA87EE",
        ["PayGoDown"] = "#B269D1",
        ["Teal"] = "#B269D1",
        ["PayOther"] = "#AFA3B8",
        ["WifiBadgeBg"] = "#33263C",
        ["TealHov"] = "#C579EB",
        ["FieldBg"] = "#33263B",
        ["FieldLine"] = "#52405C",
        ["FieldFg"] = "#F6F1FA",
        ["FieldHint"] = "#897696",
        ["BtnGhostBg"] = "#42334B",
        ["BtnGhostFg"] = "#E1D5E8",
        ["BtnGhostHov"] = "#544360",
        ["SelBg"] = "#523B63",
        ["SelFg"] = "#FFFFFF",
        ["Overlay"] = "#CC000000",
        ["BgPressed"] = "#6A5478",
        ["WashLight"] = "#33FFFFFF",
        ["IconBlue"] = "#CD9AF0",
        ["IconSky"] = "#DEBAF5",
        ["IconPurple"] = "#E0B8F0",
        ["Purple"] = "#E0B8F0",
        ["DevCell"] = "#43354A",
        ["DevTxt"] = "#83758F",
        ["BrandWash"] = "#2C2334",
        ["GoodsCell"] = "#41324A",
        ["GoodsCellHov"] = "#5B4669",
        ["GoodsLine"] = "#574662",
        ["GoodsName"] = "#F5F9FF",
        ["CartSelBg"] = "#6C5180",
        ["CartSelFg"] = "#FFFFFF",
        ["PayCellBg"] = "#42334B",
        ["PayCellLine"] = "#614E6B",
        ["PayCellOn"] = "#CA87EE",
        ["PayCellOnBg"] = "#4A3657",
        ["PayCellOffBg"] = "#302636",
        ["PayCellOffFg"] = "#796C82",
        ["KeyCapBg"] = "#5E4E68",
        ["KeyCapFg"] = "#E7DBF0"
    });

    // ---- 葡萄紫 grape（浅色）----
    Add("grape", false, new Dictionary<string, string>
    {
        ["BgApp"] = "#F4F5F7",
        ["BgBar"] = "#FFFFFF",
        ["BgPanel"] = "#FFFFFF",
        ["BgCell"] = "#EEF1F5",
        ["BgHover"] = "#E3E8F0",
        ["BgInset"] = "#FFFFFF",
        ["BgSel"] = "#F6F0FB",
        ["LineC"] = "#DCE0E6",
        ["LineSoft"] = "#EAEDF1",
        ["ShadowC"] = "#22000000",
        ["TxtMain"] = "#312937",
        ["TxtDim"] = "#6B6370",
        ["TxtOff"] = "#A4A0A8",
        ["TxtOnBrand"] = "#FFFFFF",
        ["Brand"] = "#9A5FB8",
        ["BrandHov"] = "#B57DD2",
        ["BrandDeep"] = "#82499E",
        ["Blue"] = "#B269D1",
        ["BlueHov"] = "#C579EB",
        ["PayGo"] = "#C579EB",
        ["PayGoHov"] = "#B269D1",
        ["PayGoDown"] = "#9E5DB8",
        ["Teal"] = "#B269D1",
        ["TealHov"] = "#C579EB",
        ["PayOther"] = "#81758B",
        ["WifiBadgeBg"] = "#EEF1F5",
        ["FieldBg"] = "#FFFFFF",
        ["FieldLine"] = "#D8D2DC",
        ["FieldFg"] = "#312937",
        ["FieldHint"] = "#A4A0A8",
        ["BtnGhostBg"] = "#E8E9EC",
        ["BtnGhostFg"] = "#444444",
        ["BtnGhostHov"] = "#DCE0E6",
        ["SelBg"] = "#F6F0FB",
        ["SelFg"] = "#724B99",
        ["Overlay"] = "#66000000",
        ["BgPressed"] = "#E2DCE6",
        ["WashLight"] = "#22000000",
        ["IconBlue"] = "#C579EB",
        ["IconSky"] = "#D09AEF",
        ["IconPurple"] = "#C496D1",
        ["Purple"] = "#C496D1",
        ["DevCell"] = "#F1F3F6",
        ["DevTxt"] = "#ACA7B0",
        ["BrandWash"] = "#F1E9F5",
        ["GoodsCell"] = "#F2F5FA",
        ["GoodsCellHov"] = "#F3ECF7",
        ["GoodsLine"] = "#E1DBE5",
        ["GoodsName"] = "#231A28",
        ["CartSelBg"] = "#F3E9FB",
        ["CartSelFg"] = "#5C3A7A",
        ["PayCellBg"] = "#F7F9FC",
        ["PayCellLine"] = "#E1DBE5",
        ["PayCellOn"] = "#C579EB",
        ["PayCellOnBg"] = "#F9F2FE",
        ["PayCellOffBg"] = "#F1F3F6",
        ["PayCellOffFg"] = "#B5AEB9",
        ["KeyCapBg"] = "#E3E8F0",
        ["KeyCapFg"] = "#6D6573"
    });

    }   // ← 静态构造到此结束

    /// <summary>自检用：把某套配色所有键名列出来（核对 Dark/Light 是不是漏了键）。</summary>
    public static IEnumerable<string> KeysOf(string accent)
    {
        if (!Palettes.TryGetValue(Normalize(accent), out var p)) yield break;
        foreach (var k in p.Dark.Keys) yield return k;
    }
}
