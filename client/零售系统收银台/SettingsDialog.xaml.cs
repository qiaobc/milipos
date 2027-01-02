using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;   // v112：主题色预览卡要现造 SolidColorBrush
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 「常用设置」弹窗（需求方 v73 需求：商品字段宽度允许自定义，把常用设置都收进来）。
///
/// v111 重做为**双栏**：左侧分类导航（外观 / 收银 / 快捷键设置 / 打印小票 / 系统），
/// 右侧是该分类的内容区。原有卡片全部保留、绑定一个没动，只是换了容器。
///
/// 收进来的都是**真正天天要调**的项：
///   · 商品选择区：商品块大小 / 字号 / 显示什么（售价、单位规格、自编码）
///   · 本单列表：五个列的列宽 + 列表字号（列宽也能直接在表头上拖，程序退出时自动记住）
///   · 收银习惯：收款后是否自动开下一单、录入后是否自动选中该行、要不要显示快捷键提示
///   · 快捷键设置（v111）：字母键总开关 + 各功能键捕获 / 判重
///   · 打印小票（v111）：自动打印 / 纸宽 / 模板 / 份数 / 页脚 / 二维码 + 实时预览
///
/// 全部只影响"看着顺不顺手"，不碰任何金额计算；数值超范围会自动夹回安全区间。
/// </summary>
public partial class SettingsDialog : Window
{
    /// <summary>点「保存并应用」后生效的设置（取消时不用它）。</summary>
    public UiSettings Result { get; private set; }

    /// <summary>
    /// v1.2.7：在设置里点了「修改密码 / 班中离机 / 交班」之后要接着做的事。
    /// 这三件事都不能在设置窗里跑（密码窗、锁屏、交班窗都要主界面配合），
    /// 所以设置窗先把自己关掉、把动作名交回 MainWindow，由它弹对应的窗。
    /// 空 = 只是普通保存。
    /// </summary>
    public string PendingAction { get; private set; } = "";

    /// <summary>v101：当前选中的界面主题。点卡片就立即换（不等「保存」）—— 换色这种事当场看到才算数。</summary>
    private string _theme = ThemeManager.Dark;

    // v112：主题色（叠在明暗之上的那一层）。跟 _theme 同样的规矩：
    // 点卡片时立刻生效，但只有点「保存并应用」才落盘。
    private string _accent = AccentManager.Mint;

    /// <summary>v105：购物车是否放左边。卡片上选的，点「保存并应用」后主界面生效。</summary>
    private bool _cartOnLeft;
    /// <summary>打开设置窗时「抹零规则」的原始档位：保存时只有真改过才标 RoundTouched（v1.3.0）</summary>
    private int _roundInit;

    /// <summary>v1.0.66：副屏配色（orange / green）。卡片上选的，点「保存并应用」后生效。</summary>
    private string _screenPal = "orange";

    /// <summary>
    /// v111：快捷键的**工作副本**。
    ///
    /// ★ 为什么不用传入的 <see cref="Result"/> 直接写：MainWindow 把它的活动设置对象
    ///   <c>_ui</c> 整个传进来（OpenSettings：<c>new SettingsDialog(_ui)</c>），<see cref="Result"/>
    ///   和主界面是**同一个引用**。要是在这里直接改 Result 的快捷键字段，等于还没点保存
    ///   就把主界面的字母键改了，按取消也救不回来。所以快捷键的增删改全落在这个私有副本上，
    ///   只有「保存并应用」才把副本合进 <see cref="Result"/>。
    /// </summary>
    private readonly UiSettings _hk = new();

    /// <summary>v111：正在捕获按键的功能 id；null = 不在捕获中。</summary>
    private string? _capId;

    /// <summary>v111：当前选中的分类（供自检 ShotRead 读）。</summary>
    private string _currentCat = "appearance";

    /// <summary>v111：六个快捷键 id（恢复默认 / 落盘时遍历用）。</summary>
    private static readonly string[] HotkeyIds =
        { HotKeys.Member, HotKeys.Hold, HotKeys.Goods, HotKeys.Work, HotKeys.Prize, HotKeys.Settle };

    /// <summary>
    /// v1.0.17（需求方 2026-12-18）：这台机商品区**最多**能放几列几行。
    ///
    /// MainWindow.OpenSettings 在弹窗前按实际商品区尺寸算好塞进来（<see cref="MainWindow.GetGoodsGridLimits"/>），
    /// 这里只负责「显示给用户看 + 保存时夹住」。默认 8×8 = 1920×1080 全屏的上限，
    /// 截图 / 自检模式那种没有主窗口的场景也够用。
    /// </summary>
    public static int LimitCols { get; set; } = 8;
    public static int LimitRows { get; set; } = 8;

    public SettingsDialog(UiSettings current)
    {
        InitializeComponent();
        Ime.Disable(this);   // 只有数字框，关掉中文输入法（数字被组进候选框的坑）
        Result = current ?? new UiSettings();
        // v1.0.17：本机商品区能放几列几行（MainWindow.OpenSettings 调之前会先算好塞进来）
        GoodsGridHint.Text = $"这台机按当前屏幕最多放 {LimitCols} 列 × {LimitRows} 行（卡片最小 110 像素宽、三行文字高）；填超了只收到这个上限。";
        // ★ 以「当前实际生效的主题」为准，而不是存档里那个值。
        //   正常情况两者一样（启动时就是按存档铺的肤）。不一致只有两种情形：
        //   ① 刚点了卡片换肤、还没点保存就关掉再打开 —— 这时界面确实是新主题，
        //      标在旧主题上就是骗人；② 截图模式用 --theme= 强制换肤 ——
        //      按存档走的话，出一张"亮色界面 + 标着暗色正在使用"的图，看着像功能坏了。
        _theme = ThemeManager.Current;
        // v112 主题色：跟 _theme 同理，取「界面当下真正在用的」而不是存档里的值
        // （刚点完卡片就关窗口这种情形下，存档还是旧的）。
        _accent = ThemeManager.Accent;
        Fill(Result);
        FillAbout();         // v86：关于本机（软件信息 + 版权 + 技术支持）
        InitAutoUpdateChk(); // v1.7.4：关于本机里的「以后自动升级」勾选回填
        FillShopBinding();   // v1.0.05：门店绑定（收银台输入门店编码）
        FillLogInfo();       // v96：日志与诊断（目录 / 统计 / 上传开关状态）
        FillThemeCards();    // v101：界面主题（暗色 / 白色）+ v112 主题色卡片
        FillScreen(Result);  // v1.0.66：顾客副屏（启用 / 配色 / 显示内容）
        FillPay();           // v1.0.18：移动支付（巨彩付参数 / 状态 / 测试连通）
        FillAccount();       // v1.2.7：账号与班次（当前登录 / 改密码 / 离机 / 交班）
        ApplyNavPerms();     // v1.2.7：没有「系统设置」权限的收银员，只留账号与班次一页

        // v111：快捷键工作副本（从 Result 拷过来，不碰 Result 本身）
        _hk.LetterKeysOn = Result.LetterKeysOn;
        _hk.KeyMember = Result.KeyMember;
        _hk.KeyHold   = Result.KeyHold;
        _hk.KeyGoods  = Result.KeyGoods;
        _hk.KeyWork   = Result.KeyWork;
        _hk.KeyPrize  = Result.KeyPrize;
        _hk.KeySettle = Result.KeySettle;
        LetterKeysOnChk.IsChecked = _hk.LetterKeysOn;
        BuildHotkeyList();

        // v111：打印小票（从 Result 拷到控件 + 刷一次预览）
        FillPrint(Result);

        SelectCategory("account");   // v1.2.7：默认停在「账号与班次」—— 点顶栏齿轮进来第一眼就是账号 / 交班
    }

    // ---------------- v1.2.7：账号与班次 ----------------

    /// <summary>把"当前谁在收银"填进页面：工号姓名、角色、门店、本机名。</summary>
    private void FillAccount()
    {
        try
        {
            var name = (Session.Name ?? "").Trim();
            var code = (Session.Code ?? "").Trim();
            var who = name.Length > 0 ? name : code;
            if (who.Length == 0) who = "（未登录）";
            if (name.Length > 0 && code.Length > 0) who += "（工号 " + code + "）";
            AcctUserText.Text = who;

            var role = (Session.RoleName ?? "").Trim();
            AcctRoleText.Text = role.Length > 0 ? role : "—";

            var shopName = (AppConfig.Backend.ShopName ?? "").Trim();
            var shopCode = (AppConfig.Backend.ShopCode ?? "").Trim();
            if (shopName.Length == 0 && shopCode.Length == 0)
                AcctShopText.Text = "未绑定门店（流水记到后台默认门店，可在「门店与系统」里绑定）";
            else
            {
                var s = shopName.Length > 0 ? shopName : "（门店名待后台返回）";
                if (shopCode.Length > 0) s += "　编码 " + shopCode;
                AcctShopText.Text = s;
            }

            AcctHostText.Text = Environment.MachineName
                              + (string.IsNullOrWhiteSpace(AppConfig.Backend.Url) ? "　·　本机模式（未连后台）" : "　·　已连后台");

            NavVerText.Text = "版本 " + BuildInfo.Version + " · 构建 " + BuildInfo.BuildNo;
        }
        catch
        {
            // 说明性内容，取不到也不影响设置
        }
    }

    /// <summary>
    /// v1.2.7：导航按权限收。
    /// 收银员（pos:settings 没开）以前连设置按钮都看不到，可「改密码 / 班中离机 / 交班」
    /// 恰恰是他们每天要用的 —— 所以设置窗对所有人开，但只给他们「账号与班次」这一页；
    /// 外观 / 收银 / 打印 / 移动支付 / 副屏 / 系统 这些配置页仍要「系统设置」权限。
    /// </summary>
    private void ApplyNavPerms()
    {
        if (Session.Perms.Settings) return;
        // 截图模式放行：摆拍要看到完整左侧分类（无权限账号实际看不到这些页，不影响真实运行）
        if (App.IsShotMode) return;
        foreach (var b in new[] { NavAppearance, NavCashier, NavHotkey, NavPrint, NavPay, NavScreen, NavSystem, NavDevice })
            b.Visibility = Visibility.Collapsed;
        foreach (var t in new[] { NavGroupHw, NavGroupPay, NavGroupOther })
            t.Visibility = Visibility.Collapsed;

        /* v1.2.8：只给一页看，就别把"能改全部设置"的按钮留在下面 ——
           否则收银员点「恢复默认 → 保存并应用」会把全校的主题 / 打印 / 副屏一次性刷回默认，
           等于绕过「系统设置」权限。收银员在这页只用「修改密码 / 班中离机 / 交班」三个按钮。 */
        ResetBtn.Visibility = Visibility.Collapsed;
        OkBtn.Visibility = Visibility.Collapsed;
        // 「关于本机」原本跳「门店与系统」页（含绑门店 / 服务器设置），无权限时不给这条口子
        AcctAboutBtn.Visibility = Visibility.Collapsed;
        AcctAboutHint.Text = "当前账号只有本页权限。版本号在左下角，后台地址与技术支持请找店长或管理员。";
    }

    /// <summary>改密码 / 离机 / 交班：先按正常流程保存设置，再把动作交回主界面。</summary>
    private void DoAccountAction(string action)    {
        PendingAction = action;
        if (!CommitSettings()) { PendingAction = ""; return; }
        DialogResult = true;
        Close();
    }

    private void AcctPwd_Click(object sender, RoutedEventArgs e) => DoAccountAction("pwd");
    private void AcctAway_Click(object sender, RoutedEventArgs e) => DoAccountAction("away");
    private void AcctShift_Click(object sender, RoutedEventArgs e) => DoAccountAction("shift");
    private void AcctAbout_Click(object sender, RoutedEventArgs e) => SelectCategory("system");

    // ---------------- 左侧分类导航（v111） ----------------

