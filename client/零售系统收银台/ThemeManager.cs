using System;
using System.Windows;

namespace MiLiCashier;

/// <summary>
/// 主题管理（v101）：在「暗色」与「亮色」两套色板之间切换（v112 起再叠一层主题色）。
///
/// 做法：App.xaml 的 MergedDictionaries 里，
///   [0] 明暗色板（Themes/Dark.xaml，运行时整本替换成 Light.xaml）
///   [1] 主题色叠加层（Themes/Accents/Empty.xaml，运行时由 AccentManager 整本替换）
///   [2] 公共控件样式（Themes/Controls.xaml，常驻不动）
/// 切换 = 把第 0 本整本换掉 —— 因为界面上所有颜色都是用 {DynamicResource 键名} 引的，
/// 换完 WPF 会自动重解析，界面当场变色，不用重启。
/// WPF 里后添加的字典覆盖先添加的同名键，所以叠加层压得住色板。
///
/// ★ 别在窗口里写死颜色：写死的部分换主题时不会变色（这是 v101 之前"太乱"的根源）。
/// </summary>
public static class ThemeManager
{
    /// <summary>暗色（默认）：与主收银界面同源的深蓝，就是"主流深蓝配色"那一套。</summary>
    public const string Dark = "dark";

    /// <summary>亮色（白色）：浅灰底 + 白卡片，打印小票 / 亮环境收银台更清楚。</summary>
    public const string Light = "light";

    private static string _current = Dark;

    /// <summary>当前主题（dark / light）。</summary>
    public static string Current => _current;

    /// <summary>当前是不是暗色。</summary>
    public static bool IsDark => _current == Dark;

    /// <summary>
    /// 当前主题色（orange / blue / green / red / teal）。
    /// 这里存一份是因为换明暗时也要按新明暗重建叠加层（同一套色在深底和浅底上取值不同）。
    /// </summary>
    private static string _accent = AccentManager.Mint;

    /// <summary>当前主题色 key。</summary>
    public static string Accent => _accent;

    /// <summary>把任意输入规整成合法主题名（认不出来一律回暗色）。</summary>
    public static string Normalize(string? theme)
    {
        var t = (theme ?? "").Trim().ToLowerInvariant();
        return t == Light ? Light : Dark;
    }

    /// <summary>主题的中文名（设置页 / 提示语用）。</summary>
    public static string DisplayName(string? theme) => Normalize(theme) == Light ? "白色" : "暗色";

    /// <summary>
    /// 应用主题（可反复调用）。设置页点一下卡片就会走这里 → 立即生效。
    /// 任何异常都吞掉：换个皮肤绝不能影响收银。
    ///
    /// v112：多带一个 <paramref name="accent"/>（主题色）。换明暗时**必须重铺叠加层** ——
    /// 同一套主题色在深底和浅底上要取不同的值（深底要提亮、浅底要加深），不重铺就还是老明暗那套值。
    /// </summary>
    public static void Apply(string? theme, string? accent = null)
    {
        var t = Normalize(theme);
        _accent = AccentManager.Normalize(accent ?? _accent);

        try
        {
            var app = Application.Current;
            if (app == null)
            {
                _current = t;
                return;
            }

            var dict = new ResourceDictionary
            {
                Source = new Uri("Themes/" + (t == Light ? "Light" : "Dark") + ".xaml", UriKind.Relative),
            };

            var md = app.Resources.MergedDictionaries;
            if (md.Count == 0) md.Add(dict);
            else md[0] = dict;   // ★ 约定：第 0 本永远是明暗色板

            _current = t;

            // ★ 顺序关键：色板换完之后再铺叠加层，否则叠加层会被后加的色板盖掉。
            AccentManager.Apply(_accent);
        }
        catch
        {
            // 换肤失败就维持现状，收银照常
        }
    }
}
