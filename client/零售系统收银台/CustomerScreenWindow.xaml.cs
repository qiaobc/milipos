using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using MiLiCashier.Data;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>
/// 顾客副屏（客显）—— 收银台第二块屏给顾客看的展示窗（v1.0.66，需求方 2026-10-08）。
///
/// 设计前提：**这是一块无人交互的屏**（摆在顾客面前，多半还不带触摸）。
/// 因此这里只有"看"的东西：不放任何按钮、不放内部说明文字、图上不叠字。
/// 内容三块 —— 左侧本单明细 + 合计（跟着主屏走）、右上广告图轮播（后台下发）、
/// 右下「猜您喜欢」（后台按促销单算好）、底部广告语跑马灯。
///
/// 几个刻意的设计决定：
///   · <b>不抢焦点、不进任务栏</b>：<c>ShowActivated=False</c> + <c>ShowInTaskbar=False</c>，
///     开机后主屏该收银收银，副屏自己安静地放 —— 收银员摸键盘不会被副屏抢走。
///   · <b>数据靠轮询、不靠主界面推送</b>：每 250ms 比一次"本单签名"，变了才重建行。
///     比在 MainWindow 到处埋回调安全得多（收银主流程一行都不用改逻辑）。
///   · <b>颜色与主界面主题无关</b>：副屏有自己的「米粒橙 / 生鲜绿」两套配色
///     （见 <see cref="ApplyPalette"/>），全部颜色只在这一处落地 —— 不走 Themes 字典，
///     因为这不是"软件界面皮肤"，而是给顾客看的门店形象板。
///   · <b>后台拉不到也能播</b>：广告图落本机缓存（见 <see cref="ScreenAdStore"/>），
///     断网时照常轮播上次那几张。
/// </summary>
public partial class CustomerScreenWindow : Window
{
    private readonly MainWindow? _main;

    private readonly DispatcherTimer _clock   = new() { Interval = TimeSpan.FromSeconds(1) };
    private readonly DispatcherTimer _poll    = new() { Interval = TimeSpan.FromMilliseconds(250) };
    private readonly DispatcherTimer _adTimer = new() { Interval = TimeSpan.FromMilliseconds(2600) };
    private readonly DispatcherTimer _recoTimer = new() { Interval = TimeSpan.FromMilliseconds(7800) };
    private readonly DispatcherTimer _netTimer = new() { Interval = TimeSpan.FromMinutes(5) };

    // ---- 配色（ApplyPalette 一处落地） ----
    private Brush _accent = Brushes.Orange;
    private Brush _accentDeep = Brushes.DarkOrange;
    private Brush _accentSoft = Brushes.White;
    private Brush _accentLine = Brushes.White;

    // ---- 静态画刷 ----
    private static readonly Brush Ink  = New("#1F2430");
    private static readonly Brush Ink2 = New("#606A78");
    private static readonly Brush Ink3 = New("#9AA3B0");
    private static readonly Brush LineC = New("#E7EAF0");

    // ---- 运行态 ----
    private string _lastCartSig = "";
    private int _adIndex;
    private bool _adFlip;
    private string _lastAdKey = "";
    private string _lastRecoKey = "";
    // ⚠ 不能初始化成 "" —— 后台一条广告语都没配时 key 也是 ""，会被当成"没变"而永远不建跑马灯，
    //   结果连默认那句「欢迎光临，谢谢惠顾。」都滚不出来。留 null 保证第一轮一定建。
    private string? _lastSloganKey;
    private readonly Random _rnd = new();

    private bool _memberBarOn;
    private bool _recoOn;

    public CustomerScreenWindow(MainWindow? main, UiSettings ui)
    {
        InitializeComponent();

        _main = main;
        _memberBarOn = ui.ScreenMemberBar;
        _recoOn = ui.ScreenRecoOn;

        ApplyPalette(ui.ScreenPalette);
        ApplyStaticTexts();

        Loaded += OnLoaded;
        Closed += OnClosedInternal;
    }

