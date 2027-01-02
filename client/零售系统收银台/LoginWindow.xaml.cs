using System;
using System.Collections.Generic;
using System.Reflection;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 启动登录页。
///
/// 布局：顶部橙色标题栏 / 左侧品牌图（可轮播）/ 右侧登录区（表单 + 数字键盘槽）/ 底部版权。
///
/// v104（2026-09-22，需求方）：
///   1. **整页铺满显示器整屏**（含任务栏那条，见 <see cref="ScreenKiosk"/>）——
///      需求方原话「登录框放不开的话，可以铺全屏」；
///   2. 数字键盘从「钉在底部的固定 0~9 键条」改成**点工号/密码框才弹出来的键盘卡**，
///      就摆在登录框下方（需求方：「固定的 0~9 不美观」）。
///
/// v79 三件事（需求方需求）：
///   1. 账号密码**纯数字** + 0~9 虚拟键盘 —— 收银员工号一般都是纯数字，
///      收银台多数是触摸屏，点着输比敲键盘快，也不用担心输入法。
///   2. 左侧图片、底部版权**读后台配置**，后台改完下次登录自动生效（支持多图轮播）。
///   3. 登录按后台的**工号 + 权限**校验（见 <see cref="LoginService"/>），
///      结果写进 <see cref="Session"/> 供主界面控制功能可用性。
///
/// 硬规则（v78 起）：「使用协议」**默认已勾选**，客户爱看不看；取消勾选则登录按钮禁用。
///
/// 硬规则（v104 起）：键盘**只在点输入框时出现**，不在启动时自动弹
/// （账号密码通常已经预填好了，一上来糊一块键盘反而把界面压得很挤）。
/// </summary>
public partial class LoginWindow : Window
{
    /// <summary>登录成功后的账号（供主界面显示 / 记录）。</summary>
    public string LoggedInUser { get; private set; } = "";

    /// <summary>本次登录走的通道（官网 / 本机），供排障。</summary>
    public string LoginSource { get; private set; } = "";

    private bool _busy;
    private bool _pwdRevealed;

    // ---------------- 虚拟键盘状态 ----------------

    /// <summary>键盘当前往哪个框里输。点哪个输入框就是哪个。</summary>
    private enum KeyTarget { User, Pwd }

    private KeyTarget _keyTarget = KeyTarget.User;

    // ---------------- 品牌图轮播 ----------------

    /// <summary>轮播图地址（后台配置的绝对 URL）。空 = 用本地兜底图。</summary>
    private readonly List<string> _slides = new();

    private int _slideIndex;
    private DispatcherTimer? _slideTimer;

    /// <summary>每张图停留秒数。太短会晃眼，太长像卡住；5 秒与设计稿一致。</summary>
    private const int SlideSeconds = 5;

    public LoginWindow()
    {
        InitializeComponent();

        // ⚠️ 顺序有讲究：
        //   BuildKeypad 必须在 InitializeComponent 之后（要 FindResource 取样式）；
        //   LoadHint 先上本机兜底文案，LoadBanner 再用「缓存 → 后台最新」的品牌配置覆盖它，
        //   顺序反了会把后台配的提示文案又盖回本机的；
        //   LoadBanner 先上本地图再异步换后台图，保证登录页"秒开不白屏"。
        ApplyBrand();          // v88：标题栏/任务栏的软件名取自 BuildInfo（= 版本配置.ini）
        BuildKeypad();
        HookKeypadOpen();
        LoadHint();
        LoadBanner();
        LoadCopyright();
        LoadFooter();          // v1.2.5：底栏服务端状态 / 主机名 / 版本构建号
        LoadAccountFields();

        /* v104：整页铺满显示器整屏（含任务栏那条）。
           时机讲究：SourceInitialized = 窗口句柄刚建好、还没亮出来 ——
           此时把尺寸摆好，屏幕上不会先闪一个小窗口再"哗"地撑开。
           ⚠️ 别改成 Loaded：那时窗口已经按 XAML 的 1200×760 显示过一帧了。
           Loaded 里再 Snap 一次是兜底（个别环境下 WPF 会按 CenterScreen 重算一次 Left/Top）。 */
        SourceInitialized += (_, _) => ScreenKiosk.Fill(this);
        Closed += (_, _) => ScreenKiosk.Forget(this);

        // v1.7.11（需求方 2026-12-28）：窗口重新激活时把焦点补回「工号 / 密码」区
        Activated += Window_Activated;
    }

    // ---------------- 虚拟数字键盘（v79 起，v104 改成"点输入框才弹"） ----------------

    /// <summary>
    /// <summary>
    /// 生成数字键盘（v1.0.72）：3 列 × 4 行，**常驻在登录框右侧**。
    ///
    /// 排布照参考图：
    ///     7 8 9
    ///     4 5 6
    ///     1 2 3
    ///     退格 0 清空
    /// 顶行 7-8-9 是收银 / 支付设备的标准数字盘位置（跟电话机、ATM 一致），
    /// 收银员 muscle memory 不用改；0 在退格旁边，"输错了往回退"顺手。
    ///
    /// ⚠️ v1.0.72 之前这里是"点输入框才弹出 + 可收起"，需求方反馈「登录还是之前的样子」——
    ///   底部弹出那条在小屏收银机上会把登录按钮顶到要滚动才看得见，所以改成并排常驻。
    ///
    /// 用代码生成而不是在 XAML 里手写 12 个 Button：样式统一、以后加键不用改两处。
    /// </summary>
    private void BuildKeypad()
    {
        if (KeypadGrid == null) return;
        KeypadGrid.Children.Clear();

        // 跟参考图一致：7-8-9 在顶行，往下 4-5-6 / 1-2-3
        foreach (var d in new[] { 7, 8, 9, 4, 5, 6, 1, 2, 3 })
            KeypadGrid.Children.Add(DigitKey(d));

        var back = new Button { Content = "退格", Style = (Style)FindResource("FnKey"), ToolTip = "删掉最后一位" };
        back.Click += KeyBack_Click;
        KeypadGrid.Children.Add(back);

        KeypadGrid.Children.Add(DigitKey(0));

        var clear = new Button { Content = "清空", Style = (Style)FindResource("FnKey"), ToolTip = "清空当前输入框" };
        clear.Click += KeyClear_Click;
        KeypadGrid.Children.Add(clear);
    }