    /// <summary>
    /// 点导航按钮切分类：只让对应的内容面板可见，其余折叠；同时高亮当前项。
    /// 高亮用 SetResourceReference 拿主题色，换肤时自动跟着变（和主题卡同思路）。
    /// </summary>
    private void Nav_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement fe && fe.Tag is string key) SelectCategory(key);
    }

    private void SelectCategory(string key)
    {
        PanelAccount.Visibility    = key == "account"    ? Visibility.Visible : Visibility.Collapsed;
        PanelAppearance.Visibility = key == "appearance" ? Visibility.Visible : Visibility.Collapsed;
        PanelCashier.Visibility    = key == "cashier"    ? Visibility.Visible : Visibility.Collapsed;
        PanelHotkey.Visibility     = key == "hotkey"     ? Visibility.Visible : Visibility.Collapsed;
        PanelPrint.Visibility      = key == "print"      ? Visibility.Visible : Visibility.Collapsed;
        PanelScreen.Visibility     = key == "screen"     ? Visibility.Visible : Visibility.Collapsed;
        PanelPay.Visibility        = key == "pay"        ? Visibility.Visible : Visibility.Collapsed;
        PanelSystem.Visibility     = key == "system"     ? Visibility.Visible : Visibility.Collapsed;
        PanelDevice.Visibility     = key == "device"     ? Visibility.Visible : Visibility.Collapsed;
        _currentCat = key;

        SetNavActive(NavAccount,    key == "account");
        SetNavActive(NavAppearance, key == "appearance");
        SetNavActive(NavCashier,    key == "cashier");
        SetNavActive(NavHotkey,     key == "hotkey");
        SetNavActive(NavPrint,      key == "print");
        SetNavActive(NavScreen,     key == "screen");
        SetNavActive(NavPay,        key == "pay");
        SetNavActive(NavSystem,     key == "system");
        SetNavActive(NavDevice,     key == "device");

        // v1.2.7：右侧顶部标题跟着分类换（每页先说清"这一页管什么"）
        switch (key)
        {
            case "account":
                PageTitleText.Text = "账号与班次";
                PageDescText.Text = "谁在收银、改密码、班中离机锁屏、交班结账，都在这页。";
                break;
            case "appearance":
                PageTitleText.Text = "外观与主题";
                PageDescText.Text = "界面主题、主题色、商品块大小和商品卡上显示什么。改完立刻看到效果。";
                break;
            case "cashier":
                PageTitleText.Text = "收银习惯";
                PageDescText.Text = "加购后是否自动选中、多购物车、扫码建档、提示音、语音播报这些收银台行为。";
                break;
            case "hotkey":
                PageTitleText.Text = "快捷键";
                PageDescText.Text = "每个功能按哪个键由你定；改完底栏的键帽和提示会一起变。";
                break;
            case "print":
                PageTitleText.Text = "打印小票";
                PageDescText.Text = "纸宽（58 / 80mm）、模板、份数、页脚与二维码，以及打印机 / LPT 端口。";
                break;
            case "screen":
                PageTitleText.Text = "顾客副屏";
                PageDescText.Text = "第二块屏给顾客看什么：金额、会员、推荐商品与配色。";
                break;
            case "pay":
                PageTitleText.Text = "移动支付";
                PageDescText.Text = "巨彩付商户参数、微信 / 支付宝的“记录收款码”开关。这里没配好，结算页那几格就是灰的。";
                break;
            case "device":
                PageTitleText.Text = "硬件外设";
                PageDescText.Text = "小票打印机与钱箱、串口客显、电子秤取重、扫码枪和读卡器 —— 装新店时在这一页挨个点一下就能验完。";
                break;
            default:
                PageTitleText.Text = "门店与系统";
                PageDescText.Text = "门店绑定、日志与诊断、关于本机、检测升级。";
                break;
        }

        MainScroll.ScrollToTop();
        // 页面里有焦点框（窗口 Loaded 时聚焦"商品块宽度"）—— 切分类后焦点还留在那一页，
        // WPF 会把滚动条拉回去，新页一打开就停在半腰（第一屏卡片被切掉一半）。
        // 等这一轮布局跑完再滚一次顶，保证每页都是从最上面开始看。
        Dispatcher.BeginInvoke(new Action(() =>
        {
            try { MainScroll.ScrollToTop(); } catch { /* 窗口已关就算了 */ }
        }), System.Windows.Threading.DispatcherPriority.Background);
    }

    private static void SetNavActive(Button btn, bool active)
    {
        btn.SetResourceReference(Control.BackgroundProperty, active ? "BgCell" : "Transparent");
        btn.SetResourceReference(Control.ForegroundProperty, active ? "Brand" : "TxtDim");
        btn.SetResourceReference(Control.BorderBrushProperty, active ? "Brand" : "Transparent");
        btn.FontWeight = active ? FontWeights.SemiBold : FontWeights.Normal;
    }

    // ---------------- 快捷键设置（v111） ----------------

    /// <summary>
    /// 动态生成快捷键列表：每个功能一行（功能名 + 当前键键帽 + 修改/下拉）。
    /// 「修改」按钮走按键捕获；结算键用下拉（只允许回车 / 空格），避免和"回车=保存"打架。
    /// </summary>
    private void BuildHotkeyList()
    {
        HotkeyList.Children.Clear();
        foreach (var it in HotKeys.All(_hk))
        {
            var row = new Grid { Margin = new Thickness(0, 0, 0, 8) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            var name = new TextBlock
            {
                Text = it.Name,
                FontSize = 14,
                VerticalAlignment = VerticalAlignment.Center,
            };
            name.SetResourceReference(TextBlock.ForegroundProperty, "TxtMain");
            Grid.SetColumn(name, 0);

            var cap = new Border
            {
                Style = (Style)FindResource("KeyCap"),
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(0, 0, 12, 0),
            };
            var capText = new TextBlock
            {
                Text = KeyLabel(it.Id, it.Key),
                FontSize = 14,
                FontWeight = FontWeights.Bold,
                HorizontalAlignment = HorizontalAlignment.Center,
            };
            capText.SetResourceReference(TextBlock.ForegroundProperty, "Brand");
            cap.Child = capText;
            Grid.SetColumn(cap, 1);

            FrameworkElement action;
            if (it.Id == HotKeys.Settle)
            {
                // 结算键：下拉（回车 / 空格）。Clean 也兜底归到这两个，但下拉更直观、且不和"回车=保存"冲突。
                var cb = new ComboBox
                {
                    Width = 124,
                    Height = 32,
                    FontSize = 13.5,
                    Cursor = Cursors.Hand,
                    Tag = HotKeys.Settle,
                };
                cb.Items.Add(new ComboBoxItem { Content = "回车 Enter", Tag = "Enter" });
                cb.Items.Add(new ComboBoxItem { Content = "空格 Space", Tag = "Space" });
                cb.SelectedIndex = it.Key == "Space" ? 1 : 0;
                cb.SelectionChanged += SettleCombo_Changed;
                action = cb;
            }
            else
            {
                // 字母键：按钮 + 按键捕获（触摸友好，点一下再按一次键）
                var btn = new Button
                {
                    Content = "修改",
                    Width = 84,
                    Height = 32,
                    FontSize = 13.5,
                    Cursor = Cursors.Hand,
                    Tag = it.Id,
                };
                btn.Style = (Style)FindResource("BtnGhost");
                btn.Click += (s, ev) => StartCapture(it.Id);
                action = btn;
            }
            Grid.SetColumn(action, 2);

            row.Children.Add(name);
            row.Children.Add(cap);
            row.Children.Add(action);
            HotkeyList.Children.Add(row);
        }
    }

    /// <summary>键帽显示：结算键 Enter→回车、Space→空格；字母键原样大写。</summary>
    private static string KeyLabel(string id, string key)
    {
        if (id == HotKeys.Settle) return key == "Space" ? "空格" : "回车";
        return key.Length == 0 ? "—" : key;
    }

    /// <summary>
    /// 开始捕获某功能的按键：把列表里所有「修改」按钮禁用（防止空格/回车又触发它自己），
    /// 提示用户按键，下一次 KeyDown 在窗口级 PreviewKeyDown 里拦截处理。
    /// </summary>
    private void StartCapture(string id)
    {
        _capId = id;
        SetHotkeyButtonsEnabled(false);
        HotkeyMsg.SetResourceReference(TextBlock.ForegroundProperty, "TxtDim");
        HotkeyMsg.Text = "请按新的按键（Esc 取消）";
        // 焦点移开按钮，避免空格/回车再激活它；PreviewKeyDown 在窗口级兜底拦截
        Keyboard.Focus(HotkeyList);
    }

    private void SetHotkeyButtonsEnabled(bool enabled)
    {
        foreach (var row in HotkeyList.Children.OfType<Grid>())
            foreach (var b in row.Children.OfType<Button>())
                b.IsEnabled = enabled;
    }

    /// <summary>
    /// 窗口级按键预览：捕获中时拦截下一次按键 —— 清洗、判重，合法才写入 <see cref="_hk"/>。
    /// 被占用给出明确提示（如「K 已被【会员】占用」），并继续等待按键，不退出捕获。
    /// </summary>
    protected override void OnPreviewKeyDown(KeyEventArgs e)
    {
        if (_capId != null)
        {
            e.Handled = true;   // 捕获中：吞掉一切按键，避免触发保存/关闭或其它控件
            if (e.Key == Key.Escape) { EndCapture(); HotkeyMsg.Text = "已取消修改"; return; }

            var raw = KeyToRaw(e.Key);
            if (raw == null)
            {
                HotkeyMsg.Text = "这个键用不了，请按一个 A~Z 字母键（结算键请按回车或空格）";
                return;
            }

            if (_capId == HotKeys.Settle)
            {
                var cleaned = HotKeys.Clean(HotKeys.Settle, raw);   // 强制归到 Enter / Space
                HotKeys.Set(_hk, HotKeys.Settle, cleaned);
                HotkeyMsg.SetResourceReference(TextBlock.ForegroundProperty, "Success");
                HotkeyMsg.Text = "结算键已设为：" + (cleaned == "Space" ? "空格" : "回车");
                EndCapture();
                return;
            }

            var letter = HotKeys.Clean(_capId, raw);   // 字母类：只留单个 A~Z
            if (letter.Length == 0)
            {
                HotkeyMsg.Text = "请按一个 A~Z 字母键";
                return;
            }
            if (!HotKeys.IsFree(_hk, _capId, letter))
            {
                var owner = ConflictOwner(letter);
                HotkeyMsg.SetResourceReference(TextBlock.ForegroundProperty, "Danger");
                HotkeyMsg.Text = letter + " 已被【" + owner + "】占用，请换一个字母";
                return;   // 继续捕获，让用户换键
            }
            HotKeys.Set(_hk, _capId, letter);
            HotkeyMsg.SetResourceReference(TextBlock.ForegroundProperty, "Success");
            HotkeyMsg.Text = "已设置：" + HotKeys.NameOf(_capId) + " = " + letter;
            EndCapture();
            return;
        }
        base.OnPreviewKeyDown(e);
    }

    /// <summary>捕获结束：清状态并用新键重建列表（新按钮默认可用）。</summary>
    private void EndCapture()
    {
        _capId = null;
        BuildHotkeyList();
    }

    /// <summary>把物理键转成原始字符：A~Z 字母、空格、回车；其余返回 null（不可用）。</summary>
    private static string? KeyToRaw(Key k)
    {
        if (k >= Key.A && k <= Key.Z) return k.ToString();
        if (k == Key.Space) return " ";
        if (k == Key.Enter) return "Enter";
        return null;
    }

    /// <summary>找某个字母当前被哪个功能占用（用于冲突提示）。</summary>
    private string ConflictOwner(string letter)
    {
        foreach (var it in HotKeys.All(_hk))
            if (it.Id != _capId && string.Equals(it.Key, letter, StringComparison.OrdinalIgnoreCase))
                return it.Name;
        return "";
    }

    private void SettleCombo_Changed(object sender, SelectionChangedEventArgs e)
    {
        if (sender is ComboBox cb && cb.SelectedItem is ComboBoxItem item)
        {
            var v = item.Tag as string;
            if (v == "Enter" || v == "Space") HotKeys.Set(_hk, HotKeys.Settle, v);
        }
    }

    private void LetterKeysOn_Changed(object sender, RoutedEventArgs e)
    {
        _hk.LetterKeysOn = LetterKeysOnChk.IsChecked == true;
    }

    private void BtnHotkeyReset_Click(object sender, RoutedEventArgs e)
    {
        _hk.LetterKeysOn = true;
        foreach (var id in HotkeyIds) HotKeys.Set(_hk, id, HotKeys.DefaultOf(id));
        LetterKeysOnChk.IsChecked = true;
        BuildHotkeyList();
        HotkeyMsg.SetResourceReference(TextBlock.ForegroundProperty, "Success");
        HotkeyMsg.Text = "已恢复默认快捷键";
    }

    // ---------------- 打印小票（v111） ----------------

    /// <summary>把打印相关字段从设置对象填进控件，并刷新模板说明 + 预览。</summary>
    private void FillPrint(UiSettings s)
    {
        AutoPrintChk.IsChecked = s.AutoPrintReceipt;
        SelectCombo(PrintWidthCombo, s.PrintWidth);
        FillTplCombo(s.PrintTemplate);          // v1.0.41：模板选项由后台下发决定
        SelectCombo(PrintCopiesCombo, s.PrintCopies.ToString());
        PrintQrChk.IsChecked = s.PrintQr;
        PrintFooterBox.Text = s.PrintFooter;

        // v1.3.0（需求方）：小票默认走后台，收银台只做微调 —— 开关关着就把后台那套直接铺上来
        PrintLocalOverrideChk.IsChecked = s.PrintLocalOverride;
        if (!s.PrintLocalOverride) ApplyBackendPrintToControls();
        ApplyPrintEditability();

        // ★ v1.0.108 打印通路 + 指定打印机 / LPT 端口
        // ★ v1.0.111 并口扩到 LPT1~LPT9 并逐个探测：现场机器多、端口不一定在第一口
        PrintLptPortCombo.Items.Clear();
        int found = 0;
        for (int i = 1; i <= 9; i++)
        {
            var port = "LPT" + i;
            bool ok = false;
            try { ok = ReceiptPrinter.PortReady(port); } catch { }
            if (ok) found++;
            PrintLptPortCombo.Items.Add(new ComboBoxItem
            {
                Content = ok ? port + "（已接设备）" : port,
                Tag = port,
            });
        }
        SelectCombo(PrintLptPortCombo, string.IsNullOrEmpty(s.PrintPort) ? "LPT1" : s.PrintPort);
        if (LptHint != null)
        {
            LptHint.Text = found > 0
                ? $"本机检测到 {found} 个并口上接着设备（见下拉里标「已接设备」的那几项）。"
                : "本机 LPT1~LPT9 都没探测到设备：台式机没并口很常见（可加 PCI/PCIe 并口卡）；USB 小票机请改用上面的驱动方式。";
        }

        // 先置下拉再设 RadioButton：PrintMode_Changed 会读这两个控件的可见性
        FillPrinterCombo(s.ReceiptPrinter);
        _fillingPrint = true;                    // 抑制 PrintMode_Changed 里那次提前刷新
        var pm = (s.PrintMode ?? "").Trim().ToLowerInvariant();
        PrintModeLpt.IsChecked = pm == "lpt";
        PrintModeDriver.IsChecked = pm == "driver";
        PrintModeAuto.IsChecked = pm != "lpt" && pm != "driver";
        _fillingPrint = false;
        ApplyPrintModeVisibility();

        UpdateTplHint();
        RefreshPreview();
    }

    /// <summary>回填/初始化标记：置 RadioButton 时别连带刷新预览（会拖慢设置窗打开）。</summary>
    private bool _fillingPrint;

    /// <summary>切换打印方式：驱动区与 LPT 区二选一显示。</summary>
    private void PrintMode_Changed(object sender, RoutedEventArgs e)
    {
        ApplyPrintModeVisibility();
        if (_fillingPrint) return;
        RefreshPreview();
    }

    private void ApplyPrintModeVisibility()
    {
        bool lpt = PrintModeLpt.IsChecked == true;
        bool auto = PrintModeAuto.IsChecked == true;
        // 自动：驱动那块也要能选（能用就用它），并口那块留着（驱动不可用时改走它）
        PrintLptBox.Visibility = lpt || auto ? Visibility.Visible : Visibility.Collapsed;
        PrintDriverBox.Visibility = lpt ? Visibility.Collapsed : Visibility.Visible;
        if (PrinterHint != null)
        {
            if (auto)
            {
                PrinterHint.Text = "自动：驱动这台是小票机就直接打；是 PDF/XPS/传真、或本机没装打印机，就改走下面的并口打。";
                PrinterHint.SetResourceReference(TextBlock.ForegroundProperty, "TxtOff");
            }
        }
    }

    /// <summary>刷新打印机列表（装了新机器 / 换了机器时点一下）。</summary>
    private void ReloadPrintersBtn_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            var want = CurrentReceiptPrinter();
            FillPrinterCombo(want);
            PrinterHint.Text = $"已重新读取，共 {ReceiptPrinterCombo.Items.Count} 台打印机";
            PrinterHint.SetResourceReference(TextBlock.ForegroundProperty, "Success");
        }
        catch
        {
            PrinterHint.Text = "读打印机列表失败，请检查「控制面板 → 设备和打印机」里能不能看到小票机";
            PrinterHint.SetResourceReference(TextBlock.ForegroundProperty, "Danger");
        }
    }

    /// <summary>
    /// 填「打印机」下拉（v1.0.108）。
    /// 第一项固定是「系统默认打印机」（Tag 空），其余是系统里真实装着的队列。
    /// ⚠️ 读列表会碰打印子系统，可能慢/抛异常 —— 整段包起来，失败就只留默认项，
    ///    不能让"列不出打印机"变成"设置窗打不开"。
    /// </summary>
    private void FillPrinterCombo(string cur)
    {
        cur = (cur ?? "").Trim();
        ReceiptPrinterCombo.Items.Clear();
        ReceiptPrinterCombo.Items.Add(new PrinterChoice { Key = "", Display = "系统默认打印机" });

        try
        {
            using var srv = new System.Printing.LocalPrintServer();
            foreach (var q in srv.GetPrintQueues())
            {
                var name = (q.Name ?? "").Trim();
                if (name.Length == 0) continue;
                ReceiptPrinterCombo.Items.Add(new PrinterChoice { Key = q.FullName, Display = name });
            }
        }
        catch
        {
            // 拿不到就先只留「系统默认」，下面提示一句
        }

        // 回选上次用的那台（按 FullName 找；找不到就留在第一项「系统默认」）
        var idx = 0;
        if (cur.Length > 0)
        {
            for (int i = 0; i < ReceiptPrinterCombo.Items.Count; i++)
            {
                if (ReceiptPrinterCombo.Items[i] is PrinterChoice pc
                    && string.Equals(pc.Key, cur, StringComparison.OrdinalIgnoreCase))
                {
                    idx = i;
                    break;
                }
            }
        }
        ReceiptPrinterCombo.SelectedIndex = idx;

        PrinterHint.Text = ReceiptPrinterCombo.Items.Count <= 1
            ? "系统里一台打印机都没读到。如果小票机不装驱动，请改用上面的「LPT 并口直写」。"
            : $"共 {ReceiptPrinterCombo.Items.Count - 1} 台打印机；不选就是系统默认的那台。";
        PrinterHint.SetResourceReference(TextBlock.ForegroundProperty, "TxtOff");
    }

    /// <summary>下拉里的一项：<see cref="Key"/> 存 FullName（真正传给打印机的），<see cref="Display"/> 显示给人看。</summary>
    private sealed class PrinterChoice
    {
        public string Key { get; set; } = "";
        public string Display { get; set; } = "";
        public override string ToString() => Display;
    }

    /// <summary>取当前选中的打印机 FullName（空 = 系统默认）。</summary>
    private string CurrentReceiptPrinter()
    {
        try
        {
            return (ReceiptPrinterCombo.SelectedItem as PrinterChoice)?.Key?.Trim() ?? "";
        }
        catch
        {
            return "";
        }
    }

    /// <summary>取当前打印方式："auto" / "driver" / "lpt"。</summary>
    private string CurrentPrintMode()
        => PrintModeLpt.IsChecked == true ? "lpt"
         : PrintModeDriver.IsChecked == true ? "driver"
         : "auto";

    /// <summary>取当前 LPT 端口（LPT1~LPT9；控件没就绪时回 LPT1）。</summary>
    private string CurrentLptPort()
    {
        try
        {
            if (PrintLptPortCombo?.SelectedItem is ComboBoxItem ci && ci.Tag is string t && t.Length == 4)
                return t;
        }
        catch { }
        return "LPT1";
    }

    /* ---------------- 自检/摆拍辅助（★ v1.0.108 新增） ---------------- */

    /// <summary>自检：切打印方式（"auto" / "driver" / "lpt"），并同步两块的可见性。</summary>
    internal void ShotSetPrintMode(string mode)
    {
        _fillingPrint = true;   // 别连带刷新预览（自检只关心可见性）
        try
        {
            if (string.Equals(mode, "lpt", StringComparison.OrdinalIgnoreCase)) PrintModeLpt.IsChecked = true;
            else if (string.Equals(mode, "driver", StringComparison.OrdinalIgnoreCase)) PrintModeDriver.IsChecked = true;
            else PrintModeAuto.IsChecked = true;
        }
        finally { _fillingPrint = false; }
        ApplyPrintModeVisibility();
    }

    /// <summary>自检：当前状态下两块区域的可见性，供断言用。</summary>
    internal string ShotPrintModeState()
        => $"driver={PrintDriverBox.Visibility}/lpt={PrintLptBox.Visibility}";

    /// <summary>自检：副屏双屏检测结论（是否通过 + 勾选框是否解锁）。</summary>
    internal string ShotDualScreenState()
        => $"通过={_dualScreenOk} 可勾选={DualScreenChk.IsEnabled} 提示=\"{DetectScreenTag.Text}\"";

    /// <summary>「模板」下拉是否来自后台下发（决定底下的提示文案）。</summary>
    private bool _tplFromServer;

    /// <summary>
    /// v1.0.41：填「模板」下拉。
    /// 后台下发了小票模板 → 列出后台模板（选中用户上次选的，没有就选后台默认模板）；
    /// 后台没有（老后台 / 断网无缓存）→ 内置三套版式兜底，行为与升级前一致。
    /// 之前这里写死三项、而打印又整体忽略它，才让需求方改模板时预览“没任何变化”。
    /// </summary>
    private void FillTplCombo(string cur)
    {
        PrintTplCombo.Items.Clear();
        _tplFromServer = false;

        List<TicketTpl>? tpls = null;
        try { tpls = CashierConfigStore.Cached()?.TicketTpls; } catch { /* 缓存坏了就当后台没配 */ }

        if (tpls != null && tpls.Count > 0)
        {
            _tplFromServer = true;
            int defIdx = 0;
            for (int i = 0; i < tpls.Count; i++)
            {
                var name = (tpls[i].Name ?? "").Trim();
                if (name.Length == 0) name = "模板 #" + tpls[i].Id;
                PrintTplCombo.Items.Add(new ComboBoxItem { Content = name, Tag = name });
                if (tpls[i].IsDefault && defIdx == 0) defIdx = i;
            }
            int hit = IndexOfTpl(PrintTplCombo, (cur ?? "").Trim());
            PrintTplCombo.SelectedIndex = hit >= 0 ? hit : defIdx;
            return;
        }

        // 后台没配模板 —— 内置三套兜底
        PrintTplCombo.Items.Add(new ComboBoxItem { Content = "简约", Tag = "simple" });
        PrintTplCombo.Items.Add(new ComboBoxItem { Content = "品牌", Tag = "brand" });
        PrintTplCombo.Items.Add(new ComboBoxItem { Content = "明细", Tag = "detail" });
        int h = IndexOfTpl(PrintTplCombo, (cur ?? "").Trim());
        PrintTplCombo.SelectedIndex = h >= 0 ? h : 0;
    }

    /// <summary>按下拉项的 Tag 找下标（找不到返回 -1）。</summary>
    private static int IndexOfTpl(ComboBox cb, string tag)
    {
        for (int i = 0; i < cb.Items.Count; i++)
        {
            if (cb.Items[i] is ComboBoxItem it &&
                string.Equals(it.Tag as string, tag, StringComparison.OrdinalIgnoreCase))
            {
                return i;
            }
        }
        return -1;
    }

    /// <summary>按 Tag 选中下拉项（找不到就保持现状，不崩）。</summary>
    private static void SelectCombo(ComboBox cb, string tag)
    {
        foreach (ComboBoxItem item in cb.Items)
        {
            if (string.Equals(item.Tag as string, tag, StringComparison.OrdinalIgnoreCase))
            {
                cb.SelectedItem = item;
                return;
            }
        }
    }

    /// <summary>当前纸宽（58 / 80），读下拉的 Tag。</summary>
    private string CurrentPrintWidth()
        => (PrintWidthCombo.SelectedItem as ComboBoxItem)?.Tag as string ?? "58";

    /// <summary>当前模板（simple / brand / detail），读下拉的 Tag。</summary>
    private string CurrentPrintTpl()
        => (PrintTplCombo.SelectedItem as ComboBoxItem)?.Tag as string ?? "simple";

    /// <summary>当前份数（1~3），读下拉的 Tag 再夹区间。</summary>
    private int CurrentPrintCopies()
    {
        var tag = (PrintCopiesCombo.SelectedItem as ComboBoxItem)?.Tag as string ?? "1";
        if (!int.TryParse(tag, out var n)) n = 1;
        if (n < 1) n = 1;
        if (n > 3) n = 3;
        return n;
    }

    /// <summary>模板切换时更新一句中文说明（写在控件下、不写死）。</summary>
    private void PrintTpl_Changed(object sender, SelectionChangedEventArgs e)
    {
        UpdateTplHint();
        RefreshPreview();
    }

    /// <summary>纸宽 / 份数 / 二维码任一改动 → 预览立即刷新。</summary>
    private void PrintPreview_Refresh(object sender, RoutedEventArgs e) => RefreshPreview();

    private void UpdateTplHint()
    {
        if (_tplFromServer)
        {
            TplHint.Text = "模板由后台「系统 → 小票模板」统一维护，这里选哪套就用哪套；纸宽按上面「纸宽」设置。";
            return;
        }

        var t = CurrentPrintTpl();
        TplHint.Text = t switch
        {
            "brand"  => "品牌：居中大字店名 + 欢迎语 + 会员区 + 二维码，最「像样」，适合注重门面的店。",
            "detail" => "明细：含商品条码与逐笔付款，适合对账交班。",
            _        => "简约：店名 / 单号 / 商品 / 合计 / 收款 / 找零 / 页脚，信息密度低、字距舒服。",
        };
    }

    private void PrintFooter_Changed(object sender, TextChangedEventArgs e) => RefreshPreview();

    // ---------- v1.3.0（需求方）：小票「后台默认 + 本机微调」 ----------

    /// <summary>
    /// 把后台下发的小票默认值铺到控件上（纸宽 / 模板 / 二维码 / 页脚）。
    /// 后台没配就保持控件不动 —— 本机原样，不能因为"后台没配"把收银台的小票清空。
    /// </summary>
    private void ApplyBackendPrintToControls()
    {
        try
        {
            var cfg = Data.CashierConfigStore.Cached();
            var tpl = cfg?.DefaultTicket();
            if (tpl != null)
            {
                if (!string.IsNullOrWhiteSpace(tpl.Paper)) SelectCombo(PrintWidthCombo, tpl.Paper.Trim());
                // 模板名要在下拉里找得到才切（后台模板和内置 simple/brand/detail 不是一套东西）
                if (!string.IsNullOrWhiteSpace(tpl.Name))
                {
                    int i = IndexOfTpl(PrintTplCombo, tpl.Name.Trim());
                    if (i >= 0) PrintTplCombo.SelectedIndex = i;
                }

                // 二维码块 / 页脚块：后台模板里配了就用后台的开关与文字
                var blocks = tpl.Layout?.Blocks;
                if (blocks != null)
                {
                    var qr = blocks.FirstOrDefault(b => (b.T ?? "") == "qr");
                    if (qr != null) PrintQrChk.IsChecked = qr.On == 1;
                    var ft = blocks.FirstOrDefault(b => (b.T ?? "") == "footer");
                    if (ft != null && !string.IsNullOrWhiteSpace(ft.Text)) PrintFooterBox.Text = ft.Text;
                }
            }
            PrintRemoteText.Text = tpl != null
                ? "后台默认：模板「" + (tpl.Name ?? "") + "」· 纸宽 " + (tpl.Paper ?? "58") + "mm"
                  + (cfg?.Biz != null ? " · 收款后自动打印 " + (cfg.Biz.AutoPrint ? "开" : "关") : "")
                  + "（后台改了，收银台下次同步就跟着变）"
                : "后台还没配小票模板：现在用的是本机/内置版式（简约 / 品牌 / 明细）。";
        }
        catch { PrintRemoteText.Text = ""; }
    }

    /// <summary>开关关着（＝按后台）时，下面这些项改不动，避免改了也没用还以为是后台错了。</summary>
    private void ApplyPrintEditability()
    {
        bool on = PrintLocalOverrideChk.IsChecked == true && Session.Perms.Settings;
        foreach (var c in new FrameworkElement[] { PrintWidthCombo, PrintTplCombo, PrintCopiesCombo, PrintQrChk, PrintFooterBox })
        {
            c.IsEnabled = on;
            c.Opacity = on ? 1.0 : 0.65;
        }
        PrintLocalOverrideChk.IsEnabled = Session.Perms.Settings;
        BtnPrintRestore.IsEnabled = Session.Perms.Settings;
        if (!Session.Perms.Settings)
            PrintMsg.Text = "当前账号没有「收银设置」权限：小票只能按后台，不能在本机微调。";
        PrintMsg.SetResourceReference(TextBlock.ForegroundProperty, "TxtDim");
    }

    /// <summary>勾/取消「本机微调小票」：关掉时立刻把后台默认铺回来（视觉上当场生效）。</summary>
    private void PrintLocalOverride_Click(object sender, RoutedEventArgs e)
    {
        if (!Session.Perms.Settings)
        {
            PrintLocalOverrideChk.IsChecked = !(PrintLocalOverrideChk.IsChecked == true);
            return;
        }
        if (PrintLocalOverrideChk.IsChecked != true) ApplyBackendPrintToControls();
        ApplyPrintEditability();
        PrintMsg.Text = PrintLocalOverrideChk.IsChecked == true
            ? "已开启本机微调：下面的改动只在这台收银机生效，后台模板不变。"
            : "已改回按后台模板：本机微调不再生效。";
        RefreshPreview();
    }

    /// <summary>「恢复后台默认」：铺回后台模板 + 关掉本机微调（一眼看清"回到出厂/后台的样子"）。</summary>
    private void BtnPrintRestore_Click(object sender, RoutedEventArgs e)
    {
        if (!Session.Perms.Settings) return;
        PrintLocalOverrideChk.IsChecked = false;
        ApplyBackendPrintToControls();
        SelectCombo(PrintCopiesCombo, "1");
        ApplyPrintEditability();
        PrintMsg.Text = "已恢复后台默认（并关掉本机微调）。点「确定」保存。";
        RefreshPreview();
    }

    /// <summary>
    /// 刷新预览：用一份**假的样例小票**调 ReceiptTemplate.Preview（按当前纸宽/模板/页脚/二维码排版）。
    /// 绝不读真实订单 —— 预览只是给设置窗看效果，怕预览出真实流水。UiSettings.ShotDefaults 不影响预览。
    /// </summary>
    private void RefreshPreview()
    {
        try
        {
            var ui = new UiSettings
            {
                PrintWidth  = CurrentPrintWidth(),
                PrintTemplate = CurrentPrintTpl(),
                PrintFooter = (PrintFooterBox.Text ?? "").Trim(),
                PrintQr    = PrintQrChk.IsChecked == true,
            };
            ui.Normalize();
            PreviewBox.Text = ReceiptTemplate.Preview(SampleReceipt(), ui);
        }
        catch (Exception ex)
        {
            PreviewBox.Text = "（预览生成失败：" + ex.Message + "）";
        }
    }

    /// <summary>造一份假的样例小票数据（店名"米粒掌柜收银台"、三个商品、合计、一笔付款），不碰真实订单。</summary>
    private static ReceiptData SampleReceipt()
    {
        return new ReceiptData
        {
            TicketNo = "ML20260923-000128",
            Time = "2026-09-23 15:30:08",
            ShopName = "米粒掌柜收银台",
            Cashier = "示例收银员",
            Member = "示例会员 138****8888",
            Lines = new List<CartLine>
            {
                new CartLine { Name = "经典原味薯片", Price = 6.5m, Qty = 2, Barcode = "6901234500001" },
                new CartLine { Name = "冰镇可乐 330ml", Price = 3m, Qty = 3, Barcode = "6901234500002" },
                new CartLine { Name = "手工现磨拿铁（大杯）", Price = 18m, Qty = 1, Barcode = "6901234500003" },
            },
            Subtotal = 40.0m,
            Discount = 100m,
            Payable = 40.0m,
            Received = 50.0m,
            Change = 10.0m,
            Method = "现金",
            Tendered = true,
            Parts = new List<PayPart>
            {
                new PayPart { Name = "现金", Amount = 50.0m, Time = "15:30" },
            },
        };
    }

    /// <summary>
    /// 「编辑模板」（v1.5.2）：直接打开后台「零售管理 → 小票模板」。
    /// 为什么不在收银台里重做一套拖拽设计器：模板是**门店级配置**，后台那份改完
    /// Windows / 网页 / 安卓三个前台一起生效；收银台再存一份只会多出一套对不上的口径。
    /// 这里只负责把人送到那个页面（后台支持 ?page=receiptTemplates 深链，登录一次以后免登录）。
    /// </summary>
    private void BtnOpenTicketTpl_Click(object sender, RoutedEventArgs e)
    {
        var baseUrl = (MiLiCashier.Data.BackendAuth.BaseUrl ?? "").TrimEnd('/');
        if (baseUrl.Length == 0)
        {
            PrintMsg.SetResourceReference(TextBlock.ForegroundProperty, "Danger");
            PrintMsg.Text = "还没配后台地址：先在登录页「服务器设置」里填好后台网址，再来点这里。";
            return;
        }

        var url = baseUrl + "/?page=receiptTemplates";
        try
        {
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(url) { UseShellExecute = true });
            PrintMsg.SetResourceReference(TextBlock.ForegroundProperty, "TxtDim");
            PrintMsg.Text = "已在浏览器打开后台「小票模板」：" + url + "\n改完点保存，回到收银台点「同步数据」即按新模板出票。";
        }
        catch (Exception ex)
        {
            PrintMsg.SetResourceReference(TextBlock.ForegroundProperty, "Danger");
            PrintMsg.Text = "打不开浏览器（" + ex.Message + "）；后台地址是 " + url;
        }
    }

    /// <summary>
    /// 「打印测试页」：
    ///   · 自检 / 摆拍模式（UiSettings.ShotDefaults 为真）一律不出纸，只提示，避免小票机狂吐纸；
    ///   · 正常模式走 ReceiptPrinter.Print（它自己也会再拦一次 ShotDefaults，双重保险）。
    /// </summary>
    private void BtnPrintTest_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            if (UiSettings.ShotDefaults)
            {
                PrintMsg.SetResourceReference(TextBlock.ForegroundProperty, "TxtDim");
                PrintMsg.Text = "（自检模式：已跳过出纸）";
                return;
            }
            var r = ReceiptPrinter.Print(SampleReceipt(), BuildTestPrintSettings());
            PrintMsg.SetResourceReference(TextBlock.ForegroundProperty, r.Ok ? "Success" : "Danger");
            PrintMsg.Text = r.Ok
                ? (CurrentPrintMode() == "lpt"
                    ? $"测试页已发到 {CurrentLptPort()}（直写，不经驱动）。"
                    : CurrentPrintMode() == "auto"
                        ? $"测试页已发送：{(CurrentReceiptPrinter().Length == 0 ? "系统默认打印机" : CurrentReceiptPrinter())}；驱动不可用时自动走 {CurrentLptPort()}。"
                        : $"测试页已发送：{(CurrentReceiptPrinter().Length == 0 ? "系统默认打印机" : CurrentReceiptPrinter())}")
                : ("打印失败：" + r.Message);
        }
        catch (Exception ex)
        {
            PrintMsg.SetResourceReference(TextBlock.ForegroundProperty, "Danger");
            PrintMsg.Text = "打印出错：" + ex.Message;
        }
    }

    /// <summary>
    /// 测试页专用的临时设置：把**控件上此刻的选择**（可能还没点保存）拼一份 UiSettings。
    /// 为什么不用落盘配置：调打印机这事的常态就是"改一点→ 试一张 → 不对再改"，
    /// 每试一次就得保存一次太蠢；但也不能拿已保存的值去测（那样测的不是刚改的那台）。
    /// </summary>
    private UiSettings BuildTestPrintSettings()
    {
        try
        {
            var s = UiSettings.Load();
            s.PrintMode = CurrentPrintMode();
            s.PrintPort = CurrentLptPort();
            s.ReceiptPrinter = CurrentPrintMode() == "lpt" ? "" : CurrentReceiptPrinter();
            s.PrintCopies = CurrentPrintCopies();
            s.PrintWidth = CurrentPrintWidth();
            s.PrintTemplate = CurrentPrintTpl();
            s.PrintQr = PrintQrChk.IsChecked == true;
            s.PrintFooter = (PrintFooterBox.Text ?? "").Trim();
            return s;
        }
        catch
        {
            return new UiSettings();
        }
    }

    // ---------------- 界面主题（v101：需求方需求「暗色 / 白色两套，样式统一」） ----------------

    /// <summary>
    /// 点主题卡片：立即换肤，并把选择记在 <see cref="_theme"/> 里；
    /// 点「保存并应用」时才随其它设置一起落盘（点取消的话，下次打开还是原来的主题）。
    /// </summary>
    private void ThemeCard_Click(object sender, MouseButtonEventArgs e)
    {
        if (sender is not FrameworkElement fe) return;
        var t = ThemeManager.Normalize(fe.Tag as string);
        if (t == _theme) return;

        _theme = t;
        ThemeManager.Apply(_theme);   // 立即生效：整个程序所有窗口当场变色
        FillThemeCards();
    }

    /// <summary>
    /// 刷新两张主题卡片的选中态（描边 + 「正在使用」）。
    ///
    /// ★ 用 SetResourceReference 而不是直接赋画刷：换主题时整本色板字典会被替掉，
    ///   直接 `card.BorderBrush = (Brush)FindResource("Brand")` 抓到的是**旧字典里的那个画刷**，
    ///   换肤后描边会停在旧颜色。SetResourceReference 建的是动态引用，跟着新字典走。
    /// </summary>
    private void FillThemeCards()
    {
        bool dark = _theme == ThemeManager.Dark;

        ThemeDarkCard.SetResourceReference(Border.BorderBrushProperty, dark ? "Brand" : "LineC");
        ThemeDarkCard.BorderThickness = new Thickness(dark ? 2.4 : 1.6);
        ThemeDarkMark.Visibility = dark ? Visibility.Visible : Visibility.Collapsed;

        ThemeLightCard.SetResourceReference(Border.BorderBrushProperty, dark ? "LineC" : "Brand");
        ThemeLightCard.BorderThickness = new Thickness(dark ? 1.6 : 2.4);
        ThemeLightMark.Visibility = dark ? Visibility.Collapsed : Visibility.Visible;

        ThemeHint.Text = dark
            ? "暗色：深色底 + 金色合计，和主收银界面同源。暗环境或老屏幕上看着不刺眼。"
            : "白色：浅灰底 + 白卡片，光线强的地方更清楚。金额改用深琥珀色，白底上一样醒目。";

        FillAccentCards();
    }

    // ---------------- 主题色（v112） ----------------

    /// <summary>
    /// 生成 8 张主题色卡片（薄荷青 / 樱花粉 / 薰衣草 / 海盐蓝 / 抹茶绿 / 蜜桃橙 / 奶油黄 / 葡萄紫）。
    ///
    /// 用代码生成而不是 XAML 里手写 5 张：每张卡要显示"那套配色在**当前明暗**下长什么样"，
    /// 颜色得从 AccentManager 的配色表里取（写死在 XAML 里就跟主题无关了），代码生成最省事。
    /// </summary>
    private void FillAccentCards()
    {
        if (AccentPanel == null) return;
        AccentPanel.Children.Clear();

        bool dark = _theme == ThemeManager.Dark;
        foreach (var key in AccentManager.All)
            AccentPanel.Children.Add(MakeAccentCard(key, dark));

        // ★ 必须重建而不是只改选中态：同一套主题色在深底和浅底上取的是**不同的值**
        //   （深底要提亮、浅底要加深），换了明暗，预览小图得跟着重画。
        UpdateAccentHint();
    }

    /// <summary>造一张主题色卡：上半截是配色预览（背景 + 品牌色块），下半截是名字 + 选中标记。</summary>
    private Border MakeAccentCard(string accent, bool dark)
    {
        bool on = accent == _accent;

        var card = new Border
        {
            Width = 152,
            Height = 104,
            CornerRadius = new CornerRadius(10),
            // v1.8.0：8 张卡按 4 列 2 行排，右下要留出垂直间距，不然两行糊成一片
            Margin = new Thickness(0, 0, 14, 12),
            Padding = new Thickness(9),
            Cursor = Cursors.Hand,
            Tag = accent,
            Background = (Brush)FindResource("BgInset"),
        };
        card.SetResourceReference(Border.BorderBrushProperty, on ? "Brand" : "LineC");
        card.BorderThickness = new Thickness(on ? 2.4 : 1.6);
        card.MouseLeftButtonDown += AccentCard_Click;

        var grid = new Grid();
        grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        // ---- 上半截：预览（颜色从 AccentManager 配色表取，跟当前明暗走） ----
        var prev = new Border
        {
            CornerRadius = new CornerRadius(6),
            Padding = new Thickness(5),
            Background = HexBrush(AccentManager.HexOf(accent, dark, "BgApp") ?? "#0B1220"),
        };
        var pv = new Grid();
        pv.RowDefinitions.Add(new RowDefinition { Height = new GridLength(11) });
        pv.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        Grid.SetRow(prev, 0);
        grid.Children.Add(prev);

        // 顶条
        var topBar = new Border
        {
            CornerRadius = new CornerRadius(3),
            Background = HexBrush(AccentManager.HexOf(accent, dark, "BgBar") ?? "#101A2E"),
        };
        Grid.SetRow(topBar, 0);
        pv.Children.Add(topBar);

        // 主体：左边一块"商品区"，右边一块"合计"（品牌色，一眼认出这套色）
        var body = new Grid();
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        body.Margin = new Thickness(0, 5, 0, 0);
        Grid.SetRow(body, 1);
        pv.Children.Add(body);

        var goods = new Border
        {
            CornerRadius = new CornerRadius(3),
            Background = HexBrush(AccentManager.HexOf(accent, dark, "GoodsCell") ?? "#202E4A"),
        };
        Grid.SetColumn(goods, 0);
        body.Children.Add(goods);

        var sum = new Border
        {
            CornerRadius = new CornerRadius(3),
            Margin = new Thickness(5, 0, 0, 0),
            Background = HexBrush(AccentManager.HexOf(accent, dark, "Brand") ?? "#2563EB"),
        };
        Grid.SetColumn(sum, 1);
        body.Children.Add(sum);

        prev.Child = pv;

        // ---- 下半截：名字 + 选中标记 ----
        var line = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 9, 0, 0) };
        var name = new TextBlock
        {
            Text = AccentManager.DisplayName(accent),
            FontSize = 14,
            FontWeight = FontWeights.Bold,
            VerticalAlignment = VerticalAlignment.Center,
        };
        name.SetResourceReference(TextBlock.ForegroundProperty, "TxtMain");
        line.Children.Add(name);

        if (!on)
        {
            var tag = new TextBlock
            {
                Text = accent == AccentManager.Mint ? "默认" : "",
                FontSize = 11.5,
                Margin = new Thickness(4, 0, 0, 0),
                VerticalAlignment = VerticalAlignment.Center,
            };
            tag.SetResourceReference(TextBlock.ForegroundProperty, "TxtOff");
            line.Children.Add(tag);
        }

        grid.Children.Add(line);
        Grid.SetRow(line, 1);

        card.Child = grid;
        return card;
    }

    private static Brush HexBrush(string? hex)
    {
        try { return new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex ?? "#000000")); }
        catch { return Brushes.Gray; }
    }

    /// <summary>
    /// 点主题色卡片 → 立刻换配色（连明暗一起重铺，顺序在 ThemeManager.Apply 里保证）。
    /// </summary>
    private void AccentCard_Click(object sender, MouseButtonEventArgs e)
    {
        if (sender is not FrameworkElement fe) return;
        var a = AccentManager.Normalize(fe.Tag as string);
        if (a == _accent) return;

        _accent = a;
        ThemeManager.Apply(_theme, _accent);
        // ★ 换完配色，预览小图得按新配色重画 —— 它是写死的 hex，不会自己跟着变。
        FillAccentCards();
        UpdateAccentHint();
    }

    /// <summary>主题色下方的说明行（说清"配色 ≠ 明暗"这件事，新用户最常混）。</summary>
    private void UpdateAccentHint()
    {
        if (AccentHint == null) return;
        AccentHint.Text = _accent == AccentManager.Mint
            ? "薄荷青：默认配色，和后台网页的默认主题是同一个色，两边看着一致。"
            : $"{AccentManager.DisplayName(_accent)}：和上面的「{(_theme == ThemeManager.Dark ? "深色" : "浅色")}」自由组合，"
              + "按钮、选中行、商品块跟着换色；合计金额、收款成功绿、危险红这些有固定含义的颜色不动（账目颜色不能跟着主题变）。";
    }

    // ---------------- 顾客副屏（客显，v1.0.66） ----------------

    /// <summary>把设置里已有的副屏选项填回控件。</summary>
    private void FillScreen(UiSettings s)
    {
        try
        {
            // ★ v1.0.108 先记下配置值再赋值 —— 设IsChecked 会触发 DualScreenChk_Changed，
            //   那里要靠 _filling 标志区分"用户在点"和"我在回填"，否则回填会被当成用户操作处理。
            _filling = true;
            DualScreenChk.IsChecked = s.DualScreenOn;
            ScreenMemberChk.IsChecked = s.ScreenMemberBar;
            ScreenRecoChk.IsChecked = s.ScreenRecoOn;
            _filling = false;
            _screenPal = string.Equals((s.ScreenPalette ?? "").Trim(), "green", StringComparison.OrdinalIgnoreCase)
                ? "green" : "orange";
            FillScreenPalCards();

            // ★ v1.0.108 回填完立刻探一次屏：有副屏就直接解锁勾选框，
            //   免得收银员明明插了屏、还得再点一次「检测双屏」。
            ProbeDualScreen();
        }
        catch
        {
            // 填不进去也不挡别的设置
            _filling = false;
        }
    }

    /// <summary>回填标记：true = 代码在塞值，别当成用户操作（见 FillScreen）。</summary>
    private bool _filling;

    /// <summary>
    /// ★ v1.0.108「检测双屏」：需求方要求"检测到双屏，才可以开启"。
    ///
    /// 老问题是单屏机勾了没反应 —— <c>App.StartCustomerScreen</c> 里
    /// <c>PickSecondaryScreen()==null</c> 就静默 return，副屏永远不出来，
    /// 收银员以为功能坏了。现在改成**显式前置**：
    ///   ① 开设置就自动探一次；
    ///   ② 探到 ≥2 块屏才把勾选框解锁；
    ///   ③ 没探到就**禁用勾选框**并在旁边写清原因，勾了也存不进去；
    ///   ④ 插上屏之后回到这一页，再点一次「检测双屏」即可解锁（不用重启收银台）。
    ///
    /// ⚠️ 只在UI 上做拦截、不写死配置：老配置里 DualScreenOn=true 的单屏机
    ///   直接原样带出来，用户不点就不改，免得升级后副屏开关被莫名关掉。
    /// </summary>
    private void ProbeDualScreen()
    {
        int n = 0;
        var sec = (System.Windows.Forms.Screen?)null;

        try
        {
            var all = System.Windows.Forms.Screen.AllScreens;
            n = all?.Length ?? 0;
            sec = CustomerScreenWindow.PickSecondaryScreen();
        }
        catch
        {
            // 枚举不到屏幕（无桌面会话 / 权限不足）= 当没有第二块屏，sec 保持 null
        }

        _dualScreenOk = sec != null;

        // 检测通过才解锁；不通过就禁用勾选框，用户想开也点不动（比"点了没反应"清楚得多）。
        DualScreenChk.IsEnabled = _dualScreenOk;

        // 状态标签：一次说清"探到几块屏"+ 能不能开。单屏就是最常见的情况，别写长篇。
        if (_dualScreenOk)
        {
            DetectScreenTag.Text = $"已检测到 {n} 块屏，副屏可用";
            DetectScreenTag.SetResourceReference(TextBlock.ForegroundProperty, "Success");
        }
        else
        {
            DetectScreenTag.Text = n >= 2
                ? $"检测到 {n} 块屏，但没有可用的第二块屏"
                : "未检测到第二块屏，暂不能开启";
            DetectScreenTag.SetResourceReference(TextBlock.ForegroundProperty, "TxtOff");
        }

        RefreshDualScreenHint();
    }

    /// <summary>
    /// 说明行「本机到底有没有第二块屏」（v1.0.108 统一由检测结果驱动，不再自己再探一遍）。
    ///
    /// 为什么要在设置页就说明白：大部分收银机就一块屏。老板在单屏机上勾了「启用双屏」，
    /// 副屏不会出现（也不该报错），到时候他会以为功能坏了 —— 在这儿先讲清楚，省一通电话。
    /// </summary>
    private void RefreshDualScreenHint()
    {
        if (!_dualScreenOk)
        {
            DualScreenHint.Text = "本机现在只检测到 1 块屏 —— 副屏没法用。插上第二块屏后回到这一页，点「检测双屏」就能开。";
            return;
        }
        try
        {
            var n = System.Windows.Forms.Screen.AllScreens?.Length ?? 2;
            var sec = CustomerScreenWindow.PickSecondaryScreen();
            DualScreenHint.Text = $"本机检测到 {n} 块屏，副屏会铺在第 2 块屏（{sec?.Bounds.Width}×{sec?.Bounds.Height}）上。副屏是给顾客看的展示屏，上面没有任何需要点的地方。";
        }
        catch
        {
            DualScreenHint.Text = "副屏会铺在第二块屏上；本机只有一块屏时不显示（也不报错）。";
        }
    }

    /// <summary>点「检测双屏」：重新探一次，探到就解锁勾选框并给一句明确回执。</summary>
    private void DetectScreenBtn_Click(object sender, RoutedEventArgs e)
    {
        ProbeDualScreen();
        try
        {
            var n = System.Windows.Forms.Screen.AllScreens?.Length ?? 0;
            MessageBox.Show(this,
                _dualScreenOk
                    ? $"检测通过：本机共 {n} 块屏，\"启用双屏\"已经可以勾选了。"
                    : $"检测未通过：本机只识别到 {n} 块屏。副屏需要一台额外的显示器，\n插好后回到这一页再点一次「检测双屏」。",
                "双屏检测", MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch { }
    }

    /// <summary>勾「启用双屏」时复核一遍 —— 没检测通过就直接弹回去。</summary>
    private void DualScreenChk_Changed(object sender, RoutedEventArgs e)
    {
        if (_filling) return;   // 代码回填，不拦

        try
        {
            if (DualScreenChk.IsChecked == true && !_dualScreenOk)
            {
                DualScreenChk.IsChecked = false;
                MessageBox.Show(this,
                    "还没检测到第二块屏，不能开副屏。\n\n请先插好副显示器，点上面的「检测双屏」，检测通过后再勾选。",
                    "还不能开启副屏", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }
            RefreshDualScreenHint();
        }
        catch { }
    }

    /// <summary>本机是否已通过双屏检测（v1.0.108）。</summary>
    private bool _dualScreenOk;

    private void ScreenPal_Click(object sender, MouseButtonEventArgs e)
    {
        if (sender is not FrameworkElement fe) return;
        _screenPal = (fe.Tag as string) == "green" ? "green" : "orange";
        FillScreenPalCards();
    }

    /// <summary>刷新两张配色卡的选中态（描边加粗 + 品牌色，与主题卡 / 布局卡同一手法）。</summary>
    private void FillScreenPalCards()
    {
        bool green = _screenPal == "green";

        PalOrangeCard.SetResourceReference(Border.BorderBrushProperty, green ? "LineC" : "Brand");
        PalOrangeCard.BorderThickness = new Thickness(green ? 1.6 : 2.4);

        PalGreenCard.SetResourceReference(Border.BorderBrushProperty, green ? "Brand" : "LineC");
        PalGreenCard.BorderThickness = new Thickness(green ? 2.4 : 1.6);
    }

    // ---------------- 界面布局：左右方向（v105） ----------------

    /// <summary>
    /// 点布局卡片：只改 <see cref="_cartOnLeft"/>，不立即动主界面 ——
    /// 设置窗是**模态**的，主界面这会儿被挡着，改了也看不见；统一等「保存并应用」时一次生效。
    /// </summary>
    private void LayoutCard_Click(object sender, MouseButtonEventArgs e)
    {
        if (sender is not FrameworkElement fe) return;
        _cartOnLeft = (fe.Tag as string) == "cartleft";   // 除 cartleft 外都按默认（购物车在右）
        FillLayoutCards();
    }

    /// <summary>
    /// 刷新两张布局卡的选中态（描边 + 「正在使用」）。
    ///
    /// ★ 和主题卡一样用 SetResourceReference，不直接赋画刷：换主题时整本色板字典会被替掉，
    ///   直接赋值抓到的是旧字典里的画刷，换肤后描边会停在旧颜色（FillThemeCards 踩过）。
    /// </summary>
    private void FillLayoutCards()
    {
        LayoutCartRightCard.SetResourceReference(Border.BorderBrushProperty, _cartOnLeft ? "LineC" : "Brand");
        LayoutCartRightCard.BorderThickness = new Thickness(_cartOnLeft ? 1.6 : 2.4);
        LayoutRightMark.Visibility = _cartOnLeft ? Visibility.Collapsed : Visibility.Visible;

        LayoutCartLeftCard.SetResourceReference(Border.BorderBrushProperty, _cartOnLeft ? "Brand" : "LineC");
        LayoutCartLeftCard.BorderThickness = new Thickness(_cartOnLeft ? 2.4 : 1.6);
        LayoutLeftMark.Visibility = _cartOnLeft ? Visibility.Visible : Visibility.Collapsed;

        // v1.8.0（需求方 2026-12-28）：提示语只说方向，不给使用习惯贴标签——
        //   只讲清"购物车在哪边、另一边是什么"，不给人贴标签。
        LayoutHint.Text = _cartOnLeft
            ? "购物车在左：结算、改单、会员卡都在左边，商品销售区自动补到右侧，点一下照样录进来。"
            : "购物车在右：商品销售区在左、购物车与结算在右（默认）。";
    }

    // ---------------- 日志与诊断（v96） ----------------

    /// <summary>
    /// 刷新日志区文案：日志目录在哪、有多少、待传多少、上传开关是什么状态。
    /// 全是给人看的说明性内容，任何一项取不到都不影响设置窗本身。
    /// </summary>
    private void FillLogInfo()
    {
        try
        {
            var on = LogUploadChk.IsChecked == true;

            if (on && !Result.LogUploadEnabled)
            {
                // 刚勾上还没保存 —— 说清"从哪一刻开始"，避免以为会补历史日志
                LogStateText.Text = "保存后立即开启：从**现在这一刻**起的日志才会传到后台，之前攒下的日志只留本机、不再补传。";
            }
            else if (on)
            {
                var from = (Result.LogUploadFrom ?? "").Trim();
                LogStateText.Text = "已开启：从 " + (from.Length > 0 ? from : "上一次开启时") +
                                    " 起的日志自动传到后台；之前的日志只留本机。";
            }
            else
            {
                LogStateText.Text = "已关闭：所有日志只写本机（软件安装目录的 log 文件夹），一条都不上传服务器。";
            }
            LogStateText.Text = LogStateText.Text.Replace("**", "");

            var root = FileLog.RootDir;
            var st = FileLog.Stats();
            var where = root.Length == 0
                ? "（日志目录不可用）"
                : (FileLog.UsingInstallDir ? "（软件安装目录内）" : "（安装目录不可写，" + FileLog.FallbackReason + "）");

            var line = "日志目录：" + (root.Length == 0 ? "—" : root) + where;
            if (root.Length > 0)
            {
                line += "\n现有 " + st.Files + " 个文件 / " + FileLog.SizeText(st.Bytes)
                        + (st.Oldest.Length > 0 ? "，最早 " + st.Oldest : "")
                        + "　本机待上传 " + LogUploader.Pending() + " 条"
                        + "　待传结果：" + (LogUploader.Last.Msg.Length > 0
                            ? LogUploader.Last.Msg
                            : ("成功 " + LogUploader.Last.Ok + " / 失败 " + LogUploader.Last.Fail));
            }
            LogPathText.Text = line;
        }
        catch (Exception ex)
        {
            // 说明性内容取不到不该让设置窗打不开，但也不能一片空白让人以为"没日志" ——
            // 把原因写出来，现场截图给技术就能直接看明白
            LogPathText.Text = "（日志目录信息读取失败：" + ex.Message + "）";
        }
    }

    private void LogUpload_Changed(object sender, RoutedEventArgs e) => FillLogInfo();

    /// <summary>
    /// 「上传日志到服务器」—— 主动把本机日志打包提交后台（不管上传开关是开是关都能用）。
    /// 出问题时让现场的人点一下，技术就能拿到完整日志，不用远程连机器。
    /// </summary>
    private async void BtnUploadLog_Click(object sender, RoutedEventArgs e)
    {
        BtnUploadLog.IsEnabled = false;
        BtnOpenLogDir.IsEnabled = false;
        LogMsgText.Foreground = new System.Windows.Media.SolidColorBrush(
            System.Windows.Media.Color.FromRgb(0x8A, 0x8F, 0x99));
        LogMsgText.Text = "正在打包并上传日志…（日志多时要十几秒，请不要关这个窗口）";

        try
        {
            var r = await System.Threading.Tasks.Task.Run(() => LogUploader.UploadBundle(0));

            LogMsgText.Foreground = new System.Windows.Media.SolidColorBrush(r.Ok
                ? System.Windows.Media.Color.FromRgb(0x21, 0xA3, 0x66)
                : System.Windows.Media.Color.FromRgb(0xE5, 0x48, 0x4D));
            LogMsgText.Text = r.Msg + (r.Ok || r.PackPath.Length == 0 ? "" : "\n日志包仍在：" + r.PackPath);
        }
        catch (Exception ex)
        {
            LogMsgText.Foreground = new System.Windows.Media.SolidColorBrush(
                System.Windows.Media.Color.FromRgb(0xE5, 0x48, 0x4D));
            LogMsgText.Text = "提交出错：" + ex.Message;
        }
        finally
        {
            BtnUploadLog.IsEnabled = true;
            BtnOpenLogDir.IsEnabled = true;
            FillLogInfo();
        }
    }

    /// <summary>打开日志文件夹（技术远程指导时，让现场的人直接拷 log 文件夹发过来）。</summary>
    private void BtnOpenLogDir_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            var dir = FileLog.RootDir;
            if (dir.Length == 0)
            {
                LogMsgText.Text = "本机没有可用的日志目录。";
                return;
            }
            FileLog.Flush();   // 缓冲里的先落盘，别打开文件夹还看不到刚刚的记录
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo
            {
                FileName = "explorer.exe",
                Arguments = "\"" + dir + "\"",
                UseShellExecute = true,
            });
            LogMsgText.Foreground = new System.Windows.Media.SolidColorBrush(
                System.Windows.Media.Color.FromRgb(0x8A, 0x8F, 0x99));
            LogMsgText.Text = "已打开：" + dir;
        }
        catch (Exception ex)
        {
            LogMsgText.Text = "打不开文件夹：" + ex.Message + "\n可以直接手工打开：" + FileLog.RootDir;
        }
    }

    // ---------------- 门店绑定（v1.0.05） ----------------

    /// <summary>把「当前绑在哪家店」和输入框填好。</summary>
    private void FillShopBinding()
    {
        try
        {
            var code = (AppConfig.Backend.ShopCode ?? "").Trim();
            var name = (AppConfig.Backend.ShopName ?? "").Trim();
            var type = (AppConfig.Backend.ShopType ?? "").Trim();

            ShopCodeBox.Text = code;

            if (name.Length == 0 && code.Length == 0)
            {
                ShopCurrentText.Text = "当前：未绑定门店（流水记到后台的默认门店）";
            }
            else
            {
                var s = "当前：" + (name.Length > 0 ? name : "（门店名待后台返回）");
                if (code.Length > 0) s += "　编码 " + code;
                if (type.Length > 0) s += "　" + type;
                ShopCurrentText.Text = s;
            }

            if ((AppConfig.Backend.Url ?? "").Trim().Length == 0)
            {
                ShopMsgText.Text = "这台收银机还没连接后台：请先在「服务器设置」里激活，之后才能绑定门店。";
            }
        }
        catch
        {
            // 说明性内容，取不到不影响设置
        }
    }

    /// <summary>
    /// 「查询并绑定」：编码留空 = 只查当前归属；填了 = 改绑到那家店。
    /// 走后端接口（设备令牌鉴权），成功才写本地。
    /// </summary>
    private async void BtnBindShop_Click(object sender, RoutedEventArgs e)
    {
        var code = (ShopCodeBox.Text ?? "").Trim();

        BtnBindShop.IsEnabled = false;
        ShopMsgText.Foreground = new System.Windows.Media.SolidColorBrush(
            System.Windows.Media.Color.FromRgb(0x8A, 0x8F, 0x99));
        ShopMsgText.Text = "正在查询…";

        try
        {
            var r = await System.Threading.Tasks.Task.Run(() => BackendActivator.BindShop(code));

            if (!r.Ok)
            {
                ShopMsgText.Foreground = new System.Windows.Media.SolidColorBrush(
                    System.Windows.Media.Color.FromRgb(0xE5, 0x48, 0x4D));
                ShopMsgText.Text = r.Msg;
                return;
            }

            ShopMsgText.Foreground = new System.Windows.Media.SolidColorBrush(
                System.Windows.Media.Color.FromRgb(0x21, 0xA3, 0x66));
            ShopMsgText.Text = code.Length == 0
                ? r.Msg
                : (r.Msg + "　以后这台机的流水都记到这家店了。");

            // 重新回填（编码可能被后台规范化过，比如补了前导零）
            FillShopBinding();
            FillAbout();
        }
        catch (Exception ex)
        {
            ShopMsgText.Foreground = new System.Windows.Media.SolidColorBrush(
                System.Windows.Media.Color.FromRgb(0xE5, 0x48, 0x4D));
            ShopMsgText.Text = "绑定失败：" + ex.Message;
        }
        finally
        {
            BtnBindShop.IsEnabled = true;
        }
    }

    /// <summary>
    /// 「关于本机」内容（v86，需求方需求）：登录之后也要看得到版权信息。
    ///
    /// 数据来源：
    ///   · 版本号 / 门店 / 设备 / 服务器地址 —— 本机配置（装机时填的）
    ///   · 版权主体 / ICP / 技术支持电话 —— 后台「参数设置 → 版权信息」（本机缓存），
    ///     与登录页底部同源，后台改一处、三处（登录页 / 主界面底栏 / 这里）一起变。
    ///
    /// 全程 try 包住：这是给人看的说明性内容，任何一项取不到都不该让设置窗打不开。
    /// </summary>
    private void FillAbout()
    {
        try
        {
            var brand = MiLiCashier.Data.CashierConfigStore.Cached()?.Brand;

            AboutAppText.Text = BuildInfo.AppName;
            AboutVerText.Text = "版本号：" + LoginConfig.ClientVersion;

            // 公司信息（v1.0.05）：来自「版本配置.ini」，打包时同步进来
            var pubLines = new List<string>();
            if (BuildInfo.Publisher.Trim().Length > 0) pubLines.Add(BuildInfo.Publisher);
            if (BuildInfo.PublisherUrl.Trim().Length > 0) pubLines.Add(BuildInfo.PublisherUrl);
            if (BuildInfo.Contact.Trim().Length > 0
                && !string.Equals(BuildInfo.Contact.Trim(), BuildInfo.Publisher.Trim(), StringComparison.Ordinal))
                pubLines.Add("联系：" + BuildInfo.Contact);
            AboutCompanyText.Text = pubLines.Count > 0 ? ("出品：" + string.Join("　·　", pubLines)) : "";

            var shop = (AppConfig.Backend.ShopName ?? "").Trim();
            var dev = (AppConfig.Backend.DeviceNo ?? "").Trim();
            var shCode = (AppConfig.Backend.ShopCode ?? "").Trim();
            var shType = (AppConfig.Backend.ShopType ?? "").Trim();
            var shopLine = "门店 / 设备：" + (shop.Length == 0 ? "未绑定" : shop);
            if (shCode.Length > 0) shopLine += "（编码 " + shCode + (shType.Length > 0 ? " · " + shType : "") + "）";
            if (dev.Length > 0) shopLine += "　设备号 " + dev;
            AboutShopText.Text = shopLine;

            var url = (AppConfig.Backend.Url ?? "").Trim();
            AboutServerText.Text = "后台服务器：" + (url.Length == 0 ? "未设置" : url);

            var sup = (brand?.Support ?? "").Trim();
            AboutSupportText.Text = "技术支持：" + (sup.Length == 0 ? "—" : sup);

            var owner = (brand?.Copyright ?? "").Trim();
            // v88：兜底取 BuildInfo.Publisher，不再写死公司名
            if (owner.Length == 0) owner = BuildInfo.Publisher;

            var line = "© " + DateTime.Now.Year + " " + owner + "　版权所有";
            var icp = (brand?.Icp ?? "").Trim();
            if (icp.Length > 0) line += "\n" + icp;
            AboutCopyText.Text = line;

            // 二维码（v1.0.36 需求方）：后台「参数设置 → 二维码」维护，方便顾客扫码找到我们。
            ApplyAboutQr(brand);

            // 截图演示兜底（v1.0.36）：本机缓存里没配二维码时，摆一块"假"的，
            // 让验收截图上能看到这块长什么样 —— 只认 --shot= 场景，绝不写盘、不影响真实店铺。
            if (UiSettings.ShotDefaults)
            {
                try
                {
                    ShowShotQr(AboutQrBox, AboutQrImage, AboutQrTip);
                }
                catch { }
            }
        }
        catch
        {
            // 取不到就留空，不影响设置窗的其他功能
        }
    }

    /// <summary>
    /// 把后台配的二维码贴到「关于本机」（v1.0.36）。
    /// ★ 加载策略：后台给的是 URL（http/https），本地直接 DownloadData；
    ///   下载失败（断网 / 后台没配 CDN）**不弹错、不留空框** —— 整块收起来，
    ///   收银台在没网的门店里照样要能用，不能因为一张图报一堆错。
    /// ★ 同时支持本地文件路径：后台若下发相对路径，先从缓存目录找，找不到就当作下载失败。
    /// </summary>
    private void ApplyAboutQr(BrandConfig? brand)
    {
        if (AboutQrBox == null || AboutQrImage == null) return;

        var url = (brand?.QrImage ?? "").Trim();
        if (url.Length == 0) { AboutQrBox.Visibility = Visibility.Collapsed; return; }

        var tip = (brand?.QrTip ?? "").Trim();
        if (tip.Length == 0) tip = "微信扫一扫，加客服 / 看产品";
        if (AboutQrTip != null) AboutQrTip.Text = tip;

        try
        {
            var bmp = LoadQrBitmap(url);
            if (bmp == null) { AboutQrBox.Visibility = Visibility.Collapsed; return; }
            AboutQrImage.Source = bmp;
            AboutQrBox.Visibility = Visibility.Visible;
        }
        catch
        {
            AboutQrBox.Visibility = Visibility.Collapsed;   // 一张图而已，绝不因此影响设置窗
        }
    }

    /// <summary>
    /// 截图专用：本机没配二维码时，画一张「示意」二维码摆上去（v1.0.36）。
    /// ★ 只画内存里的假图，不写任何文件、不碰后台配置 —— 纯粹是为了验收截图上
    ///   能看见「关于本机」底部这块东西的位置和大小。
    /// </summary>
    private static void ShowShotQr(System.Windows.Controls.StackPanel box,
                                   System.Windows.Controls.Image img,
                                   System.Windows.Controls.TextBlock tip)
    {
        if (box == null || img == null) return;
        const int n = 25, cell = 5;      // 25×25 码元，5px 一格 → 125px，接近真实的 132
        var bmp = new System.Windows.Media.Imaging.WriteableBitmap(
            n * cell, n * cell, 96, 96, System.Windows.Media.PixelFormats.Bgra32, null);
        var px = new byte[bmp.PixelWidth * bmp.PixelHeight * 4];
        for (var y = 0; y < bmp.PixelHeight; y++)
        {
            for (var x = 0; x < bmp.PixelWidth; x++)
            {
                var i = (y * bmp.PixelWidth + x) * 4;
                // 伪随机 + 三个定位角（二维码的识别特征），看起来像那么回事
                var cx = x / cell; var cy = y / cell;
                var corner = (cx < 7 && cy < 7) || (cx >= n - 7 && cy < 7) || (cx < 7 && cy >= n - 7);
                var on = corner
                    ? !((cx % 7 == 1 || cx % 7 == 5) && (cy % 7 == 1 || cy % 7 == 5)) && (cx % 7 != 3 || cy % 7 == 3)
                    : ((cx * 73856093 ^ cy * 19349663 ^ (cx + cy) * 83492791) >> 3 & 1) == 1;
                var v = on ? (byte)0x14 : (byte)0xFF;
                px[i] = v; px[i + 1] = v; px[i + 2] = v; px[i + 3] = 0xFF;
            }
        }
        bmp.WritePixels(new System.Windows.Int32Rect(0, 0, bmp.PixelWidth, bmp.PixelHeight),
            px, bmp.PixelWidth * 4, 0);
        bmp.Freeze();
        img.Source = bmp;
        if (tip != null) tip.Text = "微信扫一扫，加客服 / 看产品（截图示意）";
        box.Visibility = Visibility.Visible;
    }

    /// <summary>取二维码位图：先当本地文件，再当网络地址。</summary>
    private static System.Windows.Media.Imaging.BitmapImage? LoadQrBitmap(string src)
    {
        try
        {
            if (src.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
                || src.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                // 用 HttpClient（WebClient 在 .NET 8 已标记过时）；超时 6 秒，别让断网的店卡住设置窗
                using var http = new System.Net.Http.HttpClient { Timeout = TimeSpan.FromSeconds(6) };
                var bytes = http.GetByteArrayAsync(src).GetAwaiter().GetResult();
                if (bytes == null || bytes.Length == 0) return null;
                var b = new System.Windows.Media.Imaging.BitmapImage();
                b.BeginInit();
                b.CacheOption = System.Windows.Media.Imaging.BitmapCacheOption.OnLoad;
                b.StreamSource = new MemoryStream(bytes);
                b.EndInit();
                b.Freeze();
                return b;
            }

            if (File.Exists(src))
            {
                var b = new System.Windows.Media.Imaging.BitmapImage();
                b.BeginInit();
                b.CacheOption = System.Windows.Media.Imaging.BitmapCacheOption.OnLoad;
                b.UriSource = new Uri(src, UriKind.Absolute);
                b.EndInit();
                b.Freeze();
                return b;
            }
        }
        catch { /* 下载/读取失败按空处理 */ }
        return null;
    }

    private void Fill(UiSettings s)
    {
        GoodsWidthBox.Text = N(s.GoodsWidth);
        GoodsHeightBox.Text = N(s.GoodsHeight);
        GoodsFontBox.Text = N(s.GoodsFontSize);
        GoodsColsBox.Text = s.GoodsCols.ToString();    // v1.0.45：行列数（0=自动）
        GoodsRowsBox.Text = s.GoodsRows.ToString();

        ShowPriceChk.IsChecked = s.ShowPrice;
        ShowSpecChk.IsChecked = s.ShowSpec;
        ShowSkuChk.IsChecked = s.ShowSku;
        ShowBarcodeChk.IsChecked = s.ShowBarcode;           // v1.0.23：条码 / 编码（默认开）
        ShowMemberPriceChk.IsChecked = s.ShowMemberPrice;   // v1.0.97：会员价角标（默认开）
        ShowStockChk.IsChecked = s.ShowStock;               // v1.0.97：库存（默认关）

        ColNameBox.Text = N(s.ColName);
        ColPriceBox.Text = N(s.ColPrice);
        ColQtyBox.Text = N(s.ColQty);
        ColAmountBox.Text = N(s.ColAmount);
        ColFlagBox.Text = N(s.ColFlag);
        ColBarcodeBox.Text = N(s.ColBarcode);
        CartFontBox.Text = N(s.CartFontSize);
        CartNoChk.IsChecked = s.CartShowNo;              // v1.8.0：购物车序号列
        CartBarcodeChk.IsChecked = s.CartShowBarcode;   // v1.0.45：条码列

        SaleWidthBox.Text = N(s.SaleWidth);
        CtrlWidthBox.Text = N(s.CtrlWidth);

        AutoClearChk.IsChecked = s.AutoClearAfterPay;
        MultiCartChk.IsChecked = s.MultiCartOn;       // v1.0.71：多购物车
        SelectAfterAddChk.IsChecked = s.SelectAfterAdd;
        ShortcutChk.IsChecked = s.ShowShortcutHint;
        ScanCreateChk.IsChecked = s.ScanCreateEnabled;   // v100：扫码建档
        AddSoundChk.IsChecked = s.AddSoundOn;            // v110：加购提示音
        SettleSpeechChk.IsChecked = s.SettleSpeechOn;   // v110：结算语音
        CashRoundingCombo.SelectedIndex = s.CashRounding;
        _roundInit = s.CashRounding;   // v1.3.0：记住原始档位，判断收银员是否真改过
        CashFullChk.IsChecked = s.CashFullByDefault;   // v1.0.47：默认现金付全款

        FillScanCreateHint();

        LogUploadChk.IsChecked = s.LogUploadEnabled;   // v96：日志上传开关
        LogKeepBox.Text = N(s.LogKeepDays);            // v96：本机日志保留天数

        _cartOnLeft = s.CartOnLeft;                    // v105：左右布局（购物车在左）
        FillLayoutCards();

        AllowDesktopSwitchChk.IsChecked = s.AllowDesktopSwitch;   // v1.0.35：窗口模式（默认锁全屏）
        FillVoiceHint();                                          // v1.0.35：没装中文语音包就提示 + 给跳转
    }

    private static string N(double v) => v.ToString("0.##", CultureInfo.InvariantCulture);

    /// <summary>
    /// 「扫码建档」开关下面那行小字（v100）。
    /// 顺手把本机类别数带出来 —— 类别是建档的必填项，本机一个类别都没有的话，
    /// 开关打开也建不了档，得先让收银员知道去后台建分类。
    /// </summary>
    private void FillScanCreateHint()
    {
        try
        {
            var cats = MiLiCashier.Data.ProductCats.Load();
            var tail = cats.Count > 0
                ? "本机现有 " + cats.Count + " 个类别可选：" + string.Join("、", cats.Take(4).Select(c => c.Name))
                  + (cats.Count > 4 ? " 等" : "")
                : "⚠ 本机还没有商品类别，建档时选不了类别：请先到后台「商品管理 → 商品分类」建一个，再点「同步商品」";
            ScanCreateHint.Text = "扫到的条码本机档案里没有时，弹一个「是否建档」的问句；"
                                + "点「是」就填条码 / 名称 / 类别 / 零售价，建完直接录进本单。" + tail;
        }
        catch
        {
            ScanCreateHint.Text = "";
        }
    }

    /// <summary>
    /// 「结算语音播报」下面那条提示（v1.0.35，需求方 2026-09-23 要求）：
    ///   本机没有可用的**中文**语音包时，明确告诉收银员去哪儿装 —— 并给一个按钮直接跳过去；
    ///   有语音包、或用户本就没开语音播报，就不显示（不打扰）。
    /// </summary>
    private void FillVoiceHint()
    {
        try
        {
            var on = SettleSpeechChk.IsChecked == true;
            if (!on || Voice.HasChineseVoice())
            {
                VoiceHintBox.Visibility = Visibility.Collapsed;
                return;
            }

            VoiceHintBox.Visibility = Visibility.Visible;
            VoiceHintText.Text =
                "⚠ 本机还没有中文语音包，结算现在只会响提示音、念不出金额。"
                + "点右边按钮打开 Windows 语音设置 → 「添加语音」装上中文（中国大陆），装完重开收银台就能念金额了。";
        }
        catch { VoiceHintBox.Visibility = Visibility.Collapsed; }
    }

    /// <summary>打开 Windows「语音」设置页（ms-settings:speech），让收银员自己装中文语音包。</summary>
    private void VoiceSettingsBtn_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("ms-settings:speech")
            {
                UseShellExecute = true,
            });
        }
        catch
        {
            try
            {
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("control.exe", "/name Microsoft.Speech")
                {
                    UseShellExecute = true,
                });
            }
            catch
            {
                ConfirmDialog.Info(this, "打不开系统设置",
                    "请手动到「设置 → 时间和语言 → 语音 → 添加语音」安装中文（中国大陆）语音包，装完重开收银台。",
                    warn: true);
            }
        }
    }

    /// <summary>读一个数字框：空或写错就沿用原值（不报错烦人）。</summary>
    private static double ReadNum(System.Windows.Controls.TextBox box, double fallback)
    {
        var raw = (box.Text ?? "").Trim().Replace("，", ".");
        return double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var v) ? v : fallback;
    }

    /// <summary>v1.0.45：读行列数（0 = 自动；非数字 / 负数一律回 0）。</summary>
    private static int ReadCols(System.Windows.Controls.TextBox box)
    {
        return int.TryParse((box.Text ?? "").Trim(), out var v) && v > 0 ? v : 0;
    }

    private void ResetBtn_Click(object sender, RoutedEventArgs e)
    {
        Fill(new UiSettings());
        // 快捷键与打印不走 Fill（实时写 _hk / 控件），这里单独回默认
        _hk.LetterKeysOn = true;
        foreach (var id in HotkeyIds) HotKeys.Set(_hk, id, HotKeys.DefaultOf(id));
        LetterKeysOnChk.IsChecked = true;
        BuildHotkeyList();
        FillPrint(new UiSettings());
        HotkeyMsg.Text = "";
        PrintMsg.Text = "";
        StatusText.Foreground = System.Windows.Media.Brushes.SeaGreen;
        StatusText.Text = "已填回默认值，点「保存并应用」生效";
    }

    private void CancelBtn_Click(object sender, RoutedEventArgs e) => Close();

    private void OkBtn_Click(object sender, RoutedEventArgs e)
    {
        if (CommitSettings())
        {
            DialogResult = true;
            Close();
        }
    }

    /// <summary>
    /// v1.2.7：把界面上所有值收成 <see cref="Result"/>。
    /// 从 OkBtn_Click 抽出来，是因为「账号与班次」页的修改密码 / 离机 / 交班
    /// 也要先照常保存设置再回主界面执行动作。
    /// 返回 false = 没保存（目前只可能是行列数被拒之类的可恢复情况）。
    /// </summary>
    private bool CommitSettings()
    {
        /* v1.2.8：没有「系统设置」权限（收银员）时，这页只用来发起改密码 / 离机 / 交班，
           绝不能顺手把隐藏页上的值写回去（它们只是 Loaded 时的原值，但「恢复默认」能把它刷成默认）。
           直接原样返回 → 主界面 ApplyUiSettings 拿到的是同一份对象，等于什么都没改。 */
        if (!Session.Perms.Settings) return true;

        // v1.2.9：硬件外设页一起落盘（放权限判断之后 —— 收银员不该改打印机 / 钱箱参数）
        try { HwPanel?.Commit(); } catch { /* 硬件配置写不进去，也不能拦着保存其它设置 */ }

        /* v1.0.17（需求方 2026-12-18）：行列数只许往小调。
           填 50×50 也好、填 9 列也好，都按这台机真正放得下的上限收回，并**明确告诉他为什么**——
           不弹提示的话，收银员会以为"设置没生效"或者"软件坏了"。 */
        var cols = ReadCols(GoodsColsBox);
        var rows = ReadCols(GoodsRowsBox);
        var clampMsg = "";
        if (cols > 0 && cols > LimitCols)
        {
            clampMsg += $"每行列数填的是 {cols}，这台机的商品区最多放 {LimitCols} 列，已改成 {LimitCols} 列。\n";
            cols = LimitCols;
            GoodsColsBox.Text = cols.ToString();
        }
        if (rows > 0 && rows > LimitRows)
        {
            clampMsg += $"每屏行数填的是 {rows}，这台机的商品区最多放 {LimitRows} 行，已改成 {LimitRows} 行。\n";
            rows = LimitRows;
            GoodsRowsBox.Text = rows.ToString();
        }
        if (clampMsg.Length > 0)
        {
            MessageBox.Show(this,
                clampMsg + $"\n上限是按「卡片最小 110 像素宽 × 三行文字高」和当前商品区尺寸算的（本机 {LimitCols}×{LimitRows}）。\n" +
                "再往上加，商品名就只剩一两个字、卡片也点不准了。\n" +
                "要放更多商品：把「商品块宽度 / 高度」调小，或者把购物车那栏（分栏宽度）调窄一点。",
                "行列数超出本机上限", MessageBoxButton.OK, MessageBoxImage.Information);
        }

        var s = new UiSettings
        {
            GoodsWidth = ReadNum(GoodsWidthBox, Result.GoodsWidth),
            GoodsHeight = ReadNum(GoodsHeightBox, Result.GoodsHeight),
            GoodsFontSize = ReadNum(GoodsFontBox, Result.GoodsFontSize),
            GoodsCols = cols,          // v1.0.45 / v1.0.17 已按本机上限夹过
            GoodsRows = rows,

            ShowPrice = ShowPriceChk.IsChecked == true,
            ShowSpec = ShowSpecChk.IsChecked == true,
            ShowSku = ShowSkuChk.IsChecked == true,
            ShowBarcode = ShowBarcodeChk.IsChecked == true,           // v1.0.23：条码 / 编码
            ShowMemberPrice = ShowMemberPriceChk.IsChecked == true,   // v1.0.97
            ShowStock = ShowStockChk.IsChecked == true,               // v1.0.97

            ColName = ReadNum(ColNameBox, Result.ColName),
            ColPrice = ReadNum(ColPriceBox, Result.ColPrice),
            ColQty = ReadNum(ColQtyBox, Result.ColQty),
            ColAmount = ReadNum(ColAmountBox, Result.ColAmount),
            ColFlag = ReadNum(ColFlagBox, Result.ColFlag),
            ColBarcode = ReadNum(ColBarcodeBox, Result.ColBarcode),
            CartFontSize = ReadNum(CartFontBox, Result.CartFontSize),
            CartShowNo = CartNoChk.IsChecked == true,       // v1.8.0：购物车序号列
            CartShowBarcode = CartBarcodeChk.IsChecked == true,   // v1.0.45

            SaleWidth = ReadNum(SaleWidthBox, Result.SaleWidth),
            CtrlWidth = ReadNum(CtrlWidthBox, Result.CtrlWidth),

            AutoClearAfterPay = AutoClearChk.IsChecked == true,
            MultiCartOn = MultiCartChk.IsChecked == true,     // v1.0.71：多购物车
            SelectAfterAdd = SelectAfterAddChk.IsChecked == true,
            ShowShortcutHint = ShortcutChk.IsChecked == true,
            ScanCreateEnabled = ScanCreateChk.IsChecked == true,   // v100：扫码建档
            AddSoundOn = AddSoundChk.IsChecked == true,           // v110：加购提示音（原先漏读，这里补上，确保开关真的生效）
            SettleSpeechOn = SettleSpeechChk.IsChecked == true,   // v110：结算语音
            Theme = _theme,                                        // v101：界面主题（点卡片时已立即生效）
            Accent = _accent,                              // v112：主题色（同上，点卡片时已立即生效）
            CartOnLeft = _cartOnLeft,                              // v105：左右布局（购物车在左 / 在右）
            CashRounding = CashRoundingCombo.SelectedIndex < 0 ? Result.CashRounding : CashRoundingCombo.SelectedIndex,
            CashFullByDefault = CashFullChk.IsChecked == true,   // v1.0.47：默认现金付全款

            // v96：日志（起始时间不在这里算 —— 由 LogPrefs.Apply 在「关 → 开」那一下记当前时间，
            //      保证"从哪一刻开始上传"只有一处产生，不会两处算出两个值）
            LogUploadEnabled = LogUploadChk.IsChecked == true,
            LogUploadFrom = Result.LogUploadFrom,
            LogKeepDays = (int)Math.Round(ReadNum(LogKeepBox, Result.LogKeepDays)),

            // v111：快捷键（全部来自 _hk 工作副本；Normalize 会再夹一遍合法 / 去重）
            LetterKeysOn = _hk.LetterKeysOn,
            KeyMember = _hk.KeyMember,
            KeyHold   = _hk.KeyHold,
            KeyGoods  = _hk.KeyGoods,
            KeyWork   = _hk.KeyWork,
            KeyPrize  = _hk.KeyPrize,
            KeySettle = _hk.KeySettle,

            // v111：打印小票（全部来自控件）
            AutoPrintReceipt = AutoPrintChk.IsChecked == true,
            // v1.0.36：用户在这里（或结算窗）动过就一直算"本机已表态"，后台默认值不再覆盖
            AutoPrintTouched = true,
            // v1.3.0：只有真改了「抹零规则」才锁本机，否则保留后台规则继续下发
            RoundTouched = Result.RoundTouched || (CashRoundingCombo.SelectedIndex >= 0 && CashRoundingCombo.SelectedIndex != _roundInit),
            PrintWidth  = CurrentPrintWidth(),
            PrintTemplate = CurrentPrintTpl(),
            PrintCopies = CurrentPrintCopies(),
            PrintFooter = (PrintFooterBox.Text ?? "").Trim(),
            PrintQr = PrintQrChk.IsChecked == true,
            // v1.3.0：本机微调开关一起存；关着的小票设置下次进设置页会按后台默认重铺
            PrintLocalOverride = PrintLocalOverrideChk.IsChecked == true,

            // ★ v1.0.108 打印通路 + 指定打印机 / LPT 端口
            PrintMode       = CurrentPrintMode(),
            PrintPort       = CurrentLptPort(),
            ReceiptPrinter  = CurrentPrintMode() == "lpt" ? "" : CurrentReceiptPrinter(),

            AllowDesktopSwitch = AllowDesktopSwitchChk.IsChecked == true,   // v1.0.35：允许切桌面（调试）

            // v1.0.66：顾客副屏（客显）—— 启用 / 配色 / 会员条 / 推荐开关
            // ★ v1.0.108 兜底：没检测到第二块屏却还是勾上了（只可能来自老配置的强制回填），
            //   这里存 false。理由 —— 一个永远不出现的副屏开关留着，
            //   下次有人排查"副屏怎么不开"会先把整个功能当坏的。
            DualScreenOn    = _dualScreenOk && DualScreenChk.IsChecked == true,
            ScreenPalette   = _screenPal,
            ScreenMemberBar = ScreenMemberChk.IsChecked == true,
            ScreenRecoOn    = ScreenRecoChk.IsChecked == true,
        };
        s.Normalize();   // 越界自动夹回（含快捷键去重 / 模板回退，双保险）

        // v110：开关变化/保存时把语音设置灌进 Voice 模块（关掉即静音，不影响任何收款流程）
        Voice.AddSoundOn = s.AddSoundOn;
        Voice.SettleSpeechOn = s.SettleSpeechOn;

        Result = s;
        return true;
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        /* v1.2.8：以前这里 GoodsWidthBox.Focus()+SelectAll()。默认页改成「账号与班次」以后，
           那个输入框在折叠的外观页里 —— 聚焦它会把内容区滚到半腰，收银员看到的第一张卡被切一半，
           而且光标落在看不见的框里，打字没反应。现在只保证从顶部开始。 */
        MainScroll.ScrollToTop();

        // v1.0.35：语音播报开关一动就重判“有没有中文语音包”，提示条跟着亮 / 灭
        SettleSpeechChk.Checked += (_, _) => FillVoiceHint();
        SettleSpeechChk.Unchecked += (_, _) => FillVoiceHint();
        FillVoiceHint();
    }

    /// <summary>
    /// 自检 / 摆拍用：返回当前设置窗的关键读数。
    /// 分类名 + 快捷键列表（会员=M;挂单=G;...）+ 纸宽 + 模板 + 份数 + 开关。
    /// </summary>
    internal string ShotRead()
    {
        var sb = new StringBuilder();
        sb.AppendLine("分类=" + _currentCat);
        sb.Append("快捷键=");
        foreach (var it in HotKeys.All(_hk))
            sb.Append(it.Name + "=" + it.Key + ";");
        sb.AppendLine();
        sb.AppendLine("启用字母快捷键=" + _hk.LetterKeysOn);
        sb.AppendLine("纸宽=" + CurrentPrintWidth());
        sb.AppendLine("模板=" + CurrentPrintTpl());
        sb.AppendLine("份数=" + CurrentPrintCopies());
        sb.AppendLine("二维码=" + (PrintQrChk.IsChecked == true));
        sb.AppendLine("自动打印=" + (AutoPrintChk.IsChecked == true));
        return sb.ToString();
    }

    /// <summary>
    /// 自检 / 摆拍用（v1.0.41）：程序化切「纸宽」下拉，模拟用户点击，返回切换后的预览文本。
    /// 用来断言「换纸宽 → 预览确实变了」（需求方反馈「选了纸宽预览没任何变化」）。
    /// </summary>
    internal string ShotSetWidth(string paper)
    {
        ShotGoto("打印");
        var want = string.Equals((paper ?? "").Trim(), "80", StringComparison.OrdinalIgnoreCase) ? "80" : "58";
        int i = IndexOfTpl(PrintWidthCombo, want);
        if (i >= 0) PrintWidthCombo.SelectedIndex = i;
        return PreviewBox.Text;
    }

    /// <summary>自检 / 摆拍用（v1.0.41）：程序化切「模板」下拉到第 index 项（越界忽略）。</summary>
    internal string ShotSetTpl(int index)
    {
        ShotGoto("打印");
        if (index >= 0 && index < PrintTplCombo.Items.Count) PrintTplCombo.SelectedIndex = index;
        return PreviewBox.Text;
    }

    /// <summary>自检 / 摆拍用：当前「模板」下拉有几项。</summary>
    internal int ShotTplCount() => PrintTplCombo.Items.Count;

    /// <summary>自检 / 摆拍用：列出「模板」下拉的项名（证明列的是后台下发的模板）。</summary>
    internal string ShotTplItems()
    {
        var names = new List<string>();
        foreach (var o in PrintTplCombo.Items)
        {
            if (o is ComboBoxItem it) names.Add((it.Content as string ?? "") + "=" + (it.Tag as string ?? ""));
        }
        return string.Join(" | ", names);
    }

    /// <summary>自检 / 摆拍用：当前预览框文本。</summary>
    internal string ShotPreviewText() => PreviewBox.Text;

    /// <summary>
    /// 自检 / 摆拍用：切到指定分类（"快捷键" / "打印" / "外观" / "收银" / "系统" 均可，支持中英文关键字）。
    /// 供截图脚本把设置窗摆到想拍的那一页。
    /// </summary>
    internal void ShotGoto(string cat)
    {
        var c = (cat ?? "").ToLowerInvariant();
        string key = c.Contains("hotkey") || c.Contains("快捷键") ? "hotkey"
                   : c.Contains("print")  || c.Contains("打印")   ? "print"
                   : c.Contains("appearance") || c.Contains("外观") ? "appearance"
                   : c.Contains("cashier") || c.Contains("收银")   ? "cashier"
                   : c.Contains("screen")  || c.Contains("副屏")   ? "screen"
                   : c.Contains("device")  || c.Contains("硬件")   ? "device"
                   : c.Contains("pay")     || c.Contains("支付")   ? "pay"
                   : c.Contains("account") || c.Contains("账号")   ? "account"
                   : c.Contains("system")  || c.Contains("系统")   ? "system"
                   : "appearance";
        SelectCategory(key);
    }

    // ---------------- v1.0.18：移动支付（巨彩付） ----------------

    /// <summary>把当前生效的巨彩付参数填进设置页。</summary>
    private void FillPay()
    {
        var c = AppConfig.JuCaiFu;
        PayMchNoBox.Text = c.MchNo ?? "";
        PayAppIdBox.Text = c.AppId ?? "";
        PayTermIdBox.Text = string.IsNullOrWhiteSpace(c.TermId) ? "88888888" : c.TermId;
        PayKeyBox.Text = c.Key ?? "";
        // 网关只读展示，且按商户号取固定域名（库里/文件里就算存着错域名也不显示那个）
        PayGatewayBox.Text = AppConfig.FixedJuCaiGateway(c.MchNo);
        PayChannelBox.Text = c.ChannelNo ?? "";
        RecWeChatChk.IsChecked = AppConfig.RecordPay.WeChat;
        RecAliPayChk.IsChecked = AppConfig.RecordPay.AliPay;
        PayMsg.Text = "";
        PayUseLocalChk.IsChecked = AppConfig.JuCaiFuUseLocal;
        ApplyPayEditability();     // v1.3.0：后台有参数 → 本机只读
        RefreshPayStatus();
        RefreshPayList();
    }

    /// <summary>
    /// v1.3.0（需求方 2026-12-21）：「使用本机参数」开关 + 后台优先。
    ///   后台填了参数 → 本机字段只读（显示后台的值），这时点保存也改不了，避免两边掐架；
    ///   后台没填 → 只有把开关打开（且当前账号有「收银设置」权限）才允许填。
    /// </summary>
    private void ApplyPayEditability()
    {
        bool canEditPerm = Session.Perms.Settings;              // pos:settings
        bool remoteHas = RemotePayHasValue(out var remote);     // 后台下发了参数

        PayUseLocalChk.IsEnabled = canEditPerm;                 // 没权限：开关都点不动

        // v1.3.0：**只有开关打开才允许填**（不管后台有没有值）—— 后台没值时尤其如此，
        // 否则收银员随手填一半，结算页就多一格永远收不到钱的"未配置"通道。
        bool editable = canEditPerm && AppConfig.JuCaiFuUseLocal;

        foreach (var t in new[] { PayMchNoBox, PayAppIdBox, PayTermIdBox, PayKeyBox, PayGatewayBox, PayChannelBox })
        {
            t.IsReadOnly = !editable;
            t.Opacity = editable ? 1.0 : 0.65;
        }
        PaySaveBtn.IsEnabled = editable;
        PayTestBtn.IsEnabled = true;                            // 测试连通只是查单，只读也能测

        string src;
        if (!canEditPerm)
            src = "当前账号没有「收银设置」权限：本机参数看得到、改不了；要改请让店长/管理员登录。";
        else if (AppConfig.JuCaiFuUseLocal)
            src = "当前生效：本机参数（后台下发的参数不会覆盖本机）。填完点「保存并立即生效」。";
        else if (remoteHas)
            src = "当前生效：后台下发的参数（商户号 " + (remote.MchNo ?? "") + "）—— 本机字段只读。"
                + "只有门店要临时改成本机参数时，才勾上面的开关。";
        else
            src = "后台还没填付款方式参数，本机也没开「使用本机参数」：现在这一页只读。"
                + "要在这台机上填，先勾上面的开关；或去后台一次配好，所有收银台都用。";

        PayRemoteText.Text = src;
        PayRemoteText.Foreground = (Brush)FindResource(editable || (canEditPerm && remoteHas) ? "TxtDim" : "Warn");
    }

    /// <summary>后台「收银设置 → 付款方式」里有没有下发可用的巨彩参数。</summary>
    private static bool RemotePayHasValue(out JuCaiFuConfig cfg)
    {
        cfg = new JuCaiFuConfig();
        try
        {
            var r = Data.CashierConfigStore.Cached()?.Jucaifu;
            if (r == null) return false;
            if (string.IsNullOrWhiteSpace(r.MchNo) || string.IsNullOrWhiteSpace(r.Key)) return false;
            cfg = r;
            return true;
        }
        catch { return false; }
    }

    /// <summary>勾/取消「使用本机参数」：先查权限，再落盘，然后重算哪些框能改。</summary>
    private void PayUseLocalChk_Click(object sender, RoutedEventArgs e)
    {
        if (!Session.Perms.Settings)
        {
            PayUseLocalChk.IsChecked = AppConfig.JuCaiFuUseLocal;    // 还原，别让勾选状态骗人
            PayMsg.Foreground = (Brush)FindResource("Warn");
            PayMsg.Text = "没有「收银设置」权限，不能切换本机参数开关。请让店长/管理员登录后再改。";
            return;
        }

        var on = PayUseLocalChk.IsChecked == true;
        AppConfig.SetJuCaiFuUseLocal(on);      // 内部已经抛 PaymentChanged，主界面会重建支付通道
        ApplyPayEditability();
        RefreshPayStatus();
        PayMsg.Foreground = (Brush)FindResource("TxtDim");
        PayMsg.Text = on ? "已切换为「使用本机参数」：下面填的这套会盖过后台下发的参数。"
                         : "已切换为「优先用后台参数」：后台填了就用后台的，本机字段变只读。";
    }

    /// <summary>
    /// v1.2.7：结算页到底会不会出现扫码格 —— 这一步和参数无关，取决于后台「付款方式」里有没有启用。
    /// 参数填得再对，后台没开这一项，结算窗里就是不出现，现场看着就是"配置了不生效"。
    /// </summary>
    private void RefreshPayList()
    {
        try
        {
            var chans = Data.CashierConfigStore.Cached()?.Channels();
            Data.PayChannel? hit = null;
            if (chans != null)
            {
                foreach (var c in chans)
                {
                    var k = (c.Key ?? "").Trim().ToLowerInvariant();
                    if (k == "jucai" || k == "aggregate" || k == "unionpay" || k == "bank") { hit = c; break; }
                }
            }
            bool on = hit != null;
            // v1.2.8：分三层说清 ——「后台开没开这一项」「后台有没有把通道停用」「本机参数能不能真收到钱」
            // 是三件事，只报第一层，收银员会以为"后台开了就能收"，现场又说"配了不生效"。
            var backendOff = hit != null && !(hit.ReadyFromBackend ?? hit.Ready);
            var localOk = !AppConfig.UseMock && AppConfig.JuCaiFuReady && !AppConfig.JuCaiFuIsTestGateway;
            PayListText.Foreground = (Brush)FindResource(on && localOk && !backendOff ? "TxtDim" : "Warn");
            PayListText.Text = !on
                ? "结算页不会出现扫码格：后台「收银设置 → 付款方式」里还没启用 巨彩付 / 银联，先去后台打开，再回这里点「保存并立即生效」。"
                : backendOff
                    ? "结算页那格会标「未配置」：这条通道在后台被停用了（配置里 enabled=false），先去后台「收银设置 → 付款方式」重新启用。"
                    : (localOk
                        ? "结算页会出现「巨彩付」：后台已启用，本机参数也是正式参数，可以直接扫码收款。"
                        : "结算页会出现「巨彩付」但标着「未配置」：后台已启用，本机参数还不够真收款 —— 按上面红字那行补参数。");
        }
        catch { PayListText.Text = ""; }
    }

    /// <summary>当前这套参数到底是"能用/不能用"，用一句话写在页面上。</summary>
    private void RefreshPayStatus()
    {
        try
        {
            if (AppConfig.UseMock)
            {
                PayStatusText.Foreground = (Brush)FindResource("Warn");
                PayStatusText.Text = "⚠ 模拟支付模式（UseMock=true）：不会真扣款，只适合培训/演示。";
                return;
            }
            if (!AppConfig.JuCaiFuReady)
            {
                PayStatusText.Foreground = (Brush)FindResource("Warn");
                PayStatusText.Text = "✕ 参数不全（缺商户号或签名密钥）：扫码收款会直接失败，结算页的扫码格会标「未配置」。";
                return;
            }
            if (AppConfig.JuCaiFuIsTestGateway)
            {
                // v1.2.7：以前这里写"测试环境也能收"，结算页却按未配置挡住了 —— 两处口径打架，
                // 现场看到的就是"我配了但不生效"。现在统一按"未配置"说，并告诉他要改哪三项。
                PayStatusText.Foreground = (Brush)FindResource("Warn");
                PayStatusText.Text = "✕ 现在用的是测试网关 / 测试商户号：只能演示，结算页会把扫码格标成「未配置」、不让点。"
                                   + "\n请把签约拿到的 正式商户号 + 正式签名密钥 + 正式网关地址 三项一起填上再点保存。";
                return;
            }
            PayStatusText.Foreground = (Brush)FindResource("Success");
            PayStatusText.Text = "✓ 通道可用：正式参数（直连巨彩付，不依赖本店服务器，扫码收款可以真到账）。"
                               + "\n参数来源：" + (AppConfig.JuCaiFuUseLocal ? "本机（%LOCALAPPDATA%\\MiLiCashier\\appsettings.json）"
                                                                          : "后台「收银设置 → 付款方式」下发");
        }
        catch { PayStatusText.Text = ""; }
    }

    private void PaySaveBtn_Click(object sender, RoutedEventArgs e)
    {
        var cfg = new JuCaiFuConfig
        {
            MchNo = (PayMchNoBox.Text ?? "").Trim(),
            AppId = (PayAppIdBox.Text ?? "").Trim(),
            TermId = (PayTermIdBox.Text ?? "").Trim(),
            Key = (PayKeyBox.Text ?? "").Trim(),
            // 网关不再取输入框的值（框已只读）：按商户号钉死测试/正式域名
            Gateway = AppConfig.FixedJuCaiGateway(PayMchNoBox.Text),
            ChannelNo = (PayChannelBox.Text ?? "").Trim(),
        };
        if (cfg.MchNo.Length == 0 || cfg.Key.Length == 0)
        {
            PayMsg.Foreground = (Brush)FindResource("Warn");
            PayMsg.Text = "商户号与签名密钥必填，其它空着也行（网关地址由系统按商户号自动选）。";
            return;
        }

        AppConfig.SaveJuCaiFu(cfg);
        // v1.0.19：微信 / 支付宝「记录收款码」开关一起存（默认关，勾了才会在结算页出现）
        AppConfig.SaveRecordPay(new RecordPayConfig
        {
            WeChat = RecWeChatChk.IsChecked == true,
            AliPay = RecAliPayChk.IsChecked == true,
        });
        RefreshPayStatus();
        PayMsg.Foreground = (Brush)FindResource("Success");
        PayMsg.Text = "已保存到本机并立即生效：下一笔扫码收款就用这套参数（不用重启）。";
    }

    private async void PayTestBtn_Click(object sender, RoutedEventArgs e)
    {
        var cfg = new JuCaiFuConfig
        {
            MchNo = (PayMchNoBox.Text ?? "").Trim(),
            AppId = (PayAppIdBox.Text ?? "").Trim(),
            TermId = (PayTermIdBox.Text ?? "").Trim(),
            Key = (PayKeyBox.Text ?? "").Trim(),
            Gateway = AppConfig.FixedJuCaiGateway(PayMchNoBox.Text),
            ChannelNo = (PayChannelBox.Text ?? "").Trim(),
        };
        PayTestBtn.IsEnabled = false;
        PayMsg.Foreground = (Brush)FindResource("TxtDim");
        PayMsg.Text = "正在连接巨彩付网关（只查单，不会产生交易）…";
        try
        {
            var (ok, msg) = await Task.Run(() => MiLiCashier.Payments.JuCaiFuProvider.Probe(cfg));
            PayMsg.Foreground = (Brush)FindResource(ok ? "Success" : "Warn");
            PayMsg.Text = (ok ? "✓ " : "✕ ") + msg;
        }
        catch (Exception ex)
        {
            PayMsg.Foreground = (Brush)FindResource("Warn");
            PayMsg.Text = "✕ 测试失败：" + ex.Message;
        }
        finally { PayTestBtn.IsEnabled = true; }
    }

    /// <summary>自检 / 摆拍用（v1.0.17）：翻到「外观 → 商品区」那张卡，让行列上限提示进画面。</summary>
    internal void ShotShowGoodsCard()
    {
        try
        {
            ShotGoto("外观");
            GoodsCard.BringIntoView();
        }
        catch { /* 截图辅助 */ }
    }

    /// <summary>自检（v1.0.17）：行列上限提示的实际文案。</summary>
    internal string ShotGridHintText()
    {
        try { return GoodsGridHint?.Text ?? ""; } catch { return ""; }
    }

    /// <summary>
    /// 截图摆拍（v1.0.35）：强制把「本机还没有中文语音包」的提示亮出来。
    /// 本机装了语音包也能拍到这张图（截图脚本要的是确定性），且只改可见性 / 文案，
    /// **不写设置文件**（ShotsDefaults 摆拍模式下也不会落盘）。
    /// </summary>
    internal void ShotForceVoiceHint()
    {
        try
        {
            SettleSpeechChk.IsChecked = true;
            VoiceHintBox.Visibility = Visibility.Visible;
            VoiceHintText.Text =
                "⚠ 本机还没有中文语音包，结算现在只会响提示音、念不出金额。"
                + "点右边按钮打开 Windows 语音设置 → 「添加语音」装上中文（中国大陆），装完重开收银台就能念金额了。";
        }
        catch { }
    }

    /// <summary>Esc 取消；回车 = 保存并应用（数字框里敲完直接回车，不用去点按钮）。</summary>
    protected override void OnKeyDown(KeyEventArgs e)
    {
        // 捕获按键中：吞掉 Esc / 回车，避免关窗或误保存
        if (_capId != null) { e.Handled = true; return; }

        base.OnKeyDown(e);

        if (e.Key == Key.Escape) { Close(); e.Handled = true; return; }
        if (e.Key == Key.Enter)
        {
            // 多行页脚里回车是换行，不当"保存"用；单/多行数字框回车仍直接保存（沿用原行为）
            if (Keyboard.FocusedElement == PrintFooterBox) return;
            OkBtn_Click(this, new RoutedEventArgs());
            e.Handled = true;
        }
    }

    // ==================================================================
    //  v1.0.106：检测升级（原顶栏「检测升级」按钮移除，入口收到「常用设置 → 系统 → 关于本机」）
    //  逻辑完全复用 UpdateService：先 CheckAsync 看有没有新版本，
    //  有就 CheckAndDownloadAsync 把安装包下下来再弹 UpdateDialog。
    //  全程吞异常 —— 升级是锦上添花，绝不能因为它卡住设置窗 / 收银。
    // ==================================================================

    /// <summary>v1.7.4：上面那个「以后自动升级」勾选的初始化保护 —— 打开设置时回填状态不能当成用户操作。</summary>
    private bool _autoUpdateInit;

    /// <summary>打开设置窗时把「以后自动升级」的当前状态回填（不触发写文件）。</summary>
    private void InitAutoUpdateChk()
    {
        try
        {
            _autoUpdateInit = true;
            ChkAutoUpdate.IsChecked = (AppConfig.Update ?? new UpdatePref()).AutoUpdate;
        }
        finally
        {
            _autoUpdateInit = false;
        }
    }

    private void ChkAutoUpdate_Changed(object sender, RoutedEventArgs e)
    {
        if (_autoUpdateInit) return;
        try
        {
            var on = ChkAutoUpdate.IsChecked == true;
            AppConfig.SaveAutoUpdate(on);
            StatusText.Foreground = Brushes.DarkGray;
            StatusText.Text = on
                ? "已开启自动升级：以后每次打开收银台自动装新版本"
                : "已关闭自动升级：有新版本时仍会弹提示，由操作员决定";
        }
        catch (Exception ex)
        {
            StatusText.Text = "保存自动升级设置失败：" + ex.Message;
        }
    }

    /// <summary>截图模式（--shotupdate=）用：翻到「系统」页并滚到「关于本机」那张卡，让检测升级 + 自动升级开关露出来。</summary>
    internal void ShotSelectSystem()
    {
        SelectCategory("system");
        UpdateLayout();
        MainScroll.UpdateLayout();
        AboutCard.BringIntoView();     // 比 ScrollToEnd 稳：直接让目标元素自己滚进视口
        UpdateLayout();
    }

    /// <summary>截图模式（--shotupdate=）用：「关于本机」卡片本身（无头会话里滚动不一定生效，直接画这张卡最稳）。</summary>
    internal FrameworkElement ShotAboutCard => AboutCard;

    private async void BtnCheckUpdate_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            BtnCheckUpdate.IsEnabled = false;
            StatusText.Foreground = Brushes.DarkGray;
            StatusText.Text = "正在检查新版本…";
            var info = await UpdateService.CheckAsync();
            if (info == null)
            {
                StatusText.Text = $"检查未成功（{UpdateService.LastError}）；不影响收银，可稍后再试";
                return;
            }
            if (!info.HasUpdate)
            {
                StatusText.Foreground = Brushes.SeaGreen;
                StatusText.Text = $"已是最新版本（{BuildInfo.Version}）";
                return;
            }
            if (!info.HasFile)
            {
                StatusText.Text = $"发现新版本 {info.Version}，但服务器上没有安装包；请联系管理员上传后再升级";
                return;
            }

            // v1.7.4：下载改到升级窗里做（点「立即升级」才下，带进度条）。
            // 这里先问一句：在收银中途升级会关掉收银台再自动重开，别让人正结账时被打断。
            StatusText.Foreground = Brushes.DarkGray;
            StatusText.Text = $"发现新版本 {info.Version}";
            var go = MessageBox.Show(this,
                $"发现新版本 {info.Version}。\n\n现在升级会关闭收银台，装好后自动重新打开（建议交班后再升）。\n\n要现在升级吗？选「否」则保持当前版本，下次打开程序仍会提示。",
                "升级", MessageBoxButton.YesNo, MessageBoxImage.Question);
            if (go != MessageBoxResult.Yes) return;

            var dlg = new UpdateDialog(info) { Owner = this };
            dlg.ShowDialog();
            if (dlg.QuitForUpdate)
            {
                StatusText.Text = "正在安装，程序即将自动重启…";
                Application.Current.Shutdown();
                return;
            }
            StatusText.Foreground = Brushes.SeaGreen;
            StatusText.Text = $"已选择暂不升级（新版本 {info.Version} 下次打开仍会提示）";
        }
        catch (Exception ex)
        {
            StatusText.Text = $"检查升级失败：{ex.Message}（不影响收银，可稍后再试）";
        }
        finally
        {
            BtnCheckUpdate.IsEnabled = true;
        }
    }
}
