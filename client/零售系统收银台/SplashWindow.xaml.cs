using System;
using System.Text;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 启动画面（v1.0.15，需求方定）：双击收银台 → 闪一屏「正在加载后台…」动画 → 到点自动进登录页。
///
/// 样子照搬网页后台刷新时那屏（public/index.html 的 #boot）：
///   深底 #0F1C22 + 52×52 圆角薄荷方块（米）+「零售收银系统」+「正在加载后台…」
///   + 148×3 的槽里一条 62 宽的薄荷条来回滑（对应 CSS 的 bootSlide 关键帧）。
///
/// 刻意不做的两件事：
///   · 不再显示后台配的启动大图（SplashImage）—— 那屏太占地方，收银员开机只想快点进登录；
///   · 不用 AllowsTransparency 圆角窗口 —— 远程桌面 / 老显卡上偶发黑窗，稳 > 好看。
///
/// 时长：v1.8.0 起不再固定干等 —— 加载完就关（见构造函数），后台配的秒数变成上限；
/// 点任意处 / 按任意键立刻进登录页。
/// </summary>
public partial class SplashWindow : Window
{
    private readonly DispatcherTimer _tick;
    private readonly int _maxMs;
    private readonly int _minMs = 700;
    private int _elapsedMs;

    /// <summary>App 那边的准备工作是否已经做完（做完会把这里置 true，下一拍就关）。</summary>
    private bool _ready;

    /// <summary>
    /// v1.8.0（需求方 2026-12-28「双击就启动，加载都在启动动画里边」）：
    /// 闪屏从"干等固定 3 秒"改成**加载完就关**：
    ///   · 最短 <see cref="_minMs"/> 只保证品牌露个脸，不闪一下就跳；
    ///   · App 把升级检查、配置预读干完就调 <see cref="FinishNow"/>；
    ///   · 最长仍取后台配的秒数（1~10），加载卡住也不会把收银员按在启动画面上。
    /// </summary>
    public SplashWindow(BrandConfig? brand)
    {
        InitializeComponent();

        _maxMs = Math.Clamp(brand?.SplashSec ?? 3, 1, 10) * 1000;

        ApplyCopyright(brand);
        StartBarAnimation();

        _tick = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(100) };
        _tick.Tick += OnTick;

        Loaded += (_, _) => _tick.Start();
        Closed += (_, _) => { _tick.Stop(); _tick.Tick -= OnTick; };
    }

    /// <summary>
    /// 告诉闪屏"活干完了，可以关"。
    /// 不直接关窗口，交给下一次 tick 判断最短显示时间 —— 否则机器快的时候会一闪而过，
    /// 看着像程序崩了一下又跳出来。
    /// </summary>
    public void FinishNow() => _ready = true;

    /* ---------------- 那条来回滑的进度条 ---------------- */

    private void StartBarAnimation()
    {
        try
        {
            // 槽 148 宽、条 62 宽：从槽左外侧(-62)滑到右外侧(210)，1.05s 一个来回，永远循环
            var anim = new DoubleAnimation
            {
                From = -62,
                To = 210,
                Duration = TimeSpan.FromMilliseconds(1050),
                RepeatBehavior = RepeatBehavior.Forever,
                EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut }
            };
            BarShift.BeginAnimation(TranslateTransform.XProperty, anim);
        }
        catch
        {
            // 动画起不来也不该影响开机：条子停在左边，时间到照样进登录页
        }
    }

    /* ---------------- 倒计时 ---------------- */

    private void OnTick(object? sender, EventArgs e)
    {
        _elapsedMs += 100;

        // 三条判据见构造函数的注释：过最短时长 + （收到 Ready 或 撞到上限）→ 关
        if (_elapsedMs >= _minMs && (_ready || _elapsedMs >= _maxMs))
        {
            Close();
            return;
        }

        SkipText.Text = _elapsedMs < _minMs ? "正在加载…" : "点击任意处跳过";
    }

    /* ---------------- 提前跳过 ---------------- */

    private void Window_MouseLeftButtonDown(object sender, MouseButtonEventArgs e) => Close();

    private void Window_KeyDown(object sender, KeyEventArgs e) => Close();

    /* ---------------- 版权（与登录页同源） ---------------- */

    private void ApplyCopyright(BrandConfig? brand)
    {
        // ⚠️ 版本号统一取 LoginConfig.ClientVersion（= version.txt / 安装包版本），
        //    不要用程序集版本 —— 那个永远停在 1.0.0，跟客户看到的安装包对不上。
        var verText = LoginConfig.ClientVersion;

        // v88：兜底取 BuildInfo.Publisher，软件名取 BuildInfo.AppName（= 版本配置.ini，改一处全生效）
        var owner = brand?.Copyright ?? "";
        if (string.IsNullOrWhiteSpace(owner)) owner = BuildInfo.Publisher;

        var sb = new StringBuilder();
        sb.Append("© ").Append(DateTime.Now.Year).Append(' ').Append(owner.Trim())
          .Append("  版权所有   ·   ").Append(BuildInfo.AppName).Append(' ').Append(verText);

        var icp = brand?.Icp ?? "";
        if (!string.IsNullOrWhiteSpace(icp)) sb.Append("   ·   ").Append(icp.Trim());

        CopyText.Text = sb.ToString();
    }
}