    private Button DigitKey(int d)
    {
        var b = new Button
        {
            Content = d.ToString(),
            Tag = d.ToString(),
            Style = (Style)FindResource("NumKey")
        };
        b.Click += KeyDigit_Click;
        return b;
    }

    /// <summary>
    /// 记录"键盘在给谁输入"。
    ///
    /// v1.0.72：键盘**常驻**在登录框右侧，所以这里不再有任何"弹出"动作，
    /// 只在点输入框时切一下标题（点密码框时标题变"在输入：密码"，收银员一眼知道键盘往哪打）。
    ///
    /// 保留 PreviewMouseLeftButtonDown 而不是只靠 GotFocus 的原因不变：
    /// 密码框在"记住工号"进来时一上来就是焦点，再点它不重新触发 GotFocus。
    /// </summary>
    private void HookKeypadOpen()
    {
        if (UserBoxBorder != null)
            UserBoxBorder.PreviewMouseLeftButtonDown += (_, _) => ShowKeypad(KeyTarget.User);
        if (PwdBoxBorder != null)
            PwdBoxBorder.PreviewMouseLeftButtonDown += (_, _) => ShowKeypad(KeyTarget.Pwd);
    }

    /// <summary>
    /// 某个元素是否落在容器里 —— 用来判断"这次点击算不算点在键盘/输入框上"。
    ///
    /// ⚠️ 必须区分 Visual 与 ContentElement：点在《使用协议》那种 Run（FrameworkContentElement）
    ///    上时 OriginalSource 不是 Visual，直接调 VisualTreeHelper.GetParent 会抛
    ///    InvalidOperationException（会被全局兜底抓成"操作未完成"弹窗）。
    /// </summary>
    private static bool IsInside(object? node, System.Windows.DependencyObject? box)
    {
        var cur = node as System.Windows.DependencyObject;
        while (cur != null)
        {
            if (ReferenceEquals(cur, box)) return true;

            System.Windows.DependencyObject? parent;
            if (cur is Visual || cur is System.Windows.Media.Media3D.Visual3D)
                parent = VisualTreeHelper.GetParent(cur);
            else
                parent = System.Windows.LogicalTreeHelper.GetParent(cur);

            cur = parent;
        }
        return false;
    }

    /// <summary>键盘是否正作用于"明文显示的密码框"（点了眼睛之后）。</summary>
    private bool PlainPwdVisible =>
        _pwdPlain != null && _pwdPlain.Visibility == Visibility.Visible;

    private void KeyDigit_Click(object sender, RoutedEventArgs e)
    {
        if (sender is Button b && b.Tag is string s && s.Length > 0)
            AppendDigit(s[0]);
    }

    private void AppendDigit(char c)
    {
        if (_keyTarget == KeyTarget.Pwd && PlainPwdVisible)
        {
            if (_pwdPlain!.Text.Length >= _pwdPlain.MaxLength) return;
            _pwdPlain.Text += c;
            _pwdPlain.CaretIndex = _pwdPlain.Text.Length;
        }
        else if (_keyTarget == KeyTarget.User)
        {
            if (UserBox.Text.Length >= UserBox.MaxLength) return;
            UserBox.Text += c;
            UserBox.CaretIndex = UserBox.Text.Length;
        }
        else
        {
            if (PwdBox.Password.Length >= PwdBox.MaxLength) return;
            PwdBox.Password += c;
        }
        ClearErrorMsg();
    }

    private void KeyBack_Click(object sender, RoutedEventArgs e)
    {
        if (_keyTarget == KeyTarget.Pwd && PlainPwdVisible)
        {
            var t = _pwdPlain!.Text;
            if (t.Length > 0) { _pwdPlain.Text = t.Substring(0, t.Length - 1); _pwdPlain.CaretIndex = _pwdPlain.Text.Length; }
        }
        else if (_keyTarget == KeyTarget.User)
        {
            var t = UserBox.Text;
            if (t.Length > 0) { UserBox.Text = t.Substring(0, t.Length - 1); UserBox.CaretIndex = UserBox.Text.Length; }
        }
        else
        {
            var t = PwdBox.Password;
            if (t.Length > 0) PwdBox.Password = t.Substring(0, t.Length - 1);
        }
        ClearErrorMsg();
    }

    private void KeyClear_Click(object sender, RoutedEventArgs e)
    {
        if (_keyTarget == KeyTarget.Pwd && PlainPwdVisible) _pwdPlain!.Text = "";
        else if (_keyTarget == KeyTarget.User) UserBox.Text = "";
        else PwdBox.Password = "";
        ClearErrorMsg();
    }

    /// <summary>
    /// 点键盘卡右上角「收起」：v1.0.72 起键盘**常驻**，没有收起键了，这个处理器保留只为兼容旧 XAML。
    /// </summary>
    private void KeyHide_Click(object sender, RoutedEventArgs e) { }