    /* ==================================================================
     *  摆位：铺到第二块屏
     * ================================================================== */

    /// <summary>挑副屏：主屏之外的第一块屏；只有一块屏时返回 null（调用方据此不显示副屏）。</summary>
    internal static System.Windows.Forms.Screen? PickSecondaryScreen()
    {
        try
        {
            var all = System.Windows.Forms.Screen.AllScreens;
            if (all == null || all.Length < 2) return null;
            foreach (var s in all)
            {
                if (!s.Primary) return s;
            }
        }
        catch
        {
            // 枚举不到就当没有副屏
        }
        return null;
    }

    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);

        try
        {
            var scr = PickSecondaryScreen();
            if (scr != null)
            {
                // 先把窗口粗摆到目标显示器上（按主屏 DPI 比例换算），
                // 这样下面 ScreenKiosk.Fill 里 MonitorFromWindow 才会认到那一块屏。
                var prim = System.Windows.Forms.Screen.PrimaryScreen;
                double kx = 1, ky = 1;
                if (prim != null && prim.Bounds.Width > 0 && prim.Bounds.Height > 0)
                {
                    kx = SystemParameters.PrimaryScreenWidth / prim.Bounds.Width;
                    ky = SystemParameters.PrimaryScreenHeight / prim.Bounds.Height;
                }
                Left   = scr.Bounds.Left * kx;
                Top    = scr.Bounds.Top * ky;
                Width  = scr.Bounds.Width * kx;
                Height = scr.Bounds.Height * ky;
            }

            // 精确撑满「该显示器整屏（含任务栏区）」+ 置顶（与登录页/主界面同一套逻辑）。
            ScreenKiosk.Fill(this);
        }
        catch
        {
            // 摆不正也不挡副屏内容
        }
    }

    /* ==================================================================
     *  生命周期
     * ================================================================== */

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        try { ScreenKiosk.Snap(this); } catch { }

        // 跑马灯时长按内容宽度算，首帧布局还没落定时 ActualWidth 是 0；
        // 等它定下来（或以后换分辨率/改广告语）重量一次动画时长。
        MarqueeHost.SizeChanged += (_, _) => RestartMarquee();

        ApplyMemberVisibility();
        RenderCart(force: true);
        RenderAds(force: true);
        RenderReco(force: true);
        SyncMarquee();

        _clock.Tick += (_, _) => { UpdateClock(); };
        _poll.Tick += (_, _) => { TickRefresh(); };
        _adTimer.Tick += (_, _) => { RotateAd(); };
        _recoTimer.Tick += (_, _) => { RotateReco(); };
        _netTimer.Tick += (_, _) => { Task.Run(() => ScreenAdStore.RefreshQuiet()); };

        UpdateClock();
        _clock.Start();
        _poll.Start();
        _adTimer.Start();
        if (_recoOn) _recoTimer.Start();
        _netTimer.Start();

        // 首次联网拉一次内容（后台线程，别挡界面）；拉完由 250ms 轮询自然接管刷新
        Task.Run(() =>
        {
            ScreenAdStore.RefreshQuiet();
        });
    }

    private void OnClosedInternal(object? sender, EventArgs e)
    {
        try
        {
            _clock.Stop(); _poll.Stop(); _adTimer.Stop(); _recoTimer.Stop(); _netTimer.Stop();
        }
        catch { }
        try { ScreenKiosk.Forget(this); } catch { }
    }

    /// <summary>设置改了（配色 / 会员条 / 推荐开关）→ 不重启窗口也能即时生效。</summary>
    internal void ApplySettings(UiSettings ui)
    {
        ApplyPalette(ui.ScreenPalette);
        _memberBarOn = ui.ScreenMemberBar;
        ApplyMemberVisibility();

        if (_recoOn != ui.ScreenRecoOn)
        {
            // 推荐开关变化：要么立刻出、要么立刻收（只影响这一块，不动窗口）
            _recoOn = ui.ScreenRecoOn;
            ApplyRecoVisibility();
            if (_recoOn) { RenderReco(force: true); _recoTimer.Start(); } else { _recoTimer.Stop(); }
            _lastRecoKey = "";
        }
        RenderCart(force: true);
    }

    /// <summary>
    /// 250ms 一次的轻量刷新：本单 / 广告图 / 收藏 / 跑马灯都在这儿对一遍。
    /// 各个 Render 内部都带「内容没变就直接返回」的守卫，所以空转很便宜。
    /// </summary>
    private void TickRefresh()
    {
        RenderCart(force: false);
        RenderAds(force: false);
        RenderReco(force: false);
        SyncMarquee();
    }

    /* ==================================================================
     *  配色 与 顶部静态文案
     * ================================================================== */

    /// <summary>
    /// 副屏配色（两套，来自前台设置）：
    ///   orange —— 米粒橙（品牌色）  #FF7A1A
    ///   green  —— 生鲜绿（照参考图）#16A34A
    ///
    /// ★ 副屏的全部强调色**只在这里落地**（不在 XAML 里散着写死），换配色只走这一个函数。
    /// </summary>
    private void ApplyPalette(string palette)
    {
        var green = string.Equals((palette ?? "").Trim(), "green", StringComparison.OrdinalIgnoreCase);
        if (green)
        {
            _accent     = New("#16A34A");
            _accentDeep = New("#12883E");
            _accentSoft = New("#E9F7EE");
            _accentLine = New("#BCE6CC");
        }
        else
        {
            _accent     = New("#FF7A1A");
            _accentDeep = New("#E86A0A");
            _accentSoft = New("#FFF3E8");
            _accentLine = New("#FFD9BC");
        }

        TopBar.Background      = _accent;
        AppLogoText.Foreground = _accent;
        SumBar.Background      = _accentSoft;
        SumBar.BorderBrush     = _accentLine;
        SumIcon.Background     = _accent;
        RecoAiBadge.Background = _accent;
        BottomBar.Background   = _accent;
        SumTotalText.Foreground = _accentDeep;

        RenderDots();
    }

    private void ApplyStaticTexts()
    {
        try
        {
            var shop = (AppConfig.Backend.ShopName ?? "").Trim();
            ShopNameText.Text = shop.Length > 0 ? shop : "米粒掌柜收银台";
        }
        catch
        {
            ShopNameText.Text = "米粒掌柜收银台";
        }

        try
        {
            var sup = (CashierConfigStore.Cached()?.Brand?.Support ?? "").Trim();
            if (sup.Length > 0)
            {
                HotlineText.Text = "服务热线：" + sup;
                HotlineText.Visibility = Visibility.Visible;
                VLine.Visibility = Visibility.Visible;
            }
            else
            {
                // 后台没配技术支持电话 → 整块收掉，别留一条空线
                HotlineText.Visibility = Visibility.Collapsed;
                VLine.Visibility = Visibility.Collapsed;
            }
        }
        catch
        {
            HotlineText.Visibility = Visibility.Collapsed;
            VLine.Visibility = Visibility.Collapsed;
        }
    }

    private void UpdateClock()
    {
        try
        {
            var now = DateTime.Now;
            ClockText.Text = now.ToString("HH:mm:ss");
            DateText.Text  = now.ToString("MM-dd") + " " + WeekCn(now.DayOfWeek);
        }
        catch { }
    }

    private static string WeekCn(DayOfWeek d) => d switch
    {
        DayOfWeek.Monday    => "星期一",
        DayOfWeek.Tuesday   => "星期二",
        DayOfWeek.Wednesday => "星期三",
        DayOfWeek.Thursday  => "星期四",
        DayOfWeek.Friday    => "星期五",
        DayOfWeek.Saturday  => "星期六",
        _                   => "星期日",
    };

    /* ==================================================================
     *  左栏：本单明细 + 合计
     * ================================================================== */

    private void ApplyMemberVisibility()
    {
        MemberBar.Visibility = _memberBarOn ? Visibility.Visible : Visibility.Collapsed;
    }

    /// <summary>
    /// 「猜您喜欢」整块的显隐。
    /// ⚠️ 只把内容设成 Collapsed 是不够的：右栏那一行是**固定高 298**，内容收掉后
    /// 会原地留一条 298 的灰带（实测截图里很难看）。所以行高也要跟着归零。
    /// </summary>
    private void ApplyRecoVisibility()
    {
        RecoBar.Visibility = _recoOn ? Visibility.Visible : Visibility.Collapsed;
        RecoRow.Height = _recoOn ? new GridLength(298) : new GridLength(0);
    }

    private void RenderCart(bool force)
    {
        try
        {
            var cart = _main?.ScreenCart;
            var lines = cart?.Lines ?? (IReadOnlyList<CartLine>)Array.Empty<CartLine>();
            var mem = _main?.ScreenMember;

            // 精简签名：行数 + 每行 id/数量/单价/金额 + 合计 + 会员关键字段。
            // 变了才重建 —— 250ms 一次重建整表在低配收银机上不值得。
            var sig = new System.Text.StringBuilder();
            sig.Append(lines.Count).Append('|')
               .Append(cart?.Total.ToString("0.00") ?? "0").Append('|')
               .Append(cart?.TotalQty.ToString("0.###") ?? "0").Append('|');
            foreach (var l in lines)
            {
                sig.Append(l.Id).Append(':').Append(l.QtyText).Append(':')
                   .Append(l.PriceText).Append(':').Append(l.AmountText).Append(';');
            }
            sig.Append('|').Append(mem?.CardNo ?? "").Append(':').Append(mem?.Balance.ToString("0.00") ?? "")
               .Append(':').Append(mem?.Points ?? 0).Append(':').Append(mem?.Level ?? "").Append(':').Append(mem?.Name ?? "");

            var s = sig.ToString();
            if (!force && s == _lastCartSig) return;
            _lastCartSig = s;

            // 会员条
            if (_memberBarOn)
            {
                if (mem != null)
                {
                    MemberBar.Visibility = Visibility.Visible;
                    // 照设计稿：等级与积分是一组（中间一个点），余额单独一组
                    MemNameText.Text = string.IsNullOrWhiteSpace(mem.Name) ? mem.CardNo : mem.Name;
                    MemLevelText.Text = JoinDot((mem.Level ?? "").Trim(), "积分 " + mem.Points);
                    MemPointsText.Text = "";
                    MemBalanceText.Text = "余额 ¥" + mem.Balance.ToString("0.00");
                }
                else
                {
                    MemberBar.Visibility = Visibility.Collapsed;
                }
            }

            // 明细行
            SheetRows.Children.Clear();
            SheetEmpty.Visibility = lines.Count == 0 ? Visibility.Visible : Visibility.Collapsed;

            var last = lines.Count > 0 ? lines[lines.Count - 1] : null;
            for (int i = 0; i < lines.Count; i++)
            {
                var l = lines[i];
                SheetRows.Children.Add(BuildRow(i + 1, l, ReferenceEquals(l, last)));
            }

            // 合计
            var kinds = lines.Count;
            var qty = cart?.TotalQty ?? 0m;
            SumKindsText.Text = "总件数 " + kinds;
            SumQtyText.Text   = "总数量 " + Num.Fmt(qty);
            SumTotalText.Text = "¥" + (cart?.Total ?? 0m).ToString("0.00");
        }
        catch
        {
            // 刷不出来不影响收银，下一轮再试
        }
    }

    /// <summary>一行的版式：序号 ｜ 条码·名称 / 单位 ｜ 单价 ｜ 数量 ｜ 小计（列宽与表头对齐）。</summary>
    private UIElement BuildRow(int idx, CartLine l, bool current)
    {
        var row = new Border
        {
            Height = 110,
            Background = current ? New("#FFF7D9") : Brushes.White,
            BorderBrush = current ? New("#EFD584") : LineC,
            BorderThickness = new Thickness(0, 0, 0, 1),
        };

        var g = new Grid();
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(10, GridUnitType.Star) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(41, GridUnitType.Star) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(16, GridUnitType.Star) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(14, GridUnitType.Star) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(19, GridUnitType.Star) });

        // 当前行左侧一道强调色（与设计稿 inset box-shadow 等价）
        if (current)
        {
            g.Children.Add(new Border
            {
                Width = 6,
                Background = _accent,
                HorizontalAlignment = HorizontalAlignment.Left,
                Margin = new Thickness(0),
            });
        }

        var idxT = new TextBlock
        {
            Text = idx.ToString(),
            FontSize = 29, FontWeight = FontWeights.Bold, Foreground = Ink3,
            VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(14, 0, 14, 0),
        };
        Grid.SetColumn(idxT, 0);
        g.Children.Add(idxT);

        // 名称（上，大字） / 编码 · 单位（下，小字）
        //
        // ⚠️ 为什么把**名称放上面**、编码挪到下一行（设计稿原样是「编码 · 名称」一行）：
        //    这一列只有 41%（≈330 逻辑像素），一行里塞「编码 + 名称」时，
        //    真机上需求方的商品名（"康师傅红烧牛肉面 桶装"这种）会被截成
        //    「010001 · 康师傅红烧…」—— **顾客最想看的商品名反而看不清**。
        //    实测两种排法都拍过图，名称在上可读性最好，编码也没丢（挪到第二行）。
        //    单排编码仍优先用**短码** Sku，不用 13 位 EAN（那一行同样装不下）。
        var namePanel = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(14, 0, 14, 0) };

        namePanel.Children.Add(new TextBlock
        {
            Text = (l.Name ?? "").Trim(),
            FontSize = 31, FontWeight = FontWeights.Bold, Foreground = Ink,
            TextTrimming = TextTrimming.CharacterEllipsis,
        });

        var sub = l.Sku == Cart.ManualSku ? (l.Unit ?? "").Trim() : JoinDot(ShortCode(l), l.Unit);
        if (sub.Length > 0)
        {
            namePanel.Children.Add(new TextBlock
            {
                Text = sub,
                FontSize = 21, Foreground = Ink3, Margin = new Thickness(0, 5, 0, 0),
                TextTrimming = TextTrimming.CharacterEllipsis,
            });
        }
        Grid.SetColumn(namePanel, 1);
        g.Children.Add(namePanel);

        g.Children.Add(CellText(l.PriceText, 2, 31, Ink2, false));
        g.Children.Add(CellText(l.QtyText,   3, 31, Ink2, false));
        g.Children.Add(CellText(l.AmountText, 4, 33, Ink, true));

        row.Child = g;
        return row;
    }

    /// <summary>
    /// 明细行里显示的那个「码」—— 取**短的那个**。
    ///
    /// 为什么不用条码：本单行的 Barcode 是 13 位 EAN，41% 那一列根本装不下，
    /// 实测会被截成「6901234567890 ·…」，商品名反而看不见（设计稿里是「00003 · 有机松茸」这种短码）。
    /// 店内编码 Sku 一般 4~6 位，既能对上号又好读，故优先它。
    /// </summary>
    private static string ShortCode(CartLine l)
    {
        var sku = (l.Sku ?? "").Trim();
        var bar = (l.Barcode ?? "").Trim();
        if (sku.Length == 0) return bar;
        if (bar.Length == 0) return sku;
        return sku.Length <= bar.Length ? sku : bar;
    }

    /// <summary>两段文字用「 · 」拼起来（空的一段自动省掉），免得出现孤零零一个点。</summary>
    private static string JoinDot(string? a, string? b)
    {
        a = (a ?? "").Trim();
        b = (b ?? "").Trim();
        if (a.Length == 0) return b;
        if (b.Length == 0) return a;
        return a + " · " + b;
    }

    private static TextBlock CellText(string text, int col, double size, Brush brush, bool bold)
    {
        var t = new TextBlock
        {
            Text = text,
            FontSize = size,
            Foreground = brush,
            FontWeight = bold ? FontWeights.Bold : FontWeights.Normal,
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(14, 0, 14, 0),
        };
        Grid.SetColumn(t, col);
        return t;
    }

    /* ==================================================================
     *  右上：广告图轮播（纯图片）
     * ================================================================== */

    private void RenderAds(bool force)
    {
        var ads = ScreenAdStore.Ads ?? new List<string>();
        var key = string.Join("|", ads) + "#" + ScreenAdStore.Version;
        if (!force && key == _lastAdKey) return;
        _lastAdKey = key;

        _adIndex = 0;
        _adFlip = true;   // 当前亮的是 Front → 第一轮翻页让 Back 淡入，走真正的交叉淡入
        RenderDots();

        if (ads.Count == 0)
        {
            AdImgFront.Source = null;
            AdImgBack.Source = null;
            AdImgFront.Opacity = 0;
            AdImgBack.Opacity = 0;
            AdFallback.Visibility = Visibility.Visible;
            return;
        }

        AdFallback.Visibility = Visibility.Collapsed;
        var img = LoadImage(ads[0]);
        AdImgFront.Source = img;
        AdImgFront.Opacity = 1;
        AdImgBack.Source = null;
        AdImgBack.Opacity = 0;
    }

    private void RotateAd()
    {
        try
        {
            var ads = ScreenAdStore.Ads ?? new List<string>();
            if (ads.Count < 2) return;

            _adIndex = (_adIndex + 1) % ads.Count;
            var next = LoadImage(ads[_adIndex]);
            if (next == null) return;

            // 两张 Image 轮着当"上层"：上一轮是谁亮的，这一轮就让另一张淡入 —— 每次都是交叉淡入，
            // 不是"隔一次硬切"（硬切在店里的大屏上很扎眼）。
            var target = _adFlip ? AdImgBack : AdImgFront;
            var other  = _adFlip ? AdImgFront : AdImgBack;

            target.Source = next;
            var fade = new DoubleAnimation(0, 1, new Duration(TimeSpan.FromMilliseconds(550)));
            fade.Completed += (_, _) =>
            {
                other.BeginAnimation(OpacityProperty, null);
                other.Opacity = 0;
                other.Source = null;
            };
            target.BeginAnimation(OpacityProperty, fade);

            _adFlip = !_adFlip;
            RenderDots();
        }
        catch
        {
            // 换图失败保持当前这张
        }
    }

    private void RenderDots()
    {
        try
        {
            AdDots.Children.Clear();
            var n = (ScreenAdStore.Ads ?? new List<string>()).Count;
            if (n < 2)
            {
                AdDots.Visibility = Visibility.Collapsed;
                return;
            }
            AdDots.Visibility = Visibility.Visible;
            for (int i = 0; i < n; i++)
            {
                AdDots.Children.Add(new System.Windows.Shapes.Ellipse
                {
                    Width = 12, Height = 12,
                    Margin = new Thickness(5, 0, 5, 0),
                    Fill = i == _adIndex ? Brushes.White : New("#80FFFFFF"),
                });
            }
        }
        catch { }
    }

    /* ==================================================================
     *  右下：猜您喜欢
     * ================================================================== */

    private void RenderReco(bool force)
    {
        try
        {
            // 显隐（含右栏行高归零）统一走这一个口 —— 别在这儿单改 Visibility，
            // 否则关掉推荐后右栏底下留一条灰带（ApplyRecoVisibility 里有说明）。
            ApplyRecoVisibility();
            if (!_recoOn)
            {
                return;
            }
            var pool = ScreenAdStore.Reco ?? new List<ScreenRecoItem>();
            if (!force)
            {
                // 池子没变就不重抽（否则每 250ms 轮询都会换一批，顾客看着闪）
                var key = string.Join("|", pool.Select(r => r.Name + "/" + r.Price));
                if (key == _lastRecoKey) return;
                _lastRecoKey = key;
            }
            else
            {
                _lastRecoKey = string.Join("|", pool.Select(r => r.Name + "/" + r.Price));
            }

            var cards = new[] { RecoCard0, RecoCard1, RecoCard2 };
            var pick = Pick(pool, 3);

            for (int i = 0; i < cards.Length; i++)
            {
                if (i < pick.Count)
                {
                    cards[i].Visibility = Visibility.Visible;
                    cards[i].Child = BuildRecoCard(pick[i], i);
                }
                else
                {
                    cards[i].Visibility = Visibility.Hidden;
                }
            }
        }
        catch
        {
            // 推荐画不出来不影响别的
        }
    }

    /// <summary>
    /// 「猜您喜欢」自动换一批（每 7.8 秒）。
    /// 池子只有 3 个以内时不折腾 —— 一共就这三样，换来换去只是顺序变，反而像闪屏。
    /// </summary>
    private void RotateReco()
    {
        try
        {
            if (!_recoOn) return;
            var pool = ScreenAdStore.Reco ?? new List<ScreenRecoItem>();
            if (pool.Count <= 3) return;
            RenderReco(force: true);
        }
        catch { }
    }

    /// <summary>随机抽 n 个（不足就全给）。</summary>
    private List<ScreenRecoItem> Pick(List<ScreenRecoItem> pool, int n)
    {
        var copy = new List<ScreenRecoItem>(pool);
        var outp = new List<ScreenRecoItem>();
        while (outp.Count < n && copy.Count > 0)
        {
            var i = _rnd.Next(copy.Count);
            outp.Add(copy[i]);
            copy.RemoveAt(i);
        }
        return outp;
    }

    private UIElement BuildRecoCard(ScreenRecoItem it, int i)
    {
        var root = new Grid();
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(104) });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        // 图片位（真机是商品图，这里用配色渐变 + 促销角标示意）
        var img = new Border
        {
            Background = (i % 3) switch
            {
                0 => Gradient("#FF9A4D", "#FF7A1A"),
                1 => Gradient("#5FB37A", "#16A34A"),
                _ => Gradient("#6FA8DC", "#4A7FBF"),
            },
        };
        var badge = new Border
        {
            Background = _accentDeep,
            CornerRadius = new CornerRadius(0, 0, 11, 0),
            Padding = new Thickness(11, 4, 11, 4),
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Top,
            Child = new TextBlock { Text = it.Tag, FontSize = 18, FontWeight = FontWeights.Bold, Foreground = Brushes.White },
        };
        var imgHost = new Grid();
        imgHost.Children.Add(img);
        imgHost.Children.Add(badge);
        Grid.SetRow(imgHost, 0);
        root.Children.Add(imgHost);

        // 信息区：名称 + 促销价（+ 原价划线）
        var info = new StackPanel
        {
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(13, 9, 13, 11),
        };
        info.Children.Add(new TextBlock
        {
            Text = it.Display,
            FontSize = 26, FontWeight = FontWeights.Bold, Foreground = Ink,
            TextTrimming = TextTrimming.CharacterEllipsis,
        });

        var pricePanel = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 5, 0, 0) };
        pricePanel.Children.Add(new TextBlock
        {
            Text = "¥" + it.PriceYuan.ToString("0.00"),
            FontSize = 32, FontWeight = FontWeights.Bold, Foreground = _accentDeep,
            VerticalAlignment = VerticalAlignment.Bottom,
        });
        if (it.Old > 0)
        {
            var was = new TextBlock
            {
                Text = "¥" + it.OldYuan.ToString("0.00"),
                FontSize = 20, Foreground = Ink3,
                VerticalAlignment = VerticalAlignment.Bottom,
                Margin = new Thickness(10, 0, 0, 2),
            };
            was.TextDecorations = TextDecorations.Strikethrough;
            pricePanel.Children.Add(was);
        }
        info.Children.Add(pricePanel);

        Grid.SetRow(info, 1);
        root.Children.Add(info);

        return root;
    }

    /* ==================================================================
     *  底部：广告语跑马灯
     * ================================================================== */

    /// <summary>把后台多条广告语连成一条循环滚动的文本（一条都没有时用默认文案）。</summary>
    private void BuildMarquee()
    {
        try
        {
            var list = ScreenAdStore.Slogans ?? new List<string>();
            if (list.Count == 0) list = new List<string> { ScreenAdStore.DefaultSlogan };

            var baseTxt = string.Join("     ·     ", list) + "     ·     ";
            var txt = string.Concat(Enumerable.Repeat(baseTxt, 3));   // 够宽，铺满任何分辨率

            MarqueeA.Text = txt;
            MarqueeB.Text = txt;

            Dispatcher.BeginInvoke(new Action(RestartMarquee), DispatcherPriority.Loaded);
        }
        catch { }
    }

    /// <summary>按内容宽度定动画时长（≈95px/s），多条也不会忽快忽慢。</summary>
    private void RestartMarquee()
    {
        try
        {
            var half = MarqueeHost.ActualWidth / 2.0;   // 两份完全一样 → 移一份就是无缝循环
            if (half <= 1) return;

            var dur = TimeSpan.FromSeconds(Math.Max(10, half / 95.0));
            var anim = new DoubleAnimation(0, -half, new Duration(dur))
            {
                RepeatBehavior = RepeatBehavior.Forever,
            };
            MarqueeShift.BeginAnimation(TranslateTransform.XProperty, anim);
        }
        catch { }
    }

    /// <summary>内容变了（后台改过广告语）才重建跑马灯。</summary>
    private void SyncMarquee()
    {
        var key = string.Join("|", ScreenAdStore.Slogans ?? new List<string>());
        if (key == _lastSloganKey) return;
        _lastSloganKey = key;
        BuildMarquee();
    }

    /* ==================================================================
     *  小工具
     * ================================================================== */

    private static Brush New(string hex)
    {
        try
        {
            var b = new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
            b.Freeze();
            return b;
        }
        catch
        {
            return Brushes.Black;
        }
    }

    private static Brush Gradient(string a, string b)
    {
        var g = new LinearGradientBrush
        {
            StartPoint = new Point(0, 0),
            EndPoint = new Point(1, 1),
        };
        try
        {
            g.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(a), 0));
            g.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString(b), 1));
        }
        catch { }
        g.Freeze();
        return g;
    }

    /// <summary>载入一张图（本机缓存文件或远程 URL）；失败返回 null（广告位退回渐变底）。</summary>
    private static ImageSource? LoadImage(string src)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(src)) return null;

            var bmp = new BitmapImage();
            bmp.BeginInit();
            // OnLoad + 不缓存：文件读进内存后不锁盘，后台换图/清缓存时才删得掉
            bmp.CacheOption = BitmapCacheOption.OnLoad;
            bmp.CreateOptions = BitmapCreateOptions.IgnoreImageCache;
            bmp.UriSource = new Uri(src, UriKind.RelativeOrAbsolute);
            bmp.EndInit();
            bmp.Freeze();
            return bmp;
        }
        catch
        {
            return null;
        }
    }

    /// <summary>把「内容刷新 + 跑马灯同步」合并成一次调用（供外部在拉完内容后触发）。</summary>
    internal void OnContentMaybeChanged()
    {
        RenderAds(force: false);
        SyncMarquee();
        RenderReco(force: false);
    }
}