    /// <summary>
    /// 切换"键盘在给谁输入"（只改标题文案）。
    ///
    /// v1.0.72：键盘从"点输入框才弹出"改成**常驻在登录框右侧**，所以这里**不再动可见性** ——
    /// 方法名沿用没改，是为了让二十几处调用点一行不动（少改少错）。
    /// v1.0.105：全局浮动虚拟键盘已整体删除，登录页只剩自己这块内建数字键盘。
    /// </summary>
    private void ShowKeypad(KeyTarget target)
    {
        _keyTarget = target;

        if (KeypadTitle != null)
            KeypadTitle.Text = target == KeyTarget.User ? "在输入：工号 / 账号" : "在输入：密码";
    }

    /// <summary>
    /// v1.0.72：键盘常驻，没有"收起"这回事了 —— 保留成空实现，
    /// 因为「点空白处收起」「失去焦点收起」「登录完成收起」这些旧调用点还在（都变成无操作）。
    /// </summary>
    private void HideKeypad()
    {
    }

    private void FocusTarget()
    {
        if (_keyTarget == KeyTarget.User) UserBox.Focus();
        else if (PlainPwdVisible) _pwdPlain!.Focus();
        else PwdBox.Focus();
    }

    /// <summary>清掉红色错误提示（登录成功的绿字不清，免得用户看不到"成功"两个字）。</summary>
    private void ClearErrorMsg()
    {
        if (MsgText == null) return;
        if (MsgText.Foreground is SolidColorBrush sb && sb.Color == Color.FromRgb(0x21, 0xA3, 0x66)) return;
        if (MsgText.Text.Length > 0) MsgText.Text = "";
    }

    // ---------------- 输入校验（v1.5.1：不再限制纯数字） ----------------

    /* 历史包袱：v79 起账号密码被钉成「纯数字」，靠 PreviewTextInput 拦字母 + 粘贴过滤，
       理由是"收银员工号一般都是数字、触摸屏用数字键盘"。
       2026-12-22 需求方实测：后台账号是 admin 这种，字母一个都敲不进去，密码带字母更进不去。
       直接把这层限制整个拆掉 —— 工号/密码按后台怎么配就怎么输，中文输入法、粘贴都放行。
       ⚠️ 别再加回来：数字键盘仍在，纯数字门店照样能点键盘，字母门店也能正常打字。 */

    // ---------------- 初始化：品牌图 / 版权 ----------------

    /// <summary>
    /// 左侧品牌图，三级加载（保证"永远有图、且后台改完会自动换"）：
    ///   ① 本地 Resource（编在 exe 里，秒开，不依赖网络）
    ///   ② 本机缓存的远程图（上次成功拉到的，启动即用）
    ///   ③ 异步拉最新配置（后台换图 → 下次登录自动生效，支持多图轮播）
    /// </summary>
    private void LoadBanner()
    {
        // ① 本机三张科技图轮播（v1.2.5 设计稿定稿的底图，编在 exe 里，断网也有）
        //    ⚠️ 后台配了 slides 才用后台的（见 ApplyBrand），否则一断网就退化成一张静态图。
        StartSlideshow(new List<string>
        {
            "pack://application:,,,/Assets/slide1.jpg",
            "pack://application:,,,/Assets/slide2.jpg",
            "pack://application:,,,/Assets/slide3.jpg",
        });

        // ② 先用缓存（有的话）
        ApplyBrand(CashierConfigStore.Cached()?.Brand);

        // ③ 再后台拉最新
        _ = RefreshBrandAsync();
    }

    private async System.Threading.Tasks.Task RefreshBrandAsync()
    {
        try
        {
            var cfg = await System.Threading.Tasks.Task.Run(() => CashierConfigStore.Fetch());
            if (!IsLoaded || cfg?.Brand == null) return;
            ApplyBrand(cfg.Brand);
        }
        catch
        {
            // 拉不到就用缓存 / 本地图，绝不因为网络问题影响登录
        }
    }

    private void ApplyBrand(BrandConfig? brand)
    {
        if (brand == null) return;

        // ⚠️ 只有后台真的配了宣传图才顶掉本机三张轮播（v1.2.5）：
        //    以前这里无条件 StartSlideshow，后台没配图时本机图就被清空、只剩一张静态兜底。
        var slides = brand.Slides();
        if (slides.Count > 0) StartSlideshow(slides);

        ApplyCopyright(brand.Copyright, brand.Icp);

        // 后台配了提示文案才覆盖本机兜底文案（老后台不返回 loginHint → 保持本机文案）
        if (!string.IsNullOrWhiteSpace(brand.LoginHint)) ApplyHint(brand.LoginHint);
    }

    private void StartSlideshow(List<string> slides)
    {
        _slides.Clear();
        _slides.AddRange(slides);
        _slideIndex = 0;
        ShowSlide(0);

        _slideTimer?.Stop();
        _slideTimer = null;

        if (_slides.Count <= 1) return;   // 只有一张就不必轮播

        _slideTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(SlideSeconds) };
        _slideTimer.Tick += (_, _) =>
        {
            if (_slides.Count == 0) return;
            _slideIndex = (_slideIndex + 1) % _slides.Count;
            ShowSlide(_slideIndex);
        };
        _slideTimer.Start();
    }

    private void ShowSlide(int i)
    {
        if (i < 0 || i >= _slides.Count) return;
        try
        {
            var bmp = new BitmapImage();
            bmp.BeginInit();
            bmp.UriSource = new Uri(_slides[i], UriKind.Absolute);
            // v1.5.1：底图原图 2730×1536，解码时就按 1920 宽降下来 —— 内存少一半，
            //         每帧缩放也不用再对 400 万像素做 Fant 重采样（登录页打字卡的元凶之一）。
            bmp.DecodePixelWidth = 1920;
            // 后台换图后地址会带 ?t=时间戳 —— 这里禁掉缓存，保证"换图立刻生效"
            bmp.CreateOptions = BitmapCreateOptions.IgnoreImageCache;
            // ⚠️ 不要设成 OnLoad：那是同步下载，网络慢会把整个登录页卡住。
            //    用 OnDemand = 异步拉图，界面始终不卡。
            bmp.CacheOption = BitmapCacheOption.OnDemand;
            bmp.EndInit();
            BannerImage.Source = bmp;

            // 换图淡入（v1.2.5）：从 0.15 提到 1，700ms 缓出，看着是"渐显"而不是"啪一下换图"
            var fade = new DoubleAnimation(0.15, 1.0, TimeSpan.FromMilliseconds(700))
            {
                EasingFunction = new QuadraticEase { EasingMode = EasingMode.EaseOut }
            };
            BannerImage.BeginAnimation(OpacityProperty, fade);

            UpdateDots(i, _slides.Count);
        }
        catch
        {
            // 单张加载失败（地址写错 / 断网）：保持上一张，不打断登录
        }
    }

    /// <summary>
    /// 左下轮播指示：当前那张拉成 64 宽亮蓝色，其余 38 宽灰条；右侧 01 / 03 跟着走。
    /// </summary>
    private void UpdateDots(int index, int total)
    {
        var bars = new[] { Dot1, Dot2, Dot3 };
        for (int k = 0; k < bars.Length; k++)
        {
            if (bars[k] == null) continue;
            bool on = k == index;
            bars[k].Width = on ? 64 : 38;
            bars[k].Background = on
                ? new SolidColorBrush(Color.FromRgb(0x25, 0x63, 0xEB))
                : new SolidColorBrush(Color.FromArgb(0x38, 0xFF, 0xFF, 0xFF));
        }
        if (DotNum != null)
            DotNum.Text = (index + 1).ToString("00") + " / " + Math.Max(total, 1).ToString("00");
    }

    protected override void OnClosed(EventArgs e)
    {
        _slideTimer?.Stop();
        _slideTimer = null;
        base.OnClosed(e);
    }

    /// <summary>底部版权：内容优先用后台配置（与官网页脚同源），取不到才用本机默认文案。</summary>
    private void LoadCopyright()
    {
        var brand = CashierConfigStore.Cached()?.Brand;
        ApplyCopyright(brand?.Copyright ?? "", brand?.Icp ?? "");
    }

    /// <summary>
    /// 窗口标题 / 任务栏 / 登录页品牌名。
    /// v1.2.5：产品名统一叫「米粒掌柜收银台」—— BuildInfo.AppName 还是历史遗留的「收银台」，
    ///          这里补上品牌前缀（已经是「米粒…」的就不重复加）。
    /// </summary>
    private void ApplyBrand()
    {
        try
        {
            var name = (BuildInfo.AppName ?? "").Trim();
            if (string.IsNullOrWhiteSpace(name)) name = "收银台";
            if (!name.StartsWith("米粒")) name = "米粒" + name;

            Title = "登录 - " + name;
            if (BrandNameText != null) BrandNameText.Text = name;
        }
        catch { }
    }

    private void ApplyCopyright(string copyright, string icp)
    {
        // v1.2.5：底栏改版后版权只占右下角一小段（版本号、构建号、服务器设置各自独立，
        //          不再把「版权所有 · 软件名 · 版本」全塞进这一行）。
        // ⚠️ 兜底不写死公司名，取 BuildInfo.Publisher（后台没配版权时显示自家配置里那家）
        var owner = string.IsNullOrWhiteSpace(copyright) ? BuildInfo.Publisher : copyright.Trim();
        owner = owner.Replace("版权所有", "").Trim();

        var text = "© " + DateTime.Now.Year + " " + owner;
        if (!string.IsNullOrWhiteSpace(icp)) text += "   ·   " + icp.Trim();

        if (CopyrightText != null) CopyrightText.Text = text;
    }

    /// <summary>
    /// 底栏左半边：服务端在线状态 + 主机名（v1.2.5）。
    /// 「在线」= 后台地址已配置；2026-12-26 起没有「仅本机模式」了（那条路已删），
    /// 地址空着就说明还没初始化，灰灯提示去点右下角「服务器设置」。
    /// </summary>
    private void LoadFooter()
    {
        try
        {
            var url = AppConfig.Backend.Url ?? "";
            bool noUrl = string.IsNullOrWhiteSpace(url);

            if (ServerText != null)
                ServerText.Text = noUrl
                    ? "未连接后台 · 请点右下角「服务器设置」"
                    : "服务端 " + HostOf(url) + " 在线";

            if (ServerDot != null)
                ServerDot.Fill = new SolidColorBrush(noUrl
                    ? Color.FromRgb(0x6B, 0x80, 0xA3)
                    : Color.FromRgb(0x22, 0xC5, 0x5E));

            if (HostText != null)
                HostText.Text = "主机名 " + Environment.MachineName;

            if (VerText != null)
                VerText.Text = "版本 V" + BuildInfo.Version + " · 构建 " + BuildInfo.BuildNo;
        }
        catch { /* 底栏只是信息展示，出任何异常都不许影响登录 */ }
    }

    /// <summary>从后台地址里抠出主机（http://47.104.144.149:54619 → 47.104.144.149）。</summary>
    private static string HostOf(string url)
    {
        try
        {
            if (Uri.TryCreate(url, UriKind.Absolute, out var u) && !string.IsNullOrEmpty(u.Host))
                return u.Host;
        }
        catch { }
        return url;
    }

    /// <summary>
    /// 登录页「默认账号」提示条 —— 只显示后台下发的提示（后台「收银设置」里配的那行）。
    /// 2026-12-26：本机那套 1001/1001 默认账号已删除，本地不再拼任何"默认工号/密码"。
    /// </summary>
    private void LoadHint()
    {
        ApplyHint("");
    }

    private void ApplyHint(string hint)
    {
        if (HintBar == null || HintText == null) return;

        // ⚠️ 只认后台下发的 loginHint：本机不再有自己的默认账号。
        hint = (hint ?? "").Trim();
        if (hint.Length == 0)          // 没内容就整条藏掉，别留个空壳占地方
        {
            HintText.Text = "";
            HintBar.Visibility = Visibility.Collapsed;
            return;
        }

        HintText.Text = hint;
        HintBar.Visibility = Visibility.Visible;
    }

    /// <summary>
    /// 登录框初始值（2026-12-26 改）。
    ///
    /// 只回填「上次用过的工号」，密码永远留空、绝不预填 ——
    /// 以前第一次开箱会把本机默认账号（1001 / 1001）连密码一起填好，
    /// 操作员点一下「登 录」就进去了，进的还是本机测试数据。
    /// 现在账号密码都得在后台建过、由收银员自己输。
    /// </summary>
    private void LoadAccountFields()
    {
        var remembered = LoginService.LoadRememberedUser();
        if (remembered.Length > 0)
        {
            UserBox.Text = remembered;
            RememberChk.IsChecked = true;
        }
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        // v1.7.11（需求方 2026-12-28）：焦点一律落在「工号 / 密码」这两个输入框上，
        //   **不再把焦点给「登 录」按钮** —— 收银员开机第一件事就是打字，焦点跑到按钮上
        //   得先挪一下手（还会把数字键盘收掉），看着就像"焦点乱跳"。
        //   有工号（记住工号/记住密码）→ 停在密码框，敲回车即登录；都空 → 停在工号框。
        //
        // v104 的老口径（账号密码都预填时焦点给登录按钮、页面干干净净）按本次需求作废。
        if (UserBox.Text.Length > 0)
        {
            _keyTarget = KeyTarget.Pwd;
            PwdBox.Focus();
        }
        else
        {
            _keyTarget = KeyTarget.User;
            UserBox.Focus();
        }

        // 全屏兜底再对一次尺寸（个别环境 WPF 会在显示后再按 CenterScreen 算一次 Left/Top）
        ScreenKiosk.Snap(this);

        UpdateLoginEnabled();
    }

    /// <summary>
    /// v1.7.11（需求方 2026-12-28）：焦点要"稳"在账号 / 密码区。
    /// 全屏登录页被切走再切回来（切输入法、U 盘/升级程序弹窗抢一下、屏保唤醒）时，
    /// WPF 会把键盘焦点清空，收银员看着光标没了、敲字没反应，得先点一下输入框。
    /// 这里在窗口重新激活时补回焦点；只补"当前谁都没焦点"的情况 ——
    /// 用户自己点在「记住工号」「使用协议」「眼睛」上时不许抢回来，否则点了勾选框又被跳走。
    /// </summary>
    private void Window_Activated(object? sender, EventArgs e)
    {
        try
        {
            if (!IsLoaded || !IsActive) return;

            var f = Keyboard.FocusedElement;
            if (f is TextBox || f is PasswordBox) return;                 // 已经在一个输入框里（含密码明文框）
            if (f is System.Windows.Controls.Primitives.ButtonBase) return; // 自己点过的按钮/勾选框，尊重用户
            if (f is System.Windows.Controls.Primitives.ToggleButton) return;

            FocusTarget();
        }
        catch
        {
            // 补焦点失败不影响登录
        }
    }

    // ---------------- 协议勾选（关键规则） ----------------

    /// <summary>「使用协议」勾选状态变化：不勾就不让点登录。</summary>
    private void TermsChk_Changed(object sender, RoutedEventArgs e)
    {
        // 见 UpdateLoginEnabled 的说明：默认勾选会让本事件在 XAML 解析途中就触发，
        // 此时 MsgText 等字段可能还没建好，必须容错。
        if (MsgText != null && TermsChk != null && TermsChk.IsChecked == true)
            MsgText.Text = "";   // 勾上后清掉"请先同意协议"的提示

        UpdateLoginEnabled();
    }

    /// <summary>登录按钮可用性 = 已同意协议 且 不在验证中。</summary>
    private void UpdateLoginEnabled()
    {
        // ⚠️ v78 关键：协议改成【默认勾选】（XAML 里 IsChecked="True"）之后，
        //    Checked 事件会在 InitializeComponent() 解析 XAML 的过程中就触发，
        //    那一刻窗口后面的控件字段（BtnLogin / MsgText 等）还全是 null，
        //    直接解引用会抛 NullReferenceException，导致整个登录窗加载失败、程序起不来。
        //    所以这里一律先做 null 判断：谁还没建好就跳过，等 Window_Loaded 里再统一刷一次。
        if (BtnLogin == null) return;

        bool agreed = TermsChk != null && TermsChk.IsChecked == true;
        BtnLogin.IsEnabled = agreed && !_busy;
        BtnLogin.Opacity = BtnLogin.IsEnabled ? 1.0 : 0.6;
    }

    /// <summary>点《使用协议》→ 弹窗看全文（合规上必须能查阅）。</summary>
    private void TermsLink_Click(object sender, MouseButtonEventArgs e)
    {
        e.Handled = true;   // 别让点击穿透到外层 CheckBox（否则点链接会顺带勾上）

        var dlg = new TermsDialog { Owner = this };
        dlg.ShowDialog();
    }

    // ---------------- 输入交互 ----------------

    private void UserBox_GotFocus(object sender, RoutedEventArgs e)
    {
        MarkField(UserBoxBorder, true);
        ShowKeypad(KeyTarget.User);
    }

    private void UserBox_LostFocus(object sender, RoutedEventArgs e)
    {
        MarkField(UserBoxBorder, false);
        HideKeypadIfFocusLeft();
    }

    private void PwdBox_GotFocus(object sender, RoutedEventArgs e)
    {
        MarkField(PwdBoxBorder, true);
        ShowKeypad(KeyTarget.Pwd);
    }

    private void PwdBox_LostFocus(object sender, RoutedEventArgs e)
    {
        MarkField(PwdBoxBorder, false);
        HideKeypadIfFocusLeft();
    }

    /// <summary>
    /// 输入框的焦点高亮 —— 走**主题色**（v104 顺手修的）：原来这里是写死的橙色 + 浅灰 #DCE0E6，
    /// 白色主题下没问题，暗色主题上那条浅灰边框亮得刺眼。
    /// </summary>
    private static void MarkField(Border? box, bool on)
    {
        if (box == null) return;
        box.SetResourceReference(Border.BorderBrushProperty, on ? "Brand" : "LineC");
    }

    /// <summary>
    /// 焦点离开输入框 → 收键盘；但**两个输入框都没焦点了**才收。
    ///
    /// 为什么不能直接在 LostFocus 里收：从工号框点到密码框时事件顺序是
    ///   新框 GotFocus（弹键盘）→ 旧框 LostFocus（无脑收的话，刚弹出的键盘立刻又被收掉，
    ///   表现就是"点密码框没反应"）。排到 Input 优先级、等焦点切换完成再判断就不会误收。
    /// </summary>
    private void HideKeypadIfFocusLeft()
    {
        Dispatcher.BeginInvoke(new Action(() =>
        {
            if (UserBox.IsKeyboardFocusWithin) return;
            if (PwdBox.IsKeyboardFocusWithin) return;
            if (_pwdPlain != null && _pwdPlain.IsKeyboardFocusWithin) return;
            HideKeypad();
        }), DispatcherPriority.Input);
    }

    private void BtnEye_Click(object sender, RoutedEventArgs e)
    {
        _pwdRevealed = !_pwdRevealed;
        if (_pwdRevealed)
        {
            // PasswordBox 不支持明文显示，简单起见：切成一个同步的 TextBox 覆盖在上面
            RevealPassword();
        }
        else
        {
            HidePassword();
        }
    }

    private TextBox? _pwdPlain;

    private void RevealPassword()
    {
        if (_pwdPlain == null)
        {
            var parent = (Grid)PwdBox.Parent;
            _pwdPlain = new TextBox
            {
                BorderThickness = new Thickness(0),
                Background = Brushes.Transparent,
                FontSize = 20,
                Foreground = new SolidColorBrush(Color.FromRgb(0xF0, 0xF4, 0xFC)),
                CaretBrush = new SolidColorBrush(Color.FromRgb(0x5B, 0x8C, 0xFF)),
                VerticalContentAlignment = VerticalAlignment.Center,
                Margin = new Thickness(12, 0, 4, 0),
                MaxLength = 32
            };
            _pwdPlain.KeyDown += Input_KeyDown;
            // v1.5.1：明文框同样放开字母（原来这里挂的是纯数字过滤，切到明文反而限制更多）
            // v104：明文框也要参与「点它弹键盘 / 焦点走开收键盘」，否则点了眼睛之后键盘就失灵了
            _pwdPlain.GotFocus += (_, _) => { MarkField(PwdBoxBorder, true); ShowKeypad(KeyTarget.Pwd); };
            _pwdPlain.LostFocus += (_, _) => HideKeypadIfFocusLeft();
            Grid.SetColumn(_pwdPlain, 1);
            parent.Children.Add(_pwdPlain);
        }
        _pwdPlain.Text = PwdBox.Password;
        _pwdPlain.Visibility = Visibility.Visible;
        PwdBox.Visibility = Visibility.Collapsed;
        _pwdPlain.Focus();
        _pwdPlain.CaretIndex = _pwdPlain.Text.Length;
        BtnEye.Content = "\uE7B3";   // 眼睛（已显示）
    }

    private void HidePassword()
    {
        if (_pwdPlain != null)
        {
            PwdBox.Password = _pwdPlain.Text;   // 同步回 PasswordBox
            _pwdPlain.Visibility = Visibility.Collapsed;
        }
        PwdBox.Visibility = Visibility.Visible;
        PwdBox.Focus();
        BtnEye.Content = "\uE7B3";
    }

    /// <summary>取当前密码（兼容"眼睛"切换后的两种载体）。</summary>
    private string CurrentPassword =>
        _pwdPlain != null && _pwdPlain.Visibility == Visibility.Visible
            ? _pwdPlain.Text
            : PwdBox.Password;

    /// <summary>输入框回车 = 直接登录。</summary>
    private void Input_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Enter) return;
        e.Handled = true;

        // v1.7.11（需求方 2026-12-28）：工号框里按回车 = 跳到密码框，不再直接登录。
        //   收银员输完工号顺手回车，就该开始打密码，省得回头再点一下密码框；
        //   密码框里按回车才是「登录」（原来的行为保持不变）。
        //   例外：密码已经有值（记住密码的老机器），回车就是登录 —— 别让人多按一下。
        if (sender == UserBox && CurrentPassword.Length == 0)
        {
            PwdBox.Focus();
            return;
        }

        _ = DoLoginAsync();
    }

    /// <summary>Esc 关窗口（退出程序）。</summary>
    private void Window_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape)
        {
            e.Handled = true;
            Close();
        }
    }

    // ---------------- 登录 ----------------

    private void BtnLogin_Click(object sender, RoutedEventArgs e) => _ = DoLoginAsync();

    private async System.Threading.Tasks.Task DoLoginAsync()
    {
        if (_busy) return;

        // 双保险：即便按钮被绕过，这里也再拦一道
        if (TermsChk.IsChecked != true)
        {
            MsgText.Foreground = new SolidColorBrush(Color.FromRgb(0xE5, 0x48, 0x4D));
            MsgText.Text = "请先阅读并勾选《使用协议》后再登录";
            return;
        }

        var user = UserBox.Text.Trim();
        var pwd = CurrentPassword;

        if (user.Length == 0) { Warn("请输入工号"); UserBox.Focus(); return; }
        if (pwd.Length == 0) { Warn("请输入密码"); PwdBox.Focus(); return; }

        _busy = true;
        MsgText.Foreground = new SolidColorBrush(Color.FromRgb(0x8A, 0x8F, 0x99));
        MsgText.Text = "";
        BusyText.Visibility = Visibility.Visible;
        BtnLogin.Content = "登录中…";
        UpdateLoginEnabled();

        try
        {
            var r = await LoginService.VerifyAsync(user, pwd);

            if (!r.Ok)
            {
                // v96 设备日志：登录失败也留痕（有人拿工号试密码 / 后台账号配错了，都查得到）
                Data.FileLog.Device("收银员登录失败", user + "：" + r.Message + "（" + r.Source + "）");
                Warn(r.Message);
                // 密码留着让用户改，清空更好用（收银台场景重试为主）
                if (_pwdPlain != null && _pwdPlain.Visibility == Visibility.Visible) _pwdPlain.Text = "";
                else PwdBox.Password = "";
                FocusTarget();
                return;
            }

            // 成功：记住工号（绝不记密码）
            if (RememberChk.IsChecked == true) LoginService.SaveRememberedUser(user);
            else LoginService.ClearRememberedUser();

            LoggedInUser = user;
            LoginSource = r.Source;

            // v1.0.05：后台返回的门店信息回写本地 —— 老板在后台把门店名/类型改了、
            // 或者后台按编码重新归属了这台机，收银台登录一次就跟上，不用重装。
            if (r.ShopCode.Length > 0 || r.ShopName.Length > 0)
            {
                try { AppConfig.SaveShopBinding(r.ShopCode, r.ShopName, r.ShopType); }
                catch { /* 存不下不影响登录 */ }
            }

            // v79：把工号 / 角色 / 权限交给主界面（主界面据此决定哪些功能可点）
            Session.Code = r.Code.Length > 0 ? r.Code : user;
            Session.Name = r.DisplayName;
            Session.Role = r.Role;
            Session.RoleName = r.RoleName;
            Session.Source = r.Source;
            Session.Perms = r.Perms;

            // v94 收银日志：谁在什么时候登上了这台机（防作弊的基本盘 —— 先把"人"定下来）
            Data.LogStore.Write(MiLiCashier.Models.LogAct.UserLogin,
                $"收银员登录：{Session.Code} {Session.Name}（{Session.RoleName} · {Session.Source} 校验）",
                goodsName: Session.Name);

            // v96 设备日志：登录成功 = 这台机开始营业，把版本 / 门店 / 设备一起记下来
            Data.FileLog.Device("收银员登录成功",
                Session.Code + " " + Session.Name + "（" + Session.RoleName + " · " + r.Source + " 校验）"
                + " | 门店=" + (AppConfig.Backend.ShopName ?? "") + "(" + (AppConfig.Backend.ShopCode ?? "") + ")"
                + " | 设备=" + Data.OrderUploader.DeviceNo
                + " | 版本=" + LoginConfig.ClientVersion
                + " | 后台=" + (AppConfig.Backend.Url ?? ""));

            // v85：登录成功 → 后台查一次有没有新版本，有就静默下载（纯后台线程，
            // 不拖慢进主界面；下载失败/断网都当没这回事，下次登录再试）。
            // v1.0.102：同时拉权限（/pos/perms），写入 Session.Perms，影响主界面按钮显隐。
            _ = System.Threading.Tasks.Task.Run(async () =>
            {
                try { await Data.UpdateService.CheckAndDownloadAsync(); }
                catch { /* 升级是锦上添花，任何异常都不许影响收银 */ }
            });

            // ★ 权限必须在进主界面之前拉齐。
            //   原先是丢进上面的后台线程，和 MainWindow.ApplyPermissions 抢跑：
            //   主界面先按登录返回的大类权限（店长/收银员）把按钮建好，服务端下发的
            //   29 项细权后到，也没人重算 —— 结果就是"收银员照样看得见改价/打折"。
            //   这里同步等（最多 3 秒），失败只保留登录时的大类权限，绝不卡住开店。
            try
            {
                await System.Threading.Tasks.Task.Run(() => Data.PermsStore.Refresh(Session.Role))
                    .WaitAsync(TimeSpan.FromSeconds(3));
            }
            catch { /* 拉不到就按登录返回的权限走，不拦开店 */ }

            MsgText.Foreground = new SolidColorBrush(Color.FromRgb(0x21, 0xA3, 0x66));
            MsgText.Text = r.Message + "（" + r.RoleName + " · " + r.Source + "校验）";

            // 稍微停一下让用户看到"登录成功"，再进主界面
            await System.Threading.Tasks.Task.Delay(320);

            DialogResult = true;
            Close();
        }
        catch (Exception ex)
        {
            Data.FileLog.ErrorLog("登录过程", ex, "工号=" + user);
            Warn("登录失败：" + ex.Message);
        }
        finally
        {
            _busy = false;
            BusyText.Visibility = Visibility.Collapsed;
            BtnLogin.Content = "登 录";
            UpdateLoginEnabled();
        }
    }

    private void Warn(string msg)
    {
        MsgText.Foreground = new SolidColorBrush(Color.FromRgb(0xE5, 0x48, 0x4D));
        MsgText.Text = msg;
    }

    // ---------------- 无边框窗口拖动 / 关闭 ----------------

    private void TitleBar_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        // v104：整页铺满时**不给拖** —— 拖一下就把全屏窗口挪走，登录框可能整个跑到屏幕外，
        //       收银机上没有第二个窗口能把它拉回来（客户现场就是"登录页不见了"）。
        if (ScreenKiosk.IsFilled(this)) return;

        if (e.ButtonState == MouseButtonState.Pressed) DragMove();
    }

    /// <summary>点 ✕ 直接退出程序（不登录就不进收银台，见 App.ShowLoginThenMain）。</summary>
    private void BtnClose_Click(object sender, RoutedEventArgs e) => Close();

    // ---------------- 截图 / 自检钩子（--shot 模式用，见 App.RunShotMode） ----------------

    /// <summary>截图用：焦点给「登 录」—— 拍"干干净净的登录页"那张（v1.0.72 键盘常驻，不再有收起动作）。</summary>
    internal void ShotShowIdle()
    {
        BtnLogin.Focus();
    }

    /// <summary>
    /// 截图用（v1.5.1）：往工号和密码里塞字母 + 数字。
    /// 钉的是「账号密码允许字母」这条 —— 之前 PreviewTextInput 把字母全拦了，静态图看不出来，
    /// 拍一张带字母的登录页 + 自检里读一次 Text/Password 才是可复现的证据。
    /// </summary>
    internal void ShotTypeLetters()
    {
        UserBox.Text = "admin";
        UserBox.CaretIndex = UserBox.Text.Length;
        PwdBox.Password = "Abc123";
        ShowKeypad(KeyTarget.User);
    }

    /// <summary>自检用（v1.5.1）：工号框 / 密码框此刻的内容，验证字母没被吞。</summary>
    internal string ShotTypedText => "user=" + UserBox.Text + " pwd=" + PwdBox.Password;

    /// <summary>
    /// 截图用：模拟"点一下工号框"。
    /// v1.0.72：键盘常驻，这一步只是把焦点给工号框、让标题切到"在输入：工号 / 账号"。
    /// </summary>
    internal void ShotFocusUser()
    {
        UserBox.Focus();
        ShowKeypad(KeyTarget.User);
    }

    /// <summary>
    /// 自检用：键盘此刻在给谁输入（钉 v1.0.72「键盘常驻、标题跟着输入框变」这条规矩）。
    /// 旧版这里报的是 visible/hidden，v1.0.72 起键盘不再隐藏，就改成报标题文案。
    /// </summary>
    internal string KeypadState =>
        KeypadTitle == null ? "(null)" : (KeypadTitle.Text ?? "(空)");

    /// <summary>自检用：键盘当前对着哪个框。</summary>
    internal string KeypadTargetText => _keyTarget == KeyTarget.User ? "工号" : "密码";

    /// <summary>自检用：键盘上的键（按顺序）—— 钉 1~9 / 0 / 退格 / 清空一个不少、没有多余的。</summary>
    internal string KeypadKeysText
    {
        get
        {
            var sb = new StringBuilder();
            if (KeypadGrid == null) return "";
            foreach (var child in KeypadGrid.Children)
            {
                if (child is not Button b) continue;
                if (sb.Length > 0) sb.Append(',');
                sb.Append(b.Content as string ?? "");
            }
            return sb.ToString();
        }
    }

    /// <summary>自检用：工号框是否真的拿到了键盘焦点（Focus 在无头会话里可能不生效）。</summary>
    internal bool ShotUserFocused => UserBox.IsKeyboardFocusWithin;

    /// <summary>自检用：窗口此刻的矩形（钉"整页铺满 = 显示器整屏"）。</summary>
    internal string ShotWindowRect =>
        $"{Left:0},{Top:0},{Width:0},{Height:0}";

    private void Root_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        // 点空白处取消焦点，避免光标一直闪
        Keyboard.ClearFocus();
    }

    // ---------------- 服务器设置（v83） ----------------

    /// <summary>
    /// 换服务器 / 换域名 / 换门店：打开装机向导重填「服务器地址 + 门店编号」。
    /// 以前要改 appsettings.json（远程指导客户改 JSON 极其痛苦），现在点一下就行。
    /// 改完不重启也生效 —— AppConfig 的内存值在 SetupWindow 保存时就同步更新了。
    /// ⚠️ 2026-12-26：向导里已经没有「仅本机使用」这个出口了，点「确定」= 一定连着后台。
    /// </summary>
    private void BtnServer_Click(object sender, RoutedEventArgs e)
    {
        var setup = new SetupWindow { Owner = this };
        if (setup.ShowDialog() != true) return;

        MsgText.Foreground = new SolidColorBrush(Color.FromRgb(0x21, 0xA3, 0x66));
        MsgText.Text = "已连接到 " + AppConfig.Backend.Url + "　·　门店 " + (AppConfig.Backend.ShopCode ?? "");

        // 后台换了：品牌图、登录提示、收银员账号都得按新后台重新取
        _ = RefreshBrandAsync();
    }
}
