using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using MiLiCashier.Data;
using MiLiCashier.Devices;
using MiLiCashier.Models;
using MiLiCashier.Payments;

namespace MiLiCashier;

/// <summary>
/// 收银台主界面（v72 起为「商品收银」三栏布局；v73 起左右对调）。
///
/// 布局与职责（v73 需求方要求：左=销售区、右=商品选择区）：
///   左  —— 销售区（本单商品清单 + 合计 + 付款：现金 / 巨彩付 / 更多 ▾）
///   中  —— 本单操作（删除 / 改数量 / 改价 / 打折 / 手动金额 / 清空本单）
///   右  —— 商品选择区（按类别分组，点一下就录进来）
///
/// 键盘/扫码枪怎么走（关键）：
///   窗口级 PreviewKeyDown / PreviewTextInput 统一收口，焦点永远在 <c>FocusSink</c>，
///   主界面没有文本输入控件 —— 于是"扫一下/敲一下"一定落到 InputRouter 里：
///     · 字母/数字：PreviewKeyDown 里按【按键码】转 ASCII 直接喂（绕开中文输入法，见 TryVkChar）——
///       商品自编码 v74 起是纯数字（类别码 + 4 位流水），这层保留是为了不被输入法组字/截胡；
///     · 每个字符按输入速度分：≤60ms 间隔 = 扫码枪 → 进扫码缓冲；否则 = 手输 → 进码缓冲；
///     · 回车 → 把缓冲里的码交给 <see cref="DispatchCode"/> 判定；
///     · 停顿超时（扫码枪没配回车后缀）→ 定时器自动当作"扫完了"处理。
///   DispatchCode 再按长度分流：够 16 位且全数字 = 顾客付款码 → 直接发起巨彩付收款；
///   否则 = 商品码 → 查本地档案录商品（重码则弹选择框）。
/// </summary>

/// <summary>
/// 点底栏「挂单」时该走哪条路（v98 需求方要求：能挂就直接挂，别弹窗；v106 补"只有一张挂单时直接取"）。
///
/// 抽成纯函数（不碰界面、不碰库）有两个好处：
///   1. 这五条分支是"挂单按钮的全部行为"，单独可验 —— 见 MainWindow.ShotSelfCheck；
///   2. 以后要改规则（比如"空单时也允许直接开列表"），只动这一个地方。
/// </summary>
internal enum HoldClickMode
{
    /// <summary>本单有货 → 当场挂掉（不弹窗，底部提示「挂单成功」）。</summary>
    HoldNow,

    /// <summary>本单是空的、但本机有挂单 → 打开挂单列表（取单 / 删除）。</summary>
    OpenList,

    /// <summary>
    /// 本单是空的、本机**只有一张**挂单（v106）→ 直接把那张单加载回购物车，不弹列表。
    /// 需求方原话：「前台，挂单只有一个，点击挂单按钮，自动加载到购物车。」
    /// 只有一张时，让收银员在列表里"先选中、再点取单"两步纯属多余。
    /// </summary>
    AutoRecall,

    /// <summary>本单是空的、也没有挂单 → 只在底部说一句（不弹一个空窗）。</summary>
    NothingHeld,

    /// <summary>拆分收款中（已收过钱）→ 不能挂，只在底部说清原因。</summary>
    BlockedSplit,
}

public partial class MainWindow : Window
{
    private readonly BarcodeCardReader _cardReader = new();
    private PaymentService _payment = PaymentService.CreateConfigured();
    private Member? _currentMember;

    /// <summary>当前挂在本单上的会员（顾客副屏的「会员条」读它）。v1.0.66：只读暴露，理由同 ScreenCart。</summary>
    internal Member? ScreenMember => _currentMember;

    /// <summary>
    /// v1.0.32 本单用掉的券（结算窗里选的，小票 / 上报都用它）。
    /// 券减独立于整单折扣：折扣印在小票「折扣」行、上报 discount_amount_cents；
    /// 券是另一笔让利，必须分开，否则对账分不清这单到底是打折还是用券。
    ///
    /// ★ v1.0.98：核销不在这里做 —— ERP 结算（/pos/checkout）收到 coupon_ids 后
    ///   在事务里原子核销（calcCoupons + writeOffCoupons），前台只负责把选中的券 id
    ///   写进上报报文。原来那套「收款后单独调核销 + 失败进待补队列」是旧 PHP 后台的
    ///   接口（api/coupon.php），ERP 没有这个路由，留着只会每次都报「没核销成功」。
    /// </summary>
    private readonly List<UsedCoupon> _coupons = new();
    private decimal CouponCut => _coupons.Sum(c => c.Amount);

    /// <summary>
    /// v1.0.101 本单要用的积分（结算窗里输的；0 = 没抵）。
    /// 积分抵现和券一样是「压低应收」而不是一种支付方式，所以不进 _coupons / Parts，
    /// 单独一个字段贯穿到 <see cref="UploadOrderToBackend"/> → 报文的 use_points。
    /// 每单收款后清零（ResetAfterPayment），防止残留到下一单。
    /// </summary>
    private decimal _usePoints;

    /// <summary>v1.0.101 本单积分抵现抵扣的金额（元，结算窗估算值；小票印它）。</summary>
    private decimal _pointCut;

    /// <summary>本单收款状态（拆分收款：现金先付一部分，剩余继续收）。</summary>
    private readonly SplitBill _bill = new();

    /// <summary>本单每笔的方式标签（与 _bill 的金额一一对应，用于收齐后的对账文案）。</summary>
    private readonly List<string> _partLabels = new();

    // ---------------- 商品 / 本单 ----------------
    private readonly Cart _cart = new();

    /// <summary>
    /// 顾客副屏（客显，v1.0.66）读本单用的**只读**口。
    ///
    /// 副屏是另一个窗口（摆在第二块屏上），它每 250ms 拉一次这份快照决定画什么。
    /// 只读暴露的目的很明确：副屏只负责"看"，绝不能反过来改收银主流程的本单。
    /// </summary>
    internal Cart ScreenCart => _cart;

    /// <summary>本机商品档案（后台同步来的，启动时读一遍缓存在内存里供扫码查找）。</summary>
    private readonly List<Product> _products = new();

    /// <summary>
    /// 禁售商品索引（sku / barcode → 商品）：后台标了「淘汰」或「停用」的货。
    /// 这些不能卖，但仍存本机 —— 只为了扫码时能说清原因（见 <see cref="FindBlocked"/>）。
    /// </summary>
    private readonly Dictionary<string, Product> _blocked = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>商品选择区的类别筛选（空串 = 全部）。</summary>
    private string _catFilter = "";

    /// <summary>
    /// 商品区的搜索词（v1.0.52，照行业主流商品列表的搜索框）。
    /// 空串 = 不过滤。命中范围：商品名称 / 简称 / 自编码 / 国际条码 / 助记码 / 品牌。
    /// </summary>
    private string _search = "";

    // v1.0.45：行列数模式下商品块的实际宽高（RecalcGoodsBlockSize 算，MakeProductButton 用）
    private double _effGoodsW;
    private double _effGoodsH;

    // v1.0.17：商品区卡片的最小可用尺寸 / 行列硬上限（见 GetGoodsGridLimits）
    private const double GoodsMinCardW = 110D;   // 再窄「商品名前四个字」就放不下
    private const int GoodsColsCap = 8;          // 1920×1080 全屏也就 8 列
    private const int GoodsRowsCap = 8;

    /// <summary>v1.0.17：设置里的行列数被本机屏幕压小后的实际值（如「6 列 × 4 行」）；空 = 没压过。</summary>
    private string _gridClampedTo = "";

    /// <summary>v1.0.17：本机实际生效的行列数（压过上限之后的值）；0 = 没走行列模式。</summary>
    private int _effCols;
    private int _effRows;

    /// <summary>本单小票号：本单第一次要收款时才生成，落进收款记录，用于回查"这一单卖了什么"。</summary>
    private string _ticketNo = "";

    /// <summary>本单商品明细是否已落库（避免拆分收款时重复写）。</summary>
    private bool _saleItemsSaved;

    // ---------------- 键盘 / 扫码枪 ----------------
    /// <summary>输入路由：按输入速度把「扫码枪」与「手输」分开（纯逻辑，可单测）。</summary>
    private readonly InputRouter _input;

    /// <summary>手输/短扫码的码缓冲（能装字母数字：自编码 010001 / 国际条码 / 顾客付款码）。</summary>
    private readonly CodeBuffer _code = new();

    private readonly System.Diagnostics.Stopwatch _clock = System.Diagnostics.Stopwatch.StartNew();

    /// <summary>停顿轮询：扫码枪没配回车后缀时，靠它把"扫完了"这件事识别出来。</summary>
    private readonly DispatcherTimer _scanTimer = new() { Interval = TimeSpan.FromMilliseconds(120) };
    private readonly DispatcherTimer _wifiTimer = new() { Interval = TimeSpan.FromSeconds(30) };   // member server probe
    private readonly DispatcherTimer _noticeTimer = new() { Interval = TimeSpan.FromSeconds(60) }; // ⑤ 消息角标轮询（60s 刷新未读）
    private readonly DispatcherTimer _promoTimer  = new() { Interval = TimeSpan.FromMinutes(5) };  // ⑦ v1.0.67 促销生效清单轮询
    /// <summary>★ v1.0.108 顶栏时钟（网络图标左侧的日期 + 时间）。1 秒一跳，跨整点/跨天自然翻页。</summary>
    private readonly DispatcherTimer _clockTimer = new() { Interval = TimeSpan.FromSeconds(1) };

    // ---------------- 官网后台下发的开关 ----------------
    private MethodSwitches _methods = new();

    /// <summary>
    /// 后台下发的折扣上限（v1.0.36，来自 biz.discountMax；100 = 不限）。
    /// 收银台给「折扣」做校验时用它兜住 —— 后台改了 90，收银员给 8 折会被拦。
    /// </summary>
    private int _discountMaxFromSrv = 100;

    /// <summary>
    /// 后台下发的付款方式有序列表（v1.0.34：可自定义增删 / 排序 / 多币种）。
    /// 结算窗按它铺格子；老后台没下发时回退 <see cref="MethodSwitches.Channels"/> 拼的默认 6 个。
    /// </summary>
    private List<PayChannel> _channels = FilterChannelsLocal(MethodSwitches.Channels(new MethodSwitches()));

    // ---------------- 界面常用设置（需求方 v73） ----------------
    /// <summary>常用设置：商品块大小 / 本单列宽 / 收银习惯。
    ///   存 %LOCALAPPDATA%\MiLiCashier\ui_settings.json，改完立即生效并记住。</summary>
    private UiSettings _ui = new();

    // ---------------- 托盘 ----------------
    private System.Windows.Forms.NotifyIcon? _tray;
    private bool _inTray;

    // ---------------- 最小化后的桌面悬浮图标（v105） ----------------
    /// <summary>
    /// 最小化时留在桌面上的可拖动浮块（需求方：「方便收银员确认正在运行」）。
    /// 懒创建：不最小化就不建，白占一个窗口。托盘图标继续保留（右键退出那条路还在），
    /// 这个浮块是"看得见"的那一层 —— 托盘图标藏在小角落里，收银员常以为程序被关了。
    /// </summary>
    private FloatIconWindow? _floatIcon;
    /// <summary>v88：退出确认已通过。为 false 时 Closing 一律拦下（防止收银员手滑点叉直接下班）。</summary>
    private bool _exitConfirmed;

    /// <summary>
    /// v105：截图 / 自检模式专用 —— 退出时**不把界面设置落盘**。
    ///
    /// 为什么必须有：截图会把布局临时切成"购物车在左"来拍一张图，
    /// 要是 Close 时走了 ShutdownCleanup 的 _ui.Save()，需求方机器上的 ui_settings.json
    /// 就被写成"购物车在左"—— 看一眼截图，自己的收银台界面反倒翻了个个儿。
    /// 只由 <see cref="ShotForceClose"/> 置位，真机路径上永远是 false。
    /// </summary>
    private bool _shotNoSave;

    public MainWindow()
    {
        _input = new InputRouter(_code);
        InitializeComponent();
        FitToScreen();
        KillIme();
        AppDb.Init();

        /* v104（需求方 2026-09-22）：「登录以后，默认最大化才对，最大化系统任务栏现在还是显示，应该不显示！」
           做法见 ScreenKiosk：把窗口撑到**显示器整屏**（含任务栏那条）+ 置顶 —— 不用系统"最大化"，
           因为系统的最大化按**工作区**算，任务栏那条永远露在外面。
           时机：SourceInitialized（句柄已建、还没亮出来），屏幕上不会先闪一个小窗口再撑开。
           还原路口：v105 起标题栏那三个窗口按钮撤掉了，还原成窗口 = **双击标题栏**（见 ToggleMaximize）。 */
        SourceInitialized += (_, _) => ScreenKiosk.Fill(this);
        Closed += (_, _) => ScreenKiosk.Forget(this);

        /* v105：点顶栏「更多」菜单以外的任意处 → 自动收起菜单。
           用 PreviewMouseDown 且**不设 Handled**：只顺带收个浮层，绝不抢被点控件的动作 ——
           收银员点「更多」旁边的设置、WiFi 那些按钮时，动作该跑还是照跑。 */
        AddHandler(PreviewMouseDownEvent, new MouseButtonEventHandler(Window_PreviewMouseDown), true);

        _ui = UiSettings.Load();         // 读界面设置（读不到就全默认，绝不阻断启动）

        // v1.0.18（需求方 2026-12-18）：设置页里改完巨彩付参数（商户号/密钥/网关）要**立即生效**，
        //   不用重启收银台。AppConfig 改完抛事件，这里就地重建支付通道实例 —— 下一笔扫码就走新参数。
        AppConfig.PaymentChanged += () =>
        {
            try
            {
                _payment = PaymentService.CreateConfigured();
                ApplyMethodSwitches(_methods);   // v1.0.19：参数/记账开关变了，付款方式也要当场重筛
            }
            catch { }
        };

        // v110：把「收银语音/音效」开关灌进 Voice 模块（App.xaml.cs 归别人改，
        //        这里趁构造时同步一次；设置页保存时也会再同步，保证开机即按上次偏好播音）
        Voice.AddSoundOn = _ui.AddSoundOn;
        Voice.SettleSpeechOn = _ui.SettleSpeechOn;
        ApplyColumnWidths();
        ApplyPaneWidths();               // v77：购物车 / 操作栏宽度
        // v1.0.16：购物车列宽跟着面板宽度收放 —— 窄面板（1920 屏、右侧本单区只有 450 宽）下
        //   六列固定宽度加起来 484，条码列会被面板右边界裁掉半截。这里按可用宽度重算。
        CartList.SizeChanged += (_, _) => FitCartColumns();
        Loaded += (_, _) => FitCartColumns();

        /* v1.3.1 称重模式：秤有数据就往界面推（后台线程 → Dispatcher 回 UI）。
           模式没开时秤根本没连，这条订阅也是空跑，零开销。 */
        ScalePoller.Changed += r => Dispatcher.BeginInvoke(new Action(() => UpdateScaleStrip(r)));
        Closed += (_, _) => ScalePoller.Stop();
        InitScaleMode();
        ApplyPaneLayout();               // v105：左右两栏内容互换（购物车在左 / 在右）
        BuildMoreMenu();                 // v77：中间窄条的「更多」面板（按状态动态生成）
        ApplyPermissions();              // v79：按登录工号的权限收起用不上的功能

        _cardReader.CardRead += OnHardwareCardRead; // 串口/HID 读卡器读到后触发（会员卡）
        _scanTimer.Tick += ScanTimer_Tick;

        /* 支付通道预热（v99）：后台把「域名解析 + TCP + TLS 握手」提前做掉，
           免得第一笔收款（尤其是开机后很久没开张的那一笔）白等半秒握手。
           失败无所谓，不影响任何功能。 */
        JuCaiFuProvider.WarmUp();

        /* 扫码建档（v100）：开机后台补传一次「本机新建、还没传上后台」的商品档案。
           昨天断网时建的档，今天联网了要自动补上去 —— 不然它一直只存在于这一台机器上。 */
        _ = System.Threading.Tasks.Task.Run(() => ProductUploader.FlushQuiet());
    }

    /// <summary>
    /// 关掉本窗口的中文输入法。
    ///
    /// 为什么必须做：收银台只接收「商品码 / 顾客付款码」，全是字母数字，永远不需要汉字。
    /// 实测（实机界面验证抓到）：系统挂着中文输入法时，手输字母编码 P100004（v74 前的规则）
    /// 到界面里变成「怕00004」，查档案必然查不到；扫码枪的高速字符同样过 IME，
    /// 容易漏字符或被组进候选框。具体关闭方式见 <see cref="Ime.Disable"/>。
    ///
    /// ★ v100 补充：这里只关【本窗口】的输入法，不再全局 DisableTextFrameService ——
    ///   扫码建档要输中文商品名（Ime 全局禁用会让整个进程打不出汉字）。
    ///   主界面的输入走按键码（PreviewKeyDown → TryVkChar）不依赖 TSF，所以影响为零：
    ///   键盘口扫码枪发的是数字键，中文输入法下数字也是直接上屏的。
    /// </summary>
    private void KillIme() => Ime.Disable(this);

    /// <summary>
    /// 按屏幕可用区域收缩并摆正窗口。
    ///
    /// 为什么必须有：窗口是自绘标题栏（WindowStyle=None + WindowChrome），没有系统灰条。
    /// 一旦窗口比屏幕大（收银机很常见 1024×768），CenterScreen 会把窗口摆到
    /// **负坐标**（实测 top = −76）—— 左上角的图标、右上角的关闭/最小化按钮全被推到屏幕外，
    /// 收银员连窗口都关不掉、也拖不动。这里在显示前就把它压进工作区。
    ///
    /// v104 起它的定位变了一点：开机默认是**铺满整屏**（见 <see cref="ScreenKiosk.Fill"/>），
    /// 所以这个矩形现在是「点 ☐ 还原之后窗口该多大」—— ScreenKiosk 正是拿它当还原目标。
    /// </summary>
    private void FitToScreen()
    {
        var wa = SystemParameters.WorkArea;

        if (Width > wa.Width) Width = wa.Width;
        if (Height > wa.Height) Height = wa.Height;

        Left = wa.Left + Math.Max(0, (wa.Width - Width) / 2);
        Top = wa.Top + Math.Max(0, (wa.Height - Height) / 2);
    }

    /// <summary>
    /// v88：把「版本配置.ini」里的软件名填到窗口标题、任务栏、标题栏品牌区。
    ///
    /// 以前这些地方是各自手写死的（标题栏写「聚财收银台」，登录页却写「巨彩聚财收银台」），
    /// 需求方改了配置也只对一半生效 —— 界面上出现两个名字。现在一律走 BuildInfo 这一处来源。
    /// </summary>
    private void ApplyBrandTexts()
    {
        try
        {
            var name = BuildInfo.AppName;
            if (string.IsNullOrWhiteSpace(name)) name = "聚财收银台";

            Title = name;
            if (AppTitleText != null) AppTitleText.Text = name;
        }
        catch
        {
            // 名字显示不出来不影响收银，别让它把窗口搞崩
        }
    }

    /// <summary>
    /// 顶栏的门店信息（v92 照参考版加的）：门店编码 + 门店名。
    ///
    /// 为什么显示它：一台机绑了哪家店，出问题时收银员/售后一眼能看见 ——
    /// 以前只有进设置才查得到，对不上账时来回问"你这台机绑的是哪个店"很费时间。
    /// 没绑门店（还是初始化状态）就不显示，免得顶栏挂一句没用的废话。
    /// </summary>
    /// <summary>
    /// 顶栏 logo 区：显示「门店名称｜收银员名称（工号）」，例如「新时代超市｜张三（1001）」。
    /// 门店名来自后台绑定（AppConfig.Backend.ShopName），收银员来自当前登录的 Session。
    /// v1.0.106（需求方）：原来只显示门店，现在把收银员一并带上，
    /// 右侧不再单独显示收银员名，避免重复。
    /// </summary>
    private void ApplyShopInfo()
    {
        try
        {
            if (ShopInfoText == null) return;

            var shop = (AppConfig.Backend.ShopName ?? "").Trim();
            var who  = Session.Display.Length > 0
                ? Session.Display
                : (Session.Name.Length > 0 ? Session.Name : Session.Code);
            var code = (Session.Code ?? "").Trim();

            if (shop.Length == 0 && who.Length == 0) { ShopInfoText.Text = ""; return; }

            var cashier = code.Length > 0 ? $"{who}（{code}）" : who;
            ShopInfoText.Text = shop.Length > 0 ? $"{shop}｜{cashier}" : cashier;

            // ★ v1.0.113（需求方 2026-12-18）：顶栏拆成三段显示 ——
            //   门店名 / 收银员名 / 工号徽标。工号单独站出来，是因为门店里常有重名的
            //   （两个「张三」），只显示姓名交班对账会认错人，靠工号 1001 / 1002 才分得清。
            if (ShopNameText != null) ShopNameText.Text = shop;
            if (CashierNameText != null) CashierNameText.Text = who;
            if (CashierCodeText != null) CashierCodeText.Text = code.Length > 0 ? "工号 " + code : "";
            if (CashierCodeBadge != null)
                CashierCodeBadge.Visibility = code.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        }
        catch { /* 显示不出来不影响收银 */ }
    }

    /// <summary>
    /// v1.3.0：工作台（NavWindow）点了「已接入」的瓦片，进来之后要顺手打开哪个功能。
    /// 取值：member / stock / price / report / settings；空 = 只进收银。
    /// </summary>
    public string WorkbenchTarget { get; set; } = "";

    /// <summary>按 <see cref="WorkbenchTarget"/> 打开对应窗口（只跑一次，跑完清空）。</summary>
    public void RunWorkbenchTarget()
    {
        var t = (WorkbenchTarget ?? "").Trim().ToLowerInvariant();
        WorkbenchTarget = "";
        if (t.Length == 0) return;

        // 收银界面这会儿可能还铺着「工作台面板」，先回收银台再弹窗（跟点菜单里的按钮同一条路）
        try { SetWorkPanel(false); } catch { }

        try
        {
            switch (t)
            {
                case "member":   IdentifyBtn_Click(this, new RoutedEventArgs()); break;   // 会员识别 / 查卡
                case "stock":    StockBizBtn_Click(this, new RoutedEventArgs()); break;   // 出入库 / 报损
                case "price":    RepriceBtn_Click(this, new RoutedEventArgs()); break;    // 调价
                case "report":   OpenRecordsBtn_Click(this, new RoutedEventArgs()); break; // 收款记录 / 订单
                case "settings": SettingsBtn_Click(this, new RoutedEventArgs()); break;   // 设置
            }
        }
        catch (Exception ex)
        {
            FileLog.Device("工作台入口打开失败(" + t + ")", ex.Message);
            SetStatus("窗口没能打开：" + ex.Message, false);
            FocusMain();
        }
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        RefreshStatusBar();
        ApplyBrandTexts();               // v88：标题栏/任务栏的软件名统一取自 BuildInfo（= 版本配置.ini）
        ApplyShopInfo();                 // v92：顶栏显示这这台机绑的门店（编码 + 名称）
        ApplyMethodSwitches(_methods);   // 先用默认（全开），随后异步用后台配置覆盖
        ApplyCopyrightLine();            // v86：底部版权（先用缓存，同步到最新配置后再刷一次）
        ShortcutHint.Visibility = _ui.ShowShortcutHint ? Visibility.Visible : Visibility.Collapsed;
        LoadProductsFromDb();
        PromoStore.LoadCache();          // v1.0.67：先用本机缓存把促销垫上 —— 不然 RefreshCart 里算不出优惠
        PointRuleStore.LoadCache();      // v1.0.101：积分抵现规则同样先读本机缓存（结算窗要拿它算可抵金额）
        RefreshCart(0);
        UpdateSplitBar();
        RefreshHoldBadge();              // v93：底栏「挂单」角标 —— 上次下班前挂的单，开机就能看见
        RefreshCartTabs();               // v1.0.71：多购物车切换条（开机会话级构建；非多购物车模式自动隐藏）

        // 结构升级前自动备份过老数据库 → 明确告诉收银员备份在哪，别让人以为数据没了
        if (AppDb.LastBackupPath.Length > 0)
            SetStatus("检测到收银台已升级：升级前的数据库已自动备份到 " + AppDb.LastBackupPath, true);

        FocusMain();
        _scanTimer.Start();

        // v1.2.2：太米积分浮动钮 —— 等首帧布局量出宽高再摆位（Loaded 里 ActualWidth 还是 0），
        //   窗口尺寸变化时也重新夹一遍，防止换分辨率后按钮跑到屏幕外。
        Dispatcher.BeginInvoke(new Action(() =>
        {
            RefreshTaimiQuick();
            PlaceTaimiQuick();
        }), DispatcherPriority.Loaded);
        SizeChanged += (_, __) => { try { PlaceTaimiQuick(); } catch { } };

        // 会员服务器连通探测：启动探一次，之后每 30 秒刷一次
        // （WiFi 图标：绿=联网 / 红弧+红斜杠=断网 / 灰=探测中，见 SetWifi）
        _wifiTimer.Tick += async (s, e) => await ProbeMemberServerAsync();
        _wifiTimer.Start();
        _ = ProbeMemberServerAsync();

        // ★ v1.0.108 顶栏时钟：启动立刻刷一次（否则刚开窗那秒显示 --:--:--），之后每秒一跳。
        //   整点/跨天不用管，UpdateClockLabel 每次都重新取 DateTime.Now，格式自己会翻页。
        _clockTimer.Tick += (s, e) => UpdateClockLabel();
        _clockTimer.Start();
        UpdateClockLabel();

        // ⑤ 消息通知：启动先拉一次未读数刷新角标，之后每 60 秒静默刷新一次（不打断收银）。
        _noticeTimer.Tick += (s, e) =>
        {
            try { NoticeStore.RefreshQuiet(); } catch { }
            RefreshNoticeBadge();
        };
        _noticeTimer.Start();
        RefreshNoticeBadge();

        // ⑥ 字母快捷键盘面（底栏字母芯片 + 工作台「G 挂单」等）：加载即按当前设置刷一遍。
        RefreshHotkeyLabels();

        // ⑦ 促销（v1.0.67）：启动拉一次本店生效的促销，之后每 5 分钟静默刷新
        //    —— 后台一审核，收银台五分钟内自动开始执行，不用重启收银台。
        // v1.0.102：同时刷新今日经营概况。
        // v1.3.0：工作台瓦片点进来时要直接打开的功能（会员 / 出入库 / 调价 / 报表 / 设置）
        if (!string.IsNullOrEmpty(WorkbenchTarget))
            Dispatcher.BeginInvoke(new Action(RunWorkbenchTarget), DispatcherPriority.ApplicationIdle);

        _promoTimer.Tick += (s, e) =>
        {
            try { PromoStore.RefreshQuiet(); RefreshCart(); } catch { }
            try { Data.TodayStore.Refresh(); RefreshTodayLabel(); } catch { }
        };
        _promoTimer.Start();
        _ = Task.Run(() =>
        {
            // v1.0.111：以前只有 5 分钟定时器刷今日概况，登录后头 5 分钟顶部是空的 —— 进店先刷一次
            try
            {
                Data.TodayStore.Refresh();
                Dispatcher.Invoke(() => RefreshTodayLabel());
            }
            catch { }
            try
            {
                PromoStore.RefreshQuiet();
                Dispatcher.Invoke(() => RefreshCart());
            }
            catch { }
        });

        _ = SyncConfigAsync(false);   // 启动即拉一次后台「收银设置」
        _ = SyncGoodsAsync(false);    // 启动即拉一次后台「线下商品」档案

        // v96 设备日志：主界面就绪 —— 记下这一班的起点（人 / 机器 / 屏幕尺寸 / 界面缩放 / 待传积压）。
        // 现场说"按钮挡住看不到""字太小"，看一眼当时的窗口尺寸和显示设置就能判断个七八成。
        try
        {
            FileLog.Device("主界面就绪",
                "收银员=" + Session.Code + " " + Session.Display + "（" + Session.RoleName + "）"
                + " | 屏幕=" + (int)SystemParameters.PrimaryScreenWidth + "×" + (int)SystemParameters.PrimaryScreenHeight
                + " | 窗口=" + (int)Width + "×" + (int)Height
                + " | 商品块=" + _ui.GoodsWidth.ToString("0") + "×" + _ui.GoodsHeight.ToString("0")
                + " | 待传订单=" + OrderUploader.Pending()
                + " | 待传日志=" + LogUploader.Pending());
        }
        catch { }
    }

    // 状态栏图标配色
    private static readonly LinearGradientBrush JuCaiGrad = new(
        new GradientStopCollection {
            new GradientStop(Color.FromRgb(0xFF, 0x7A, 0x1A), 0),
            new GradientStop(Color.FromRgb(0xE0, 0x35, 0x3A), 1)
        });
    private static readonly SolidColorBrush JuCaiGray = new(Color.FromRgb(0x9A, 0xA3, 0xAF));
    private static readonly SolidColorBrush JuCaiWarn = new(Color.FromRgb(0xE8, 0xA3, 0x3D));
    // ▼ WiFi 图标下面这几个**只当色键缺失时的兜底**（v1.0.35 修，需求方 2026-09-23）：
    //   以前线色与徽标底全部写死在这里（尤其徽标底是深藏青 0x16243C），于是浅色主题下
    //   白底顶栏上照样顶着一块深色 —— 需求方原话"白色主题还是有背景图"。
    //   现在统一查主题色键：线色 Success / Danger / TxtDim，徽标底 WifiBadgeBg / WifiOffBadgeBg。
    private static readonly SolidColorBrush WifiGreen = new(Color.FromRgb(0x21, 0xA3, 0x66));
    private static readonly SolidColorBrush WifiRed   = new(Color.FromRgb(0xE5, 0x48, 0x4D));
    private static readonly SolidColorBrush WifiGray  = new(Color.FromRgb(0x9A, 0xA3, 0xAF));
    private static readonly SolidColorBrush WifiIdleBg = new(Color.FromRgb(0x16, 0x24, 0x3C));
    private static readonly SolidColorBrush WifiOffBg  = new(Color.FromRgb(0x3A, 0x18, 0x1F));

    /// <summary>刷新状态栏两个图标：巨彩付标志（彩色/灰/警示）+ 会员服务器 WiFi（绿/红带叉/灰）。</summary>
    private void RefreshStatusBar()
    {
        // v1.0.106：原「付」通道徽标已按需求方要求移除（通道状态改由结算 / 支付弹窗即时提示）

        // 会员服务器 WiFi：在线=绿色 WiFi 图标；连不上=断网图标（红弧 + 红斜杠 + 徽标底染红）；
        // 本机库 / 刚启动还没探测=灰弧（既不是"通"也不是"断"，不给假警报）
        bool? online = (MemberStore.Current is RemoteMemberStore) ? RemoteMemberStore.ServerOnline : null;
        if (online == true)
            SetWifi("Success", false, "网络正常：会员服务器已连接（点一下重测）");
        else if (online == false)
            SetWifi("Danger", true, "断网：会员服务器连不上（检查网线 / WiFi 与后台地址，点一下重测）");
        else
            SetWifi("TxtDim", false,
                MemberStore.Current is RemoteMemberStore ? "会员服务器：连接中…（点一下立刻重测）" : "会员：本机库（离线可用）");
    }

    /// <summary>
    /// 刷 WiFi / 断网图标。
    ///
    /// 三态各一副面孔（需求方 v93 要求"WiFi 标志代表联网，无网络就显示断网图标"）：
    ///   联网  → 绿色 WiFi 弧 + 圆点，徽标底深藏青；
    ///   断网  → 弧线转红 + 一道红斜杠，徽标底也染红（隔着柜台一眼就能看见"这台机断网了"）；
    ///   探测中 → 灰色弧，不带斜杠。
    /// </summary>
    private void SetWifi(string strokeKey, bool offline, string tip)
    {
        // 颜色一律查主题色键（浅色 / 深色各一套）—— 拿不到才回退到写死的兜底色。
        var stroke = (TryFindResource(strokeKey) as SolidColorBrush)
                     ?? (offline ? WifiRed : (strokeKey == "Success" ? WifiGreen : WifiGray));
        WifiArcs.Stroke = stroke;
        WifiDot.Fill = stroke;
        WifiSlash.Visibility = offline ? Visibility.Visible : Visibility.Collapsed;
        WifiBadge.Background = (TryFindResource(offline ? "WifiOffBadgeBg" : "WifiBadgeBg") as Brush)
                               ?? (offline ? WifiOffBg : WifiIdleBg);
        WifiBadge.ToolTip = tip;

        // v96 设备日志：断网 / 恢复**只记状态变化的那一次** —— 探测每 30 秒一轮，
        // 每轮都写会把设备日志刷满，反而看不到真正的异常。
        // 首次探测如果本来就是通的，不写（免得每次开机都来一条"网络恢复"）。
        try
        {
            var first = _wifiLoggedOffline == null;
            var changed = first ? offline : _wifiLoggedOffline != offline;
            if (changed)
            {
                FileLog.Device(offline ? "网络断开" : "网络恢复",
                    tip + " | 后台=" + (AppConfig.Backend.Url ?? "") + " | 设备=" + OrderUploader.DeviceNo);
            }
            _wifiLoggedOffline = offline;
        }
        catch { }
    }

    /// <summary>
    /// ★ v1.0.108 刷新顶栏时钟（网络图标左侧）。
    ///
    /// 上行「10-15 周三」下行「21:57:51」，两行分开是为了：
    ///   ① 日期是"今天还是昨天"的关键信息，不能和时分挤在一行被截断；
    ///   ② 秒单独占一行，右对齐 + 定宽，秒数跳动时右边不乱晃（Auto 列被秒数宽度带着抖）。
    ///
    /// 星期用中文但缩写（周三 / 周四），顶栏只有 74px 宽，"星期三"三个字会把整行撑开。
    /// 整个方法包在 try 里：时间显示挂在每秒定时器上，一次异常绝不能把定时器带崩
    /// （定时器 Tick 里抛异常会静默停掉，之后顶栏就永远停在旧时间了）。
    /// </summary>
    private void UpdateClockLabel()
    {
        try
        {
            var now = DateTime.Now;
            ClockDateText.Text = now.ToString("MM-dd") + " " + WeekShortCn(now.DayOfWeek);
            ClockTimeText.Text = now.ToString("HH:mm:ss");
        }
        catch { }
    }

    /// <summary>星期缩写（一/二/…），顶栏用；完整"星期X"见 CustomerScreenWindow.WeekCn。</summary>
    private static string WeekShortCn(DayOfWeek d) => d switch
    {
        DayOfWeek.Monday    => "周一",
        DayOfWeek.Tuesday   => "周二",
        DayOfWeek.Wednesday => "周三",
        DayOfWeek.Thursday  => "周四",
        DayOfWeek.Friday    => "周五",
        DayOfWeek.Saturday  => "周六",
        _                   => "周日",
    };

    /// <summary>上一次记过日志的网络状态（null = 还没探测过）。</summary>
    private bool? _wifiLoggedOffline;

    /// <summary>探一次会员服务器连通状态（后台线程，避免界面卡顿），随后刷新 WiFi 图标。</summary>
    private async Task ProbeMemberServerAsync()
    {
        await Task.Run(() => { try { MemberStore.Current.Ping(); } catch { /* 忽略，状态由 ServerOnline 反映 */ } });
        Dispatcher.Invoke(RefreshStatusBar);
    }

    // ---------------- 窗口：标题栏拖动 / 最小化到托盘 / 最大化 / 关闭 ----------------

    private void TitleBar_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        if (e.ClickCount == 2) { ToggleMaximize(); e.Handled = true; return; }

        // v1.0.35：锁全屏时标题栏不给拖（拖了会把铺满的窗口拽成窗口）—— 防误触
        if (!_ui.AllowDesktopSwitch && ScreenKiosk.IsFilled(this))
        {
            SetStatus("收银台已锁定全屏（防误触）。要切到桌面：常用设置 → 外观 → 允许切换桌面", false);
            return;
        }

        if (ScreenKiosk.IsFilled(this) || WindowState == WindowState.Maximized)
        {
            // 铺满 / 最大化状态下拖动标题栏 → 先还原成窗口，并让它跟着鼠标位置走（Windows 原生手感）
            var pos = e.GetPosition(this);
            var dpi = VisualTreeHelper.GetDpi(this);
            var screen = PointToScreen(pos);
            var ratio = ActualWidth > 0 ? pos.X / ActualWidth : 0.5;

            ScreenKiosk.Unfill(this);
            WindowState = WindowState.Normal;

            Left = screen.X / dpi.DpiScaleX - ActualWidth * ratio;
            Top  = screen.Y / dpi.DpiScaleY - 20;
        }
        DragMove();
    }

    /// <summary>
    /// 双击标题栏（或代码里调用）= **铺满整屏** ↔ **窗口**。
    ///
    /// v104 起不再用系统的 WindowState=Maximized —— 系统的最大化按"工作区"算，
    /// 任务栏那一整条照样露在屏幕上（需求方要的就是把它盖住）；用 ScreenKiosk 撑到显示器整屏。
    /// 还原时顺带撤掉置顶，任务栏立刻回来。
    ///
    /// ★ v105：标题栏那三个窗口按钮（— ☐ ✕）撤掉了，所以「还原成窗口」这条能力
    ///   全靠双击标题栏（收银机日常就是铺满跑，很少用到还原）。见 TopMenuBtn_Click。
    /// </summary>
    private void ToggleMaximize()
    {
        // v1.0.35（需求方 2026-09-23）：默认**锁死全屏** —— 双击标题栏不给还原成窗口。
        //   原因：触摸屏上误碰顶部 / 双击标题栏把收银台弄成窗口后，任务栏露出来，
        //   顾客就能点到别的东西 —— 需求方原话「取消最大化，登录就全屏和最小化，防止意外触摸顶部」。
        //   要切桌面（调试）→ 常用设置 → 外观 → 勾「允许切换桌面」。
        if (!_ui.AllowDesktopSwitch)
        {
            if (!ScreenKiosk.IsFilled(this)) ScreenKiosk.Fill(this);   // 万一不在全屏，直接顶回全屏
            SetStatus("收银台已锁定全屏（防误触）。要切到桌面：常用设置 → 外观 → 允许切换桌面", false);
            return;
        }

        if (ScreenKiosk.IsFilled(this)) ScreenKiosk.Unfill(this);
        else ScreenKiosk.Fill(this);

        RepositionMorePanel();
        RepositionTopMenu();
    }

    // ---------------- v105：顶栏「更多」菜单（最小化 / 交班 / 交班退出 / 不交班退出） ----------------
    //
    //  需求方 2026-09-22 原话：「最大化和最小化和关闭，不在展示，放到更多菜单，
    //  名称是最小化，交班，交班退出，或者不交班退出」。
    //
    //  ⚠️ 为什么「交班」「交班退出」「不交班退出」都直接执行、不再多问一遍：
    //     这三项本身就是在菜单里逐个点名选的，再弹一次「确定要退出吗」纯属添乱。
    //     安全垫还有两层：① 「交班」走 ShiftDialog，交班窗自己有确认；
    //     ② 退出后如果还有没收完的单，ExitDialog 由 Window_Closing 那条路兜着（Alt+F4 / 托盘退出仍会问）。

    private void TopMenuBtn_Click(object sender, RoutedEventArgs e)
    {
        // v1.2.7（需求方 2026-12-20）：顶栏齿轮**直接进设置页**，不再弹那个五项小菜单。
        //   改密码 / 班中离机 / 交班 / 关于 都搬进设置窗（「账号与班次」「门店与系统」两页），
        //   齿轮点下去第一眼就是「账号与班次」。菜单控件留着不删（F6 截图自检还引用它），只是不再打开。
        SetTopMenu(false);
        SetWorkPanel(false);

        // 权限不再拦在门口：收银员也要用「改密码 / 班中离机 / 交班」，
        // 设置窗里按权限只给他们「账号与班次」一页（见 SettingsDialog.ApplyNavPerms）。
        OpenSettings();
    }

    /// <summary>
    /// ★ v1.0.112 最右上角「关闭」：走和标题栏 ✕ / Alt+F4 同一条退出确认。
    /// 为什么复用 <see cref="AskExit"/>：本单有没有没收款的商品、这一班交没交，
    /// 那边的 ExitDialog 已经一并问清楚了，这里再写一套只会两处漏一致。
    /// </summary>
    private void TopCloseBtn_Click(object sender, RoutedEventArgs e)
    {
        SetTopMenu(false);
        SetMorePanel(false);
        AskExit();
    }

    /// <summary>展开 / 收起顶栏「更多」菜单。和其他浮层互斥，别两个叠在一起。</summary>
    private void SetTopMenu(bool open)
    {
        if (open)
        {
            SetMorePanel(false);
            if (WorkPanel.Visibility == Visibility.Visible) SetWorkPanel(false);
            TopMenuPanel.Visibility = Visibility.Visible;
            RepositionTopMenu();
        }
        else
        {
            TopMenuPanel.Visibility = Visibility.Collapsed;
        }
    }

    /// <summary>
    /// 把菜单摆到「更多」按钮的正下方、右边缘对齐按钮右边缘。
    /// 坐标口径和 ShowMorePanel 一致：TranslatePoint 到 MoreLayer（同一个 Canvas，不用换算行偏移）。
    /// </summary>
    private void RepositionTopMenu()
    {
        if (TopMenuPanel.Visibility != Visibility.Visible) return;

        TopMenuPanel.Measure(new Size(Math.Max(240, ActualWidth - 40), double.PositiveInfinity));
        double pw = TopMenuPanel.DesiredSize.Width;
        double ph = TopMenuPanel.DesiredSize.Height;
        if (pw < 1) pw = TopMenuPanel.ActualWidth;
        if (ph < 1) ph = TopMenuPanel.ActualHeight;
        if (pw < 1 || ph < 1) return;

        var p = TopMenuBtn.TranslatePoint(new Point(0, 0), MoreLayer);
        double btnLeft = p.X;
        double btnBottom = p.Y + TopMenuBtn.ActualHeight;

        // 右边缘对齐按钮右边缘（菜单在屏幕最右上角，往左展开才不会跑出屏幕）
        double left = btnLeft + TopMenuBtn.ActualWidth - pw;
        if (left + pw > ActualWidth - 8) left = ActualWidth - 8 - pw;
        if (left < 8) left = 8;

        double top = btnBottom + 6;
        if (top + ph > ActualHeight - 8) top = Math.Max(8, ActualHeight - 8 - ph);

        Canvas.SetLeft(TopMenuPanel, left);
        Canvas.SetTop(TopMenuPanel, top);
    }

    /// <summary>点窗口里菜单以外的任意处 → 收起菜单。挂在窗口的 PreviewMouseDown 上（见构造函数）。</summary>
    private void Window_PreviewMouseDown(object sender, MouseButtonEventArgs e)
    {
        if (TopMenuPanel.Visibility != Visibility.Visible) return;

        // 点在按钮本身或菜单里 → 不收起（菜单项的 Click 还要跑）
        if (IsInside(e.OriginalSource as DependencyObject, TopMenuPanel)) return;
        if (IsInside(e.OriginalSource as DependencyObject, TopMenuBtn)) return;

        SetTopMenu(false);
    }

    /// <summary>从某个控件往上找，看到没到某个祖先（点到菜单/按钮里就返回 true）。</summary>
    private static bool IsInside(DependencyObject? node, DependencyObject ancestor)
    {
        for (var cur = node; cur != null; cur = cur is Visual or System.Windows.Media.Media3D.Visual3D
                     ? VisualTreeHelper.GetParent(cur)
                     : LogicalTreeHelper.GetParent(cur))
        {
            if (ReferenceEquals(cur, ancestor)) return true;
        }
        return false;
    }

    /// <summary>菜单：最小化（收银台继续跑，桌面上留一个悬浮图标）。</summary>
    private void TopMinBtn_Click(object sender, RoutedEventArgs e)
    {
        SetTopMenu(false);
        HideToTray();
    }

    /// <summary>
    /// ★ v1.0.113 顶栏「最小化」（需求方指定位次：关闭左边第一个）。
    /// 和菜单里那条「最小化」是同一条路：收到右下角托盘 + 桌面留悬浮块，
    /// 收银台继续在后台跑，点悬浮块就回来。
    /// </summary>
    private void TopMinimizeBtn_Click(object sender, RoutedEventArgs e)
    {
        SetTopMenu(false);
        SetMorePanel(false);
        HideToTray();
    }

    /// <summary>菜单：交班（只对账，不退出）—— 直接复用「更多 → 交班对账」那一份。</summary>
    private void TopShiftBtn_Click(object sender, RoutedEventArgs e)
    {
        SetTopMenu(false);
        SetWorkPanel(false);   // v1.0.106：工作台卡片进来时也要先关工作台
        BtnShift_Click(sender, e);
    }

    /// <summary>菜单：修改密码（后台 + 本机续期凭据一起改）。</summary>
    private void TopPwdBtn_Click(object sender, RoutedEventArgs e)
    {
        SetTopMenu(false);
        SetWorkPanel(false);

        bool ok = PasswordDialog.Ask(this, SubmitPasswordChange);
        if (ok)
        {
            SetStatus("密码已改：后台账号与本机登录都换了，下次登录/续期用新密码。", true);
            try { LogStore.Write(LogAct.UserLogin, "收银员在收银台修改了登录密码"); } catch (Exception) { /* 日志失败不挡事 */ }
        }
        FocusMain();
    }

    /// <summary>
    /// 改密真正的活儿：先让后台改（权威），再把本机续期凭据换掉。
    /// 返回 null = 成功；返回文字 = 失败原因（弹窗里原地红字显示）。
    /// 后台没配置（离线装机）时，退化成"只校验原密码 + 只改本机"，并说清楚。
    /// </summary>
    private async Task<string?> SubmitPasswordChange(string oldPwd, string newPwd)
    {
        if (BackendAuth.Configured)
        {
            try
            {
                await BackendAuth.PostAsync("auth/password", new { old_password = oldPwd, new_password = newPwd });
            }
            catch (BackendAuth.ApiException ex)
            {
                return string.IsNullOrEmpty(ex.Message) ? "后台拒绝了这次改密（多半是原密码不对）。" : ex.Message;
            }
            catch (Exception ex)
            {
                return "连不上后台，改不了：" + ex.Message + "（网络恢复后再试，或让后台管理员改）";
            }
        }
        else
        {
            // 没连后台：至少别让错密码把自己锁在外面——用开机那套校验核一遍原密码
            var user = string.IsNullOrEmpty(AppConfig.Backend.Username) ? Session.Code : AppConfig.Backend.Username;
            var chk = await LoginService.VerifyAsync(user, oldPwd).ConfigureAwait(false);
            if (!chk.Ok) return "原密码不对。";
        }

        // 本机这边：续期凭据换新（令牌 12 小时到期要靠它自动续），本地兜底登录的哈希也一起换
        try
        {
            AppConfig.SaveBackendCredential(AppConfig.Backend.Username, newPwd);
        }
        catch (Exception ex)
        {
            return "后台已改成功，但本机保存新密码失败：" + ex.Message;
        }

        return null;
    }

    /// <summary>菜单：班中离机（锁住收银界面，回来必须输密码）。</summary>
    private void TopAwayBtn_Click(object sender, RoutedEventArgs e)
    {
        SetTopMenu(false);
        SetWorkPanel(false);

        var who = Session.Display.Length > 0 ? Session.Display : Session.Code;
        try
        {
            var dlg = new LockDialog(who, VerifyCurrentCashierAsync, ConfirmExit) { Owner = this };
            var unlocked = dlg.ShowDialog() == true;
            SetStatus(unlocked ? "已解锁，回到收银台。" : "收银台保持离机锁定（可直接退出）。", true);
        }
        catch (Exception ex)
        {
            SetStatus("班中离机没能打开：" + ex.Message, false);
        }
        FocusMain();
    }

    /// <summary>离机解锁用的密码校验：与开机登录同一套（先后台、后台不通再退本机兜底账号）。</summary>
    private async Task<bool> VerifyCurrentCashierAsync(string pwd)
    {
        var user = string.IsNullOrEmpty(AppConfig.Backend.Username) ? Session.Code : AppConfig.Backend.Username;
        if (string.IsNullOrEmpty(user)) return false;

        var r = await LoginService.VerifyAsync(user, pwd).ConfigureAwait(false);
        return r.Ok;
    }

    /// <summary>菜单：设置（就是 F1 / 顶栏齿轮那一份）。</summary>
    private void TopSetBtn_Click(object sender, RoutedEventArgs e)
    {
        SetTopMenu(false);
        SetWorkPanel(false);
        OpenSettings();
    }

    /// <summary>菜单：关于（直接翻到设置里的「系统」页——关于本机就在那一页底部）。</summary>
    private void TopAboutBtn_Click(object sender, RoutedEventArgs e)
    {
        SetTopMenu(false);
        SetWorkPanel(false);
        OpenSettings(gotoCategory: "系统");
    }

    private void Window_StateChanged(object sender, EventArgs e)
    {
        // 用任务栏 / Win+↓ 最小化时，同样收到右下角托盘（并把悬浮图标亮出来）
        if (WindowState == WindowState.Minimized) HideToTray();
        RepositionMorePanel();   // v77：窗口尺寸一变，「更多」面板要跟着重新摆位
        RepositionTopMenu();     // v105：顶栏「更多」菜单同理
    }

    private void Window_Closing(object sender, System.ComponentModel.CancelEventArgs e)
    {
        // v88：退出前必须先问一句 —— 这一班到底交了没有。
        //   收银员点标题栏 ✕ / Alt+F4 / 托盘「退出」都会走到这里，所以拦截放在这一层，
        //   不用每条入口各挂一遍（漏一条就又变回"无声退出"）。
        //   只有 _exitConfirmed 为真才真的放行。
        //   ★ v1.0.77：截图模式（App.IsShotMode）直接放行 —— 截图流程 new 的主界面
        //     （30 号 / 61 号）拍完就 Close，这里若拦下并弹「结束营业」，没人点它
        //     会把整个出图流程挂死（2026-10-09 实测；修法见 App.IsShotMode 注释）。
        if (!_exitConfirmed && !App.IsShotMode)
        {
            e.Cancel = true;

            // ⚠️ 不能在 Closing 事件里直接 ShowDialog —— 那时 WM_CLOSE 还没处理完，
            //    弹窗的模态循环会和关闭流程抢消息，实测容易"窗口没关掉、弹窗也没出来"。
            //    用 BeginInvoke 延到 Closing 处理完之后再弹。
            Dispatcher.BeginInvoke(
                new Action(AskExit),
                System.Windows.Threading.DispatcherPriority.Background);
            return;
        }

        ShutdownCleanup();
    }

    /// <summary>
    /// 弹出退出确认，按收银员的选择决定去留。
    /// 默认落到「继续营业」—— 任何没明确选到"退出"的路径都不许把收银台关掉。
    /// </summary>
    private void AskExit()
    {
        SetMorePanel(false);          // 先收起「更多」面板，别让浮层压在弹窗上

        try
        {
            var dlg = new ExitDialog { Owner = this };

            // 本单还有没收款的商品 —— 这时候更不该一声不响地退
            if (_cart.LineCount > 0)
                dlg.SetWarning($"本单还有 {Num.Fmt(_cart.TotalQty)} 件商品没收款，退出后这张单就不算了。");

            dlg.ShowDialog();

            switch (dlg.Choice)
            {
                case ExitChoice.ShiftThenExit:
                    if (DoShift()) ConfirmExit();     // 交完班才退；交班窗口被取消就回收银台
                    break;

                case ExitChoice.ExitNow:
                    ConfirmExit();
                    break;

                default:
                    break;                            // 继续营业
            }
        }
        catch
        {
            // 确认弹窗本身出任何岔子，都不能把人锁在收银台里出不去
            ConfirmExit();
        }

        FocusMain();
    }

    /// <summary>打开交班对账，返回 true 表示这一班确实交完了。</summary>
    private bool DoShift()
    {
        var dlg = new ShiftDialog { Owner = this };
        if (dlg.ShowDialog() != true) return false;

        // ★ 这里**不**调 AfterShift —— 这个路径是"退出收银系统前先强制交班"，
        //   接下来主窗口本来就要关、回登录页多此一举（还可能让收银员以为不用退出了）。
        SetStatus($"已交班（{DateTime.Now:HH:mm}），收银台即将关闭", true);
        return true;
    }

    /// <summary>确认真的要关，再走一次 Close()（这次 _exitConfirmed 已置位，不会再被拦）。</summary>
    private void ConfirmExit()
    {
        _exitConfirmed = true;
        Close();
    }

    /// <summary>
    /// v1.0.72（需求方 2026-10-09 报「交班无法退出，弹出结束营业窗口点了没反应，切桌面有 2 个进程」）：
    /// **只给「退出流程」用的那把钥匙** —— 交班换人时关掉主界面必须先有这个，
    /// 否则 <see cref="Window_Closing"/> 会把 Close() 拦下来（<c>_exitConfirmed==false</c> → <c>e.Cancel=true</c>）
    /// 并弹出「结束营业」窗口。症状就是：交班完既没回登录页、又多出一个窗口、进程还在。
    ///
    /// ★ 为什么不用 ConfirmExit()：那会把「退出确认」的语义也一起带掉。
    ///   这里交班已经确认完了，不需要再问一遍，直接放行关闭。
    /// </summary>
    internal void AllowCloseForShift() => _exitConfirmed = true;

    /// <summary>退出前的收尾：停定时器、存界面设置、收托盘图标。</summary>
    private void ShutdownCleanup()
    {
        _scanTimer.Stop();

        // 退出前把"当前实际列宽"记回设置：收银员在表头上拖过也能记住（下次开还是一样宽）
        // ⚠️ v105：截图 / 自检模式跳过这一步 —— 那会儿的布局是"摆拍"的（比如临时切成购物车在左），
        //    落盘就等于把摆拍的样子变成了收银员的真实设置。
        if (!_shotNoSave)
        {
            CaptureColumnWidths();
            CapturePaneWidths();
            _ui.Save();
        }

        // v94 收银日志：退出登录也留痕（"这台机今天谁到几点"要对得上班次）
        try
        {
            if (Session.Code.Length > 0)
                LogStore.Write(LogAct.UserLogout, $"收银员退出：{Session.Code} {Session.Name}（本机下班/关店）");
        }
        catch { }

        // 断网期间攒下的订单，趁这次退出再补传一次（失败了下次启动还会重试）
        try { _ = System.Threading.Tasks.Task.Run(() => MiLiCashier.Data.ShiftReporter.FlushPending()); }
        catch { }

        // 日志也一样：退出前推最后一轮（失败的下次开机自动补）
        try { _ = System.Threading.Tasks.Task.Run(() => { try { LogUploader.Flush(); } catch { } }); }
        catch { }

        if (_tray != null)
        {
            _tray.Visible = false;
            _tray.Dispose();
            _tray = null;
        }

        // v105：桌面悬浮块也要收干净。它是**独立顶层窗口**，不关的话程序都退完了
        //       屏幕上还杵着"收银台运行中"，收银员会以为没退干净又去点它。
        if (_floatIcon != null)
        {
            try { _floatIcon.Close(); } catch { }
            _floatIcon = null;
        }
    }

    /// <summary>最小化到右下角托盘（任务栏按钮一起隐藏）。</summary>
    private void HideToTray()
    {
        if (_inTray) return;
        _inTray = true;

        EnsureTray();
        if (_tray != null) _tray.Visible = true;

        ShowInTaskbar = false;
        Hide();
        WindowState = WindowState.Normal;   // 复位，避免恢复时还是"最小化"态

        ShowFloatIcon();                    // v105：桌面上留一个可拖动的悬浮图标
    }

    /// <summary>点托盘图标 / 点桌面悬浮块恢复窗口。</summary>
    private void RestoreFromTray()
    {
        if (!_inTray) return;
        _inTray = false;

        HideFloatIcon();                    // v105：主界面回来了，浮块收掉
        if (_tray != null) _tray.Visible = false;
        ShowInTaskbar = true;
        Show();
        WindowState = WindowState.Normal;
        Activate();
        // 强制提到前台（否则可能只闪一下任务栏）。
        // ⚠️ v104：铺满状态下收银台的 Topmost 是"盖住任务栏"用的，别在这一下把它关掉 ——
        //         先提上来，只有在**窗口态**（没铺满）时才撤掉置顶。
        Topmost = true;
        if (!ScreenKiosk.IsFilled(this)) Topmost = false;
        FocusMain();
    }

    private void EnsureTray()
    {
        if (_tray != null) return;

        _tray = new System.Windows.Forms.NotifyIcon
        {
            Icon = TrayIcon(),
            Text = BuildInfo.AppName,
            Visible = false
        };
        _tray.MouseClick += (s, e) =>
        {
            if (e.Button == System.Windows.Forms.MouseButtons.Left) RestoreFromTray();
        };
        _tray.DoubleClick += (s, e) => RestoreFromTray();

        var menu = new System.Windows.Forms.ContextMenuStrip();
        menu.Items.Add("显示主界面", null, (s, e) => RestoreFromTray());
        menu.Items.Add("退出", null, (s, e) =>
        {
            // v88：先把窗口从托盘恢复到前台 —— 退出确认弹窗要看得见才算确认，
            //      窗口还藏在托盘里就弹问话，收银员不知道发生了什么。
            RestoreFromTray();
            Close();
        });
        _tray.ContextMenuStrip = menu;
    }

    // ---------------- v105：桌面悬浮图标（最小化时出现，可拖动） ----------------

    /// <summary>
    /// 亮出桌面悬浮块（最小化时调）。
    ///
    /// 顺手把"本单还有几件没收款"写在小字上 —— 收银员最小化多半是去忙别的，
    /// 回来时一眼能想起手上还压着单，不用先把窗口叫回来才想起来。
    /// 出任何岔子只当没有浮块，绝不能让"最小化"这个动作失效。
    /// </summary>
    private void ShowFloatIcon()
    {
        try
        {
            EnsureFloatIcon();
            if (_floatIcon == null) return;

            _floatIcon.SetSubText(_cart.LineCount > 0
                ? $"本单还有 {Num.Fmt(_cart.TotalQty)} 件"
                : "点一下叫回来");

            _floatIcon.Show();
        }
        catch { /* 浮块出不来不影响收银台在后台继续跑 */ }
    }

    /// <summary>收起桌面悬浮块（主界面回来了 / 退出时调）。</summary>
    private void HideFloatIcon()
    {
        try
        {
            if (_floatIcon != null && _floatIcon.IsVisible) _floatIcon.Hide();
        }
        catch { }
    }

    /// <summary>
    /// 建（或复用）悬浮块，接好它那三个回调：
    ///   单击 = 叫回主界面；右键「退出收银台」= 走完整退出流程；拖动松手 = 记住新位置。
    ///
    /// ⚠️ 退出刻意不直接 Close()：主窗口 Window_Closing 里有"这一班交了没有"的拦截（v88），
    ///   所以先 RestoreFromTray 把主窗口叫回前台再 Close()，让交班/取消这套逻辑照常生效。
    /// </summary>
    private void EnsureFloatIcon()
    {
        if (_floatIcon != null) return;

        _floatIcon = new FloatIconWindow();

        _floatIcon.OnRestore = () =>
        {
            if (_inTray) RestoreFromTray();
            else { Activate(); FocusMain(); }   // 已经不在托盘里，也别让这一下白点
        };

        _floatIcon.OnExit = () =>
        {
            HideFloatIcon();
            RestoreFromTray();   // 先回到前台再关 —— 退出确认得看得见
            Close();
        };

        _floatIcon.OnMoved = (x, y) =>
        {
            _ui.FloatX = x;
            _ui.FloatY = y;
            _ui.Save();
        };
    }

    /// <summary>托盘/窗口图标：直接取 exe 内嵌图标（csproj 的 ApplicationIcon），不依赖外部文件。</summary>
    private static System.Drawing.Icon TrayIcon()
    {
        try
        {
            var exe = Environment.ProcessPath;
            if (!string.IsNullOrEmpty(exe))
            {
                var ico = System.Drawing.Icon.ExtractAssociatedIcon(exe);
                if (ico != null) return ico;
            }
        }
        catch
        {
            // 取不到就用系统默认图标，不影响功能
        }
        return System.Drawing.SystemIcons.Application;
    }

    // ---------------- 键盘 / 扫码枪 ----------------

    /// <summary>把键盘焦点收回隐形锚点：保证"随手敲的数字"都是商品码，不被别的控件吃掉。</summary>
    private void FocusMain()
    {
        try
        {
            // 弹窗（改价 / 打折 / 重码选择）关掉后，主窗口有时没被激活 —— 那时 FocusSink
            // 拿不到键盘焦点，收银员敲键就像"没反应"。先确保窗口是激活状态，再抢焦点。
            if (!IsActive) Activate();
            Keyboard.Focus(FocusSink);
        }
        catch { }
    }

    private void Window_PreviewTextInput(object sender, TextCompositionEventArgs e)
    {
        // v1.0.52：焦点在商品区搜索框里时，敲进来的是**搜索词**，不是扫码 ——
        // 让 TextBox 自己收。下面那句 e.Handled = true 是窗口级吞键的根源。
        if (GoodsSearchFocused()) return;

        e.Handled = true;
        var text = e.Text ?? "";

        // 刚刚由「按键码」路径转过同一个字符（输入法仍把 WM_CHAR 发了一遍）→ 丢掉，
        // 否则一次按键会被算两次（见 Window_PreviewKeyDown 里的说明）。
        if (text.Length == 1 && text[0] == _lastVkChar && _clock.ElapsedMilliseconds - _lastVkMs <= 40) return;

        RouteInput(text);
    }

    /// <summary>上一个由按键码转换出来的字符 + 时间戳（用于去重）。</summary>
    private char _lastVkChar = '\0';
    private long _lastVkMs = -10000;

    /// <summary>⑥ 字母快捷键防误触：记录上一次按键时刻，用来判断"是不是扫码枪高速连发"。
    ///   距上次按键 &lt; 350ms 的字母一律当商品码，不触发功能快捷键。</summary>
    private long _lastKeyTick = 0;

    private void RouteInput(string text)
    {
        if (string.IsNullOrEmpty(text)) return;

        // 输入法组出来的内容一定是「汉字 + 尾巴上的数字」（如 怕00004）—— 整段丢掉：
        // 那串数字的真实按键已经由 PreviewKeyDown 的按键码路径喂过了，再吃一遍就重复。
        // 扫码枪/手工输入的商品码、付款码永远全是 ASCII，所以这条过滤不会误伤。
        foreach (var c in text)
        {
            if (c > '\u007F') return;
        }

        _input.Feed(_clock.ElapsedMilliseconds, text);
        RefreshInputBadge();
    }

    /// <summary>
    /// 按键码 → 字符（字母 / 数字），**不经过输入法**。
    ///
    /// ★ 为什么必须自己转（v73 实机抓到的真 bug）：
    ///   系统挂着中文输入法（微软拼音 / TSF）时，手输字母编码 P100004（v74 前的规则）到界面里变成
    ///   「怕00004」（状态栏红字实测：商品档案里没有这个码：怕00004），查档案必然查不到。
    ///   关输入法的两个 Win32 手段（ImmAssociateContext / ImmDisableTextFrameService）在
    ///   窗口被重新激活等情况下会失效，靠不住 —— 这里直接从按键码取字符，从根上绕开输入法；
    ///   输入法真吐出来的汉字由 <see cref="RouteInput"/> 与 <see cref="CodeBuffer"/> 丢掉。
    ///   两条路都堵上，收银台只会收到 ASCII 的商品码 / 付款码。
    /// </summary>
    private static bool TryVkChar(Key key, out char ch)
    {
        ch = '\0';

        if (key >= Key.D0 && key <= Key.D9) { ch = (char)('0' + (key - Key.D0)); return true; }
        if (key >= Key.NumPad0 && key <= Key.NumPad9) { ch = (char)('0' + (key - Key.NumPad0)); return true; }
        if (key >= Key.A && key <= Key.Z) { ch = (char)('a' + (key - Key.A)); return true; }

        return false;
    }

    private void Window_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        // v1.0.106：工作台铺满整屏开着 → Esc 只关工作台，别顺手把本单给结了。
        //   （左上角「← Esc」按钮走的是同一条 SetWorkPanel(false)）
        if (WorkPanel.Visibility == Visibility.Visible)
        {
            SetWorkPanel(false);
            e.Handled = true;
            return;
        }

        // v1.0.106：功能菜单展开时，F2/F3/F4/F6/F7/F8 直接走菜单里那一项（对应菜单右侧显示的键），
        //   Esc 收菜单。这三个键在收菜单后照旧不占用 —— 界面上没别的用途。
        if (TopMenuPanel.Visibility == Visibility.Visible)
        {
            switch (e.Key)
            {
                case Key.Escape:
                    SetTopMenu(false);
                    e.Handled = true;
                    return;
                case Key.F2:
                    TopPwdBtn_Click(this, new RoutedEventArgs());
                    e.Handled = true;
                    return;
                case Key.F3:
                    TopAwayBtn_Click(this, new RoutedEventArgs());
                    e.Handled = true;
                    return;
                case Key.F4:
                    TopShiftBtn_Click(this, new RoutedEventArgs());
                    e.Handled = true;
                    return;
                case Key.F6:
                    TopMinBtn_Click(this, new RoutedEventArgs());
                    e.Handled = true;
                    return;
                case Key.F7:
                    TopSetBtn_Click(this, new RoutedEventArgs());
                    e.Handled = true;
                    return;
                case Key.F8:
                    TopAboutBtn_Click(this, new RoutedEventArgs());
                    e.Handled = true;
                    return;
            }
        }
        // ★ v1.0.110 商品区翻页：PageUp / PageDown（翻页条上就写着这两个键）。
        //   放在搜索框分支**之前**：焦点在搜索框时也想翻页（搜完一屏看下一屏是常态），
        //   而 PageUp/PageDown 对单行输入框没有任何自己的用途，不会冲突。
        if (e.Key == Key.PageUp || e.Key == Key.PageDown)
        {
            if (GoodsPager != null && GoodsPager.Visibility == Visibility.Visible)
            {
                GotoGoodsPage(_goodsPage + (e.Key == Key.PageDown ? 1 : -1));
                e.Handled = true;
                return;
            }
        }

        // v1.0.52：搜索框聚焦时键盘归它 —— 但 Esc / Enter 我们接管：
        //   Esc = 清空搜索词并交回商品区；Enter = 只剩一个商品就直接录进本单。
        //   其余按键一律让 TextBox 处理（退格、方向键、字母数字都在这里放行）。
        if (GoodsSearchFocused())
        {
            if (e.Key == Key.Escape)
            {
                ClearGoodsSearch();
                SetStatus("已清空商品搜索", true);
                e.Handled = true;
                return;
            }
            if (e.Key == Key.Enter)
            {
                AcceptGoodsSearch();
                e.Handled = true;
                return;
            }
            return;
        }

        switch (e.Key)
        {
            case Key.Back:
                _input.Backspace();
                RefreshInputBadge();
                e.Handled = true;
                break;

            case Key.Escape:
                // 输入还没提交 → 先只取消这次输入（别把整单也清了）
                if (_code.HasInput || _input.Scanning)
                {
                    CancelInput();
                    SetStatus("已取消当前输入", true);
                }
                else
                {
                    EndOrder();
                }
                e.Handled = true;
                break;

            // Delete 删的是【选中的那一行商品】，不是整单。
            // 改成商品收银后这一条很关键：以前"Delete = 清空金额"，现在删的是本单，
            // 收银员误按一下就把整单清了（还要走二次确认弹窗）—— 那是事故级的。
            // 整单清空的出口只有一个：Esc / 「清空本单」按钮，都有确认。
            case Key.Delete:
                DeleteSelectedLine();
                e.Handled = true;
                break;

            case Key.Enter:
                HandleEnter();
                e.Handled = true;
                break;

            case Key.Up:
                MoveSelection(-1);
                e.Handled = true;
                break;

            case Key.Down:
                MoveSelection(1);
                e.Handled = true;
                break;

            // F1：打开常用设置（收银机常常没接鼠标，界面上有按钮，键盘也留一个入口）
            case Key.F1:
                OpenSettings();
                e.Handled = true;
                break;

            // 数量 +1 / −1（左侧本单里选中的那一行）；商品码不可能带 + −，不会和扫码冲突
            case Key.Add:
            case Key.OemPlus:
                NudgeQty(1m);
                e.Handled = true;
                break;

            case Key.Subtract:
            case Key.OemMinus:
                NudgeQty(-1m);
                e.Handled = true;
                break;

            default:
                // ★ 字母 / 数字：直接按【按键码】转成 ASCII 字符喂进缓冲，绕开中文输入法。
                //
                //   v73 实机抓到的真 bug：系统挂着微软拼音（TSF）时，收银员手输自编码 P100004
                //   （当时是字母式编码；v74 起自编码改为纯数字，但付款码/条码仍走这条路）
                //   会被输入法组成「怕00004」（状态栏红字实测），查档案必然查不到。
                //   关输入法的两个 Win32 手段（ImmAssociateContext / ImmDisableTextFrameService）
                //   在窗口被重新激活后就失效，靠不住 —— 从按键码直接取字符最稳；
                //   输入法随后吐出的汉字会在 PreviewTextInput / RouteInput / CodeBuffer 三层被丢掉。
                //
                //   · Alt 被按住时 WPF 把 e.Key 报成 Key.System，真键在 e.SystemKey 里。
                //     不能只看 e.Key —— 否则 Alt 一旦悬挂（多任务切换后常见），键盘就"全哑"了。
                //   · Ctrl 组合键（Ctrl+V 粘贴、Ctrl+A 全选）不当作商品码输入，否则会被记成 'v' / 'a'。
                var vkKey = e.Key == Key.System ? e.SystemKey : e.Key;
                if ((Keyboard.Modifiers & ModifierKeys.Control) == 0 &&
                    TryVkChar(vkKey, out var vch))
                {
                    // ⑥ 字母快捷键防误触：先记下本次按键时刻，再判定是不是"扫码枪高速连发"。
                    //   prevTick 是上一次按键的时刻；两次按键间隔 < 350ms 视为连续输入（扫码枪），
                    //   字母一律当商品码，不当快捷键，避免扫码途中误触功能。
                    var prevTick = _lastKeyTick;
                    _lastKeyTick = _clock.ElapsedMilliseconds;

                    // 字母 + 不在文本框/没在输码 + 距上次按键 ≥ 350ms → 真正当作功能快捷键分发。
                    if (char.IsLetter(vch) && IsHotkeyContext() &&
                        (_clock.ElapsedMilliseconds - prevTick) >= 350)
                    {
                        var id = HotKeys.IdOfLetter(_ui, vch);
                        if (id.Length > 0)
                        {
                            HandleHotkeyLetter(id);
                            e.Handled = true;
                            return;
                        }
                    }

                    _lastVkChar = vch;                   // 供 PreviewTextInput 去重（同一次按键只算一遍）
                    _lastVkMs = _clock.ElapsedMilliseconds;
                    RouteInput(vch.ToString());
                    e.Handled = true;
                }
                break;
        }
    }

    /// <summary>⑥ 字母能不能当快捷键的上下文判定：焦点在真正的文本框（如弹窗输入框）里，
    ///   或正在扫/手输商品码（缓冲里已有内容）时，字母留给输入，不当快捷键。</summary>
    private bool IsHotkeyContext()
    {
        if (Keyboard.FocusedElement is System.Windows.Controls.TextBox) return false;
        if (_code.HasInput || _input.Scanning) return false;
        return true;
    }

    /// <summary>⑥ 把字母快捷键分发到对应动作（与底部功能条同一个入口，避免两套逻辑）。</summary>
    private void HandleHotkeyLetter(string id)
    {
        try
        {
            switch (id)
            {
                case HotKeys.Member: BarMemberBtn_Click(this, new RoutedEventArgs()); break;
                case HotKeys.Hold:   BarHoldBtn_Click(this, new RoutedEventArgs()); break;
                case HotKeys.Goods:  BarGoodsBtn_Click(this, new RoutedEventArgs()); break;
                case HotKeys.Work:   BarWorkBtn_Click(this, new RoutedEventArgs()); break;
                case HotKeys.Prize:  BarPrizeBtn_Click(this, new RoutedEventArgs()); break;
            }
        }
        catch (Exception ex)
        {
            SetStatus("快捷键执行出错：" + ex.Message, false);
        }
    }

    /// <summary>
    /// 回车：把「扫码缓冲 + 手输缓冲」合成一个码处理（扫码枪扫完自带回车是最常见的情况）。
    ///
    /// ★ 2026-09-21：**什么都没输的时候，回车 = 结算**（Linyi：「使用 enter 结算」）。
    ///   以前回车空按只给一句提示，现在本单有货就直接弹「确认收款」——
    ///   收银员扫完最后一件商品敲一下回车就能收钱，不用去摸鼠标。
    /// </summary>
    private void HandleEnter()
    {
        var code = _input.Enter();          // 够付款码长度 → 直接返回；否则并入手输缓冲并返回空
        if (code.Length == 0) code = _code.Raw;

        CancelInput();
        if (code.Trim().Length == 0)
        {
            if (!_cart.IsEmpty) { OpenCheckout(); return; }
            SetStatus("扫商品条码录入商品；本单有商品时按 Enter 结账", false);
            return;
        }

        DispatchCode(code.Trim());
    }

    /// <summary>停顿超时（扫码枪没配回车后缀）：扫完就当作已提交，收银员不用再按回车。</summary>
    private void ScanTimer_Tick(object? sender, EventArgs e)
    {
        var code = _input.ExpireScan(_clock.ElapsedMilliseconds);
        if (code == null) return;

        RefreshInputBadge();
        var c = code.Trim();
        if (c.Length > 0) DispatchCode(c);
    }

    /// <summary>
    /// 一个码到底是商品码还是顾客付款码 —— 交给 DispatchCode 分流。
    /// 判据见 <see cref="ProductLookup.Classify"/>（长度 + 全数字）。
    /// </summary>
    private void DispatchCode(string code)
    {
        if (ProductLookup.Classify(code) == ScanIntent.Payment)
        {
            StartPay(PayMethod.Aggregate, code);   // 顾客付款码 → 直接发起巨彩付被扫收款
            return;
        }
        AddProductByCode(code);
    }

    private void CancelInput()
    {
        _code.Clear();
        _input.ResetScan();
        ShowScanBadge(false);
    }

    private void RefreshInputBadge()
    {
        if (!_input.Scanning && !_code.HasInput)
        {
            ShowScanBadge(false);
            return;
        }
        ShowScanBadge(true);
    }

    private void ShowScanBadge(bool on)
    {
        ScanBadge.Visibility = on ? Visibility.Visible : Visibility.Collapsed;
        if (on) RefreshScanBadgeText();
    }

    private void RefreshScanBadgeText()
    {
        if (_input.Scanning)
        {
            ScanHint.Text = _input.LooksLikePaymentCode
                ? $"已扫到顾客付款码（{_input.ScanLength} 位），正在发起收款…"
                : $"正在扫码…（{_input.ScanLength} 位）";
            return;
        }
        ScanHint.Text = $"已输入 {_code.Display}　按回车录入";
    }

    // ---------------- 商品档案：商品选择区（右侧） ----------------

    private static string CatNameOf(Product p) =>
        string.IsNullOrWhiteSpace(p.CatName) ? "未分类" : p.CatName.Trim();

    private void LoadProductsFromDb()
    {
        _products.Clear();
        _products.AddRange(AppDb.GetAllProducts());   // 只含可售（淘汰/停用被剔掉了）

        // 禁售名单单独一份：不出现在左侧商品区，只在扫码命中时用来说明"为什么不能卖"
        _blocked.Clear();
        foreach (var p in AppDb.GetBlockedProducts())
        {
            if (p.Sku.Length > 0) _blocked[p.Sku] = p;
            var bc = (p.Barcode ?? "").Trim();
            if (bc.Length > 0 && !_blocked.ContainsKey(bc)) _blocked[bc] = p;
        }

        RefreshProductPanel();
    }

    /// <summary>
    /// 截图演示用：往内存里的禁售名单塞一件货并走一次真实扫码流程。
    /// （只动内存，不写本机库 —— 需求方机器上的真实数据一根汗毛都碰不到。）
    /// </summary>
    internal void ShotShowBlockedScan(string code, string name, bool retired)
    {
        _blocked[code] = new Product
        {
            Sku = code, Barcode = code, Name = name,
            Life = retired ? "retire" : "closed",
        };
        AddProductByCode(code);
        UpdateLayout();
    }

    /// <summary>
    /// 扫到的码是否在【禁售名单】里（淘汰 / 停用）。
    /// 命中就返回那件货 —— 用来给收银员一句人话，而不是"档案里没有这个码"。
    /// </summary>
    private Product? FindBlocked(string code)
    {
        if (_blocked.Count == 0) return null;
        var hits = ProductLookup.Match(code, _blocked.Values);
        return hits.Count > 0 ? hits[0] : null;
    }

    private void RefreshProductPanel()
    {
        var q = (_search ?? "").Trim();

        // ---- 先按「类别 + 搜索词」筛出要显示的（商品数提示条也要用它）----
        var shown = _products
            .Where(p => _catFilter.Length == 0 || CatNameOf(p) == _catFilter)
            .Where(p => q.Length == 0 || ProductHitSearch(p, q))
            .ToList();

        // ---- 类别按钮（按后台类别顺序：商品已按 CatId 排好，GroupBy 保持首次出现顺序）----
        CatPanel.Children.Clear();
        AddCatButton($"全部 {_products.Count}", "");
        foreach (var g in _products.GroupBy(CatNameOf))
        {
            AddCatButton($"{g.Key} {g.Count()}", g.Key);
        }

        // ---- 商品数 / 筛选提示（v1.0.52：搜索生效时改说"筛选出 N / 总数"）----
        if (GoodsCountText != null)
        {
            var extra = _blocked.Count > 0 ? $"（{_blocked.Count} 个已停售）" : "";
            GoodsCountText.Text = _products.Count == 0
                ? "本机还没有商品档案"
                : (q.Length == 0
                    ? $"本机 {_products.Count} 个商品" + extra
                    : $"筛选出 {shown.Count} / {_products.Count} 个商品");
        }

        // ---- 商品按钮 ----
        ProductsPanel.Children.Clear();

        if (_products.Count == 0)
        {
            ProductsPanel.Children.Add(Hint(
                "本机还没有商品档案。\n\n点顶部「同步商品」从官网后台拉取；\n或到后台「线下商品」先建档。\n\n没有档案也可以直接用右侧「手动金额」收款。"));
            UpdateGoodsPager(1, 0, 1, 0);
            return;
        }
        if (shown.Count == 0)
        {
            ProductsPanel.Children.Add(Hint(q.Length > 0
                ? $"没有找到和「{q}」相关的商品。\n\n搜索范围：名称 / 简称 / 自编码 / 国际条码 / **拼音首字母** / 品牌。\n点商品区右上角的 ✕ 清空搜索词。"
                : "这个类别下没有商品"));
            UpdateGoodsPager(1, 0, 1, 0);
            return;
        }

        // v1.0.45：行列数生效后商品块的实际宽高（0 = 自动，沿用设置里的固定宽高）。
        // 每次重建都重算 —— 窗口拖过、设置改过、左右换边后都能跟着变。
        // ★ v1.0.110 必须**先算尺寸再算页大小**：固定宽高模式下页大小是按"一屏能放几块"推的，
        //   顺序反了会拿上一帧的旧尺寸算，翻页条上的每页块数就会和实际渲染对不上。
        RecalcGoodsBlockSize();

        // ★ v1.0.110 有搜索词时按「命中相关度」排：拼音码/名称**前缀**命中排最前。
        //   原来无条件按 CatId,Name 排 —— 搜 "ksf" 时康师傅可能排在第 200 个，
        //   收银员看到一屏无关商品会以为"没这个货"。
        if (q.Length > 0) shown = SortByRelevance(shown, q);

        // ---- 分页（v1.0.110）：按"一屏"切，翻页 = 翻一屏 ----
        int pageSize = GoodsPageSize();
        int pages = Math.Max(1, (shown.Count + pageSize - 1) / pageSize);
        if (_goodsPage > pages) _goodsPage = pages;
        if (_goodsPage < 1) _goodsPage = 1;
        var pageItems = shown.Skip((_goodsPage - 1) * pageSize).Take(pageSize).ToList();

        foreach (var p in pageItems) ProductsPanel.Children.Add(MakeProductButton(p));
        UpdateGoodsPager(pages, shown.Count, pageSize, pageItems.Count);
    }

    /// <summary>当前商品区页码（1 起，v1.0.110）。</summary>
    private int _goodsPage = 1;

    /// <summary>
    /// 每页放几个商品卡 —— **一屏一份**（v1.0.110）。
    ///
    /// 为什么按屏算而不是写死 60：设置里可以指定「每行列数 / 每屏行数」，
    /// 触屏小机和宽屏收银机的可视面积差一倍，写死一个数必然有一边要么空一大块、
    /// 要么翻页翻到手酸。按实际能铺下的块数算，两边都是"翻一屏"。
    ///
    /// 固定宽高模式（行列都为 0）用实际块尺寸反推能铺几行几列 —— 与 RecalcGoodsBlockSize
    /// 用的是同一套间距（块右/下 Margin 各 8）。
    /// </summary>
    private int GoodsPageSize()
    {
        int cols = _ui.GoodsCols;
        int rows = _ui.GoodsRows;
        // v1.0.17：本机屏幕放不下存档里的行列数时，按夹过之后的值算页大小（见 RecalcGoodsBlockSize）
        if (cols > 0 && _effCols > 0) cols = _effCols;
        if (rows > 0 && _effRows > 0) rows = _effRows;
        if (cols <= 0 || rows <= 0)
        {
            double w = _effGoodsW > 0 ? _effGoodsW : 142.0;
            double h = _effGoodsH > 0 ? _effGoodsH : 70.0;
            double vw = 0, vh = 0;
            try { vw = GoodsScroll.ViewportWidth; vh = GoodsScroll.ViewportHeight; } catch { }
            if (vw <= 0) vw = 900;      // 首帧还没布局完时的兜底，下一帧 SizeChanged 会重算
            if (vh <= 0) vh = 600;
            cols = (int)Math.Floor((vw - 8 + 8) / (w + 8));
            rows = (int)Math.Floor((vh - 8 + 8) / (h + 8));
            if (cols < 1) cols = 1;
            if (rows < 1) rows = 1;
        }
        var n = cols * rows;
        if (n < 12) n = 12;             // 别让极端窄屏分成几十页
        if (n > 400) n = 400;
        return n;
    }

    /// <summary>
    /// 搜索结果按相关度排序（v1.0.110）：拼音码前缀 &gt; 名称/简称前缀 &gt; 编码前缀 &gt; 其它包含命中。
    ///
    /// 前缀为什么比"包含"金贵：搜 <c>kkkl</c>（可口可乐）时，拼音码正好以它开头的就是目标；
    /// 而"包含"命中的可能只是名字里恰好连着这几个字母。把前缀顶到前面，
    /// 收银员基本不用翻页就能看到要找的货。
    /// </summary>
    private static List<Product> SortByRelevance(List<Product> src, string q)
    {
        var needle = ProductLookup.Normalize(q).ToLowerInvariant();
        int Score(Product p)
        {
            string py = ProductLookup.Normalize(p.Mnemonic ?? "").ToLowerInvariant();
            string nm = ProductLookup.Normalize(p.Name ?? "").ToLowerInvariant();
            string sn = ProductLookup.Normalize(p.ShortName ?? "").ToLowerInvariant();
            string sk = ProductLookup.Normalize(p.Sku ?? "").ToLowerInvariant();
            string bc = ProductLookup.Normalize(p.Barcode ?? "").ToLowerInvariant();

            if (py.Length > 0 && py.StartsWith(needle, StringComparison.Ordinal)) return 0;   // 拼音首字母
            if (sk.Length > 0 && sk.StartsWith(needle, StringComparison.Ordinal)) return 1;   // 自编码
            if (bc.Length > 0 && bc.StartsWith(needle, StringComparison.Ordinal)) return 2;   // 条码
            if (sn.Length > 0 && sn.StartsWith(needle, StringComparison.Ordinal)) return 3;   // 简称
            if (nm.Length > 0 && nm.StartsWith(needle, StringComparison.Ordinal)) return 4;   // 名称
            if (py.Length > 0 && py.Contains(needle, StringComparison.Ordinal)) return 5;
            return 6;   // 其余包含命中（名称/简称/品牌/条码中段）
        }
        return src.OrderBy(Score).ThenBy(p => p.Name, StringComparer.CurrentCulture).ToList();
    }

    /// <summary>刷新翻页条的显示与按钮可用态（v1.0.110）。只有一页时整条收起，不占地方。</summary>
    private void UpdateGoodsPager(int pages, int total, int pageSize, int shownNow)
    {
        try
        {
            // 一页装得下就别摆翻页条：多一行控件不如多一行商品
            if (GoodsPager != null)
                GoodsPager.Visibility = pages > 1 ? Visibility.Visible : Visibility.Collapsed;

            if (GoodsPageText != null) GoodsPageText.Text = $"第 {_goodsPage} / {pages} 页";
            if (GoodsRangeText != null && total > 0)
            {
                var from = (_goodsPage - 1) * pageSize + 1;
                GoodsRangeText.Text = $"第 {from}-{from + shownNow - 1} 个 / 共 {total} 个";
            }
            bool canPrev = _goodsPage > 1;
            bool canNext = _goodsPage < pages;
            if (GoodsFirstBtn != null) GoodsFirstBtn.IsEnabled = canPrev;
            if (GoodsPrevBtn != null) GoodsPrevBtn.IsEnabled = canPrev;
            if (GoodsNextBtn != null) GoodsNextBtn.IsEnabled = canNext;
            if (GoodsLastBtn != null) GoodsLastBtn.IsEnabled = canNext;
        }
        catch { /* 翻页条刷新失败不影响收银 */ }
    }

    /// <summary>翻到指定页（越界自动夹住），随后重建商品区。</summary>
    private void GotoGoodsPage(int page)
    {
        if (page == _goodsPage) return;
        _goodsPage = page < 1 ? 1 : page;
        RefreshProductPanel();
    }

    private void GoodsPrevBtn_Click(object sender, RoutedEventArgs e) => GotoGoodsPage(_goodsPage - 1);
    private void GoodsNextBtn_Click(object sender, RoutedEventArgs e) => GotoGoodsPage(_goodsPage + 1);
    private void GoodsFirstBtn_Click(object sender, RoutedEventArgs e) => GotoGoodsPage(1);
    private void GoodsLastBtn_Click(object sender, RoutedEventArgs e) => GotoGoodsPage(int.MaxValue);

    /// <summary>跳页框回车 = 跳到那一页；Esc = 焦点还回商品区。输错（非数字/超范围）就当没输。</summary>
    private void GoodsJumpBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Enter) return;
        e.Handled = true;
        var txt = (GoodsJumpBox.Text ?? "").Trim();
        if (int.TryParse(txt, out var n) && n > 0)
        {
            GotoGoodsPage(n);
            GoodsJumpBox.Text = "";
        }
        else
        {
            GoodsJumpBox.Text = "";
        }
        FocusMain();
    }

    /// <summary>
    /// 商品是否命中搜索词（v1.0.52，照行业主流商品列表的搜索框）。
    /// 命中范围：商品名称 / 简称 / 自编码 / 国际条码 / 助记码 / 品牌 —— 全部"包含即命中"。
    ///
    /// ★ 两边都先走一遍 <see cref="ProductLookup.Normalize"/>（全角折半角、去零宽字符）：
    ///   收银员从微信/表格里复制条码过来常带全角数字，不归一化就是"明明库里有却搜不到"。
    /// </summary>
    private static bool ProductHitSearch(Product p, string q)
    {
        var needle = ProductLookup.Normalize(q).ToLowerInvariant();
        if (needle.Length == 0) return true;

        bool Hit(string? s)
        {
            if (string.IsNullOrEmpty(s)) return false;
            return ProductLookup.Normalize(s).ToLowerInvariant().Contains(needle);
        }

        return Hit(p.Name) || Hit(p.ShortName) || Hit(p.Sku)
            || Hit(p.Barcode) || Hit(p.Mnemonic) || Hit(p.Brand);
    }

    /// <summary>v1.0.52 自检用：把商品区搜索的命中判定暴露出来（纯函数，不碰界面）。</summary>
    internal static bool DebugSearchHit(Product p, string q) => ProductHitSearch(p, q);

    /// <summary>截图用：往商品区搜索框里填词（只动界面文字，不写库）。</summary>
    internal void ShotSetSearch(string q)
    {
        try
        {
            if (GoodsSearchBox != null) GoodsSearchBox.Text = q ?? "";
        }
        catch { /* 截图辅助 */ }
    }

    /// <summary>
    /// ★ v1.0.110 截图/自检用：把商品网格按 cols×rows 平分（等同于设置里的「每行列数/每屏行数」）。
    /// 存在的理由只有一个：翻页条在"一页装得下"时是**收起**的，默认布局下根本拍不到。
    /// 把它压成 3×2（每页 6 个）就能稳定复现多页场景。
    /// </summary>
    internal void ShotSetGoodsGrid(int cols, int rows)
    {
        try
        {
            // ⚠️ 0 也要真写进去（0 = 不限/沿用固定宽高）—— 写成 `if (cols > 0)` 会让
            //   "还原默认布局"变成"保持上一个设置"，自检里看不出来，实战中会一直卡在小网格上。
            _ui.GoodsCols = cols < 0 ? 0 : cols;
            _ui.GoodsRows = rows < 0 ? 0 : rows;
            RefreshProductPanel();
        }
        catch { /* 截图辅助 */ }
    }

    /// <summary>★ v1.0.17 自检：本机行列上限 / 实际生效值 / 卡片尺寸 / 每页块数（一行读完）。</summary>
    internal string ShotGoodsLimitText()
    {
        try
        {
            GetGoodsGridLimits(out var mc, out var mr);
            return $"上限={mc}列×{mr}行 生效={_effCols}列×{_effRows}行 卡片={_effGoodsW:0}×{_effGoodsH:0} "
                 + $"每页={GoodsPageSize()} 压过={(_gridClampedTo.Length == 0 ? "否" : _gridClampedTo)}";
        }
        catch (Exception ex) { return "(读不到) " + ex.Message; }
    }

    /// <summary>★ v1.0.110 自检：翻页条的当前状态（页数 / 块数 / 可见性）。</summary>
    internal string ShotGoodsPagerState()
    {
        try
        {
            return $"页码={GoodsPageText?.Text} 区间={GoodsRangeText?.Text} 可见={GoodsPager?.Visibility} "
                 + $"每页={GoodsPageSize()} 商品数={_products.Count}";
        }
        catch { return "(读不到)"; }
    }

    /// <summary>★ v1.0.110 截图用：翻到第 N 页（走的是和按钮同一条 GotoGoodsPage）。</summary>
    internal void ShotGotoGoodsPage(int page) => GotoGoodsPage(page);

    // ---------------- v1.0.52：商品区搜索框 ----------------

    private void GoodsSearchBox_TextChanged(object sender, TextChangedEventArgs e)
    {
        // ⚠️ InitializeComponent 期间 TextChanged 可能先于后半段控件赋值触发 → 下面全程判空
        _search = (sender as TextBox)?.Text ?? "";
        _goodsPage = 1;      // ★ v1.0.110 换了搜索词还停在第 7 页 = 看到一片空白
        SyncGoodsSearchUi();
        RefreshProductPanel();
    }

    /// <summary>搜索框的占位提示 / 清空按钮 跟着有没有字切换。</summary>
    private void SyncGoodsSearchUi()
    {
        try
        {
            var empty = (_search ?? "").Length == 0;
            if (GoodsSearchPh != null)
                GoodsSearchPh.Visibility = empty ? Visibility.Visible : Visibility.Collapsed;
            if (GoodsSearchClear != null)
                GoodsSearchClear.Visibility = empty ? Visibility.Collapsed : Visibility.Visible;
        }
        catch { /* 只是外观 */ }
    }

    private void GoodsSearchClear_Click(object sender, MouseButtonEventArgs e)
    {
        ClearGoodsSearch();
        e.Handled = true;
    }

    /// <summary>清空商品区搜索词（列表回到全量）。<paramref name="focusMain"/> = 顺手把焦点交回商品区。</summary>
    private void ClearGoodsSearch(bool focusMain = true)
    {
        try
        {
            // 改 Text 会触发 TextChanged，_search / 提示 / 重绘都在那里统一维护
            if (GoodsSearchBox != null && GoodsSearchBox.Text.Length > 0) GoodsSearchBox.Text = "";
        }
        catch { }

        _search = "";
        _goodsPage = 1;      // ★ v1.0.110 同上
        SyncGoodsSearchUi();
        RefreshProductPanel();

        if (focusMain) FocusMain();
    }

    /// <summary>
    /// 搜索框有没有拿到键盘焦点。
    /// ★ 窗口级 PreviewKeyDown / PreviewTextInput 是"抢在所有控件之前"收口的：
    ///   不在这里让路，搜索框一个字都敲不进去（主界面以前没有输入框，正是这个原因）。
    /// </summary>
    private bool GoodsSearchFocused()
    {
        try { return GoodsSearchBox != null && GoodsSearchBox.IsKeyboardFocusWithin; }
        catch { return false; }
    }

    /// <summary>当前「类别 + 搜索词」筛出来的商品（搜索框回车 / 计数提示共用）。</summary>
    private List<Product> FilteredProducts()
    {
        var q = (_search ?? "").Trim();
        return _products
            .Where(p => _catFilter.Length == 0 || CatNameOf(p) == _catFilter)
            .Where(p => q.Length == 0 || ProductHitSearch(p, q))
            .ToList();
    }

    /// <summary>
    /// 搜索框里按回车：只剩一个商品时直接录进本单（"搜到就卖"，省一次点击），
    /// 否则把焦点交回商品区，剩下的用点选。
    /// </summary>
    private void AcceptGoodsSearch()
    {
        var q = (_search ?? "").Trim();
        try
        {
            var hits = FilteredProducts();
            if (q.Length > 0 && hits.Count == 1)
            {
                var p = hits[0];
                ClearGoodsSearch(focusMain: false);
                // ⚠️ 只有真进去了才能报「已录入」：未定价商品这里会弹问价窗，
                //    收银员取消时 AddToCart 已经在状态栏说了原因，这里再报一次就会把真相盖掉。
                if (AddToCart(p)) SetStatus("已录入 " + p.DisplayName, true);
                FocusMain();
                return;
            }
            if (q.Length > 0)
                SetStatus($"「{q}」命中 {hits.Count} 个商品，点一下要卖的那个", true);
        }
        catch { /* 录不进就退回普通流程 */ }
        FocusMain();
    }

    /// <summary>
    /// v1.0.17（需求方 2026-12-18）：这台机商品区**最多**能摆几列几行。
    ///
    /// 依据：卡片再小也得点得到、名字得看得见 —— 最小 110 宽（名称能放四个字）、
    /// 高度按「名称 + 规格 + 售价」三行算（<see cref="GoodsMinBlockHeight"/>）。
    /// 再乘上硬上限 8×8（1920×1080 全屏也就这么多了）。
    ///
    /// ★ 为什么不在设置里写死一个数字：收款机分辨率五花八门（1366×768、1024×768、
    ///   15 寸方屏），同一份设置在不同机器上的"能放几行"完全不一样。所以上限按
    ///   **当前商品区实际可视尺寸**算：换显示器 / 窗口变小 → 这个上限自己变小。
    /// ★ 用户只允许往小调：填的比上限大，保存时夹到上限并明确告诉他（见 SettingsDialog）。
    /// </summary>
    internal void GetGoodsGridLimits(out int maxCols, out int maxRows)
    {
        double vw = 0, vh = 0;
        try
        {
            vw = GoodsScroll.ViewportWidth;
            vh = GoodsScroll.ViewportHeight;
        }
        catch { /* 还没布局出来就按屏幕估算 */ }

        // 还没量出来时按「整屏减两侧栏」估：宁可估大一点，也别把大屏机误判成只能放 2 列
        if (vw < 200)
            vw = Math.Max(320, SystemParameters.WorkArea.Width - _ui.SaleWidth - _ui.CtrlWidth - 60);
        if (vh < 200)
            vh = Math.Max(240, SystemParameters.WorkArea.Height - 210);

        var minH = GoodsMinBlockHeight();
        maxCols = (int)Math.Floor((vw - 8) / (GoodsMinCardW + 8));
        maxRows = (int)Math.Floor((vh - 2) / (minH + 8));
        maxCols = Math.Min(GoodsColsCap, Math.Max(2, maxCols));
        maxRows = Math.Min(GoodsRowsCap, Math.Max(2, maxRows));
    }

    /// <summary>
    /// v1.0.45：按「每行列数 / 每屏行数」重算商品块的实际宽高（结果存 _effGoodsW/_effGoodsH）。
    ///   · 列数 &gt; 0：宽度 = 商品区可视宽 ÷ 列数（扣去块间 8px 间距）—— 需求方要求的
    ///     "增加行列数量，方便调整每一页商品数量和商品块大小"就是这条；
    ///   · 行数 &gt; 0：高度 = 商品区可视高 ÷ 行数。
    ///   · 都填 0 = 不限，沿用设置里的固定宽高（旧行为）。
    ///
    /// ★ v1.0.17：填的行列数先过一遍本机上限（<see cref="GetGoodsGridLimits"/>）。
    ///   存档可能是在大屏机上设的 8×8，搬到 1366×768 的机上就会挤成 90 像素的糊卡片 ——
    ///   这里按当前屏幕自动压到放得下的行列，且**只压不放**（用户自己设小了不给加回去）。
    /// </summary>
    private void RecalcGoodsBlockSize()
    {
        _effGoodsW = _ui.GoodsWidth;
        _effGoodsH = _ui.GoodsHeight;
        try
        {
            GetGoodsGridLimits(out var maxCols, out var maxRows);
            var cols = _ui.GoodsCols > 0 ? Math.Min(_ui.GoodsCols, maxCols) : 0;
            var rows = _ui.GoodsRows > 0 ? Math.Min(_ui.GoodsRows, maxRows) : 0;
            _gridClampedTo = (_ui.GoodsCols > cols || _ui.GoodsRows > rows) ? $"{cols} 列 × {rows} 行" : "";
            // v1.0.17：页大小（一屏几块）也按夹过的行列算，否则存档 8×8 的机器在小屏上
            //   会一页塞 64 个商品、只摆得下 20 个 —— 剩下 44 个"翻到下一页才看得见"。
            _effCols = cols;
            _effRows = rows;

            if (cols > 0 && GoodsScroll.ViewportWidth > 120)
            {
                // GoodsKey 右/下 Margin 各 8；列数只占一行时也要扣掉最后一块右边距
                var avail = GoodsScroll.ViewportWidth - 8;
                _effGoodsW = Math.Max(80, Math.Floor((avail - (cols - 1) * 8) / cols));
            }
            if (rows > 0 && GoodsScroll.ViewportHeight > 150)
            {
                var availH = GoodsScroll.ViewportHeight - 2;
                _effGoodsH = Math.Max(46, Math.Floor((availH - (rows - 1) * 8) / rows));
            }
        }
        catch { /* 尺寸拿不到就退回设置值，不影响收银 */ }

        // ★ v1.0.16（需求方 2026-12-18：销售区规格被遮挡）：把卡片高度托到"三行放得下"的下限。
        //   卡片里是「名称 / 单位·规格 / 售价」三行，老配置里的 70 高只够两行半 ——
        //   规格那行的下半截被卡片底边切掉。设置里填的高度、按行数平分出来的高度都托底，
        //   免得收银员的存档设置继续把人坑在同一个地方。
        if (_ui.ShowSpec) _effGoodsH = Math.Max(_effGoodsH, GoodsMinBlockHeight());
    }

    /// <summary>商品卡放得下「名称 + 规格 + 售价」三行所需的最小高度（随字号走）。</summary>
    private double GoodsMinBlockHeight()
    {
        var fs = _ui.GoodsFontSize;
        var nameH = Math.Ceiling(fs * 1.6) + 2;          // 名称一行
        var subH = Math.Ceiling(Math.Max(9.5, fs - 2.5) * 1.55) + 3;  // 规格行 + 上间距
        var priceH = Math.Ceiling(Math.Max(fs + 2, 16) * 1.5) + 5;    // 售价行 + 上下间距
        return nameH + subH + priceH + 12 /* Padding 8,6 */ + 2 /* Border */ + 2;
    }

    /// <summary>窗口 / 商品区尺寸变了且行列数模式开着 → 重建商品块（平分尺寸跟着变）。</summary>
    private void GoodsScroll_SizeChanged(object sender, SizeChangedEventArgs e)
    {
        if (_ui.GoodsCols > 0 || _ui.GoodsRows > 0) RefreshProductPanel();
    }

    private static TextBlock Hint(string text)
    {
        var tb = new TextBlock
        {
            Text = text,
            FontSize = 13,
            TextWrapping = TextWrapping.Wrap,
            Margin = new Thickness(2, 8, 0, 0),
            LineHeight = 22,
        };
        // v101：走主题资源，不写死颜色。
        // 以前这里写死 #5E7396（v92 深色主题的弱灰蓝）—— 切到白色主题后，
        // 这句提示在白底上淡得几乎看不见。SetResourceReference 是**动态**引用，
        // 换主题时 WPF 会自己重解析，不用重建控件。
        tb.SetResourceReference(TextBlock.ForegroundProperty, "TxtOff");
        return tb;
    }

    private void AddCatButton(string text, string key)
    {
        var b = new Button
        {
            Style = (Style)FindResource("CatKey"),
            Content = text,
            Tag = key,
        };
        if (_catFilter == key)
        {
            // v1.0.77 对标竞品：选中态用主题色实心胶囊（Brand + 白字，跟随主题浸染）。
            // 原来用金块金上字 —— 金额金留给钱，分类选中不该再抢金色。
            b.SetResourceReference(Control.BackgroundProperty, "Brand");
            b.SetResourceReference(Control.ForegroundProperty, "TxtOnBrand");
            b.FontWeight = FontWeights.Bold;
        }
        b.Click += (s, e) =>
        {
            _catFilter = key;
            _goodsPage = 1;  // ★ v1.0.110 换类别必须从头看
            RefreshProductPanel();
            FocusMain();
        };
        CatPanel.Children.Add(b);
    }

    /// <summary>
    /// 类别条只占两行（竖排+横向滑动）。鼠标滚轮在这条上滚 → 当横向滚用，
    /// 否则收银员拿鼠标滚不动类别，只能去拖那根细滚动条。
    /// </summary>
    private void CatScroll_PreviewMouseWheel(object sender, MouseWheelEventArgs e)
    {
        if (CatScroll == null) return;
        CatScroll.ScrollToHorizontalOffset(CatScroll.HorizontalOffset - e.Delta);
        e.Handled = true;
    }

    /// <summary>
    /// 一个商品按钮。尺寸 / 字号 / 显示哪些字段都取自「设置」（<see cref="UiSettings"/>）——
    /// 收银员嫌字小、嫌块大占地方，都能自己调，不用改程序。
    /// </summary>
    private Button MakeProductButton(Product p)
    {
        // v1.0.77 对标竞品商品卡三层排法：
        //   ① 名称（加粗，最多两行截断） ② 单位/规格小字  ③ 售价大字（金额金）；
        //   右上角标：称重（计量/散装，Teal）、会员价（没过价，Amber）。
        // 「…」扩展菜单不做 —— 没有对应功能，不做假动作。
        // v1.0.97（需求方 2026-10-12）：会员价角标与库存显示收进「常用设置」开关，
        //   角标默认开（老样子），库存默认关（需求方：库存一般不用打开）。
        // v1.0.106（需求方 2026-10-15「会员价，怎么没有」）：角标从只印「会员价」三个字
        //   改成**带上金额**—— 光有个标看不出会员价到底是多少。
        // v1.0.106 二改（需求方 2026-10-15）：「会员」两个汉字占地方，改用大写字母 V（V 1.8）。
        var showMemberBadge = _ui.ShowMemberPrice && p.PriceMember > 0m;
        var memberBadgeText = showMemberBadge ? $"V {p.PriceMember:0.##}" : "";
        var hasBadge = (p.IsBulk || p.PriceMode == "weight");

        // v1.0.16（需求方 2026-12-18：销售区「重量规格被遮挡」+ 名字挤成一截）：
        //   ① 名称如果末尾就是规格（「优选杏鲍菇 2.5kg」），主行只留品名，规格交给下面那行小字，
        //      卡片窄的时候名字不会被截成「优选杏鲍菇…」，规格也不会被挤没；
        //   ② 有规格行时名称固定一行，规格行按自己的高度完整显示（卡片最小高度见 GoodsMinBlockHeight）。
        var titleText = (p.Name ?? "").Trim();
        var specText = (p.Spec ?? "").Trim();
        if (_ui.ShowSpec && specText.Length > 0 && titleText.Length > specText.Length
            && titleText.EndsWith(specText, StringComparison.Ordinal))
            titleText = titleText.Substring(0, titleText.Length - specText.Length).Trim();
        if (titleText.Length == 0) titleText = (p.Name ?? "").Trim();

        var name = new TextBlock
        {
            Text = titleText,
            FontSize = _ui.GoodsFontSize,
            FontWeight = FontWeights.Bold,
            TextWrapping = TextWrapping.Wrap,
            TextTrimming = TextTrimming.CharacterEllipsis,
            // 会员价角标带金额比"称重"宽，右边多留一点，别让名字钻到角标底下
            // v1.0.106：价格行拆出去以后，名称区还要给规格行让位，上限从 46% 收到 40%
            MaxHeight = Math.Max(30, _effGoodsH * 0.40),
            Margin = (p.IsBulk || p.PriceMode == "weight") ? new Thickness(0, 0, 38, 0) : new Thickness(0),
        };
        // ★ 商品名走专用的 GoodsName（不走 TxtMain）：白色主题下给的是比正文还深一档的
        //   #101828，并且上面加了 Bold —— Linyi 反馈的「商品区白色主题下商品名称不明显」，
        //   除了购物车选中行那个真 bug，商品块本身也一并提了对比。
        name.SetResourceReference(TextBlock.ForegroundProperty, "GoodsName");

        // v1.0.16：卡片要显示「单位·规格」时，名称**只占一行**（多出来的用省略号）。
        //   名称一换行，下面那行规格就被挤到行外裁掉 —— 收银员看不出是 500g 还是 2.5kg。
        if (_ui.ShowSpec && p.SubText.Length > 0)
        {
            name.TextWrapping = TextWrapping.NoWrap;
            name.MaxHeight = Math.Ceiling(_ui.GoodsFontSize * 1.6) + 2;
        }

        var sp = new StackPanel();
        sp.Children.Add(name);

        // 第二行：单位/规格（可关）+ 自编码（默认关）+ 库存（默认关）
        var subParts = new System.Collections.Generic.List<string>();
        if (_ui.ShowSpec && p.SubText.Length > 0) subParts.Add(p.SubText);
        // 条码行已经默认印「条码 / 自编码」了，这里再印一次「码xxxx」是同一个信息重复两遍。
        if (_ui.ShowSku && !_ui.ShowBarcode && p.Sku.Length > 0) subParts.Add($"码{p.Sku}");
        // v1.0.97：库存一律显示**真实数字**（需求方：缺货显示负库存才对）。
        //   以前 ≤0 时替换成"无库存"，负库存（超卖/后台盘点未录）那部分信息直接丢了，
        //   收银员看不到"其实还差 3 件"。记下库存段的下标，≤0 时单独染红。
        int stockPart = -1;
        if (_ui.ShowStock)
        {
            stockPart = subParts.Count;
            subParts.Add($"库存 {p.StockQty:0.##}");
        }
        var badgeInSubRow = false;
        if (subParts.Count > 0)
        {
            var sub = new TextBlock
            {
                FontSize = Math.Max(9.5, _ui.GoodsFontSize - 2.5),
                Margin = new Thickness(0, 3, 0, 0),
                TextTrimming = TextTrimming.CharacterEllipsis,
                VerticalAlignment = VerticalAlignment.Center,
            };
            sub.SetResourceReference(TextBlock.ForegroundProperty, "TxtOff");
            for (int i = 0; i < subParts.Count; i++)
            {
                if (i > 0) sub.Inlines.Add(new Run("  "));
                var run = new Run(subParts[i]);
                if (i == stockPart && p.StockQty <= 0m)
                    run.SetResourceReference(Run.ForegroundProperty, "Danger");
                sub.Inlines.Add(run);
            }

            // v1.0.16（需求方 2026-12-18：名字被角标挤成「优选杏鲍菇…」）：
            //   「称重」角标原来钉在卡片右上角，名称得给它让出 38px —— 卡片只有 142 宽，
            //   名字一让就只剩 6 个字，六七字的品名（基地直供小白菜）统一被截成同一个样子。
            //   有规格行时把角标挪到规格行右端（那行本来就短），名称拿回整行宽度。
            if (hasBadge)
            {
                var row = new Grid();
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                Grid.SetColumn(sub, 0);
                row.Children.Add(sub);
                var chip = GoodsChip("称重", "Teal");
                chip.VerticalAlignment = VerticalAlignment.Center;
                chip.Margin = new Thickness(6, 3, 0, 0);
                Grid.SetColumn(chip, 1);
                row.Children.Add(chip);
                sp.Children.Add(row);
                badgeInSubRow = true;
                name.Margin = new Thickness(0);
            }
            else
            {
                sp.Children.Add(sub);
            }
        }

        // ★ v1.0.23（需求方 2026-12-18）：再补一行「条码 / 编码」——
        //   货架上常十几个同名商品（「杏鲍菇」一堆），名字一模一样、只有规格和条码不同，
        //   收银员光看名字点不准是哪一件。有国际条码就印条码，没有就印自编码。
        //   字号比规格行还小一号、颜色走 TxtOff，宁可小也不抢名称和价格的位置。
        var barcodeText = (p.Barcode ?? "").Trim();
        var codeText = barcodeText.Length > 0 ? barcodeText : (p.Sku ?? "").Trim();
        if (_ui.ShowBarcode && codeText.Length > 0)
        {
            var code = new TextBlock
            {
                Text = codeText,
                FontSize = Math.Max(9.5, _ui.GoodsFontSize - 3.5),
                Margin = new Thickness(0, 1, 0, 0),
                TextTrimming = TextTrimming.CharacterEllipsis,
                ToolTip = barcodeText.Length > 0 ? "国际条码 " + barcodeText : "自编码 " + p.Sku,
            };
            code.SetResourceReference(TextBlock.ForegroundProperty, "TxtOff");
            code.Opacity = 0.85;
            sp.Children.Add(code);

            // 多占一行的代价从名称区扣（名称本来带省略号），绝不能让它把价格挤走
            name.MaxHeight = Math.Max(26, _effGoodsH * 0.32);
        }

        // ★ v1.0.106：行高分配反转——上一版「名称区 Auto + 价格区 Star」在小卡上会被
        //   名称+规格把高度吃光，价格只露出半截（需求方 2026-10-15 截图：¥1.00 剪成 ¥1.UU）。
        //   现在「名称区 Star（弹性，空间不够先压它，自带省略号）+ 价格区 Auto（按内容拿足高度）」
        //   —— 价格永远完整显示、且钉在卡片最底部。
        var root = new Grid();
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        sp.VerticalAlignment = VerticalAlignment.Top;
        Grid.SetRow(sp, 0);
        root.Children.Add(sp);

        // 底部价格条：普通售价（左下、白、大一号）+ 会员价（右下、金、小一号）
        //   —— 普通价用主题色 TxtMain（随明暗主题变、部署后固定）；会员价沿用金色 Amber。
        //   价格沉到卡片最底部：名称 / 规格在上，价格贴底，符合需求方「金额显示在最底部」要求。
        bool showNormal = _ui.ShowPrice;
        if (showNormal || showMemberBadge)
        {
            var pricePanel = new Grid
            {
                Margin = new Thickness(0, 4, 0, 1),   // Auto 行自己撑高，上下只留呼吸缝
            };
            pricePanel.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            pricePanel.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Auto) });

            if (showNormal)
            {
                var price = new TextBlock
                {
                    Text = $"￥{p.PriceSale:0.00}",
                    FontSize = Math.Max(_ui.GoodsFontSize + 2, 16),   // 普通价：大一号
                    FontWeight = FontWeights.Bold,
                    HorizontalAlignment = HorizontalAlignment.Left,
                    VerticalAlignment = VerticalAlignment.Bottom,
                };
                price.SetResourceReference(TextBlock.ForegroundProperty, "TxtMain");
                Grid.SetColumn(price, 0);
                pricePanel.Children.Add(price);
            }

            if (showMemberBadge)
            {
                var member = new TextBlock
                {
                    Text = memberBadgeText,
                    FontSize = Math.Max(10.5, _ui.GoodsFontSize - 2),  // 会员价：小一号
                    FontWeight = FontWeights.Bold,
                    HorizontalAlignment = HorizontalAlignment.Right,
                    VerticalAlignment = VerticalAlignment.Bottom,
                    Margin = new Thickness(8, 0, 0, 2),
                };
                member.SetResourceReference(TextBlock.ForegroundProperty, "Amber");
                Grid.SetColumn(member, 1);
                pricePanel.Children.Add(member);
            }

            Grid.SetRow(pricePanel, 1);
            root.Children.Add(pricePanel);
        }

        // 右上角标：称重（数据有就显示，不造假）。会员价已移到底部右下角，这里不再重复标。
        // v1.0.16：有规格行时角标已经挪进规格行右端（见 badgeInSubRow），这里不再重复画。
        if (hasBadge && !badgeInSubRow)
        {
            var badges = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                HorizontalAlignment = HorizontalAlignment.Right,
                VerticalAlignment = VerticalAlignment.Top,
            };
            if (p.IsBulk || p.PriceMode == "weight") badges.Children.Add(GoodsChip("称重", "Teal"));
            else if (p.PriceMode == "piece") badges.Children.Add(GoodsChip("计件", "Purple"));
            root.Children.Add(badges);
        }

        var b = new Button
        {
            Style = (Style)FindResource("GoodsKey"),
            Content = root,
            Tag = p,
            Width = _effGoodsW > 0 ? _effGoodsW : _ui.GoodsWidth,
            Height = _effGoodsH > 0 ? _effGoodsH : _ui.GoodsHeight,
            HorizontalContentAlignment = HorizontalAlignment.Left,
            VerticalContentAlignment = VerticalAlignment.Top,
            ToolTip = ($"展示名 {p.DisplayName}" + (p.Name.Length > 0 && p.Name != p.DisplayName ? $"（全名 {p.Name}）" : ""))
                    + (p.Brand.Length > 0 ? $"\n品牌 {p.Brand}" : "")
                    + (p.Mnemonic.Length > 0 ? $"\n助记码 {p.Mnemonic}" : "")
                    + $"\n自编码 {p.Sku}"
                    + (p.Barcode.Length > 0 ? $"\n国际条码 {p.Barcode}" : "")
                    + $"\n售价 {p.PriceSale:0.00} 元"
                    + (p.PriceMember > 0m ? $"\n会员价 {p.PriceMember:0.00} 元" : ""),
        };
        b.Click += ProductBtn_Click;
        return b;
    }

    /// <summary>
    /// 商品卡右上角的小角标（称重 / 会员价）：描边胶囊，颜色走主题资源。
    /// </summary>
    private static Border GoodsChip(string text, string fgResKey)
    {
        var tb = new TextBlock
        {
            Text = text,
            FontSize = 9.5,
            FontWeight = FontWeights.Bold,
        };
        tb.SetResourceReference(TextBlock.ForegroundProperty, fgResKey);

        var bd = new Border
        {
            CornerRadius = new CornerRadius(3),
            Padding = new Thickness(4, 1, 4, 1),
            BorderThickness = new Thickness(1),
            Margin = new Thickness(2, 0, 0, 0),
            Child = tb,
        };
        bd.SetResourceReference(Border.BackgroundProperty, "BgInset");
        bd.SetResourceReference(Border.BorderBrushProperty, "LineC");
        return bd;
    }

    private void ProductBtn_Click(object sender, RoutedEventArgs e)
    {
        if (BlockedBySplit()) return;
        if (sender is Button b && b.Tag is Product p)
        {
            FlashProductButton(b);   // 点哪个闪一下，收银员能确认自己点到的是哪个商品
            PickAdd(p);
        }
        FocusMain();
    }

    /// <summary>
    /// 点商品卡片录入（v1.3.2，需求方 2026-12-22）：
    ///   · 称重商品 + 称重模式**开** → 数量取秤上重量（AddToCart 里做），直接上屏；
    ///   · 称重商品 + 称重模式**关** → 弹窗让收银员敲这次的**重量**（散装按斤卖的一律如此，不默认 1 件）；
    ///   · 计件商品（档案计价方式=按件）→ 弹窗让收银员敲**件数**；
    ///   · 其余商品 → 直接上屏 1 件（原来的行为）。
    /// 扫码路径不走这里：秤签条码自带重量、普通条码就是一件，弹窗只会拖慢队。
    /// </summary>
    /// <summary>「输个数」窗的统一造法（重量 / 件数共用），摆拍也用同一个，图上和真机一致。</summary>
    private NumInputDialog QtyEntryDlg(string title, string label, string ok, string subject,
        IEnumerable<decimal>? quick = null)
        => new NumInputDialog(NumInputKind.Qty, subject, 1m,
            titleText: title, fieldLabel: label, okText: ok, quick: quick) { Owner = this };

    private void PickAdd(Product p)
    {
        var isWeigh = p.IsBulk || p.PriceMode == "weight";
        var unit = string.IsNullOrWhiteSpace(p.Unit) ? "件" : p.Unit;

        if (isWeigh && !_scaleMode)
        {
            var dlg = QtyEntryDlg("输入重量",
                $"这次称的重量（{unit}）—— 按实际重量算钱", "确定重量",
                $"{p.DisplayName}　{p.PriceSale:0.00} 元/{unit}",
                quick: new[] { 0.5m, 1m, 1.5m, 2m, 3m });
            if (dlg.ShowDialog() != true || dlg.Value <= 0m)
            {
                SetStatus($"已取消录入（{p.DisplayName}）", true);
                FocusMain();
                return;
            }
            var kg = Math.Round(dlg.Value, 3);
            if (!AddToCart(p, qty: kg)) return;
            SetStatus($"{p.DisplayName}　按 {Num.Fmt(kg)} {unit} 入单（合计 {_cart.Total:0.00} 元）", true);
            return;
        }

        if (p.PriceMode == "piece")
        {
            var dlg = QtyEntryDlg("输入件数",
                "这次几件（计件商品按件数算钱）", "确定件数",
                $"{p.DisplayName}　{p.PriceSale:0.00} 元/{unit}");
            if (dlg.ShowDialog() != true || dlg.Value <= 0m)
            {
                SetStatus($"已取消录入（{p.DisplayName}）", true);
                FocusMain();
                return;
            }
            var n = Math.Round(dlg.Value, 3);
            if (!AddToCart(p, qty: n)) return;
            SetStatus($"{p.DisplayName}　按 {Num.Fmt(n)} {unit} 入单（合计 {_cart.Total:0.00} 元）", true);
            return;
        }

        AddToCart(p);
    }

    /// <summary>点过的商品块闪一下底色（150ms）再还原 —— 触摸屏/收银机点完没反馈很容易重复点。</summary>
    private void FlashProductButton(Button b)
    {
        try
        {
            // 闪什么颜色也走主题（白色主题用亮蓝、暗色主题用同一把），不再写死。
            var flash = TryFindResource("PayCellOn") as Brush
                        ?? new SolidColorBrush(Color.FromRgb(0x3A, 0x51, 0x78));
            b.Background = flash;
            var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(150) };
            t.Tick += (s, e) =>
            {
                t.Stop();
                // ⚠️ 不能 b.Background = old —— 那会把 GoodsKey 里那条 DynamicResource
                //    换成当前主题的固定刷子，这个块以后换肤就不跟着变了。
                //    ClearValue 把本地值清掉，样式里的 DynamicResource 自然重新生效。
                b.ClearValue(Control.BackgroundProperty);
            };
            t.Start();
        }
        catch { /* 闪一下失败不影响录入 */ }
    }

    private void ReloadGoodsBtn_Click(object sender, RoutedEventArgs e)
    {
        LoadProductsFromDb();
        SetStatus($"已重新读取本机商品档案（{_products.Count} 个商品）", true);
        FocusMain();
    }

    // ---------------- 录商品：扫码 / 点选 ----------------

    /// <summary>
    /// 按扫到的码录商品。
    /// 命中 1 个直接录；命中多个（**国际条码重复**）弹选择框；0 个给出明确原因。
    /// </summary>
    private void AddProductByCode(string code)
    {
        if (BlockedBySplit()) return;

        var hits = ProductLookup.Match(code, _products);

        if (hits.Count == 0)
        {
            var key = ProductLookup.Normalize(code);

            // ★ 先查禁售名单：这货后台标了「淘汰」或「停用」，不能卖。
            //   这时说"档案里没有这个码"是误导 —— 收银员会以为建档漏了跑去后台补档。
            //   得告诉他真相：货在，只是不让卖了，请下架。
            var bad = FindBlocked(code);
            if (bad != null)
            {
                var why = bad.Life == "retire" ? "已淘汰" : "已停用";
                SetStatus($"「{bad.Name}」{why}，禁止销售 —— 请从货架下架（条码 {key}）", false);
                Voice.Deny();   // v110：扫到禁售商品 → 提示音（内部吞异常）
                LogStore.Write(LogAct.GoodsBlocked,
                    $"扫到禁售商品 {bad.Name}（{why}）　条码 {key}　已拦下，未录入本单",
                    sku: bad.Sku, barcode: key, goodsName: bad.Name, ticketNo: _ticketNo);
                FocusMain();
                return;
            }

            // ★ v100 扫码建档（需求方需求）：开关打开时，问一句要不要当场给这件货建档。
            //   开关默认关着 —— 收银员扫错码（扫到别家的码、扫串行）时不该被建档窗拦住，
            //   那会把"扫不出来"这件小事变成一次弹窗打扰。
            if (_ui.ScanCreateEnabled)
            {
                var go = ConfirmDialog.Ask(this,
                    CreateAskTitle,
                    CreateAskBody(key),
                    yesText: CreateAskYes,
                    noText: CreateAskNo,
                    hint: CreateAskHint);

                if (go)
                {
                    CreateProductFlow(key);
                    return;
                }
                SetStatus($"已取消建档（条码 {key}）", true);
                FocusMain();
                return;
            }

            LogStore.Write(LogAct.GoodsMiss,
                $"扫到本机没有档案的条码 {key}　未录入本单", barcode: key, ticketNo: _ticketNo);

            SetStatus(_products.Count == 0
                ? $"没有查到「{key}」——本机还没有商品档案，请先点顶部「同步商品」"
                : $"商品档案里没有这个码：{key}（本机 {_products.Count} 个商品；可到后台「线下商品」补档，"
                  + "或在「设置 → 收银习惯」里打开「扫码建档」当场建档）", false);
            Voice.Deny();   // v110：扫不到/不存在 → 提示音（内部吞异常）
            FocusMain();
            return;
        }

        if (hits.Count == 1)
        {
            // 电子秤店内码（13 位重量码/金额码、18 位金额+重量）：把秤上量的数带进本单，
            // 不用收银员再手动敲一次重量。不是秤码时 qty 保持 1。
            var addQty = 1m;
            if (ScaleBarcode.TryParse(code, out _, out var scaleQty, out var scaleAmount))
            {
                if (scaleQty > 0m)
                {
                    addQty = scaleQty;
                    var usedRule = code.Length >= 17 ? ScaleBarcode.Rule18 : ScaleBarcode.Rule;
                    LogStore.Write(LogAct.GoodsAdd,
                        $"电子秤条码 {code} → {hits[0].Name}　秤上重量 {addQty:0.###}（规则 {usedRule}）",
                        sku: hits[0].Sku, barcode: hits[0].Barcode, goodsName: hits[0].Name,
                        ticketNo: _ticketNo);
                }
                else if (scaleAmount > 0m && hits[0].PriceSale > 0m)
                {
                    // 金额码：秤上打的是这一份的价钱，换算成重量入单
                    addQty = Math.Round(scaleAmount / hits[0].PriceSale, 3);
                    if (addQty <= 0m) addQty = 1m;
                }
            }
            // v1.3.1 称重模式：秤一直在读，直接用「眼下稳住的这一份」，不开关串口、不卡收银员
            if (addQty == 1m && _scaleMode
                && (hits[0].IsBulk || hits[0].PriceMode == "weight")
                && ScalePoller.Last is { Ok: true } live && live.Kg > 0m)
            {
                addQty = Math.Round(live.Kg, 3);
                LogStore.Write(LogAct.GoodsAdd,
                    $"称重模式读数 {live.Kg:0.###} kg → {hits[0].Name}"
                    + (live.Stable ? "" : "（读数在晃，已按当下值入单）"),
                    sku: hits[0].Sku, barcode: hits[0].Barcode, goodsName: hits[0].Name,
                    ticketNo: _ticketNo);
            }
            // v1.2.9 硬件外设：称重模式没开、但设置里开了「电子秤取重」
            //   → 现读一次秤（读不到就按 1 件进，让他手改）
            else if (addQty == 1m && HardwareConfig.Current.ScaleEnabled
                && (hits[0].IsBulk || hits[0].PriceMode == "weight"))
            {
                try
                {
                    var rd = ScaleReader.ReadOnce(1500);
                    if (rd.Ok && rd.Kg > 0m)
                    {
                        addQty = Math.Round(rd.Kg, 3);
                        LogStore.Write(LogAct.GoodsAdd,
                            $"电子秤取重 {HardwareConfig.Current.ScaleAddressText} → {hits[0].Name}　{addQty:0.###} kg"
                            + (rd.Stable ? "" : "（读数在晃，已按当下值入单）"),
                            sku: hits[0].Sku, barcode: hits[0].Barcode, goodsName: hits[0].Name,
                            ticketNo: _ticketNo);
                    }
                    else
                    {
                        SetStatus($"秤上没读到重量（{rd.Error}），先按 1 件进，可改数量", false);
                    }
                }
                catch (Exception ex)
                {
                    SetStatus("读秤失败：" + ex.Message + "，先按 1 件进", false);
                }
            }

            AddToCart(hits[0], qty: addQty);
            return;
        }

        // 条码重复：让收银员自己挑（上下键 / 触摸点击）
        var dlg = new ProductPickDialog(code, hits) { Owner = this };
        if (dlg.ShowDialog() == true && dlg.Picked != null) AddToCart(dlg.Picked);
        else SetStatus($"已取消录入（{code}）", true);
        FocusMain();
    }

    /// <summary>
    /// 扫码建档（v100 需求方需求）：弹出录入窗 → 校验 → 写本机档案 → 排后台补传 → 直接录进本单。
    ///
    /// 顺序上有讲究：
    ///   ① **先写本机**再谈上传 —— 收银台是离线优先的，断网时也必须能建档卖货；
    ///   ② 录进本单排在建档之后 —— 顾客就站在柜台前，建完档还要再扫一次是折腾人；
    ///   ③ 上传走后台线程，**不挡界面** —— 建完档立刻能接着收下一件，传后台是它自己的事。
    /// </summary>
    private void CreateProductFlow(string code)
    {
        Product? created;
        var fromLib = false;
        // 快速建档独立权限（pos:goods:create）：建档会写商品库、影响后续所有门店的售价与库存口径。
        if (!RequirePerm($"收银台快速建档（条码 {code}）", p => p.GoodsCreate))
        {
            SetStatus($"没有「快速建档」权限，条码 {code} 未建档", false);
            FocusMain();
            return;
        }
        try
        {
            var dlg = new ProductCreateDialog(code, ProductCats.Load(), AppDb.AllProductSkus())
            {
                Owner = this,
            };
            if (dlg.ShowDialog() != true || dlg.Created == null)
            {
                SetStatus($"已取消建档（条码 {code}）", true);
                FocusMain();
                return;
            }
            created = dlg.Created;
            fromLib = dlg.NameFromLibrary;
        }
        catch (Exception ex)
        {
            // 建档窗自己出问题不能把收银台带走 —— 提示一句，让人知道还能用手动金额收款
            SetStatus("建档窗口没能打开：" + ex.Message + "（这一步不影响收款，可以先用「手动金额」收）", false);
            FocusMain();
            return;
        }

        // 落地 + 排上传 + 留痕 + 刷界面 + 后台推一次（与工作台「商品建档」共用同一段，
        // 见 SaveCreatedProduct 的注释：两个入口各写一遍正是 2026-10-14 那次分叉的根因）
        SaveCreatedProduct(created, fromLib, addToCart: true, how: "扫码建档");
    }

    /// <summary>
    /// 建档之后的公共收尾：**本机先落地 → 排后台补传 → 收银日志 → 刷界面 → 后台线程推一次**。
    /// 扫码建档（<see cref="CreateProductFlow"/>）与工作台「商品建档」（<see cref="CreateGoodsBtn_Click"/>）共用。
    ///
    /// ★ 2026-10-14 修：工作台那个入口以前**整段都缺** —— 只弹窗、只刷界面、只提示"已写进本机档案"，
    ///   既没 UpsertProduct 也没 Queue。从工作台建的档一关程序就没了（本机档案里其实没有），
    ///   后台更是永远收不到；而屏幕上的提示还写着"已写进本机档案"，收银员无从察觉。
    ///   两个入口各抄一份是这次分叉的根因，所以合并成这一个方法，别再复制。
    /// </summary>
    /// <param name="addToCart">建完档是否直接录进本单（扫码建档=true；工作台里没有"本单"语义=false）。</param>
    /// <param name="how">日志里的建档方式（"扫码建档" / "商品建档"），只影响留痕文字。</param>
    private bool SaveCreatedProduct(Product created, bool fromLib, bool addToCart, string how)
    {
        // ① 本机先落地（离线优先：断网时也必须能建档卖货）
        if (!AppDb.UpsertProduct(created))
        {
            SetStatus("建档没能写进本机档案，请再试一次；如果一直这样，请把日志发给技术。", false);
            FocusMain();
            return false;
        }

        // ② 排一条上传（联网后自动推给后台；后台按条码幂等，不会因为重传建出两件）
        ProductUploader.Queue(created);

        // ③ 收银日志：建档是"凭空多出一件货"，最值得留痕的一类动作
        var costText = created.PriceCost > 0m
            ? "　进货价 " + created.PriceCost.ToString("0.00")
            : "　进货价（未填）";
        LogStore.Write(LogAct.GoodsCreate,
            $"{how} {created.Name}　条码 {created.Barcode}　类别 {created.CatName}"
            + $"　零售价 {created.PriceSale:0.00}" + costText
            + $"　单位 {created.Unit}　自编码 {created.Sku}"
            + (fromLib ? "　（名称取自商品库）" : ""),
            sku: created.Sku, barcode: created.Barcode, goodsName: created.Name,
            priceAfter: created.PriceSale, ticketNo: _ticketNo);

        // ④ 界面：档案区刷新（左侧商品区立刻多出这件货）+ 视入口决定是否录进本单
        LoadProductsFromDb();
        if (addToCart) AddToCart(created);

        // ⑤ 后台线程推给后台，回来了再更新底部提示
        var pushed = created;
        SetStatus($"已建档 {pushed.Name}（自编码 {pushed.Sku}）￥{pushed.PriceSale:0.00}"
            + (addToCart ? "，已录入本单" : "") + "；正在同步到后台…", true);
        _ = Task.Run(() => ProductUploader.Flush()).ContinueWith(t =>
        {
            ProductPushResult r;
            try { r = t.Result; } catch { return; }
            Dispatcher.BeginInvoke(new Action(() => OnProductPushed(pushed, r, fromLib)));
        });
        return true;
    }

    /// <summary>建档上传后台回来后的收尾提示（在界面线程上跑）。</summary>
    private void OnProductPushed(Product p, ProductPushResult r, bool fromLib)
    {
        try
        {
            if (r.OkCount > 0)
            {
                var finalSku = r.Sku.Length > 0 ? r.Sku : p.Sku;
                var msg = $"建档成功并已同步到后台：{p.Name}（自编码 {finalSku}）";
                if (r.Dup) msg += "；后台已有同条码商品，没有重复建档";
                if (r.SkuChanged)
                {
                    msg += "；后台给的自编码是 " + r.Sku + "，本机已跟着改";
                    LoadProductsFromDb();   // 自编码变了，左侧商品区和查找都要用新的
                }
                if (fromLib) msg += "；名称取自商品库";
                SetStatus(msg, true);
            }
            else if (r.FailCount > 0)
            {
                SetStatus($"已建档 {p.Name} 并录入本单（暂存在本机）；还没传上后台，联网后会自动补传。", true);
            }
        }
        catch
        {
            // 只是提示语，出错不影响已经完成的建档
        }
        FocusMain();
    }

    /// <summary>
    /// 录一件商品进本单（扫码 / 点选 / 商品区点块 / 建档后回录，全都走这里）。
    ///
    /// ★ v1.0.53（需求方需求）：**档案零售价 = 0 的商品，先弹窗让收银员现场报价**。
    ///   适用于联营扣点、不定价代销那类「价格每次都不一样」的商品 —— 档案里刻意不填价，
    ///   收银台每次录进来问一次，按收银员报的价成交。
    ///   收银员点「取消」= 这件不卖，本单原样不动 —— **绝不塞一条 0 元的行**，
    ///   否则本单合计凭空少一块，小票上还会凭空多出一件像赠品的东西。
    /// </summary>
    /// <param name="p">商品（可以是按兑奖价 / 临时价造的副本）。</param>
    /// <param name="askPriceIfZero">
    /// 零售价为 0 时要不要弹窗问价。
    /// 传 false 的**只有兑奖入车**（<see cref="AddPrizeToCart"/>）—— 那里的 0 元是**规则算出来的**
    /// （买一赠一的赠品就是 0 元），不是「没定价」，弹个问价窗会莫名其妙。
    /// </param>
    /// <returns>
    /// 真的进车了才返回 true。未定价商品被收银员取消问价时返回 false ——
    /// 调用方拿这个来决定要不要再说一句"已录入"（不说就是：人家没录，不能报假账）。
    /// </returns>
    private bool AddToCart(Product p, bool askPriceIfZero = true, decimal qty = 1m)
    {
        /* v1.3.1 称重模式（需求方 2026-12-22）：
           秤和收银机是一体的、没有 AI 识别，所以流程是「货放秤上 → 收银员点商品」。
           点到的如果是称重/散装商品，数量**直接取秤上稳定后的重量**，不用扫码、不用敲数字。
           条码本身带重量的（称好的秤签）走 qty != 1 的分支，不会被这里覆盖。 */
        if (_scaleMode && qty == 1m && (p.IsBulk || p.PriceMode == "weight"))
        {
            var live = ScalePoller.Last;
            if (live is not { Ok: true } || live.Kg <= 0m)
            {
                SetStatus("秤上还没重量：先把货放上秤，稳住了再点商品", false);
                FocusMain();
                return false;
            }
            qty = Math.Round(live.Kg, 3);
        }

        decimal? asked = null;

        if (askPriceIfZero && p.PriceSale <= 0m)
        {
            // 截图/自检模式不弹窗（弹了会把自动流程卡死），直接按 0 元走完流程
            if (!UiSettings.ShotDefaults)
            {
                asked = AskUnitPrice(p);
                if (asked == null)
                {
                    SetStatus($"「{p.DisplayName}」档案里没定价，也没录售价 —— 这一件没进本单；要卖请再扫一次并录入售价。", false);
                    FocusMain();
                    return false;
                }

                // 造一份「按本次售价定价」的副本进车；★ 档案里的 0 元不动（它仍然是待定价商品）
                p = WithPrice(p, asked.Value);
            }
        }

        var before = _cart.LineCount;
        var totalBefore = _cart.Total;              // 记日志要"改前/改后"两头，先拓住
        var qtyBefore = _cart.Find(p.Sku)?.Qty ?? 0m;

        var line = _cart.AddOrMerge(p, qty);
        var newLine = _cart.LineCount > before;
        Voice.AddOk();   // v110：加购成功提示音（Voice 内部吞异常，绝不拖慢/打断录入）

        RefreshCart(_ui.SelectAfterAdd ? line.Id : 0);

        // v94 收银日志：每一件商品是怎么进来的（扫码 / 点选 / 查找窗）都留痕
        LogStore.Write(LogAct.GoodsAdd,
            $"录入 {line.Name}　单价 {line.PriceText}　数量 {Num.Fmt(line.Qty)}（本单合计 {_cart.Total:0.00}）",
            sku: line.Sku, barcode: line.Barcode, goodsName: line.Name,
            qtyBefore: qtyBefore, qtyAfter: line.Qty,
            priceBefore: line.OrigPrice, priceAfter: line.Price,
            totalBefore: totalBefore, totalAfter: _cart.Total,
            ticketNo: _ticketNo);

        // 未定价商品单独再留一条「本次售价」的痕：这类商品**没有档案价可以对**，
        // 事后复核时"当时卖的多少钱"就只在这条记录里（也是它跟「改价」区分开的依据）。
        if (asked.HasValue)
        {
            LogStore.Write(LogAct.GoodsPriceAsk,
                $"未定价商品现场报价：{line.Name}　本次售价 {asked.Value:0.00}（档案未定价）"
                + $"　数量 {Num.Fmt(line.Qty)}　本单合计 {_cart.Total:0.00}",
                sku: line.Sku, barcode: line.Barcode, goodsName: line.Name,
                qtyBefore: 0m, qtyAfter: line.Qty,
                priceBefore: 0m, priceAfter: asked.Value,
                totalBefore: totalBefore, totalAfter: _cart.Total,
                ticketNo: _ticketNo);
        }

        var msg = $"已录入 {line.Name}　单价 {line.PriceText}　数量 {Num.Fmt(line.Qty)}　本单合计 {_cart.Total:0.00} 元";
        if (asked.HasValue)
            msg += $"（未定价商品，按本次报价 {asked.Value:0.00} 成交）";
        if (newLine && _cart.Lines.Count(l => l.Sku == p.Sku) > 1)
            msg += $"（同款上面已有改价行，这一件按档案原价 {line.PriceText} 单独一行）";
        SetStatus(msg, true);
        FocusMain();
        return true;
    }

    /// <summary>
    /// 弹「输入售价」窗，拿收银员报的价。返回 <c>null</c> = 取消（这一件不卖）。
    /// 弹窗本身出异常也当成取消 —— 绝不能因为一个问价窗把一笔生意卡死。
    /// </summary>
    private decimal? AskUnitPrice(Product p)
    {
        try
        {
            var code = (p.Barcode ?? "").Trim();
            var sub = $"{p.DisplayName}　自编码 {p.Sku}" + (code.Length > 0 ? $"　条码 {code}" : "");
            var dlg = new NumInputDialog(NumInputKind.AskPrice, sub) { Owner = this };
            return dlg.ShowDialog() == true && dlg.Value > 0m ? dlg.Value : (decimal?) null;
        }
        catch (Exception ex)
        {
            FileLog.Device("未定价商品问价失败", ex.Message);
            SetStatus("问价窗口没能打开：" + ex.Message + "（这件没进本单，可先用「手动金额」收）", false);
            return null;
        }
    }

    /// <summary>
    /// 按本次售价造一份商品副本。★ 只改这份副本的 PriceSale，**不动物业档案价**。
    ///
    /// 为什么不取巧（先进车再 SetPrice）：那样这一行会被判成「改价」（Price ≠ OrigPrice），
    /// 可它明明是**按本次报价卖的**、不是私自让利 —— 标记错了，事后复核就会
    /// 把正常单子当可疑单子查。所以从源头就把「本次售价」当成它的档案价。
    ///
    /// ⚠️ ShortName 一定要带过去：进车显示名优先取它，漏了就会突然显示全名（v1.0.48 的规矩）。
    /// </summary>
    internal static Product WithPrice(Product src, decimal price) => new Product
    {
        Sku = src.Sku,
        Barcode = src.Barcode,
        Name = src.Name,
        ShortName = src.ShortName,
        PriceSale = price,
        PriceMember = src.PriceMember,
        PriceCost = src.PriceCost,
        CatId = src.CatId,
        CatName = src.CatName,
        Supplier = src.Supplier,
        Unit = src.Unit,
        Spec = src.Spec,
        Status = src.Status,
        Life = src.Life,
        IsPrize = src.IsPrize,
        PrizeRule = src.PrizeRule,
        PrizeParam = src.PrizeParam,
    };

    // ---------------- 本单清单：刷新与选择 ----------------

    private CartLine? SelectedLine => CartList.SelectedItem as CartLine;

    /// <summary>
    /// 重画本单列表。
    ///
    /// <paramref name="keepId"/>：重画后要选中的行号；
    ///   传 0  = 保持当前选中的那一行（默认，改价/打折/加商品都走这里）；
    ///   传 -1 = 不选中（比如刚把选中行删了）。
    ///
    /// ★ 为什么必须"保持选中"（v73 修，需求方反馈"打折后失去焦点、那个商品就不能操作了"）：
    ///   以前每次都把 ItemsSource 置空重填，选中必然被清掉 —— 打完折接着想改数量/删除，
    ///   界面就回"请先选一行"，收银员只能再点一次。现在选中行会跟着留下来。
    /// </summary>
    /* ================================================================
       v1.3.1 购物车「称重模式」
       ----------------------------------------------------------------
       开关在购物车标题右侧：开着 → 合计上方常驻一条秤读数，秤上放东西就跳数，
       称重商品扫码直接按这个数入单；关掉 → 这一条整个收起来，界面跟以前一模一样。
       状态存 hardware.json（ScaleModeOn），换台电脑 / 重开收银台还是上次的选择。
       ================================================================ */
    private bool _scaleMode;

    private void InitScaleMode()
    {
        _scaleMode = HardwareConfig.Current.ScaleModeOn;
        ApplyScaleMode();
    }

    private void ScaleModeBtn_Click(object sender, RoutedEventArgs e) => SetScaleMode(!_scaleMode, save: true);

    private void SetScaleMode(bool on, bool save)
    {
        _scaleMode = on;
        if (save)
        {
            try
            {
                var c = HardwareConfig.Current;
                c.ScaleModeOn = on;
                HardwareConfig.Save(c);
            }
            catch { }
        }
        ApplyScaleMode();
    }

    private void ApplyScaleMode()
    {
        ScaleBar.Visibility = _scaleMode ? Visibility.Visible : Visibility.Collapsed;

        if (_scaleMode)
        {
            ScaleModeBtn.Background = (Brush)FindResource("Gold");
            ScaleModeBtn.Foreground = (Brush)FindResource("TxtOnBrand");
            ScaleModeBtn.BorderBrush = (Brush)FindResource("Gold");

            ScaleWeightText.Text = "--.---";
            ScaleWeightText.Foreground = (Brush)FindResource("TxtOff");
            ScaleDot.Fill = (Brush)FindResource("Warn");
            ScaleStateText.Text = "秤在连…";
            ScaleCalcText.Text = "放货即读";

            // 截图摆拍不真连秤（本机没有秤，硬连只会一直报错）
            if (!App.IsShotMode)
            {
                if (!HardwareConfig.Current.ScaleEnabled)
                    SetStatus("称重模式已打开，但「设置 → 硬件外设」里还没启用电子秤", false);
                ScalePoller.Start();
            }
        }
        else
        {
            ScaleModeBtn.Background = Brushes.Transparent;
            ScaleModeBtn.Foreground = (Brush)FindResource("TxtDim");
            ScaleModeBtn.BorderBrush = (Brush)FindResource("LineC");
            ScalePoller.Stop();
            ScaleWeightText.Text = "--.---";
            ScaleWeightText.Foreground = (Brush)FindResource("TxtOff");
            ScaleDot.Fill = (Brush)FindResource("TxtOff");
            ScaleStateText.Text = "已关闭";
            ScaleCalcText.Text = "";
        }
    }

    /// <summary>秤读数回来（后台线程已切到 UI 线程）：刷新那条重量条。</summary>
    private void UpdateScaleStrip(ScaleReader.Reading r)
    {
        if (!_scaleMode) return;

        if (r.Ok && r.Kg >= 0m)
        {
            ScaleWeightText.Text = r.Kg.ToString("0.000");
            ScaleWeightText.Foreground = (Brush)FindResource(r.Stable ? "Success" : "Gold");
            ScaleDot.Fill = (Brush)FindResource(r.Stable ? "Success" : "Warn");
            ScaleStateText.Text = r.Stable ? "稳定" : "晃动中";

            // 选中的是称重行 → 顺手把「这份多少钱」算给他看（收银员不用心算）
            var line = SelectedLine;
            if (line != null && line.Price > 0m)
                ScaleCalcText.Text = $"× ¥{line.Price:0.00}/kg ＝ ¥{Math.Round(line.Price * r.Kg, 2, MidpointRounding.AwayFromZero):0.00}";
            else
                ScaleCalcText.Text = "放货即读";
        }
        else
        {
            ScaleWeightText.Text = "--.---";
            ScaleWeightText.Foreground = (Brush)FindResource("TxtOff");
            ScaleDot.Fill = (Brush)FindResource("Danger");
            ScaleStateText.Text = ScalePoller.Running ? "没读到秤" : "秤没连上";
            ScaleCalcText.Text = string.IsNullOrWhiteSpace(r.Error) ? "放货即读" : r.Error;
        }
    }

    private void ScaleTare_Click(object sender, RoutedEventArgs e)
    {
        if (!_scaleMode) return;
        var ok = ScalePoller.Send("T");
        SetStatus(ok ? "已给秤发「去皮」（空筐放上去再按一下）" : "秤没连上，去皮没发出去", ok);
        FocusMain();
    }

    private void ScaleZero_Click(object sender, RoutedEventArgs e)
    {
        if (!_scaleMode) return;
        var ok = ScalePoller.Send("Z");
        SetStatus(ok ? "已给秤发「置零」" : "秤没连上，置零没发出去", ok);
        FocusMain();
    }

    /// <summary>截图摆拍：打开称重模式并显示一个假读数（不连真秤）。</summary>
    internal void ShotScaleMode(decimal kg)
    {
        SetScaleMode(true, save: false);
        UpdateScaleStrip(new ScaleReader.Reading { Ok = true, Kg = kg, Stable = true });
    }

    /// <summary>截图摆拍：关掉称重模式（界面回到原来的样子，不落盘）。</summary>
    internal void ShotScaleOff() => SetScaleMode(false, save: false);

    /// <summary>截图摆拍收尾：清掉摆拍那件菜，主界面回到空车。</summary>
    internal void ShotScaleUndoDemo()
    {
        _cart.Clear();
        RefreshCart();
        UpdateLayout();
    }
    /// <summary>截图摆拍：一车只放一件称重商品（0.536kg 小油菜），配称重条一起看换算。</summary>
    internal void ShotScaleDemo()
    {
        _cart.Clear();
        var p = new Product
        {
            Sku = "01712", Barcode = "01712", Name = "有机小油菜 散装", ShortName = "小油菜",
            Spec = "散装", Unit = "kg", PriceSale = 24.90m, CatName = "蔬菜",
            PriceMode = "weight", IsBulk = true,
        };
        var line = _cart.AddOrMerge(p, 0.536m);
        RefreshCart(line.Id);
        UpdateLayout();
    }

    /// <summary>
    /// 截图摆拍 v1.3.1：走一遍一体机的真实动作 ——「货放秤上（0.536kg）→ 收银员点生鲜商品」，
    /// 数量自动取秤重入车；再顺手演一下「想手改重量会被拦」，状态栏留那句拦下来的话。
    /// </summary>
    internal void ShotScalePickDemo()
    {
        _cart.Clear();
        SetScaleMode(true, save: false);
        ScalePoller.Inject(new ScaleReader.Reading { Ok = true, Kg = 0.536m, Stable = true, Raw = "ST,GS,+  0.536kg" });
        UpdateScaleStrip(ScalePoller.Last);

        var p = new Product
        {
            Sku = "01712", Barcode = "01712", Name = "有机小油菜 散装", ShortName = "小油菜",
            Spec = "散装", Unit = "kg", PriceSale = 24.90m, CatName = "蔬菜",
            PriceMode = "weight", IsBulk = true,
        };
        AddToCart(p);                       // 就是「点一下商品卡片」走的那条路，没扫码、没敲数字

        var l = _cart.Lines.FirstOrDefault();
        if (l != null)
        {
            RefreshCart(l.Id);
            BlockedByScaleWeight(l);        // 演示：这行数量是秤给的，收银员改不了
        }
        UpdateLayout();
    }

    /// <summary>截图摆拍 v1.3.2：称重模式关着时点称重商品 → 弹出「输入重量」。</summary>
    internal NumInputDialog ShotPickWeighDialog()
    {
        SetScaleMode(false, save: false);
        _cart.Clear();
        RefreshCart();
        var dlg = QtyEntryDlg("输入重量", "这次称的重量（kg）—— 按实际重量算钱", "确定重量",
            "有机小油菜 散装　24.90 元/kg", quick: new[] { 0.5m, 1m, 1.5m, 2m, 3m });
        dlg.Show();
        dlg.UpdateLayout();
        return dlg;
    }

    /// <summary>截图摆拍 v1.3.2：点计件商品 → 弹出「输入件数」。</summary>
    internal NumInputDialog ShotPickPieceDialog()
    {
        var dlg = QtyEntryDlg("输入件数", "这次几件（计件商品按件数算钱）", "确定件数",
            "散养土鸡蛋 30 枚装　19.90 元/盒");
        dlg.Show();
        dlg.UpdateLayout();
        return dlg;
    }

    private void RefreshCart(int keepId = 0)
    {
        /* ★ v1.0.67：每次清点都重算一遍促销。
           RefreshCart 是本单唯一的刷新出口（加/删/改数量/改价/取单/清空都过它），
           挂在这里就绝不会漏 —— 收银员看到的合计，永远已经含了后台促销。
           v3：促销改走 ERP 服务端权威试算（PromoEngine.ApplyErp）—— 先用上次快照同步落账，
           若购物车指纹变了再后台异步试算、算完回贴本方法（不阻塞收银）。 */
        var promo = PromoEngine.ApplyErp(_cart, _currentMember?.ErpId ?? 0,
            onRecalc: () => Dispatcher.BeginInvoke(new Action(() => RefreshCart())));

        // v1.0.98：券也可能因为本次清点「装不下了」（删商品导致应收变小）—— 在这里退掉，
        //   否则 DueAmount 被钳成 0，这单永远收不了款（主界面没有退券按钮）。
        TrimCouponsToDue();

        var keep = keepId != 0 ? keepId : (SelectedLine?.Id ?? 0);

        // v1.8.0：先按当前顺序重排行号，再重设 ItemsSource —— 删掉中间一行后，
        //   序号列要显示 1 2 3…（不是 1 2 4），否则收银员会以为少了一行货。
        _cart.Renumber();

        CartList.ItemsSource = null;
        CartList.ItemsSource = _cart.Lines.ToList();
        SelectLineById(keep);

        TotalText.Text = _cart.Total.ToString("0.00");
        SettleAmountText.Text = TotalText.Text;          // v1.0.77 结算大钮上的金额跟应收同步
        CartSubText.Text = $"共 {Num.Fmt(_cart.TotalQty)} 件 · {_cart.LineCount} 种";

        // v1.0.77 对标竞品分项合计：商品总额 / 促销优惠 / 手工优惠 / 应收，四项必须能对上账：
        //   商品总额(未打折原价) − 促销(后台活动行级+整单) − 手工(行折扣+整单折扣) = 应收。
        //   Subtotal = Σ Price×Qty×行折/100 − 行促销；Total = Subtotal×整单折/100 − 整单促销。
        decimal gross = 0m, lineManual = 0m;
        foreach (var l in _cart.Lines)
        {
            // 赠品行（促销 / 手工）不计入"商品总额 / 手工优惠"分项；兑奖行照常计入 ——
            //   它是按规则价**真实收钱**的一件货（+1 元换购就收 1 元），不参加是账上少一块。
            if (l.IsGiftRow) continue;
            gross += l.Price * l.Qty;
            lineManual += l.Price * l.Qty * (1m - l.LineDiscountPercent / 100m);
        }
        var orderManual = _cart.Subtotal * (1m - _cart.DiscountPercent / 100m);
        var manualAll = decimal.Round(lineManual + orderManual, 2, MidpointRounding.AwayFromZero);

        SumGoodsText.Text = gross.ToString("0.00");
        SumPromoText.Text = promo.Saved > 0m ? "− " + promo.Saved.ToString("0.00") : "";
        SumPromoRow.Visibility = promo.Saved > 0m ? Visibility.Visible : Visibility.Collapsed;
        SumManualText.Text = manualAll > 0m ? "− " + manualAll.ToString("0.00") : "";
        SumManualRow.Visibility = manualAll > 0.005m ? Visibility.Visible : Visibility.Collapsed;

        DiscountText.Text = _cart.HasDiscount
            ? $"整单 {_cart.DiscountText}（小计 {_cart.Subtotal:0.00}）"
            : "";

        // 促销：金额看上面分项行，这行只留活动说明；赠品/赠券这类只提醒、不动金额
        // ⚠️ 金额口径必须用 promo.Saved（行级 + 整单都算）—— 用 _cart.PromoCut 只会显示整单那一部分，
        //    图上就会出现"省了 3 块但合计少了 4 块 5"，收银员对不上账。
        PromoText.Text = promo.Saved > 0m ? _cart.PromoNote : "";
        PromoAlertText.Text = promo.Alerts.Count > 0
            ? "★ " + string.Join("　★ ", promo.Alerts)
            : "";

        UpdateSelHint();

        // 商品一进车 = 开始录下一单 → 「上一单」提示卡让位（见 UpdateLastOrderPanel）
        UpdateLastOrderPanel();

        // v1.0.71：多购物车切换条上「本单」标签的金额实时跟着走（结构没变只刷这一格，不重建）
        UpdateCurrentCartTabLabel();

        // v1.2.9 硬件外设：串口客显跟着合计走（没启用时 CustomerDisplay 内部直接返回，零开销）
        CustomerDisplay.Show("合计 " + TotalText.Text + " 元",
            _cart.LineCount > 0 ? $"共 {Num.Fmt(_cart.TotalQty)} 件 · {_cart.LineCount} 种" : "欢迎光临");
    }

    /// <summary>
    /// 本单最后一行的行号；空单返回 -1（RefreshCart 的约定：-1 = 不选中）。
    ///
    /// v106：取单回来默认选中它 —— 于是「删除 / 改价 / 改数量 / 打折」这些
    /// 靠 <see cref="SelectedLine"/> 定位的动作，取完单直接按就已经作用在最后一件上了。
    ///
    /// 抽成静态是为了让截图自检能拿一个**临时购物车**把这件事跑一遍
    /// （见 <see cref="ShotSelfCheck"/>），不必碰收银员手上那单。
    /// </summary>
    internal static int LastLineIdOf(Cart cart)
    {
        // 从末尾往前找第一行**非赠品** —— 赠品行不可操作，选中它没意义
        for (var i = cart.Lines.Count - 1; i >= 0; i--)
        {
            if (!cart.Lines[i].IsGift) return cart.Lines[i].Id;
        }
        return -1;
    }

    private int LastLineId() => LastLineIdOf(_cart);

    /// <summary>
    /// 按行号选中（找不到 / 传 0 或负数就不选）。
    ///
    /// ⚠️ v1.0.106 起**赠品行也要能选中**：以前一律拒选（"它不可操作"），
    ///   可赠品现在是可操作的 —— 选中它点「赠」就是"取消赠送"，拒选等于没有取消的入口。
    /// </summary>
    private void SelectLineById(int id)
    {
        var line = id > 0 ? _cart.FindById(id) : null;
        var i = _cart.IndexOf(line);
        CartList.SelectedIndex = i >= 0 && i < CartList.Items.Count ? i : -1;
        if (CartList.SelectedItem != null) CartList.ScrollIntoView(CartList.SelectedItem);
    }

    private void MoveSelection(int delta)
    {
        var n = CartList.Items.Count;
        if (n == 0) return;

        var i = CartList.SelectedIndex < 0 ? (delta > 0 ? -1 : 0) : CartList.SelectedIndex;
        i = Math.Max(0, Math.Min(n - 1, i + delta));
        CartList.SelectedIndex = i;
        if (CartList.SelectedItem != null) CartList.ScrollIntoView(CartList.SelectedItem);
    }

    private void CartList_SelectionChanged(object sender, SelectionChangedEventArgs e) => UpdateSelHint();

    private void UpdateSelHint()
    {
        var l = SelectedLine;

        // v77：中间栏收窄成一条窄条，放不下原来那句长提示。
        // 平时只显示一个小圆点（● 有选中 / ○ 没选中），鼠标悬停看全文 —— 不占地方但不丢信息。
        // v1.0.77 对标竞品：中间栏步进器中间实时显示选中行数量（没选中显示 —）。
        // 颜色走主题（Brand 跟随主题色浸染，v1.0.76 起），不再写死橙色。
        SelHint.Text = l == null ? "—" : Num.Fmt(l.Qty);
        SelHint.SetResourceReference(TextBlock.ForegroundProperty, l == null ? "TxtOff" : "Brand");
        SelHint.ToolTip = l == null
            ? "未选中商品行\n（在左侧本单里点一行，或用 ↑ ↓ 键选择；选中的行会高亮）"
            : $"{l.Name}\n单价 {l.PriceText}　数量 {l.QtyText}\n金额 {l.AmountText}"
              + (l.PriceChanged ? $"\n（档案价 {l.OrigPrice:0.00}，已改价；再扫同款按原价另起一行）" : "");
        SelHint.Visibility = Visibility.Visible;

        RefreshMoreMenu();   // 「更多」面板里"需选中商品"那组要跟着灰/亮
    }

    // ---------------- 中间：本单操作 ----------------

    /// <summary>
    /// 拆分收款进行中禁止改动商品行。
    ///
    /// 为什么必须拦：拆分收款时"应收"是按原合计冻结的，钱已经按那个数收了一部分。
    /// 这时再删行/改价/加商品，合计就变了，而「剩余待收」还按老数走 —— 账直接对不上。
    /// 正确做法是先把这一单收满（或「结束本单」再开新单）。
    /// </summary>
    private bool BlockedBySplit()
    {
        if (!_bill.Active) return false;
        SetStatus($"本单拆分收款中（已收 {_bill.Paid:0.00}，还差 {_bill.Remaining:0.00}）：先收满剩余，或点「结束本单」后再改商品", false);
        FocusMain();
        return true;
    }

    /// <summary>
    /// 促销自动赠送的那一行不能改价 / 改数量 / 删除 / 打折 ——
    /// 拦住了返回 true（并给一句人话）。要取消赠送，**选中这一行点「赠」**即可
    /// （v1.0.106：赠品由促销整体重建，单独删掉会自己回来，必须走取消登记）。
    /// </summary>
    /// <summary>
    /// v1.3.1：称重模式下，称重商品的数量 = 秤上量的那份，**不允许人工改**。
    /// 要改只能重新放货、重新点商品（这样账上才和秤上一致，事后查不出「手感重量」）。
    /// </summary>
    private bool BlockedByScaleWeight(CartLine? l)
    {
        if (!_scaleMode || l == null || !LineIsWeigh(l)) return false;
        SetStatus($"「{l.Name}」是称重商品，数量由电子秤决定，不能手改 —— 要变就重新放货再点一次", false);
        FocusMain();
        return true;
    }

    /// <summary>这一行是不是称重商品（取单回来也可认：CartLine.IsWeigh 或按档案再查一次）。</summary>
    private bool LineIsWeigh(CartLine? l)
    {
        if (l == null) return false;
        if (l.IsWeigh) return true;
        var p = _products.FirstOrDefault(x => x.Sku == l.Sku);
        return p != null && (p.IsBulk || p.PriceMode == "weight");
    }

    private bool BlockedByGift(CartLine? l)
    {
        if (l == null || !l.IsGift) return false;
        SetStatus($"「{l.Name}」是促销赠品（0 元），不能改价 / 改数量 / 删除；不要这件赠品请点「赠」取消", false);
        FocusMain();
        return true;
    }

    private void DeleteSelectedLine()
    {
        if (BlockedBySplit()) return;

        var l = SelectedLine;
        if (l == null) { SetStatus("请先在左侧本单列表里点一行（或用 ↑ ↓ 选），再删", false); FocusMain(); return; }
        if (BlockedByGift(l)) return;

        var totalBefore = _cart.Total;
        var idxBefore = _cart.IndexOf(l);          // 删之前先记下它的位置
        _cart.RemoveLine(l);

        // 删完把焦点落到**上一行**（需求方 2026-09-23 要求）：
        //   删的是第 n 行 → 落回第 n-1 行；删的是第一行 → 落到新的第一行（原第二行）。
        //   这样连按 Delete（或连点删除按钮）能一路把本单删空，不用每删一次重新点一行。
        //   删空 → -1（不选中，与 RefreshCart 约定一致）。
        var keepId = _cart.LineCount == 0 ? -1 : (_cart.At(Math.Max(0, idxBefore - 1))?.Id ?? -1);
        RefreshCart(keepId);

        // v94 收银日志：删掉的是哪一件、值多少钱（删行是最常见的"顺手抹一件"手法）
        LogStore.Write(LogAct.LineRemove,
            $"删除商品行：{l.Name}　单价 {l.PriceText} × {l.QtyText} = {l.AmountText} 元"
            + (l.PriceChanged ? $"（档案价 {l.OrigPrice:0.00}，本行改过价）" : "")
            + $"，本单合计 {totalBefore:0.00} → {_cart.Total:0.00}",
            sku: l.Sku, barcode: l.Barcode, goodsName: l.Name,
            qtyBefore: l.Qty, qtyAfter: 0m,
            priceBefore: l.OrigPrice, priceAfter: l.Price,
            totalBefore: totalBefore, totalAfter: _cart.Total,
            diff: l.Amount, ticketNo: _ticketNo,
            extra: LogStore.CartJson(_cart, "删除一行后的本单"));

        SetStatus($"已删除 {l.Name}（本单合计 {_cart.Total:0.00} 元）", true);
        FocusMain();
    }

    private void BtnDelete_Click(object sender, RoutedEventArgs e) => DeleteSelectedLine();

    /// <summary>数量增减（±1）。数量归零即删除该行 —— 与「改数量」填 0 的行为一致。</summary>
    private void NudgeQty(decimal delta)
    {
        if (BlockedBySplit()) return;
        if (!RequirePerm("修改数量", p => p.QtyChange)) return;

        var l = SelectedLine;
        if (l == null) { SetStatus("请先在左侧本单列表里点一行，再用 + / − 改数量", false); FocusMain(); return; }
        if (BlockedByGift(l)) return;
        if (BlockedByScaleWeight(l)) return;

        var next = l.Qty + delta;
        var name = l.Name;
        var prev = l.Qty;
        var totalBefore = _cart.Total;
        _cart.SetQtyOf(l, next);
        RefreshCart(next <= 0m ? -1 : l.Id);

        LogStore.Write(LogAct.LineQty,
            $"{name} 数量 {Num.Fmt(prev)} → {Num.Fmt(next)}（{(delta > 0 ? "+" : "")}{Num.Fmt(delta)}）"
            + (next <= 0m ? "，数量归零行被移除" : "")
            + $"，本单合计 {totalBefore:0.00} → {_cart.Total:0.00}",
            sku: l.Sku, barcode: l.Barcode, goodsName: name,
            qtyBefore: prev, qtyAfter: next,
            priceBefore: l.OrigPrice, priceAfter: l.Price,
            totalBefore: totalBefore, totalAfter: _cart.Total,
            ticketNo: _ticketNo);
        SetStatus(next <= 0m
            ? $"数量归零，已删除 {name}"
            : $"{name} 数量 → {Num.Fmt(next)}　本单合计 {_cart.Total:0.00} 元", true);
        FocusMain();
    }

    private void BtnQty_Click(object sender, RoutedEventArgs e)
    {
        if (BlockedBySplit()) return;
        if (!RequirePerm("修改数量", p => p.QtyChange)) return;

        var l = SelectedLine;
        if (l == null) { SetStatus("请先在左侧本单列表里点一行，再改数量", false); FocusMain(); return; }
        if (BlockedByGift(l)) return;
        if (BlockedByScaleWeight(l)) return;

        var dlg = new NumInputDialog(NumInputKind.Qty, $"{l.Name}　当前数量 {l.QtyText}", l.Qty) { Owner = this };
        if (dlg.ShowDialog() != true) { FocusMain(); return; }

        var name = l.Name;
        _cart.SetQtyOf(l, dlg.Value);
        RefreshCart(dlg.Value <= 0m ? -1 : l.Id);
        SetStatus(dlg.Value <= 0m ? $"数量为 0，已删除 {name}" : $"{name} 数量改为 {Num.Fmt(dlg.Value)}，本单合计 {_cart.Total:0.00} 元", true);
        FocusMain();
    }

    private void BtnPrice_Click(object sender, RoutedEventArgs e)
    {
        if (BlockedBySplit()) return;
        if (!RequirePerm("改价", p => p.PriceChange)) return;

        var l = SelectedLine;
        if (l == null) { SetStatus("请先在左侧本单列表里点一行，再改价", false); FocusMain(); return; }
        if (BlockedByGift(l)) return;

        var sub = l.Sku == Cart.ManualSku
            ? "手动金额行"
            : $"档案价 {l.OrigPrice:0.00} 元" + (l.PriceChanged ? $"，当前已改为 {l.PriceText}" : "")
              + "（改价只对这一次有效，再扫同款按原价另起一行）";
        var dlg = new NumInputDialog(NumInputKind.Price, $"{l.Name}　{sub}", l.Price) { Owner = this };
        if (dlg.ShowDialog() != true) { FocusMain(); return; }

        var name = l.Name;
        var oldPrice = l.Price;
        var origPrice = l.OrigPrice;
        var qty = l.Qty;
        var totalBeforePrice = _cart.Total;

        // ★ 改价到 0 元 = 赠送（这个按钮的提示语本来就写着「填 0 表示赠品」）。
        //   必须同时打上 gift_kind=manual：0 元行若仍按 source=sale 上报，
        //   后端会把它当「没传价」回退成零售价 → 本单凭空多出应收 → 判「实收小于应收」整单拒收
        //   （2026-10-14 那批线下送出去的单就是这么卡在队列里的）。
        var becomesGift = dlg.Value <= 0m && l.Sku != Cart.ManualSku;
        if (becomesGift && Session.Perms.Gift == false)
        {
            SetStatus("改价到 0 元等于赠送，你没有赠送权限；请联系管理员开通 pos/gift", false);
            FocusMain();
            return;
        }
        if (becomesGift)
        {
            // 已经是赠送行就别覆盖赠送前的价（那会把 5.00 记成 8.00，取消赠送时多收钱）
            if (!l.IsManualGift) l.PriceBeforeGift = oldPrice > 0m ? oldPrice : origPrice;
            l.GiftKind = "manual";
        }
        else if (l.IsManualGift)
        {
            l.GiftKind = null;          // 填了正数价 = 不再赠送，这一行重新按正常销售上报
            l.PriceBeforeGift = 0m;
        }

        // 2026-12-15：改价幅度红线（后台「角色权限 → 收银限制」下发）。
        // 超线不硬拒 —— 收银现场硬拒会让顾客干等，改为弹店长授权，授权通过照常改并落日志留痕。
        var lim = Session.Perms.Limits;
        var priceOverLimit = !becomesGift && lim.PriceChangeExceeded(origPrice, dlg.Value);
        if (priceOverLimit)
        {
            var pct = origPrice > 0m ? Math.Abs(origPrice - dlg.Value) / origPrice * 100m : 0m;
            if (!AuthDialog.Request(this,
                    $"改价超限：{name}　档案价 {origPrice:0.00} → {dlg.Value:0.00} 元（幅度 {pct:0.##}%，角色上限 {lim.MaxPriceChangeRate:0.##}%）",
                    p => p.PriceChange && p.Limits.MaxPriceChangeRate >= pct))
            {
                FocusMain();
                return;
            }
            LogStore.Write(LogAct.LinePrice,
                $"改价超限授权通过：{name}　{origPrice:0.00} → {dlg.Value:0.00} 元（幅度 {pct:0.##}%，角色上限 {lim.MaxPriceChangeRate:0.##}%）",
                sku: l.Sku, barcode: l.Barcode, goodsName: name,
                priceBefore: origPrice, priceAfter: dlg.Value,
                totalBefore: _cart.Total, totalAfter: _cart.Total, ticketNo: _ticketNo);
        }

        _cart.SetPriceOf(l, dlg.Value);
        RefreshCart(l.Id);

        // v94 收银日志：改价是防作弊第一重点 —— 原价、新价、影响金额都要落下来
        var newPrice = l.Price;
        var priceDiff = decimal.Round((oldPrice - newPrice) * qty, 2, MidpointRounding.AwayFromZero);
        LogStore.Write(LogAct.LinePrice,
            $"改价：{name}　单价 {oldPrice:0.00} → {newPrice:0.00}"
            + (newPrice >= origPrice ? "（恢复档案价）" : $"（档案价 {origPrice:0.00}）")
            + (becomesGift ? "（按 0 元赠送处理，上报 source=gift）" : "")
            + $"　数量 {Num.Fmt(qty)}　影响 {(priceDiff >= 0m ? "少收" : "多收")} {Math.Abs(priceDiff):0.00} 元"
            + $"　本单合计 {totalBeforePrice:0.00} → {_cart.Total:0.00}",
            sku: l.Sku, barcode: l.Barcode, goodsName: name,
            qtyBefore: qty, qtyAfter: qty,
            priceBefore: oldPrice, priceAfter: newPrice,
            totalBefore: totalBeforePrice, totalAfter: _cart.Total,
            diff: priceDiff, ticketNo: _ticketNo,
            extra: LogStore.CartJson(_cart, "改价后的本单"));

        SetStatus(becomesGift
            ? $"已将「{name}」按 0 元赠送（本单合计 {_cart.Total:0.00} 元）；再点「赠」即可取消赠送"
            : l.PriceChanged
              ? $"已改价：{name} → {dlg.Value:0.00} 元（只对这一件有效；本单合计 {_cart.Total:0.00} 元）"
              : $"已恢复档案原价：{name} → {dlg.Value:0.00} 元（本单合计 {_cart.Total:0.00} 元）", true);
        FocusMain();
    }

    /// <summary>
    /// 「赠 G」按钮 —— 一键开关（需求方 2026-10-14：赠送要能取消，自动赠送的也能取消，顾客可以不参加）。
    ///
    ///   ① 普通商品行   → 手工赠送（价格归零 + gift_kind=manual，上报 source=gift）
    ///   ② 手工赠送行   → **取消赠送**（把单价还原成赠送前的价）
    ///   ③ 促销赠品行   → **取消赠送**（顾客不参加这条活动送的东西）
    ///
    /// v1.0.102：需要 pos/gift 权限（与后台退货权限同一把钥匙）。
    /// </summary>
    private void BtnGift_Click(object sender, RoutedEventArgs e)
    {
        if (BlockedBySplit()) return;

        var l = SelectedLine;
        if (l == null) { SetStatus("请先在左侧本单里点选要赠送的那一行", false); FocusMain(); return; }
        if (Session.Perms.Gift == false) { SetStatus("你没有手工赠送权限", false); FocusMain(); return; }

        if (l.IsGift) { CancelAutoGift(l); return; }          // 促销自动赠送的行
        if (l.IsManualGift) { CancelManualGift(l); return; }  // 收银员手工赠送的行
        ApplyManualGift(l);                                   // 普通商品行
    }

    /// <summary>手工赠送：把选中商品的价格归零，并标记 gift_kind="manual"，让上报时 ERP 能区分是促销赠品还是手工赠送。</summary>
    private void ApplyManualGift(CartLine l)
    {
        // 手动金额行没有商品档案（ERP 要 sku_id），上报时会被跳过 —— 送了等于没送，先说清楚
        if (l.Sku == Cart.ManualSku)
        {
            SetStatus("「手动输入金额」那一行没有商品档案，不能赠送；请赠送具体商品", false);
            FocusMain();
            return;
        }

        var priceBefore = l.Price;
        var qty = l.Qty;
        var totalBefore = _cart.Total;

        // 记下赠送前的价（取消赠送要回到这个数，不是档案原价）+ 价格归零 + 标手工赠送
        l.PriceBeforeGift = priceBefore;
        _cart.SetPriceOf(l, 0m);
        l.GiftKind = "manual";

        RefreshCart(l.Id);

        var diff = priceBefore * qty;  // 少收金额
        LogStore.Write(LogAct.LineGift,
            $"手工赠送：{l.Name}　单价 {priceBefore:0.00} → 0.00　数量 {Num.Fmt(qty)}　本单少收 {diff:0.00} 元"
            + $"　本单合计 {totalBefore:0.00} → {_cart.Total:0.00}",
            sku: l.Sku, barcode: l.Barcode, goodsName: l.Name,
            priceBefore: priceBefore, priceAfter: 0m,
            totalBefore: totalBefore, totalAfter: _cart.Total,
            diff: diff, ticketNo: _ticketNo,
            extra: LogStore.CartJson(_cart, "手工赠送后的本单"));

        SetStatus($"已赠送「{l.Name}」(¥{priceBefore:F2})，本单合计 {_cart.Total:F2} 元；再点一次「赠」即可取消赠送", true);
        FocusMain();
    }

    /// <summary>
    /// 取消手工赠送：把单价还原成赠送前的价，并摘掉 gift_kind 标记（这一行重新按正常销售上报）。
    /// </summary>
    private void CancelManualGift(CartLine l)
    {
        var restore = l.PriceBeforeGift > 0m ? l.PriceBeforeGift : l.OrigPrice;
        var totalBefore = _cart.Total;

        l.GiftKind = null;
        l.PriceBeforeGift = 0m;
        _cart.SetPriceOf(l, restore);

        RefreshCart(l.Id);

        LogStore.Write(LogAct.LineGift,
            $"取消手工赠送：{l.Name}　单价 0.00 → {restore:0.00}　数量 {Num.Fmt(l.Qty)}"
            + $"　本单合计 {totalBefore:0.00} → {_cart.Total:0.00}",
            sku: l.Sku, barcode: l.Barcode, goodsName: l.Name,
            priceBefore: 0m, priceAfter: restore,
            totalBefore: totalBefore, totalAfter: _cart.Total,
            diff: -restore * l.Qty, ticketNo: _ticketNo,
            extra: LogStore.CartJson(_cart, "取消赠送后的本单"));

        SetStatus($"已取消赠送「{l.Name}」，恢复单价 ¥{restore:F2}，本单合计 {_cart.Total:F2} 元", true);
        FocusMain();
    }

    /// <summary>
    /// 取消**促销自动赠送**的那一件（顾客不参加这条活动送的东西）。
    ///
    /// ★ 光把这一行删掉是没用的：赠品行是 <see cref="PromoEngine.ApplyErp"/> 在每次刷新时
    ///   按促销结果**整体重建**的（先清后加），删了下一次 RefreshCart 它自己又回来了 ——
    ///   顾客说"不要赠品"、收银员点了取消、屏幕上一秒后赠品又冒出来。
    ///   所以必须先在购物车上登记「这件不要了」，重建时按它跳过。
    ///
    /// 赠品金额恒为 0，所以取消赠送**不改应收**，只是这件货不出库、不上报。
    /// 登记跟着本单走：清空本单 / 取单还原时一并清掉。
    /// </summary>
    private void CancelAutoGift(CartLine l)
    {
        var totalBefore = _cart.Total;

        _cart.OptOutGift(l.Sku, l.Name);
        _cart.RemoveLine(l);
        RefreshCart(-1);

        LogStore.Write(LogAct.LineGift,
            $"取消赠送（顾客不参加）：{l.Name}　原为促销自动赠送 × {Num.Fmt(l.Qty)}，已从本单移除"
            + $"（本条活动后续重算也不会再加回来）",
            sku: l.Sku, barcode: l.Barcode, goodsName: l.Name,
            qtyBefore: l.Qty, qtyAfter: 0m,
            totalBefore: totalBefore, totalAfter: _cart.Total,
            ticketNo: _ticketNo,
            extra: LogStore.CartJson(_cart, "取消促销赠送后的本单"));

        SetStatus($"已取消赠送「{l.Name}」（顾客不参加该活动）；赠品 0 元，应收不变 {_cart.Total:F2} 元", true);
        FocusMain();
    }

    private void BtnDiscount_Click(object sender, RoutedEventArgs e)
    {
        if (BlockedBySplit()) return;
        if (_cart.IsEmpty) { SetStatus("本单还没有商品，无法打折", false); FocusMain(); return; }
        if (!RequirePerm("整单折扣", p => p.DiscountOrder)) return;

        var now = _cart.HasDiscount ? $"当前 {_cart.DiscountText}" : "当前未打折";
        var dlg = new NumInputDialog(NumInputKind.Discount,
            $"本单小计 {_cart.Subtotal:0.00} 元，{now}", _cart.DiscountPercent) { Owner = this };
        if (dlg.ShowDialog() != true) { FocusMain(); return; }

        // 折扣下限红线：折扣率(=实付/原价×100)低于角色允许的最低折扣 → 店长授权
        if (DiscountOverLimit("整单折扣", dlg.Value)) { FocusMain(); return; }

        _cart.SetDiscountPercent(dlg.Value);
        RefreshCart();   // 保持选中：打完折接着改选中那一行的数量/价，不用重新点
        SetStatus(_cart.HasDiscount
            ? $"已整单打折 {_cart.DiscountText}：小计 {_cart.Subtotal:0.00} → 应收 {_cart.Total:0.00} 元"
            : "已取消折扣", true);
        FocusMain();
    }

    /// <summary>单品打折：只对左侧本单里【选中的那一行】打折，不影响其它行（也不影响整单折扣）。
    ///
    /// 与 BtnDiscount_Click（整单打折）是两套独立机制：整单折扣压在合计上、单品折扣压在这一行的金额上，
    /// 两者可叠加（比如生鲜整箱 8 折 + 整单再 95 折）。
    /// </summary>
    private void BtnLineDiscount_Click(object sender, RoutedEventArgs e)
    {
        if (BlockedBySplit()) return;
        var l = SelectedLine;
        if (l == null)
        {
            SetStatus("请先在左侧本单里点选要打折的那一行", false);
            FocusMain();
            return;
        }
        if (BlockedByGift(l)) return;
        if (l.IsManualGift) { SetStatus($"「{l.Name}」是赠送行（0 元），不需要再打折", false); FocusMain(); return; }
        if (!RequirePerm("单品折扣", p => p.DiscountItem)) return;

        var now = l.HasLineDiscount ? $"当前 {l.LineDiscountText}" : "当前未打折";
        var dlg = new NumInputDialog(NumInputKind.LineDiscount,
            $"{l.Name}　单价 {l.PriceText} × {l.QtyText} = {l.AmountText} 元（此行小计），{now}",
            l.LineDiscountPercent) { Owner = this };
        if (dlg.ShowDialog() != true) { FocusMain(); return; }

        if (DiscountOverLimit($"「{l.Name}」单品折扣", dlg.Value, l)) { FocusMain(); return; }

        var lineDiscBefore = l.LineDiscountPercent;
        var lineAmountBefore = l.Amount;
        var totalBeforeLineDisc = _cart.Total;
        _cart.SetLineDiscountPercent(l, dlg.Value);
        RefreshCart();   // 保持选中：打完后接着改这行的数量/价，不用重新点

        LogStore.Write(LogAct.LineDiscount,
            $"单品打折：{l.Name}　{DiscPctText(lineDiscBefore)} → {DiscPctText(dlg.Value)}"
            + $"　该行 {lineAmountBefore:0.00} → {l.Amount:0.00} 元"
            + $"（让利 {Math.Max(0m, lineAmountBefore - l.Amount):0.00} 元）"
            + $"　本单合计 {totalBeforeLineDisc:0.00} → {_cart.Total:0.00}",
            sku: l.Sku, barcode: l.Barcode, goodsName: l.Name,
            qtyBefore: lineDiscBefore, qtyAfter: dlg.Value,
            priceBefore: l.Price, priceAfter: l.Price,
            totalBefore: totalBeforeLineDisc, totalAfter: _cart.Total,
            diff: Math.Max(0m, lineAmountBefore - l.Amount), ticketNo: _ticketNo);

        SetStatus(l.HasLineDiscount
            ? $"已对「{l.Name}」单品打折 {l.LineDiscountText}：该行 {l.AmountText} 元（整单应收 {_cart.Total:0.00}）"
            : $"已取消「{l.Name}」的单品折扣", true);
        FocusMain();
    }

    private void BtnManual_Click(object sender, RoutedEventArgs e)
    {
        if (BlockedBySplit()) return;

        var dlg = new NumInputDialog(NumInputKind.ManualAmount,
            _cart.IsEmpty ? "" : $"注意：本单已有 {_cart.LineCount} 种商品，手动金额会作为额外一行加入。") { Owner = this };
        if (dlg.ShowDialog() != true) { FocusMain(); return; }

        var ml = _cart.SetManualAmount(dlg.Value);
        RefreshCart(ml.Id);
        SetStatus($"已加入手动金额 {dlg.Value:0.00} 元，本单合计 {_cart.Total:0.00} 元", true);
        FocusMain();
    }

    private void BtnClear_Click(object sender, RoutedEventArgs e) => EndOrder();

    // ---------- v77：中间窄条上的「减少 / 增加」（±1，跟键盘 +− 同一个逻辑） ----------

    private void BtnQtyMinus_Click(object sender, RoutedEventArgs e) => NudgeQty(-1m);

    private void BtnQtyPlus_Click(object sender, RoutedEventArgs e) => NudgeQty(1m);

    // ---------------- v77：中间窄条的「···更多」面板 ----------------

    /// <summary>
    /// 按当前登录工号的权限，把用不上的功能收起来（v79）。
    ///
    /// 策略：**隐藏（Collapsed）而不是禁用**。
    ///   收银员界面上摆一堆点不动的灰按钮，只会让人反复去点、然后来问"为什么不能用"；
    ///   直接不显示最省事，也符合"收银员只管开单收款"的直觉。
    ///
    /// ⚠️ 权限只在启动时算一次 —— 后台改了权限、收银台不重启是不会变的。
    ///    这是有意为之：收银员正收着银、界面布局突然变了，比权限晚生效一会儿更糟。
    /// </summary>
    private void ApplyPermissions()
    {
        var pm = Session.Perms;

        // 顶栏 logo 区：门店｜收银员（工号）一并显示（右侧不再单独显示收银员名，避免重复）
        ApplyShopInfo();

        // v1.0.102：今日经营概况
        RefreshTodayLabel();

        // 顶部按钮
        // ③ 同步商品 + 同步设置已合并为「同步数据」(SyncDataBtn)，原来的两个按钮不再存在
        ShowWorkCard(SyncDataBtn, pm.Sync);
        // v1.8.0：顶栏右侧那个「设置」齿轮已删除（设置入口只留功能菜单那一个），
        //   这里的显隐也跟着撤 —— 控件没了还留着 ShowIf 会编译不过。
        ShowWorkCard(RecordsBtn, pm.Records);

        // 会员充值：动的是钱，按充值权限控。
        // （2026-09-21：「新增会员」不再是常驻按钮了 —— 它挪进了会员查询窗，
        //   卡号查不到时当场出现；这里只剩左下角 M 会员卡里那粒「充值」。）
        ShowIf(RechargeBtn, pm.MemberRecharge);

        // 中间窄条：改价 / 单品折扣 / 删除 / 整单折扣 / 手工赠送
        ShowIf(BtnPrice, pm.PriceChange);
        ShowIf(BtnLineDiscount, pm.Discount);
        ShowIf(BtnDelete, pm.RemoveItem);
        ShowIf(BtnDiscount, pm.Discount);
        ShowIf(BtnGift, pm.Gift);  // v1.0.102：手工赠送按钮

        // 2026-12-15：数量增减 / 清空 / 挂单 / 会员识别 也按后台细项收起
        // （隐藏而不是禁用：收银员看到一排点不动的灰按钮只会反复来问“为什么点不了”）
        ShowIf(BtnQty, pm.QtyChange);
        ShowIf(BtnQtyPlus, pm.QtyChange);
        ShowIf(BtnQtyMinus, pm.QtyChange);
        ShowIf(CartClearBtn, pm.CartClear);
        ShowIf(BarHoldBtn, pm.Hold);
        ShowIf(MemberCard, pm.MemberQuery);

        // 空掉的分组分隔线一起收起，免得中间栏顶着两条悬空的横线
        if (SepAfterSingle != null)
            SepAfterSingle.Visibility = (pm.PriceChange || pm.Discount || pm.RemoveItem || pm.Gift || pm.QtyChange)
                ? Visibility.Visible : Visibility.Collapsed;
        if (SepAfterQty != null)
            SepAfterQty.Visibility = pm.Discount ? Visibility.Visible : Visibility.Collapsed;
    }

    /// <summary>有权限就显示，没有就整个收起来（不占位）。</summary>
    private static void ShowIf(UIElement? el, bool allowed)
    {
        if (el != null) el.Visibility = allowed ? Visibility.Visible : Visibility.Collapsed;
    }

    /// <summary>
    /// 动作级权限闸门（2026-12-15）：按钮虽然按权限隐藏了，但快捷键 / 扫码枪 / 更多面板
    /// 都可能绕过显隐直接进到这里，所以每个会动账的入口都要再审一次。
    ///
    /// 没有权限不硬拒 —— 弹「权限验证」让店长输账号密码或授权码放行（AuthDialog），
    /// 放行后写一条 perm.auth 日志留痕（谁授权的、放行了什么）。
    /// </summary>
    private bool RequirePerm(string action, Func<CashierPerms, bool> need)
    {
        if (need(Session.Perms)) return true;

        if (AuthDialog.Request(this, action, need))
        {
            LogStore.Write(LogAct.PermAuth,
                $"授权放行：{action}（操作人 {Session.Display}/{Session.Code}，由店长账号或授权码放行）",
                goodsName: action);
            SetStatus($"已授权：{action}", true);
            return true;
        }

        SetStatus($"没有「{action}」权限，已取消；请联系店长开通", false);
        return false;
    }

    /// <summary>
    /// 折扣下限红线校验（后台「角色权限 → 收银限制」下发 maxDiscountRate）。
    /// percent 口径：100 = 原价，90 = 9 折。低于角色允许的最低折扣 → 弹店长授权。
    /// 返回 true 表示**被拦下**（调用方要 return）。
    /// </summary>
    private bool DiscountOverLimit(string action, decimal percent, CartLine? line = null)
    {
        var lim = Session.Perms.Limits;
        if (!lim.DiscountExceeded(percent)) return false;

        var what = line == null ? "整单" : $"「{line.Name}」";
        var at = line == null ? $"本单小计 {_cart.Subtotal:0.00} 元" : $"该行 {line.AmountText} 元";
        if (AuthDialog.Request(this,
                $"{action}超限：{what}想打到 {percent / 10m:0.##} 折（折扣率 {percent:0.##}%），角色最低只能到 {lim.MaxDiscountRate:0.##}%　{at}",
                p => p.Discount && p.Limits.MaxDiscountRate <= percent))
        {
            LogStore.Write(LogAct.PermAuth,
                $"授权放行：{action} 折扣率 {percent:0.##}%（角色下限 {lim.MaxDiscountRate:0.##}%）{(line == null ? "整单" : line.Name)}",
                goodsName: line?.Name ?? "", totalBefore: _cart.Total, totalAfter: _cart.Total, ticketNo: _ticketNo);
            SetStatus($"已授权：{action}", true);
            return false;
        }

        SetStatus($"{action}超过角色允许的最低折扣（{lim.MaxDiscountRate:0.##}%），已取消", false);
        return true;
    }

    /// <summary>
    /// 工作台卡片的权限显隐（v106 工作台改成「左树 + 右卡片网格」后专用）：
    /// 与 ShowIf 同样直接收起，但会把「没权限」记进 _workPermHidden ——
    /// 否则左侧分类切换时会把没权限的卡片又放出来。
    /// </summary>
    private readonly HashSet<string> _workPermHidden = new();
    private void ShowWorkCard(System.Windows.Controls.Button? btn, bool allowed)
    {
        if (btn == null) return;
        if (allowed) _workPermHidden.Remove(btn.Name); else _workPermHidden.Add(btn.Name);
        ShowIf(btn, allowed);
    }

    /// <summary>
    /// 生成「更多」面板里的全部按钮。
    ///
    /// 为什么在代码里建而不是写死在 XAML 里：
    ///   1. 这些按钮要按"有没有选中商品 / 本单是不是空的"动态灰掉，写死在 XAML 里就得到处同步状态；
    ///   2. ⚠️ Click 一律在这里挂、**不在 XAML 里挂** —— v73 出过事故：XAML 里挂一次、
    ///      代码里又挂一次 → 同一个按钮两个 handler → 第二次设 DialogResult 抛
    ///      InvalidOperationException → 收银台直接闪退。这里统一只挂一次。
    /// </summary>
    private void BuildMoreMenu()
    {
        var pm = Session.Perms;

        // ---- 单品操作（需选中商品） ----
        AddMoreButton(MoreSinglePanel, "\uE70F", "改价", "#FF7A1A", "改价", BtnPrice_Click, needsLine: true, allowed: pm.PriceChange);
        AddMoreButton(MoreSinglePanel, "\uE7BF", "单品折扣", "#FF7A1A", "单品折扣", BtnLineDiscount_Click, needsLine: true, allowed: pm.Discount);
        AddMoreButton(MoreSinglePanel, "\uE8EF", "修改数量", "#2563EB", "修改数量", BtnQty_Click, needsLine: true, allowed: pm.QtyChange);
        AddMoreButton(MoreSinglePanel, "\uE710", "数量+1", "#2563EB", "数量 +1", BtnQtyPlus_Click, needsLine: true, allowed: pm.QtyChange);
        AddMoreButton(MoreSinglePanel, "\uE738", "数量-1", "#2563EB", "数量 −1", BtnQtyMinus_Click, needsLine: true, allowed: pm.QtyChange);
        AddMoreButton(MoreSinglePanel, "\uE74D", "删除商品", "#E0463C", "删除商品", BtnDelete_Click, needsLine: true, allowed: pm.RemoveItem);

        // ---- 整单操作 ----
        AddMoreButton(MoreBillPanel, "\uE8EC", "整单折扣", "#7C3AED", "整单折扣", BtnDiscount_Click, needsLine: false, allowed: pm.Discount);
        AddMoreButton(MoreBillPanel, "\uE74D", "清空本单", "#8A8F99", "清空本单（结束本单，开始下一单）", BtnClear_Click, needsLine: false, allowed: pm.CartClear);

        // ---- 其他 ----
        AddMoreButton(MoreOtherPanel, "\uE77B", "会员查询", "#0F766E", "识别 / 查询会员", IdentifyBtn_Click, needsLine: false, allowed: pm.MemberQuery);
        AddMoreButton(MoreOtherPanel, "\uE8A5", "订单查询", "#0F766E", "查看收款记录 / 订单", OpenRecordsBtn_Click, needsLine: false, allowed: pm.Records);
        AddMoreButton(MoreOtherPanel, "\uE710", "手动金额", "#0F766E", "没有商品、直接收一笔钱时用", BtnManual_Click, needsLine: false);

        // v84：交班对账 —— 一天一两次的「下班动作」，收进更多面板（窄条只留收款节奏，见 v77 原则）。
        // 收银员也交班，所以不设权限门槛。
        AddMoreButton(MoreOtherPanel, "\uE787", "交班对账", "#B45309", "本班收款汇总，上报后台「交接班」并开始下一班", BtnShift_Click, needsLine: false);

        HideEmptyGroups();   // 没权限 / 没内容的组，连标题一起藏掉
        RefreshMoreMenu();
    }

    /// <summary>
    /// 空组不显示标题。
    ///
    /// 面板结构固定是「标题 → 按钮组 → 分隔线 → 标题 → …」，
    /// 所以某组一个按钮都没有（没权限 / 没内容）时，要把**它前面那个标题**
    /// 和**后面那条分隔线**一起藏掉 —— 否则会出现"光有标题、下面空空"的区块。
    /// </summary>
    private void HideEmptyGroups()
    {
        foreach (var host in new[] { MoreSinglePanel, MoreBillPanel, MoreOtherPanel })
        {
            if (host.Children.Count > 0) continue;
            if (host.Parent is not Panel sp) continue;

            int idx = sp.Children.IndexOf(host);
            if (idx - 1 >= 0 && sp.Children[idx - 1] is TextBlock tb)
                tb.Visibility = Visibility.Collapsed;
            if (idx + 1 < sp.Children.Count && sp.Children[idx + 1] is Border bd)
                bd.Visibility = Visibility.Collapsed;

            host.Visibility = Visibility.Collapsed;
        }
    }

    /// <summary>往「更多」面板某一组里加一个按钮。needsLine=true 表示"必须先选中商品行"；
    /// allowed=false 表示当前工号没这个权限 → **干脆不生成**（收银员界面上不该出现点不动的东西）。</summary>
    private void AddMoreButton(System.Windows.Controls.Panel host, string glyph, string text,
                               string color, string tip, RoutedEventHandler onClick, bool needsLine,
                               bool allowed = true)
    {
        if (!allowed) return;

        var btn = new Button
        {
            Style = (Style)FindResource("MoreKey"),
            ToolTip = tip,
            Tag = needsLine ? "needline" : "always",
        };
        var sp = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
        sp.Children.Add(new TextBlock
        {
            Text = glyph,
            FontFamily = (System.Windows.Media.FontFamily)Application.Current.Resources["IconFont"],
            FontSize = 15,
            Foreground = (System.Windows.Media.Brush)new System.Windows.Media.BrushConverter().ConvertFromString(color)!,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(0, 0, 8, 0),
        });
        sp.Children.Add(new TextBlock
        {
            Text = text,
            FontSize = 14,
            VerticalAlignment = VerticalAlignment.Center,
        });
        btn.Content = sp;
        // ⚠️ 只在这里挂一次（见 BuildMoreMenu 的注释）。
        // v98：一律经 InvokeMoreAction —— 点了就把面板收起来，见那里的注释。
        btn.Click += (s, e) => InvokeMoreAction(onClick, s, e);
        host.Children.Add(btn);
    }

    /// <summary>
    /// 「更多」面板里的动作统一入口：**先收起面板，再执行动作**（v98，需求方要求）。
    ///
    /// 为什么收起要放在动作之前：
    ///   1. 这些动作半数以上会弹窗（改价/折扣/会员/交班…），浮层压着弹窗既难看，
    ///      弹窗关掉后浮层还杵在那儿，收银员还得再点一下空白处才能继续扫码；
    ///   2. 先收面板再弹窗，弹窗的主人才是主界面 —— 焦点、Esc、回车都落得干净。
    ///
    /// ⚠️ 千万别把 SetMorePanel 挪到动作之后：动作里若 ShowDialog 或直接退出（交班后就关窗），
    ///    后面那行可能永远执行不到，面板就留在屏幕上了。
    /// </summary>
    private void InvokeMoreAction(RoutedEventHandler handler, object sender, RoutedEventArgs e)
    {
        SetMorePanel(false);
        handler(sender, e);
    }

    /// <summary>
    /// 刷新「更多」面板里按钮的可用态。
    ///
    /// ⚠️ 不能用 IsEnabled=false —— WPF 会用系统灰覆盖背景，而面板底色是白，按钮会"看起来消失"。
    /// 用 IsHitTestVisible=false + 自己调成中灰 + ToolTip 说明原因（v73 的 PayMoreDialog 踩过同一个坑）。
    /// </summary>
    private void RefreshMoreMenu()
    {
        // 赠品行不算"可选中的商品行" —— 它不可改价 / 改量 / 删除，按钮该灰就灰
        bool hasLine = SelectedLine != null && !SelectedLine.IsGift;
        foreach (var host in new[] { MoreSinglePanel, MoreBillPanel, MoreOtherPanel })
            foreach (var child in host.Children)
            {
                if (child is not Button b) continue;
                bool needed = (b.Tag as string) == "needline";
                bool on = !needed || hasLine;

                b.IsHitTestVisible = on;
                b.Opacity = on ? 1.0 : 0.55;
                if (!on) b.ToolTip = "先在本单里点选一行商品";
            }
    }

    private void MoreBtn_Click(object sender, RoutedEventArgs e)
    {
        bool want = MorePanel.Visibility != Visibility.Visible;
        if (Environment.GetEnvironmentVariable("MILI_DEBUG_LAYOUT") == "1")
            DbgDumpHitTest();
        SetMorePanel(want);
    }

    /// <summary>
    /// 排查用：把「更多」按钮中心点在"屏幕坐标"上做一次命中测试，看是谁吃掉了这个点。
    ///
    /// 为什么需要：合成鼠标点击时如果面板/遮罩把点吃掉了，按钮的 Click 根本不会触发，
    /// 界面上没有任何反馈，很难判断是"没点到"还是"逻辑没跑"。
    /// 这个函数直接打印命中的控件类型和名字，一眼就能看出元凶。
    /// </summary>
    private void DbgDumpHitTest()
    {
        try
        {
            var center = new Point(MoreBtn.ActualWidth / 2, MoreBtn.ActualHeight / 2);
            var screenPt = MoreBtn.PointToScreen(center);
            var local = PointFromScreen(screenPt);
            var hit = VisualTreeHelper.HitTest(this, local);
            var el = hit?.VisualHit;
            string desc = el == null ? "(null)" : $"{el.GetType().Name}#{((FrameworkElement)el).Name}";
            // 往上找几层，方便判断是被哪个容器挡的
            var chain = new List<string>();
            var cur = el as DependencyObject;
            for (int i = 0; i < 6 && cur != null; i++)
            {
                chain.Add(cur is FrameworkElement fe2 ? $"{cur.GetType().Name}#{fe2.Name}" : cur.GetType().Name);
                cur = VisualTreeHelper.GetParent(cur);
            }
            var mp = MorePanel.TranslatePoint(new Point(0, 0), (UIElement)Content);
            var bp = MoreBtn.TranslatePoint(new Point(0, 0), (UIElement)Content);
            Console.Error.WriteLine(
                $"[HitTest] 点=({local.X:0},{local.Y:0}) 命中={desc} " +
                $"面板实位=({mp.X:0},{mp.Y:0}) 按钮实位=({bp.X:0},{bp.Y:0}) 按钮尺寸={MoreBtn.ActualWidth:0}x{MoreBtn.ActualHeight:0} " +
                $"面板Vis={MorePanel.Visibility} 遮罩L={MoreCatcherLeft.Visibility} 遮罩R={MoreCatcherRight.Visibility}");
            Console.Error.WriteLine("[HitTest] 层级=" + string.Join(" < ", chain));
        }
        catch (Exception exRen)
        {
            Console.Error.WriteLine("[HitTest] 异常: " + exRen.Message);
        }
    }

    /// <summary>展开 / 收起「更多」面板（带遮罩，点外面任意处收起）。</summary>
    private void SetMorePanel(bool open)
    {
        var v = open ? Visibility.Visible : Visibility.Collapsed;
        MoreCatcherLeft.Visibility = v;
        MoreCatcherRight.Visibility = v;
        if (open)
        {
            WorkPanel.Visibility = Visibility.Collapsed;  // 两个浮层互斥，别叠在一起
            MorePanel.Visibility = Visibility.Visible;   // 先显出来，ShowMorePanel 里再量尺寸摆位
            RefreshMoreMenu();
            ShowMorePanel();
        }
        else
        {
            MorePanel.Visibility = Visibility.Collapsed;
        }
        FocusMain();
    }

    // ================= v92：顶栏工具区 / 底部功能条（照参考版重做界面时新增） =================
    //
    //  这批按钮分两类，别混：
    //    · 有现成能力可挂的 → 真做（网络重测、打开后台、检测升级、设置、会员、结算）
    //    · 后台还没做的       → DevFeature_Click 统一给一句「开发中，先按原入口用」，
    //                          不做假动作、不假装能用（需求方要求：灰色 + 开发中）

    /// <summary>点顶栏 WiFi 图标 → 立刻重测一次会员服务器连通性（不用等 30 秒那一轮）。</summary>
    private async void WifiBadge_Click(object sender, MouseButtonEventArgs e)
    {
        SetStatus("正在测试网络连接…", true);
        await ProbeMemberServerAsync();

        // 只在"会员服务器"这一路有效（本机会员库时没有"连不上"一说，不给假警报）
        var online = (MemberStore.Current is RemoteMemberStore) ? RemoteMemberStore.ServerOnline : (bool?)null;
        if (online == null)
            SetStatus("本机用的是本机会员库，无需连服务器（收款通道的连通性在结算时验证）", true);
        else if (online == true)
            SetStatus("网络正常：会员服务器连得上", true);
        else
            SetStatus("网络不通：会员服务器连不上（检查网线 / WiFi 与后台地址）", false);
        FocusMain();
    }

    /// <summary>网页收银台窗口（同一时间只留一个，重复点只是切过去，不叠窗）。</summary>
    private WebPosWindow? _webPosWin;

    /// <summary>网页收银台（v1.0.111）：把网页版收银系统内嵌在本前台里打开。</summary>
    private void TopWebPosBtn_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            if (_webPosWin != null && _webPosWin.IsLoaded)
            {
                if (_webPosWin.WindowState == WindowState.Minimized)
                    _webPosWin.WindowState = WindowState.Normal;
                _webPosWin.Activate();
                SetStatus("网页收银台已经开着，已切到那个窗口", true);
                FocusMain();
                return;
            }

            _webPosWin = new WebPosWindow();
            // 主界面铺满时是 Topmost（用来盖住任务栏），网页窗口必须跟着置顶，
            // 否则点开就被主界面压在后面 —— 看着像"点了没反应"（v1.0.111 实测踩到）。
            _webPosWin.Topmost = Topmost;
            _webPosWin.Closed += (_, __) => { _webPosWin = null; FocusMain(); };
            _webPosWin.Show();
            // ⚠️ 这里**不能**再 FocusMain()：那一下会把刚打开的网页窗口压到主界面后面，
            //    收银员点了按钮却"什么也没发生"（v1.0.111 实测踩到）。
            _webPosWin.Activate();
            SetStatus("已打开网页收银台（内嵌窗口，Esc 返回收银台）", true);
            return;
        }
        catch (Exception ex)
        {
            SetStatus("打开网页收银台失败：" + ex.Message, false);
        }

        FocusMain();
    }

    /// <summary>打开后台管理网站（用系统默认浏览器）。后台地址没配就给一句人话。</summary>
    private void TopBrowserBtn_Click(object sender, RoutedEventArgs e)
    {
        var url = (AppConfig.Backend.Url ?? "").Trim();
        if (url.Length == 0)
        {
            SetStatus("还没配后台地址：先在登录页「服务器设置」里填好后台网址", false);
            FocusMain();
            return;
        }

        try
        {
            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            SetStatus($"已用浏览器打开后台：{url}", true);
        }
        catch (Exception ex)
        {
            SetStatus($"打不开浏览器（{ex.Message}）；后台地址是 {url}", false);
        }
        FocusMain();
    }

    /// <summary>还没做的功能统一走这里：说清"现在没有、先用哪个入口"，别让人以为点坏了。</summary>
    private void DevFeature_Click(object sender, RoutedEventArgs e)
    {
        var name = (sender as Button)?.ToolTip?.ToString() ?? "该功能";
        name = name.Replace("（开发中）", "").Split('：')[0];

        SetStatus($"「{name}」还在开发中。当前可用入路：收款记录 / 同步商品 / 同步设置 / 清除会员 → "
                  + "底部「W 工作台」；挂单 / 取单已上线，点底部「G 挂单」。", false);
        FocusMain();
    }

    /// <summary>
    /// 检测升级：查一次后台有没有新版本；有就顺手把包下下来再弹提示。
    ///
    /// 平时这一步在登录后自动跑（App.xaml.cs），这个按钮是"我怀疑有新版，现在就要查"。
    /// 全流程都吞异常 —— 升级是锦上添花，绝不能因为它卡住收银。
    /// </summary>
    // v1.0.106：检测升级按钮从顶栏移除，入口移到「常用设置 → 系统 → 关于本机 → 检测升级」
    // （逻辑见 SettingsDialog.BtnCheckUpdate_Click）

    /// <summary>底栏「M 会员」→ 和结算区那个「识别」同一个动作（弹窗扫码/输卡号）。</summary>
    private void BarMemberBtn_Click(object sender, RoutedEventArgs e) => IdentifyBtn_Click(sender, e);

    // ==================================================================
    //  挂单 / 取单（v93，需求方："挂单还没开发吗？我记得开发完了的"）
    // ==================================================================
    //
    //  实情：之前只做成了灰按钮，业务逻辑一行没写。这一版补上真的。
    //
    //  语义：
    //    · 挂单 = 把「还没收钱」的这一单整单寄存进本机库，本单清空，先给后面的顾客结账；
    //    · 取单 = 把它原样取回来（商品、改过的价、单品折扣、整单折扣、会员都还原）；
    //    · 挂单不收款、不进收款记录、不上报后台 —— 它只是一张"没结的单"。
    //  为什么存库不存内存：挂单恰恰发生在店里最忙的时候，断电/死机概率最高，
    //  放内存一重启就全没了，收银员只能凭记忆重录。

    /// <summary>
    /// 底栏「G 挂单」（v98 按需求方要求改版）。
    ///
    /// 老流程：点一下必弹窗，还得在窗里再确认一次 —— 挂一张单要点三下，
    /// 而挂单恰恰发生在店里最忙的时候（前面排队、后面催），三下太啰嗦。
    /// 现在按状态分五种走向（判定见 <see cref="DecideHoldClick"/>）：
    ///   · 本单有货     → **当场挂掉**，不弹窗，底部状态栏给一句「挂单成功」；
    ///   · 空单 + 1 张  → **那张单直接加载回购物车**（v106，不弹列表，少点两下）；
    ///   · 空单 + 多张  → 弹挂单列表（左单号 / 右明细 / 取单·删除·关闭），挑一张取；
    ///   · 拆分收款中   → 不能挂（钱已记进收款记录），只在底部说清原因；
    ///   · 空单且没挂单 → 只在底部说一句，不弹一个空窗。
    /// </summary>
    private void BarHoldBtn_Click(object sender, RoutedEventArgs e)
    {
        SetWorkPanel(false);   // v1.0.106：工作台铺满整屏，点了入口先回收银台
        // 挂单/取单独立权限（pos:hold）：挂单会把货"藏"起来，是最容易被用来偷货的口子，必须单独控。
        if (!RequirePerm("挂单/取单", p => p.Hold)) { FocusMain(); return; }
        switch (DecideHoldClick(_cart.IsEmpty, _bill.Active, HeldCountSafe()))
        {
            case HoldClickMode.BlockedSplit:
                // 拆分收款中（已经收过一笔钱）不能挂单：钱已经记进收款记录了，
                // 这时候把商品挂走，账面上就成了一笔"收了钱但不知道卖什么"的单。
                SetStatus($"本单正在拆分收款（已收 {_bill.Paid:0.00} 元），不能挂单：请先收清剩余金额，或到「收款记录」退款后再挂。", false);
                break;

            case HoldClickMode.HoldNow:
                HoldCurrentOrder(quiet: false);   // 里面会给底部「挂单成功」的提示
                RefreshHoldBadge();
                break;

            case HoldClickMode.NothingHeld:
                SetStatus("本单还是空的，本机也没有挂着的单 —— 先录商品，再点「挂单」。", false);
                break;

            case HoldClickMode.AutoRecall:
                RecallOnlyHeld();                 // v106：只有一张挂单 → 直接加载回购物车
                RefreshHoldBadge();
                break;

            default:
                OpenHoldList();                   // 空单 + 本机有多张挂单 → 开列表取单
                break;
        }

        FocusMain();
    }

    /// <summary>
    /// 打开挂单列表（取单 / 删除挂单），并把取单之后的账目处理走完。
    ///
    /// 只有「本单是空的」时才走到这儿 —— 本单有货时点挂单是直接挂掉（见 BarHoldBtn_Click），
    /// 所以这里不会再出现"本单还有货、取单取给谁"的两难，逻辑比 v95 简单一档。
    /// </summary>
    private void OpenHoldList()
    {
        var dlg = new HoldDialog { Owner = this };
        var ok = dlg.ShowDialog() == true;

        // ── 取单：先查价格有没有变过（v95）────────────────────────────────────
        // ★ 顺序很要紧：查价差必须排在「动挂单/动本单」**之前** ——
        //   商户在价差弹窗里点「取消取单」时，必须真的什么都没发生
        //   （挂单还在、本单也没动），否则就成了"挂单没取回来、手里的单也没了"。
        var held = dlg.Recalled;
        if (ok && dlg.Action == HoldAction.Recall && held != null)
        {
            var pick = ResolvePriceChange(held);
            if (pick.Choice == PriceChoice.Cancel)
                SetStatus($"已取消取单（{held.HoldNo}）：挂单还在，想好按哪个价收再取。", false);
            else
                RecallHeldOrder(held, pick);
        }

        // v94 收银日志：在挂单窗里丢掉的单子也要留痕（丢单是"整单不见了"的来源）
        foreach (var d in dlg.Discarded)
        {
            LogStore.Write(LogAct.HoldDelete,
                $"丢弃挂单 {d.HoldNo}：{d.Remark} · {Num.Fmt(d.ItemCount)} 件 · 合计 {d.Total:0.00} 元（未收款）",
                goodsName: d.Remark, qtyBefore: d.ItemCount, qtyAfter: 0m,
                totalBefore: d.Total, totalAfter: 0m, diff: d.Total,
                ticketNo: d.TicketNo);
        }

        RefreshHoldBadge();   // 不管干了啥（包括只在里面删了一张），角标都重新数一遍
    }

    /// <summary>
    /// 「挂单」按钮的分支判定（v98）。四条分支就是它的全部行为。
    ///
    /// 为什么抽出来：这张表的每一格都要能在验收里跑一遍，
    ///   而真跑挂单会往需求方机器的挂单表里写数据 —— 那不能干。
    ///   纯函数可以在截图自检里把五种组合全过一遍（见 ShotSelfCheck）。
    /// </summary>
    /// <param name="cartEmpty">本单是不是空的。</param>
    /// <param name="billActive">本单是否正在拆分收款（已经收过一笔钱）。</param>
    /// <param name="heldCount">本机挂着的单数。</param>
    internal static HoldClickMode DecideHoldClick(bool cartEmpty, bool billActive, int heldCount)
    {
        // 顺序有讲究：拆分收款优先于一切 —— 钱收了就不许把商品挪走
        if (billActive) return HoldClickMode.BlockedSplit;
        if (!cartEmpty) return HoldClickMode.HoldNow;

        // v106：只有一张挂单就别再让收银员点两下了 —— 直接加载回购物车。
        // 两张以上才需要列表（不然收银员不知道该取哪张）。
        if (heldCount <= 0) return HoldClickMode.NothingHeld;
        return heldCount == 1 ? HoldClickMode.AutoRecall : HoldClickMode.OpenList;
    }

    /// <summary>本机挂单数（读库失败一律当 0：角标/分支都不值得为读数失败再炸一次）。</summary>
    private static int HeldCountSafe()
    {
        try { return AppDb.HoldCount(); } catch { return 0; }
    }

    /// <summary>本机挂单列表（读库失败一律当空 —— 与 <see cref="HeldCountSafe"/> 同一条原则）。</summary>
    private static List<HeldOrder> HeldListSafe()
    {
        try { return AppDb.HoldList(); } catch { return new List<HeldOrder>(); }
    }

    /// <summary>
    /// v106：本机只有一张挂单时，点「挂单」直接把那张单加载回购物车（不弹列表）。
    ///
    /// 需求方原话：「前台，挂单只有一个，点击挂单按钮，自动加载到购物车。」
    /// 只有一张单的时候，让收银员"点挂单 → 在列表里选中 → 再点取单"纯属多余。
    ///
    /// ★ 价差检查（v95）照旧走一遍 —— 少点两下不等于少一道防错。
    /// ★ 读到的张数如果不是 1（并发下角标刚数完就被改了），退回原来的两种走法，
    ///   绝不"猜"一张给收银员，取错单比多点一下严重得多。
    /// </summary>
    private void RecallOnlyHeld()
    {
        var list = HeldListSafe();

        if (list.Count == 0)
        {
            SetStatus("本机现在没有挂着的单。", false);
            return;
        }
        if (list.Count > 1)
        {
            OpenHoldList();        // 角标数完到这儿之间又多了一张 —— 老老实实开列表
            return;
        }

        var held = list[0];
        var pick = ResolvePriceChange(held);
        if (pick.Choice == PriceChoice.Cancel)
            SetStatus($"已取消取单（{held.HoldNo}）：挂单还在，想好按哪个价收再取。", false);
        else
            RecallHeldOrder(held, pick);
    }

    /// <summary>把当前本单挂起来（本单清空 + 会员跟着走）。</summary>
    private void HoldCurrentOrder(bool quiet)
    {
        if (_cart.IsEmpty) return;

        var snap = HoldStore.Capture(_cart, _currentMember, _ticketNo);
        var h = new HeldOrder
        {
            TicketNo = _ticketNo,
            MemberCard = _currentMember?.CardNo ?? "",
            MemberName = _currentMember?.Name ?? "",
            ItemCount = _cart.TotalQty,
            Total = _cart.Total,
            Payload = HoldStore.Encode(snap),
            CreatedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
            Remark = $"{_cart.LineCount} 种商品",
        };

        var holdNo = AppDb.HoldAdd(h);
        if (holdNo.Length == 0)
        {
            SetStatus("挂单失败：本机数据库写不进去（本单没动，可以稍后再试）", false);
            return;
        }

        var saved = _cart.LineCount;
        var money = _cart.Total;

        // v94 收银日志：挂单动作本身必须留痕。
        // ⚠️ 「挂单 → 丢弃挂单」是"整单不见了"最典型的两步 —— 只记丢弃不记挂单，
        //    事后就看不出这一单是什么时候、被谁挪走的。这条就是那个前因。
        LogStore.Write(LogAct.HoldCreate,
            $"挂单 {holdNo}：{saved} 种商品 · {Num.Fmt(h.ItemCount)} 件 · 合计 {money:0.00} 元（未收款）"
            + (h.MemberCard.Length > 0 ? $"；会员 {h.MemberCard}" : ""),
            goodsName: $"{saved} 种商品", qtyBefore: h.ItemCount, qtyAfter: 0m,
            totalBefore: money, totalAfter: 0m, diff: money,
            ticketNo: h.TicketNo);

        ClearOrder();
        ClearMember();                     // 会员跟着这一单挂走了，本单回到"没识别会员"
        if (quiet) return;                 // 取单流程里顺带挂的，别抢状态栏（后面还有取单的提示）
        SetStatus($"挂单成功：{saved} 种商品 ￥{money:0.00}（未收款）。点底部「挂单」可查列表 / 取回来。", true);
        RefreshCartTabs();                  // v1.0.71：多购物车切换条同步（非多购物车模式只是隐藏，无副作用）
    }

    /// <summary>
    /// 取一张挂单回来：本单原样还原（商品/改过的价/单品折扣/整单折扣/会员）。
    ///
    /// <paramref name="pick"/> 是取单前那次「价格变过了，按哪个价收」的选择（v95）：
    ///   · KeepOld → 完全按挂单时的价（一行都不动，和 v93 行为一致）；
    ///   · UseNew  → 只把**档案价变过**的那些行换成新价（数量、单品折扣不动）；
    ///   · Cancel  → 不会走到这里（调用方在动数据之前就返回了）。
    /// </summary>
    private void RecallHeldOrder(HeldOrder h, PricePickResult pick)
    {
        var snap = HoldStore.Decode(h.Payload);
        if (snap == null || snap.Lines.Count == 0)
        {
            SetStatus($"这张挂单（{h.HoldNo}）的数据读不出来，可能已损坏。本单没动。", false);
            return;
        }

        ClearOrder();
        var n = HoldStore.Restore(_cart, snap);
        _ticketNo = snap.TicketNo;          // 沿用挂单时的票号：一单一个号，不许中途换
        _saleItemsSaved = false;

        // v95：按商户的选择，把"调过价"的行换成当前最新档案价。
        // 同款商品在挂单里可能有两行（一行改过价、一行没改），这里按自编码统一处理 ——
        // 既然商户选的是"按当前最新价结算"，那就是这一款按新价卖，不该一行一个价。
        if (pick.Choice == PriceChoice.UseNew)
        {
            foreach (var l in _cart.Lines)
            {
                // 兑奖行同样不参与"按最新价结算"：它的价是兑奖规则算出来的，
                //   换成新档案价等于把「+1 元换购」改成按零售价收 —— 顾客中奖反而多付钱。
                if (l.IsGiftRow || l.IsPrize) continue;    // 赠品行 / 兑奖行不参与"按最新价结算"
                var d = pick.Diffs.FirstOrDefault(x => string.Equals(x.Sku, l.Sku, StringComparison.Ordinal));
                if (d != null) _cart.SetArchivePriceOf(l, d.NowPrice);
            }
        }

        // v106：取单回来后**默认选中最后一条商品**。
        // 需求方原话：「挂单返回购物车的商品，默认焦点在最后一条商品，这样点击删除，就默认删除选中的。
        // 改价，加数量，折扣等都是同样的逻辑。」—— 取回来的单子接着收，收银员要动的一般
        // 正是最后加进去的那几件（在末尾），预选上就不用先点一下再操作。
        RefreshCart(LastLineId());
        UpdateSplitBar();

        // v94 收银日志：取单 —— 取回来接着收，金额要跟挂单时对得上（对不上就是账目事故）
        LogStore.Write(LogAct.HoldRecall,
            $"取单 {h.HoldNo}（挂于 {h.TimeText}）：{n} 种商品 · {Num.Fmt(_cart.TotalQty)} 件 · "
            + $"合计 {_cart.Total:0.00} 元"
            + (Math.Abs(_cart.Total - h.Total) >= 0.005m
                ? $"（注意：与挂单时金额 {h.Total:0.00} 不一致，请核对）"
                : "（与挂单时金额一致）"),
            qtyBefore: 0m, qtyAfter: _cart.TotalQty,
            totalBefore: h.Total, totalAfter: _cart.Total,
            ticketNo: _ticketNo,
            extra: LogStore.CartJson(_cart, "取回来的本单"));

        // v95 收银日志：取单时遇到调价，商户选了哪种算法（★ 这是防作弊要看的一条 ——
        // 涨价了却仍按下单时的低价收，等于把差价送人，必须留痕并标风险）
        if (pick.Diffs.Count > 0)
        {
            var who = pick.Choice == PriceChoice.UseNew ? "按当前最新价结算" : "按下单时价结算";
            var items = string.Join("；", pick.Diffs.Select(d =>
                $"{d.Name} {d.HoldPrice:0.00}→{d.NowPrice:0.00}" + (d.WasEdited ? "(该行曾改价)" : "")));
            LogStore.Write(LogAct.HoldPriceChoice,
                $"取单 {h.HoldNo} 遇调价 {pick.Diffs.Count} 项，选择【{who}】：{items}。"
                + $"按挂单价本单 {pick.HoldTotal:0.00} 元，按现价本单 {pick.NowTotal:0.00} 元。",
                sku: pick.Diffs[0].Sku, barcode: pick.Diffs[0].Barcode, goodsName: pick.Diffs[0].Name,
                priceBefore: pick.Diffs[0].HoldPrice,
                priceAfter: pick.Choice == PriceChoice.UseNew ? pick.Diffs[0].NowPrice : pick.Diffs[0].HoldPrice,
                totalBefore: pick.HoldTotal, totalAfter: pick.NowTotal,
                diff: pick.HoldTotal - pick.NowTotal,     // 正 = 按挂单价收会少收
                ticketNo: _ticketNo,
                extra: PriceChangeJson(pick));

            SetStatus($"已取单：{n} 种商品 ￥{_cart.Total:0.00}"
                    + $"（其中 {pick.Diffs.Count} 项按调价后处理：{who}）", true);
        }

        if (AppDb.HoldDelete(h.HoldNo))
        {
            if (pick.Diffs.Count == 0)
                SetStatus($"已取单：{n} 种商品 ￥{_cart.Total:0.00}（挂单于 {h.TimeText}）。可以接着收。", true);
        }
        else
        {
            // 明细已经在本单里了，但挂单记录没删掉 —— 说清楚，免得收银员以为取了两张
            SetStatus($"已取单：{n} 种商品 ￥{_cart.Total:0.00}；但挂单记录没删成功，列表里可能还看得到它。", false);
        }

        // 会员：按卡号重新查一次（不能直接信任快照里的余额 —— 挂单期间可能充过值/消费过）
        if (snap.MemberCard.Length > 0)
        {
            SetStatus($"已取单：{n} 种商品 ￥{_cart.Total:0.00}，正在重新核对该会员卡…", true);
            IdentifyMember(snap.MemberCard);
        }

        RefreshCartTabs();                  // v1.0.71：多购物车切换条同步
    }

    /// <summary>「取单价差处理」日志的明细报文（哪几项、两个价、两个合计）。</summary>
    private static string PriceChangeJson(PricePickResult pick)
    {
        try
        {
            var o = new Dictionary<string, object?>
            {
                ["choice"]     = pick.Choice == PriceChoice.UseNew ? "use_new" : "keep_old",
                ["choice_name"] = pick.Choice == PriceChoice.UseNew ? "按当前最新价结算" : "按下单时价结算",
                ["hold_total"] = pick.HoldTotal,
                ["now_total"]  = pick.NowTotal,
                ["items"]      = pick.Diffs.Select(d => new Dictionary<string, object?>
                {
                    ["sku"]       = d.Sku,
                    ["name"]      = d.Name,
                    ["qty"]       = d.Qty,
                    ["hold_price"] = d.HoldPrice,
                    ["hold_orig"]  = d.HoldOrigPrice,
                    ["now_price"]  = d.NowPrice,
                    ["was_edited"] = d.WasEdited,
                    ["line_disc"]  = d.LineDiscountPercent,
                    ["hold_amount"] = d.HoldAmount,
                    ["now_amount"]  = d.NowAmount,
                    ["diff"]        = d.DiffAmount,
                }).ToList(),
            };
            return System.Text.Json.JsonSerializer.Serialize(o,
                new System.Text.Json.JsonSerializerOptions
                {
                    Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
                });
        }
        catch { return ""; }
    }

    /// <summary>
    /// 取单前查一遍：这张挂单里的商品，档案价有没有变过（v95）。
    ///
    /// 有变 → 弹窗让商户明确选「按下单时价」还是「按当前最新价」；
    /// 没变 → 直接返回 KeepOld，**不打扰收银**（绝大多数取单都是这种情况，不能每单都弹窗）。
    ///
    /// 返回 Cancel = 商户取消取单，调用方必须"什么都不做"（本单和挂单都不许动）。
    /// </summary>
    private PricePickResult ResolvePriceChange(HeldOrder h)
    {
        var r = new PricePickResult();

        var snap = HoldStore.Decode(h.Payload);
        if (snap == null || snap.Lines.Count == 0) return r;   // 读不出来让取单那边去报错

        r.Diffs = PriceChangeCheck.Scan(snap.Lines, PriceChangeCheck.Index(_products));
        if (r.Diffs.Count == 0) return r;

        // 两种算法的合计：用离屏 Cart 按同一套规则算（含整单折扣、逐行四舍五入到分），
        // 绝不手搓公式 —— 弹窗上给商户看的两个数字，必须就是最后真正收的数。
        var tmp = new Cart();
        HoldStore.Restore(tmp, snap);
        r.HoldTotal = tmp.Total;

        foreach (var l in tmp.Lines)
        {
            var d = r.Diffs.FirstOrDefault(x => string.Equals(x.Sku, l.Sku, StringComparison.Ordinal));
            if (d != null) tmp.SetArchivePriceOf(l, d.NowPrice);
        }
        r.NowTotal = tmp.Total;

        var when = h.TimeText + (h.IsYesterday ? "（隔夜单）" : "");
        var dlg = new PriceChangeDialog(r.Diffs, r.HoldTotal, r.NowTotal, when) { Owner = this };
        var ok = dlg.ShowDialog() == true;

        r.Choice = ok ? dlg.Choice : PriceChoice.Cancel;
        return r;
    }

    /// <summary>取单前的价差处理结果（选择 + 差异清单 + 两种算法的合计）。</summary>
    private sealed class PricePickResult
    {
        public PriceChoice Choice { get; set; } = PriceChoice.KeepOld;
        public List<PriceDiffItem> Diffs { get; set; } = new();
        public decimal HoldTotal { get; set; }
        public decimal NowTotal { get; set; }
    }

    /// <summary>刷新底栏「挂单」角上的张数徽标（0 张就不显示）。</summary>
    private void RefreshHoldBadge()
    {
        try
        {
            var n = AppDb.HoldCount();
            HoldBadgeText.Text = n > 99 ? "99+" : n.ToString();
            HoldBadge.Visibility = n > 0 ? Visibility.Visible : Visibility.Collapsed;
            BarHoldBtn.ToolTip = n > 0
                ? $"挂单 / 取单：本机现在挂着 {n} 张单（点开可取回来）"
                : "挂单 / 取单：先把没收钱的这一单寄存起来，或把之前的挂单取回来";
        }
        catch { /* 角标刷不出来不影响收银 */ }
    }

    // ---------------- v1.0.71：多购物车切换条 ----------------

    private TextBlock? _cartTabCurrentLabel;

    /// <summary>
    /// 刷新购物车切换条（多购物车模式下才显示）。
    /// 当前本单占第一个标签，其余是已挂起的单；末尾一个「＋ 新单」开空白单。
    /// 只在挂单结构变化（开新单 / 切换 / 挂起 / 取回）时调用，因此每次都整体重建，
    /// 不必做增量判断 —— 标签数很少，重建开销可忽略，且能避免"张数没变但身份变了"的陈旧。
    /// </summary>
    private void RefreshCartTabs()
    {
        if (CartTabPanel == null) return;
        if (!_ui.MultiCartOn) { CartTabBar.Visibility = Visibility.Collapsed; return; }
        CartTabBar.Visibility = Visibility.Visible;

        RebuildCartTabs(HeldListSafe());
    }

    /// <summary>
    /// 同时最多开几张购物车（需求方 2026-10-15：标签叫「购物车1、购物车2…」，最多 5 个）。
    /// 当前本单固定占「购物车1」，其余名额给已暂存的单；再点「＋ 新单」开第 6 张会被拒。
    /// </summary>
    private const int MaxCarts = 5;

    private void RebuildCartTabs(List<HeldOrder> held)
    {
        CartTabPanel.Children.Clear();
        _cartTabCurrentLabel = null;

        // 最多 MaxCarts 张：超出的仍在「挂单 / 取单」里，不占切换条的位置
        var shown = held.Take(MaxCarts - 1).ToList();
        if (held.Count > shown.Count)
            SetStatus($"切换条最多显示 {MaxCarts} 张购物车，多出来的单在「G 挂单 → 取单」里找。", false);

        // 标签宽度随张数自适应（越多越窄），末尾还得给「＋ 新单」留位置
        double tabW = CartTabWidth(shown.Count + 2);

        // 「购物车1」= 当前本单（点了给一句反馈，它本来就是当前单，别让收银员以为按钮坏了）
        CartTabPanel.Children.Add(MakeCartTab("购物车1", _cart.TotalQty, _cart.Total, active: true, width: tabW,
            onClick: () => SetStatus("这就是当前正在开的单；要再开一张，点右边「＋ 新单」。", true), out var curLabel));
        _cartTabCurrentLabel = curLabel;

        for (int i = 0; i < shown.Count; i++)
        {
            var h = shown[i];
            int no = i + 2;
            CartTabPanel.Children.Add(MakeCartTab($"购物车{no}", h.ItemCount, h.Total, active: false, width: tabW,
                onClick: () => SwitchToCart(h), out _));
        }

        // ＋ 新单：当前本单非空先挂起，再开空白单
        var addTxt = new TextBlock { Text = "＋ 新单", FontSize = 13, FontWeight = FontWeights.Bold,
            HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        addTxt.SetResourceReference(TextBlock.ForegroundProperty, "TxtMain");
        var add = new Button { Margin = new Thickness(6, 0, 0, 0), Padding = new Thickness(12, 6, 12, 6),
            Cursor = Cursors.Hand, BorderThickness = new Thickness(1), Content = addTxt,
            ToolTip = "把这单暂存到切换条，再开一张空白单（本单没货时只提示，不生成暂存）" };
        add.SetResourceReference(Control.BorderBrushProperty, "LineC");
        add.SetResourceReference(Control.BackgroundProperty, "BgInset");
        add.Click += (_, __) => NewCartTab();
        CartTabPanel.Children.Add(add);
    }

    /// <summary>
    /// 购物车标签宽度随张数自适应：1 张时最宽（上限 104），张数越多越窄，下限 62
    /// （再窄「购物车1」这四个字就放不下了）。宽度按切换条**实际**宽度算 ——
    /// 购物车列宽改了、窗口改了、左右换边了，下次刷新标签就跟着变。
    /// </summary>
    private double CartTabWidth(int total)
    {
        double bar = CartTabBar.ActualWidth;
        if (bar < 80) bar = Math.Max(320, _ui.SaleWidth);   // 还没量到（首次构建）时按设置里的购物车列宽估
        const double AddBtnW = 84;      // 末尾「＋ 新单」占位
        const double Gap = 6;
        int tabs = Math.Max(1, total - 1);
        double per = (bar - AddBtnW - Gap * total) / tabs;
        return Math.Clamp(per, 62, 104);
    }

    private Button MakeCartTab(string name, decimal qty, decimal total, bool active, double width, Action? onClick, out TextBlock amountLabel)
    {
        var btn = new Button
        {
            Width = width,
            Margin = new Thickness(0, 0, 6, 0),
            Padding = new Thickness(4, 6, 4, 6),
            Cursor = Cursors.Hand,
            BorderThickness = new Thickness(active ? 2 : 1),
            // 暂存标签点一下切回那张单（当前本单会先自动暂存）——写明行为，别让按钮猜
            ToolTip = active ? "当前正在开的单" : "点一下切回这张单（当前本单会先自动暂存到切换条）",
        };
        btn.SetResourceReference(Control.BorderBrushProperty, active ? "Gold" : "LineC");
        btn.SetResourceReference(Control.BackgroundProperty, active ? "GoldWash" : "BgInset");
        if (onClick != null) btn.Click += (_, __) => onClick();

        var sp = new StackPanel { Orientation = Orientation.Vertical };
        var t1 = new TextBlock { Text = name, FontSize = 13, FontWeight = FontWeights.Bold,
            HorizontalAlignment = HorizontalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis };
        t1.SetResourceReference(TextBlock.ForegroundProperty, active ? "Gold" : "TxtMain");
        var t2 = new TextBlock
        {
            FontSize = 11,
            HorizontalAlignment = HorizontalAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis,
            Text = $"{Num.Fmt(qty)}件·￥{total:0.00}",
        };
        t2.SetResourceReference(TextBlock.ForegroundProperty, active ? "GoldText" : "TxtDim");
        sp.Children.Add(t1);
        sp.Children.Add(t2);
        btn.Content = sp;
        amountLabel = t2;
        return btn;
    }

    private void UpdateCurrentCartTabLabel()
    {
        if (_cartTabCurrentLabel != null)
            _cartTabCurrentLabel.Text = $"{Num.Fmt(_cart.TotalQty)} 件 · ￥{_cart.Total:0.00}";
    }

    /// <summary>点已挂起的单：先就目标单价差跟商户确认（取消则整件事不做），再把当前本单挂起、取回目标单。</summary>
    private void SwitchToCart(HeldOrder h)
    {
        var pick = ResolvePriceChange(h);
        if (pick.Choice == PriceChoice.Cancel)
        {
            SetStatus($"已取消切换：{h.HoldNo} 还在挂单里，想好按哪个价收再切。", false);
            return;
        }

        if (!_cart.IsEmpty)
            HoldCurrentOrder(quiet: true);   // 当前本单先寄存（生成新挂单记录），随后取目标

        var target = HeldListSafe().FirstOrDefault(x => string.Equals(x.HoldNo, h.HoldNo, StringComparison.Ordinal));
        if (target == null)
        {
            SetStatus("那张单不在了（可能已被取走或删除），本单没动。", false);
            RefreshCartTabs();
            return;
        }
        RecallHeldOrder(target, pick);
        RefreshCartTabs();
    }

    /// <summary>开一张新单：当前本单非空先挂起，再清空开空白单。</summary>
    private void NewCartTab()
    {
        // 空车点「＋ 新单」本来就没任何可做的（没东西可暂存、开出来还是空白单）——
        // 但一动不动地返回，收银员只会觉得"点了没反应、功能没做"（需求方 2026-10-15 反馈）。
        // 必须给一句明明白白的话，告诉他现在这样就已经是空白新单。
        if (_cart.IsEmpty)
        {
            SetStatus("本单已经是空白新单：直接录商品就行；要同时开多张单，先录商品再点「＋ 新单」。", true);
            return;
        }

        // v1.0.106：同时最多 MaxCarts(=5) 张购物车，超了直接拒并说清楚为什么
        int carts = 1 + HeldListSafe().Count;
        if (carts >= MaxCarts)
        {
            SetStatus($"最多同时开 {MaxCarts} 张购物车（现在已经是第 {carts} 张）：先把某张结算掉，或到「G 挂单 → 取单」把它取回来。", true);
            return;
        }
        HoldCurrentOrder(quiet: true);
        ClearOrder();
        SetStatus("已开新单（原本单已暂存到切换条，点对应标签可切回）。", true);
        RefreshCartTabs();
    }

    // ==================================================================
    //  商品查找（v93）
    // ==================================================================

    /// <summary>
    /// 底栏「F 商品」→ 弹出商品查找窗（顶部搜索框 / 结果列表 / 最底一行关闭）。
    ///        v1.0.105：中间那块触摸键盘已删，输入交给系统 / 第三方键盘。
    /// 选中一件商品 → 直接录进本单。
    /// </summary>
    private void BarGoodsBtn_Click(object sender, RoutedEventArgs e)
    {
        SetWorkPanel(false);   // v1.0.106：工作台铺满整屏，点了入口先回收银台
        if (BlockedBySplit()) return;

        if (_products.Count == 0)
        {
            SetStatus("本机还没有商品档案：先到「W 工作台 → 同步商品」拉一次，或到后台「线下商品」建档。", false);
            FocusMain();
            return;
        }

        var dlg = new GoodsSearchDialog(_products) { Owner = this };
        if (dlg.ShowDialog() == true && dlg.Picked != null) PickAdd(dlg.Picked);   // 查找窗里点中的也算「点选」，称重/计件要问数
        else
        {
            SetStatus("已关闭商品查找", true);
            FocusMain();
        }
    }

    /// <summary>底栏「W 工作台」→ 展开/收起工作台（收款记录 / 同步商品 / 同步设置 / 清除会员）。</summary>
    private void BarWorkBtn_Click(object sender, RoutedEventArgs e)
        => SetWorkPanel(WorkPanel.Visibility != Visibility.Visible);

    /// <summary>
    /// v1.7.11（需求方 2026-12-28）：工作台面板里的「模块导航」8 格。
    /// 这 8 个模块原来摆在登录后那张独立的工作台导航页（NavWindow）上，导航页已移除，
    /// 全部搬到收银台的「工作台」面板里 —— 登录直接进收银台，要干别的按 W 打开工作台。
    /// 已接入的直接调用收银台里现成的入口方法（跟点菜单里的按钮同一条路，权限/确认框不重写）；
    /// 没接入的不装样子，交给 <see cref="WorkModuleNotReady"/> 说清现状并给网页后台的出路。
    /// </summary>
    private void WorkModule_Click(object sender, RoutedEventArgs e)
    {
        var name = ((FrameworkElement)sender).Tag as string ?? "";

        // 收银结算 = 就是当前这一页：把工作台收起来即可（等同按 Esc）
        if (name == "收银结算") { SetWorkPanel(false); FocusMain(); return; }

        Action? handler = name switch
        {
            "会员管理" => () => IdentifyBtn_Click(this, new RoutedEventArgs()),
            "出入库"   => () => StockBizBtn_Click(this, new RoutedEventArgs()),
            "调价管理" => () => RepriceBtn_Click(this, new RoutedEventArgs()),
            "营业报表" => () => OpenRecordsBtn_Click(this, new RoutedEventArgs()),
            "系统设置" => () => SettingsBtn_Click(this, new RoutedEventArgs()),
            _          => null
        };

        if (handler == null) { WorkModuleNotReady(name); return; }

        SetWorkPanel(false);       // 工作台铺满整屏，先把收银台露出来再弹窗
        try { handler(); }
        catch (Exception ex)
        {
            FileLog.Device("工作台模块打开失败(" + name + ")", ex.Message);
            SetStatus("窗口没能打开：" + ex.Message, false);
            FocusMain();
        }
    }

    /// <summary>
    /// 工作台里还没做的模块（盘点业务 / 采购收货）：不装样子，说清楚现状，
    /// 并给一条能立刻干活的出路 —— 打开网页后台（那边功能是全的）。
    /// 这段逻辑原来在 NavWindow.TileNotReady_Click 里，导航页移除后原样搬过来。
    /// </summary>
    private void WorkModuleNotReady(string name)
    {
        if (name.Length == 0) name = "这个模块";
        var url = (AppConfig.Backend.Url ?? "").Trim();

        if (url.Length == 0)
        {
            ConfirmDialog.Info(this, name + "还没接入",
                name + "目前在 Windows 收银台上还没有页面。\n先去「连接后台」把后台地址配好，再用网页后台处理这类业务。",
                "收银结算不受影响，照常可以开单收款。");
            return;
        }

        var go = ConfirmDialog.Ask(this, name + "还没接入",
            name + "目前在 Windows 收银台上还没有页面；网页后台里这个功能是全的。\n要现在打开网页后台吗？",
            "打开网页后台", "先不打开",
            "网页后台：" + url);

        if (!go) return;

        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
        catch (Exception ex) { ConfirmDialog.Info(this, "打不开浏览器", "没能叫起系统浏览器：" + ex.Message, "", true); }
    }

    /// <summary>⑦ 底栏 / 工作台「H 兑奖」：判定交给并行同事的 PrizeFlow.Run，返回 null = 未中奖或取消。</summary>
    private void BarPrizeBtn_Click(object sender, RoutedEventArgs e)
    {
        SetWorkPanel(false);   // v1.0.106：工作台铺满整屏，点了入口先回收银台
        try
        {
            // PrizeFlow.Run 的契约：中奖时已在购物车按规则备好奖品行，返回 PrizeResult（含 RuleText 规则文案）；
            //   这里只提示规则、并走现有结算通道把奖品入账（与扫码/手输商品同一通道，不另开逻辑）。
            var r = PrizeFlow.Run(this, _ui);
            if (r == null) return;

            if (!string.IsNullOrEmpty(r.RuleText)) SetStatus(r.RuleText, true);
            if (!_cart.IsEmpty) OpenCheckout();   // 奖品已入车 → 确认收款入账
            else FocusMain();
        }
        catch (Exception ex)
        {
            SetStatus("兑奖出错：" + ex.Message, false);
        }
    }

    /// <summary>
    /// 把兑奖算出来的那一行放进本单（兑奖窗只负责算钱，入车由主界面走正常通道）。
    ///
    /// 为什么不直接 AddToCart(档案商品)：兑奖的应付金额是**规则算出来的**，
    /// 跟档案零售价不是一回事（买一赠一是 0 元、第二瓶半价是半价）。
    /// 所以这里造一份"按兑奖价定价"的商品副本进车 —— 走的仍然是扫码/手输那条
    /// 加购通道，日志、提示音、合计全都照常，不另开一条没人维护的旁路。
    ///
    /// ★ 摆拍时（ShotDefaults）不进车，免得自检往本单里塞假行。
    /// </summary>
    internal void AddPrizeToCart(PrizeResult r)
    {
        try
        {
            if (r == null || UiSettings.ShotDefaults) return;

            var code = (r.Barcode ?? "").Trim();
            var src = AppDb.GetAllProducts().FirstOrDefault(p =>
                string.Equals((p.Barcode ?? "").Trim(), code, StringComparison.Ordinal)
                || string.Equals((p.Sku ?? "").Trim(), code, StringComparison.Ordinal));

            if (src == null) { SetStatus("兑奖商品不在本机档案里，请先同步数据", false); return; }

            var priced = new Product
            {
                Sku = src.Sku,
                Barcode = src.Barcode,
                Name = src.Name,
                ShortName = src.ShortName,       // v1.0.53 补：漏了会显示全名，跟正常销售不一致
                PriceSale = r.Price,           // ★ 按兑奖规则定价
                PriceCost = src.PriceCost,
                CatId = src.CatId,
                CatName = src.CatName,
                Supplier = src.Supplier,
                Unit = src.Unit,
                Spec = src.Spec,
                Status = src.Status,
                Life = src.Life,
                IsPrize = true,
                PrizeRule = src.PrizeRule,
                PrizeParam = src.PrizeParam,
            };

            AddToCart(priced, askPriceIfZero: false);
        }
        catch (Exception ex)
        {
            FileLog.Device("兑奖入单失败", ex.Message);
            SetStatus("兑奖入单出错：" + ex.Message, false);
        }
    }

    /// <summary>工作台「取单」：打开挂单列表，挑一张加载回本单（与底栏挂单按钮的取单侧同一入口）。</summary>
    private void TakeOrderBtn_Click(object sender, RoutedEventArgs e)
    {
        SetWorkPanel(false);   // v1.0.106：工作台铺满整屏，点了入口先回收银台
        try
        {
            OpenHoldList();
        }
        catch (Exception ex)
        {
            SetStatus("取单出错：" + ex.Message, false);
        }
    }

    /// <summary>
    /// 截图自检（v98）：① 「更多」面板点动作后是不是自动收起；② 「挂单」按钮的分支判定。
    ///
    /// 为什么用自检而不是截图：这两件事都是"点一下之后发生了什么"。
    ///   · 面板收没收起，在截图上要靠找面板那块像素才能判，不稳；
    ///   · 挂单分支一旦真跑就会往需求方机器的挂单表里写数据 —— 验收绝不能干这事。
    /// 所以：面板这块真调一次那个包装函数（面板里每个按钮都走它），
    ///      挂单这块直接调 <see cref="DecideHoldClick"/> 纯函数把五种组合过一遍。
    /// 结果写进 _selfcheck.txt，由校验脚本断言（见 _v98_check.py）。
    /// </summary>
    internal string ShotSelfCheck()
    {
        var sb = new System.Text.StringBuilder();

        // ---- ① 「更多」面板：动作一跑，面板就得收 ----
        try
        {
            SetMorePanel(true);
            bool opened = MorePanel.Visibility == Visibility.Visible;

            bool bizRan = false;
            InvokeMoreAction((s, e) => { bizRan = true; }, this, new RoutedEventArgs());

            sb.AppendLine("more.opened=" + opened);
            sb.AppendLine("more.action_ran=" + bizRan);
            sb.AppendLine("more.closed=" + (MorePanel.Visibility != Visibility.Visible));
            sb.AppendLine("more.catcher_hidden=" + (MoreCatcherLeft.Visibility != Visibility.Visible));
        }
        catch (Exception ex)
        {
            sb.AppendLine("more.error=" + ex.Message);
        }

        // ---- ② 「挂单」按钮的六种状态 ----
        void Line(string tag, bool empty, bool split, int held)
            => sb.AppendLine(tag + "=" + DecideHoldClick(empty, split, held));

        Line("hold.cart_has_goods", false, false, 0);           // 有货（没挂单）→ 直接挂
        Line("hold.cart_has_goods_held", false, false, 3);      // 有货就算有挂单也一样 → 直接挂
        Line("hold.empty_one_held", true, false, 1);            // v106：空车 + 只有一张 → 自动加载回购物车
        Line("hold.empty_with_held", true, false, 2);           // 空车 + 两张以上 → 开列表挑
        Line("hold.empty_no_held", true, false, 0);             // 空车 + 没挂单 → 只提示
        Line("hold.splitting", false, true, 0);                 // 拆分收款中 → 拦住
        Line("hold.splitting_empty", true, true, 5);            // 拆分收款中（空车也一样）→ 拦住

        // ---- ③ v106：取单回来默认选中「最后一条商品」 ----
        // 为什么真走一遍 Capture → Restore，而不是只断言"代码里写了 LastLineId"：
        //   Restore 会给每一行**重新发行号**，"最后一行"的行号是重排之后算出来的。
        //   只读常量证明不了"重排之后还指得对"—— 这条才是收银员按删除时真正命中的那一行。
        try
        {
            var empty0 = new Cart();
            sb.AppendLine("recall.lastline.empty=" + LastLineIdOf(empty0));   // 空车 → -1（不选中）

            var src = new Cart();
            src.AddOrMerge(new Product { Sku = "V106A", Barcode = "690000000001", Name = "测试甲", PriceSale = 1.00m }, 1m);
            src.AddOrMerge(new Product { Sku = "V106B", Barcode = "690000000002", Name = "测试乙", PriceSale = 2.00m }, 1m);
            src.AddOrMerge(new Product { Sku = "V106C", Barcode = "690000000003", Name = "测试丙", PriceSale = 3.00m }, 3m);

            var snap = HoldStore.Capture(src, null, "V106T");
            var back = new Cart();
            HoldStore.Restore(back, snap);

            var lastId = LastLineIdOf(back);
            var tail = back.Lines[back.Lines.Count - 1];
            sb.AppendLine("recall.lastline.count=" + back.LineCount);
            sb.AppendLine("recall.lastline.id=" + lastId);
            sb.AppendLine("recall.lastline.name=" + tail.Name);
            sb.AppendLine("recall.lastline.is_sel=" + (lastId == tail.Id));
            sb.AppendLine("recall.lastline.qty=" + Num.Fmt(tail.Qty));
        }
        catch (Exception ex)
        {
            sb.AppendLine("recall.error=" + ex.Message);
        }

        return sb.ToString();
    }

    /// <summary>截图自检用：只把底部状态栏写成「挂单成功」的样子（不挂单、不写库）。</summary>
    internal void ShotHoldSuccessStatus()
    {
        SetStatus("挂单成功：3 种商品 ￥25.50（未收款）。点底部「挂单」可查列表 / 取回来。", true);
        UpdateLayout();
    }

    /* ---------------- v100 扫码建档：问句文案（抽出来给截图/自检共用） ----------------
       抽成常量是有用意的：交付截图上的那句话，必须与收银员真机上看到的一字不差。
       以前把文案写死在弹窗调用里，截图那边只能另抄一份 —— 改一处忘一处，
       验收时"截图是对的、真机是旧的"，很难查。 */

    internal const string CreateAskTitle = "商品不存在";
    internal const string CreateAskYes = "是，现在建档";
    internal const string CreateAskNo = "不用（Esc）";
    internal const string CreateAskHint =
        "不想每次都被问，可以在「设置 → 收银习惯」里关掉「扫码建档」。";

    /// <summary>建档问句的正文（条码原样带进去，收银员好核对是不是扫错了）。</summary>
    internal static string CreateAskBody(string code) =>
        "本机的商品档案里没有这个条码：\n" + code +
        "\n\n是否现在就给它建档？建档以后这件货会直接录进本单，接着收款就行。";

    /// <summary>
    /// 截图演示用：造一个「顾客账单上会显示的商品名称」样例。
    /// 纯拼串，不碰购物车、不写库、不发请求 —— 只为了让收款弹窗那张截图有内容可看。
    /// </summary>
    internal static string ShotPaySubjectSample() => PaySubject.Build(new[]
    {
        new CartLine { Name = "康师傅红烧牛肉面 桶装", Price = 4.5m, Qty = 1m },
        new CartLine { Name = "可口可乐 330ml", Price = 3.0m, Qty = 2m },
        new CartLine { Name = "清风抽纸 3层", Price = 9.9m, Qty = 1m },
    });

    /// <summary>截图演示用：把工作台面板展开（只影响截图进程，不动任何数据）。</summary>
    internal void ShotShowWorkPanel()
    {
        SetWorkPanel(true);
        UpdateLayout();
    }

    /// <summary>截图演示用：把工作台左树切到指定分类（验证右侧卡片网格按分类过滤）。</summary>
    internal void ShotPickWorkCat(string header)
    {
        foreach (var rb in WorkNavHost.Children.OfType<RadioButton>())
        {
            if (rb.Content as string == header) { rb.IsChecked = true; break; }
        }
        UpdateLayout();
    }

    /// <summary>截图演示用：把工作台面板收起（截图 14 要拍干净的顶栏，别被上一个浮层挡着）。</summary>
    internal void ShotHideWorkPanel()
    {
        SetWorkPanel(false);
        UpdateLayout();
    }

    // ---------------- v104 截图 / 自检钩子（铺满整屏） ----------------

    /// <summary>自检用：等效点一下右上角 ☐ / ❐（铺满 ↔ 窗口），走真实那条路。</summary>
    internal void ShotToggleKiosk() => ToggleMaximize();

    /// <summary>自检用：窗口此刻的矩形（拿去和显示器整屏矩形比对，相等才叫"真的盖住任务栏"）。</summary>
    internal string ShotKioskText => $"{Left:0},{Top:0},{Width:0},{Height:0}";

    /// <summary>
    /// 自检 / 摆拍用（v1.0.35）：临时切一下「允许切换桌面」开关，验锁全屏 ↔ 可切桌面两条路。
    /// 只改内存里的这份设置，**不写 ui_settings.json**（摆拍模式本身也写不进去）。
    /// </summary>
    internal void ShotAllowDesktopSwitch(bool on) => _ui.AllowDesktopSwitch = on;

    // ---------------- v105 截图 / 自检钩子（左右互换 + 顶栏「更多」菜单） ----------------

    /// <summary>截图演示用：展开顶栏「更多」菜单（不点其中任何一项）。</summary>
    internal void ShotOpenTopMenu()
    {
        SetTopMenu(true);
        UpdateLayout();
    }

    /// <summary>
    /// 截图演示用：临时切到「购物车在左」。
    /// ⚠️ 只改本进程内存里的 _ui，**不 Save()** —— 需求方机器上的设置文件一根汗毛都不能动。
    /// </summary>
    internal void ShotCartLeftLayout()
    {
        SetTopMenu(false);
        _ui.CartOnLeft = true;
        ApplyPaneLayout();
        UpdateLayout();
    }

    /// <summary>截图演示用：切回「购物车在右」（默认）。</summary>
    internal void ShotCartRightLayout()
    {
        _ui.CartOnLeft = false;
        ApplyPaneLayout();
        UpdateLayout();
    }

    /// <summary>
    /// 自检用：主区两栏此刻的落位与宽度口径。
    /// 「换边有没有真换」「固定宽度挂在哪一栏」这些读 Grid 实际值才准 —— 光看图容易看走眼
    /// （内容位置对了、列宽没跟着换，图上一样"像"是对的）。
    /// </summary>
    internal string ShotPaneText =>
        $"cartOnLeft={(_ui.CartOnLeft ? "true" : "false")} goodsCol={Grid.GetColumn(GoodsPane)} cartCol={Grid.GetColumn(CartPane)} " +
        $"leftIsStar={(LeftCol.Width.IsStar ? "true" : "false")} rightIsStar={(RightCol.Width.IsStar ? "true" : "false")} " +
        $"cartWidth={(_ui.CartOnLeft ? LeftCol.Width.Value : RightCol.Width.Value):0} ctrlWidth={CtrlCol.Width.Value:0} " +
        $"ctrlIsFixed={(!CtrlCol.Width.IsStar ? "true" : "false")} splitterCount={Visuals<GridSplitter>(this).Count()} " +
        $"topMenu={TopMenuPanel.Visibility}";

    /// <summary>自检用：菜单里六项的文字（从 Tag 取，不解析视觉树），验证六项名称没跑偏。</summary>
    internal string ShotTopMenuItemsText =>
        string.Join(" / ", new[] { TopPwdBtn, TopAwayBtn, TopShiftBtn, TopMinBtn, TopSetBtn, TopAboutBtn }
            .Select(b => (b.Tag as string) ?? "?"));

    /// <summary>自检用：菜单展开后是不是整块都在窗口里（跑到屏幕外收银员就点不到了）。</summary>
    internal bool ShotTopMenuInside =>
        TopMenuPanel.Visibility == Visibility.Visible
        && TopMenuPanel.ActualWidth > 1
        && Canvas.GetLeft(TopMenuPanel) >= 0
        && Canvas.GetTop(TopMenuPanel) >= 0
        && Canvas.GetLeft(TopMenuPanel) + TopMenuPanel.ActualWidth <= ActualWidth
        && Canvas.GetTop(TopMenuPanel) + TopMenuPanel.ActualHeight <= ActualHeight;

    /// <summary>自检用：桌面悬浮块此刻是不是亮着（最小化后才该亮）。</summary>
    internal bool ShotFloatVisible => _floatIcon != null && _floatIcon.IsVisible;

    /// <summary>截图演示用：走一遍真实的"最小化"（会亮出桌面悬浮块）。</summary>
    internal void ShotMinimize() => HideToTray();

    /// <summary>
    /// v1.0.78：交班窗里的「最小化」按钮走这里 —— 和顶栏菜单那个「最小化」是同一条 HideToTray，
    /// 不另写一份（否则浮标有时出、有时不出）。交班不算数，本班继续计数。
    /// </summary>
    internal void MinimizeFromDialog() => HideToTray();

    /// <summary>截图演示用：把桌面悬浮块单独拍一张（它不在主窗口的视觉树里，得单独渲染）。</summary>
    internal FloatIconWindow? ShotFloatIconWindow => _floatIcon;

    /// <summary>截图演示用：把悬浮块摆到屏幕中部，方便截图。</summary>
    internal void ShotPlaceFloatCenter()
    {
        try
        {
            if (_floatIcon == null) return;
            var wa = SystemParameters.WorkArea;
            _floatIcon.Left = wa.Left + (wa.Width - _floatIcon.Width) / 2;
            _floatIcon.Top = wa.Top + (wa.Height - _floatIcon.Height) / 2;
            _floatIcon.UpdateLayout();
        }
        catch { }
    }

    /// <summary>把视觉树里某种类型的子孙全找出来（自检用）。</summary>
    private static IEnumerable<T> Visuals<T>(DependencyObject root) where T : DependencyObject
    {
        int n = VisualTreeHelper.GetChildrenCount(root);
        for (int i = 0; i < n; i++)
        {
            var child = VisualTreeHelper.GetChild(root, i);
            if (child is T t) yield return t;
            foreach (var d in Visuals<T>(child)) yield return d;
        }
    }

    /// <summary>截图演示用：把主界面从「最小化」叫回来（等价于点一下悬浮块）。</summary>
    internal void ShotRestore() => RestoreFromTray();

    /// <summary>
    /// 截图 / 自检用：**静默关掉**这个窗口，不弹「这一班交了没有」的退出确认（v88 的拦截），
    /// 并且**不把界面设置落盘**。
    ///
    /// 为什么必须这样：截图流程里连着开好几个 MainWindow，每个都弹一次退出确认就不像话了；
    /// 更要紧的是截图会把布局临时切成"购物车在左"，要是 Close 时走了
    /// ShutdownCleanup 的 _ui.Save()，需求方机器上的设置文件就被改成了购物车在左 —— 看一眼截图，
    /// 自己的收银台界面就翻了个个儿，这种"验证动作反过来污染真实环境"的事一次都不能有。
    /// 真机上没有任何地方调它（退出只能走顶栏「更多」菜单 / Alt+F4，都带确认）。
    /// </summary>
    internal void ShotForceClose()
    {
        _shotNoSave = true;
        _exitConfirmed = true;
        try { Close(); } catch { }
    }

    /// <summary>
    /// 截图演示用：把 WiFi 图标强行摆成「断网」态（只改这一屏的显示，不碰任何网络/数据）。
    /// 真机连通时很难截到断网图，所以留这个口子，让需求方能直接看到断网图标长什么样。
    /// </summary>
    internal void ShotShowWifiOffline()
    {
        SetWifi("Danger", true, "断网：会员服务器连不上（检查网线 / WiFi 与后台地址，点一下重测）");
        UpdateLayout();
    }

    /// <summary>展开 / 收起工作台（v1.0.106 起是**全屏**浮层：整屏盖住主界面）。</summary>
    private void SetWorkPanel(bool open)
    {
        var v = open ? Visibility.Visible : Visibility.Collapsed;
        MoreCatcherLeft.Visibility = v;
        MoreCatcherRight.Visibility = v;

        if (!open) { WorkPanel.Visibility = Visibility.Collapsed; FocusMain(); return; }

        MorePanel.Visibility = Visibility.Collapsed;      // 浮层互斥
        TopMenuPanel.Visibility = Visibility.Collapsed;   // 功能菜单也别叠在工作台上面
        WorkPanel.Visibility = Visibility.Visible;
        ShowWorkPanel();
        FocusMain();
    }

    /// <summary>
    /// 工作台每次打开都回到「全部」分类（右侧显示所有分组的入口卡片）。
    /// ⚠️ v1.0.106：面板已改成铺满窗口（宽高绑窗口 ActualWidth/ActualHeight），
    ///    所以这里不再算浮层坐标；原来按「W 按钮上方」摆位的那套逻辑已删。
    /// </summary>
    private void ShowWorkPanel()
    {
        if (WorkGroups == null) return;
        if (WorkNavAll != null) WorkNavAll.IsChecked = true;
        ApplyWorkFilter("all");
    }

    /// <summary>全屏工作台左上角「← Esc」返回按钮。</summary>
    private void WorkBackBtn_Click(object sender, RoutedEventArgs e) => SetWorkPanel(false);

    /// <summary>
    /// 左侧分类导航切换：按 Tag 决定右侧显示哪几组（"all" = 全显示）。
    /// ⚠️ 初始化时 XAML 里 WorkNavAll 自带 IsChecked=True，会先触发一次本事件，
    ///    那会儿 WorkGroups 还没建好，直接忽略（后面打开工作台时 ShowWorkPanel 会补一次）。
    /// </summary>
    private void WorkNav_Checked(object sender, RoutedEventArgs e)
    {
        if (WorkGroups == null) return;
        ApplyWorkFilter((sender as FrameworkElement)?.Tag as string ?? "all");
    }

    /// <summary>
    /// 按分类收放右侧的「组标题 + 卡片」。分类认的是**分组自己的 Tag**
    /// （日常 / 商品 / 库存账目 / 其他），不是单张卡片的 Tag。
    /// 组里一张卡都不剩时整组收起，不留空标题。
    /// ⚠️ 没权限的卡片（_workPermHidden）任何分类下都保持收起。
    /// </summary>
    private void ApplyWorkFilter(string cat)
    {
        foreach (var group in new[] { WorkGroupModules, WorkGroupDaily, WorkGroupGoods, WorkGroupStock, WorkGroupOther })
        {
            if (group == null) continue;

            bool inCat = cat == "all" || group.Tag as string == cat;
            bool any = false;

            foreach (var wrap in group.Children.OfType<WrapPanel>())
            foreach (var btn in wrap.Children.OfType<Button>())
            {
                bool allowed = !_workPermHidden.Contains(btn.Name);
                btn.Visibility = allowed && inCat ? Visibility.Visible : Visibility.Collapsed;
                if (btn.Visibility == Visibility.Visible) any = true;
            }

            group.Visibility = any ? Visibility.Visible : Visibility.Collapsed;
        }
    }

    /// <summary>从某个元素往下找它内部的 ScrollViewer（商品区滚动用）。</summary>
    private static ScrollViewer? FindScrollViewer(DependencyObject root)
    {
        if (root is ScrollViewer sv) return sv;
        int n = VisualTreeHelper.GetChildrenCount(root);
        for (int i = 0; i < n; i++)
        {
            var found = FindScrollViewer(VisualTreeHelper.GetChild(root, i));
            if (found != null) return found;
        }
        return null;
    }

    /// <summary>底栏「Enter 结算」/ 键盘 Enter → 弹「确认收款」窗（v102 起结算的唯一入口）。</summary>
    private void BarSettleBtn_Click(object sender, RoutedEventArgs e) => OpenCheckout();

    /// <summary>
    /// 把「更多」面板摆到「···更多」按钮的正上方展开（左边对齐按钮左边缘、底边贴按钮上边缘）。
    ///
    /// 为什么用代码算坐标：面板挂在最外层 Grid 上（要横向溢出到销售区上方），
    /// 位置得跟着操作栏实际宽度走 —— 收银员把操作栏拖宽了，面板也得跟着挪。
    /// 用 TranslatePoint 做坐标换算，分辨率/DPI 缩放都不用自己操心。
    /// </summary>
    /// <summary>
    /// 把「更多」面板摆到「···更多」按钮的**正上方**展开（左边对齐按钮左边缘、底边离按钮 8px）。
    ///
    /// 为什么用代码算坐标：面板挂在最外层 Grid 上（要横向溢出到销售区上方），
    /// 位置得跟着操作栏实际宽度走 —— 收银员把操作栏拖宽了，面板也得跟着挪。
    /// 用 TranslatePoint 做坐标换算，分辨率/DPI 缩放都不用自己操心。
    ///
    /// ⚠️ 三个必须这么写的地方（都踩过坑）：
    ///  ① 面板是 Visibility=Collapsed 起家的，展开瞬间一列 Actual* 还是 0 / 上一次的旧值。
    ///     必须**显式 Measure(带宽度约束、高度无限)**，并且尺寸优先取 DesiredSize。
    ///     只调 UpdateLayout 会拿到偏小的 ph → top 算得太低 → 面板直接压住「更多」按钮
    ///     → 展开之后再也点不回去（本轮实测现象：按钮点了没反应、面板收不起来）。
    ///  ② 高度约束必须是 PositiveInfinity，否则 WrapPanel 会被压扁、ph 又偏小。
    ///  ③ 摆完之后再做一次"绝不与按钮纵向重叠"的兜底校正。
    /// </summary>
    private void ShowMorePanel()
    {
        const double Gap = 8;          // 面板底边离按钮的间距

        MorePanel.Visibility = Visibility.Visible;

        // ① 显式量：宽度按窗口给足，高度不设限
        double limitW = Math.Max(200, ActualWidth - 40);
        MorePanel.Measure(new Size(limitW, double.PositiveInfinity));

        // 尺寸优先 DesiredSize（Measure 之后立刻可用），Actual 只在确实大于 0 时兜底
        double pw = MorePanel.DesiredSize.Width;
        double ph = MorePanel.DesiredSize.Height;
        if (pw < 1 && MorePanel.ActualWidth > 1) pw = MorePanel.ActualWidth;
        if (ph < 1 && MorePanel.ActualHeight > 1) ph = MorePanel.ActualHeight;
        if (pw < 1 || ph < 1) return;   // 真量不出来就不摆了（下次点击会重来）

        // 按钮在「浮层 Canvas」里的坐标
        // ⚠️ 必须 TranslatePoint 到 MoreLayer：
        //    以前是 TranslatePoint 到 Content(外层 Grid)，但面板位置是用 Margin 设的，
        //    Margin 相对的是**它自己的 Grid 单元格**，两者坐标系不同（差一个行偏移）
        //    → 算出来的 top 偏小、面板实际画得偏低，正好压住「更多」按钮 → 点开后按钮永久失效。
        //    改成 Canvas + Canvas.Top 后，定位和测量是同一个坐标系，不再需要任何补偿。
        var p = MoreBtn.TranslatePoint(new Point(0, 0), MoreLayer);
        double btnTop = p.Y;
        double btnBottom = p.Y + MoreBtn.ActualHeight;

        double left = p.X;
        double top = btnTop - Gap - ph;                     // 默认：面板贴在按钮正上方

        // 上面实在放不下 → 改放按钮下面
        if (top < 8) top = btnBottom + Gap;

        // 左边别跑出窗口
        double maxLeft = Math.Max(8, ActualWidth - pw - 12);
        if (left > maxLeft) left = maxLeft;
        if (left < 8) left = 8;

        // 底边别跑出窗口（放下面时可能超底）
        if (top + ph > ActualHeight - 50) top = Math.Max(8, ActualHeight - 50 - ph);

        // ③ 兜底：绝不允许面板与按钮纵向重叠 —— 重叠了按钮就被盖住，点不回去
        if (top < btnBottom && top + ph > btnTop)
        {
            double above = btnTop - Gap - ph;
            top = above >= 8 ? above : btnBottom + Gap;
        }

        Canvas.SetLeft(MorePanel, left);
        Canvas.SetTop(MorePanel, top);

        // 排查用：跑自动化验证时设 MILI_DEBUG_LAYOUT=1 就能看到实际摆位
        if (Environment.GetEnvironmentVariable("MILI_DEBUG_LAYOUT") == "1")
            Console.Error.WriteLine($"[MorePanel] btn={btnTop:0}..{btnBottom:0} ph={ph:0} pw={pw:0} " +
                                    $"-> top={top:0} bottom={top + ph:0} left={left:0} win={ActualWidth:0}x{ActualHeight:0}");
    }

    /// <summary>窗口尺寸变了，展开着的面板要跟着重新摆位（否则位置会飘）。</summary>
    private void RepositionMorePanel()
    {
        if (MorePanel.Visibility == Visibility.Visible) ShowMorePanel();
        // v1.0.106：工作台已改成铺满窗口（宽高绑着 ActualWidth/ActualHeight），
        //   尺寸一变自己就跟着变满，不用再摆位 —— 也别在这里调 ShowWorkPanel，
        //   那会把用户刚选好的分类重置回「全部」。
    }

    private void MoreCatcher_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        // 遮罩是两个浮层共用的，收起时两个都要关，别留下孤儿面板
        SetMorePanel(false);
        if (WorkPanel.Visibility == Visibility.Visible) SetWorkPanel(false);
        e.Handled = true;
    }

    /// <summary>
    /// 结束本单：清空商品与金额，开始下一单。
    /// 拆分中的单据要先确认（避免误触把"已收了多少"的上下文清掉）；
    /// 已记账的收款记录一律保留（要退回请到「收款记录」里退款）。
    /// </summary>
    private void EndOrder()
    {
        CancelInput();

        // v94 收银日志：清空/结束本单 —— 有货没结账就整单抹掉，是最该留痕的动作之一
        // （商品明细、金额、改过价的行数全部记下来，事后能还原"这一单被扔掉了什么"）
        var clearLines = _cart.LineCount;
        var clearQty = _cart.TotalQty;
        var clearTotal = _cart.Total;
        var clearTicket = _ticketNo;
        var clearExtra = clearLines > 0 ? LogStore.CartJson(_cart, "被清空的本单") : "";
        var clearSummary = clearLines > 0
            ? $"清空本单：{clearLines} 种商品 · {Num.Fmt(clearQty)} 件 · 合计 {clearTotal:0.00} 元（未收款）"
            : $"结束拆分收款单：原应收 {_bill.OriginalDue:0.00}，已收 {_bill.Paid:0.00} 元（已收款不退回）";

        if (_bill.Active)
        {
            var paid = _bill.Paid;
            // v107：换掉系统 MessageBox —— 它样子是十年前的系统窗，跟收银台一点不像，
            // 而且自渲染截图拍不到（交付图上永远缺这一步）。改用工程自绘的 ConfirmDialog。
            // （拆分单里已有收了款的钱，这层确认保的是钱，不随「清空不弹窗」取消）
            var ok = ConfirmDialog.Ask(this, "结束本单",
                $"本单是拆分收款单：应收 {_bill.OriginalDue:0.00} 元，已收 {paid:0.00} 元（已记账）。\n"
                + "结束本单只清空界面上的商品与金额，已收款项仍保留在「收款记录」中；\n"
                + "如需退回请到收款记录里退款。",
                "结束本单", "再想想",
                "拆分单的已收款不会因为结束本单而消失。");
            if (!ok) { FocusMain(); return; }

            _bill.Reset();
            _partLabels.Clear();
        }
        else if (!_cart.IsEmpty)
        {
            // v1.0.45（需求方 2026-09-24）：购物车清空**不再弹确认窗**，只看权限——
            //   · 有权限（CartClear，2026-12-15 从 RemoveItem 拆成独立细项）：直接清，播一声「叮」；
            //   · 没权限：弹「权限验证」，输有权限的账号密码（或授权码）→ 通过后自动清。
            if (!RequirePerm($"清空购物车（{_cart.LineCount} 种商品 · 合计 {_cart.Total:0.00} 元，未收款）",
                    p => p.CartClear))
            {
                FocusMain();
                return;
            }
        }
        else
        {
            return;   // 本来就是空单，不必打扰
        }

        ClearOrder();
        Voice.AddOk();   // 清空音效：一声「叮」表示动作完成（内部吞异常，不影响流程）
        SetStatus(clearSummary, true);
        FocusMain();
    }

    private void ClearOrder()
    {
        _cart.Clear();
        _ticketNo = "";
        _saleItemsSaved = false;
        CancelInput();
        RefreshCart(-1);
        UpdateSplitBar();
    }

    // ---------------- 会员 ----------------

    // 硬件读卡器（串口/HID）读到后触发，直接识别，不弹窗
    private void OnHardwareCardRead(string code) => IdentifyMember(code);

    /// <summary>
    /// 点左下角「M 会员」卡（或「更多 → 会员查询」）→ 弹会员查询窗。
    ///
    /// v102 起这个窗还包办「新增」：卡号查不到时，窗里直接出现「新增会员」按钮，
    /// 填完保存就把新会员带回来、自动绑到本单 ——
    /// 收银员不用先去别处建档再回来重扫一次（Linyi 2026-09-21 的流程）。
    /// </summary>
    private void IdentifyBtn_Click(object sender, RoutedEventArgs e)
    {
        // 会员识别/查询独立权限（pos:member:query）：会员卡上带余额与手机号，属于顾客隐私。
        if (!RequirePerm("会员识别查询", p => p.MemberQuery)) { FocusMain(); return; }
        var dlg = new MemberDialog { Owner = this };
        if (dlg.ShowDialog() == true && dlg.Found != null)
        {
            ApplyMember(dlg.Found);
            SetStatus($"已识别会员：{MemberSummary(dlg.Found)}", true);
        }
        FocusMain();
    }

    /// <summary>识别会员条码卡：按配置的来源（服务器接口 / 本机库）查会员（读卡器 / 新增会员后调用）。</summary>
    private async void IdentifyMember(string rawCode)
    {
        var code = BarcodeCardReader.Normalize(rawCode);
        if (code.Length == 0) { SetStatus("请输入或扫描会员条码卡", false); FocusMain(); return; }

        var store = MemberStore.Current;
        SetStatus("正在查询会员…", true);
        var r = await Task.Run(() => store.Get(code));   // 远程查询放后台，避免界面卡住

        if (r.Ok && r.Found && r.Member != null)
        {
            ApplyMember(r.Member);
            SetStatus($"已识别会员：{MemberSummary(r.Member)}", true);
        }
        else
        {
            ClearMember();
            SetStatus(r.Ok
                ? $"会员不存在（{code}）—— 点左下角「M 会员」可当场新增建档"
                : r.Message, false);
        }
        RefreshStatusBar();   // 识别即顺带刷新 WiFi 状态（Get 已更新 ServerOnline）
        FocusMain();
    }

    /// <summary>
    /// 把会员信息刷到左下角那张 **M 会员卡** 上。
    ///
    /// v102 之前会员信息占着购物车顶上一条（一张卡 + 识别/新增/充值三个按钮），
    /// 又占地又和「商品录入区」抢地盘。现在整块删掉，信息收到左下角这张卡上：
    /// 会员名 / 手机号（中间四位打星）/ 余额 / 积分，另加卡号小字。
    /// 「充值 · 清除」两个小按钮只在识别到会员时才现身 —— 没会员时它们没意义。
    /// </summary>
    private void ApplyMember(Member m)
    {
        if (MemberInfoBox == null) { _currentMember = m; return; }   // 构造期早调，控件还没建好

        _currentMember = m;

        MemberIdleBox.Visibility = Visibility.Collapsed;
        MemberInfoBox.Visibility = Visibility.Visible;
        MemberActBox.Visibility  = Session.Perms.MemberRecharge ? Visibility.Visible : Visibility.Collapsed;

        // v1.0.39：识别到会员后卡片回中性底色 —— 会员名/余额/积分是深色系字，
        // 压在金色待识别底上会看不清；金色只留给「待识别」状态。
        MemberCard.SetResourceReference(System.Windows.Controls.Border.BackgroundProperty, "BgInset");
        MemberCard.SetResourceReference(System.Windows.Controls.Border.BorderBrushProperty, "LineC");

        MemNameText.Text    = string.IsNullOrEmpty(m.Name) ? m.CardNo : m.Name;
        MemPhoneText.Text   = MaskPhone(m.Phone);
        MemLevelText.Text   = (m.Level ?? "").Trim();
        MemBalanceText.Text = $"余额 {m.Balance:0.00} 元";
        MemPointsText.Text  = $"积分 {m.Points}";
        // v1.0.111：新建会员/共享会员常常没有实体卡号，卡片上留一个「卡号 ｜」很难看 —— 没卡号就整行留空
        var cardShow = (m.CardNo ?? "").Trim();
        MemCardText.Text = cardShow.Length > 0 ? $"卡号 {cardShow}" : "";

        // v1.0.62（需求方）：识别到会员且本单有商品时，自动带出可用券 ——
        //   不用收银员再去点「用券」按钮，减少操作步骤。
        //   v1.0.98 改成「先查再弹」：名下没有能抵的券就不弹窗（详见 AutoShowCouponPicker）。
        //   用 Dispatcher.BeginInvoke 让会员信息先刷完再弹券窗，避免闪烁。
        if (_cart.LineCount > 0 && m.Status == 1)
        {
            Dispatcher.BeginInvoke(new Action(() => AutoShowCouponPicker(m.CardNo, m.ErpId)));
        }

        // v1.0.101：识别会员顺手拉一次积分抵现规则（后台线程，不卡界面）。
        //   拉到这里而不是等开结算窗：结算窗要拿它算「可用积分 / 可抵金额」，
        //   等开窗再拉，第一次开窗一定赶不上（HTTP 要时间）。
        if (m.ErpId > 0)
        {
            var mid = m.ErpId;
            Task.Run(() => PointRuleStore.RefreshQuiet(mid));
        }

        // v1.0.127：换会员 = 换推荐。副屏「猜您喜欢」按会员历史重拉一次
        //   （后台按他最近半年的购买频次 + 常买品类排）；散客（ErpId=0）就回到促销随机。
        //   走 SetMember 内部自己开后台线程，识别会员这条链不会被 HTTP 拖住。
        ScreenAdStore.SetMember(m.ErpId);
    }

    /// <summary>
    /// 会员识别成功后自动弹优惠券选择窗（v1.0.62 起）。
    ///
    /// ★ v1.0.98（需求方 2026-10-12）：**名下没有可用的券就不弹窗**。
    ///   以前是无条件弹：收银员每识别一个会员，都要多弹一次窗、再点一次「取消」，
    ///   截图里那个「名下没有可用券」的空页面就是这么来的。
    ///   现在先后台查一次（ERP 按本单明细逐张算好可抵额）：
    ///     一张都抵不了 → 只在状态栏报一句，不弹；
    ///     有能抵的     → 弹窗，并自动选中第 1 张可用的券。
    ///   查询走后台线程，不卡收银界面；摆拍模式 / 本机会员（没有 ERP 主键）不查不弹。
    /// </summary>
    private void AutoShowCouponPicker(string cardNo, long memberId)
    {
        if (_cart.IsEmpty) return;                   // 空单没有可抵的券
        if (UiSettings.ShotDefaults) return;         // 摆拍模式不连后台（截图要确定性）
        if (memberId <= 0) return;                   // 本机/散会员没有 ERP 主键，查不了券

        var lines = _cart.Lines.ToList();
        SetStatus("正在查询该会员的优惠券…", true);

        Task.Run(() =>
        {
            try { return CouponStore.List(memberId, lines); }
            catch { return new List<CouponInfo>(); }
        }).ContinueWith(t => SafeInvoke(() => ShowCouponPickerFor(cardNo, memberId, t.Result)));
    }

    /// <summary>
    /// 把后台线程的收尾动作丢回 UI 线程（v1.0.98）。
    /// 窗口正在关 / 进程正在退时 Dispatcher 可能已经排不进队 —— 那时候什么都不做就行，
    /// 别把异常甩到未观察任务里。
    /// </summary>
    private void SafeInvoke(Action act)
    {
        try { Dispatcher.Invoke(act); }
        catch { /* 界面没了，券窗不开也就不开了 */ }
    }

    /// <summary>查询结果回来后的开窗决策（v1.0.98）：没有可用券不弹，有就弹并自动选中。</summary>
    private void ShowCouponPickerFor(string cardNo, long memberId, List<CouponInfo> list)
    {
        if (list.Count == 0 || !list.Any(c => c.Usable))
        {
            if (list.Count == 0)
            {
                SetStatus("该会员名下没有优惠券", true);
            }
            else
            {
                var why = string.Join("；", list.Select(c => c.Reason)
                    .Where(r => r.Length > 0 && r != "可用").Distinct().Take(2));
                SetStatus($"该会员有 {list.Count} 张券但本单都用不了" + (why.Length > 0 ? $"（{why}）" : ""), false);
            }
            FocusMain();
            return;
        }

        // 优惠券核销独立权限（pos:coupon）：券是真金白银的让利，不能顺手就用掉。
        if (!RequirePerm("优惠券核销", p => p.Coupon)) { FocusMain(); return; }

        try
        {
            var dlg = new CouponPickerDialog(cardNo, _cart.Total, _cart.Lines.ToList(), _coupons, list, memberId)
            {
                Owner = this,
            };
            var ok = dlg.ShowDialog() == true;
            if (!ok || dlg.Picked == null) return;
            _coupons.Add(dlg.Picked);
            RefreshCart();
            SetStatus($"已应用券「{dlg.Picked.Name}」，抵 ¥{dlg.Picked.Amount:0.##}", true);
        }
        catch (Exception ex)
        {
            SetStatus("查询可用券失败：" + ex.Message, false);
        }
    }

    /// <summary>
    /// 购物车变了之后把「已经装不下的券」退掉（v1.0.98）。
    /// 删商品可能让应收掉到券额以下：那时 <see cref="DueAmount"/> 会被钳成 0、这单永远收不了款
    /// （主界面没有退券按钮，结算窗又进不去）。所以这里按「还装得下多少」从后往前丢，
    /// 状态栏说清楚丢了哪几张，不静默 —— 识别会员可以重新选券。
    /// </summary>
    private void TrimCouponsToDue()
    {
        if (_coupons.Count == 0) return;
        var total = _cart.Total;
        if (CouponCut <= total) return;

        var dropped = new List<UsedCoupon>();
        while (_coupons.Count > 0 && _coupons.Sum(c => c.Amount) > total)
        {
            var c = _coupons[_coupons.Count - 1];
            _coupons.RemoveAt(_coupons.Count - 1);
            dropped.Add(c);
        }
        if (dropped.Count > 0)
            SetStatus("购物车金额变了，已退出 " + dropped.Count + " 张券（"
                + string.Join("、", dropped.Select(c => c.Name)) + "）—— 重新识别会员可再选券", false);
    }

    /// <summary>
    /// 手机号中间打星（13312345678 → 133****5678）。
    ///
    /// Linyi 2026-09-21 明确要求：收银台就摆在柜台上，会员手机号整串亮着，
    /// 后面排队的人一眼全看走。11 位的按国内手机号老规矩打中间四位；
    /// 其它长度（固话 / 短号）同样抠中间四位，保证头尾都还认得出。
    /// </summary>
    internal static string MaskPhone(string phone)
    {
        var p = (phone ?? "").Trim();
        if (p.Length == 0) return "";
        if (p.Length <= 2) return p[0] + "*";

        if (p.Length == 11) return p.Substring(0, 3) + "****" + p.Substring(7);

        var head = Math.Min(4, p.Length - 5);
        if (head < 1) head = 1;
        var tail = p.Length - head - 4;
        if (tail < 1) { tail = 1; head = p.Length - 5; }
        if (head < 1) return p;
        return p.Substring(0, head) + "****" + p.Substring(p.Length - tail);
    }

    /// <summary>状态栏里那句「已识别会员：张小明 133****5678　余额 12.00 元　积分 30」。</summary>
    internal static string MemberSummary(Member m)
    {
        var name  = string.IsNullOrEmpty(m.Name) ? m.CardNo : m.Name;
        var phone = MaskPhone(m.Phone);
        return (phone.Length > 0 ? name + "  " + phone : name)
             + $"　余额 {m.Balance:0.00} 元　积分 {m.Points}";
    }

    private void ClearMemberBtn_Click(object sender, RoutedEventArgs e)
    {
        ClearMember();
        SetStatus("已清除会员：本单不再挂会员（会员档案没动）", true);
        FocusMain();
    }

    /// <summary>v1.0.62：点击积分文字，打开积分明细窗口。</summary>
    private void MemPointsText_Click(object sender, MouseButtonEventArgs e)
    {
        if (_currentMember == null) return;
        var dlg = new PointsTxnWindow(_currentMember) { Owner = this };
        dlg.ShowDialog();
    }

    private void ClearMember()
    {
        _currentMember = null;
        // v1.0.127：清会员 = 推荐回到散客档（促销池随机），不然副屏还推着上一位会员爱买的。
        ScreenAdStore.SetMember(0);
        // 构造期（ResetAfterPayment / RefreshCart）也会调到这儿，控件可能还没建好
        if (MemberIdleBox == null) return;

        MemberInfoBox.Visibility = Visibility.Collapsed;
        MemberActBox.Visibility  = Visibility.Collapsed;
        MemberIdleBox.Visibility = Visibility.Visible;

        // v1.0.39：清掉会员后卡片回金色待识别态
        MemberCard.SetResourceReference(System.Windows.Controls.Border.BackgroundProperty, "Gold");
        MemberCard.SetResourceReference(System.Windows.Controls.Border.BorderBrushProperty, "Gold");

        MemNameText.Text = MemPhoneText.Text = MemLevelText.Text = "";
        MemBalanceText.Text = MemPointsText.Text = MemCardText.Text = "";
    }

    private void RechargeBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_currentMember == null)
        {
            SetStatus("请先识别要充值的会员卡", false);
            FocusMain();
            return;
        }
        var dlg = new RechargeDialog(_currentMember) { Owner = this };
        if (dlg.ShowDialog() == true)
            IdentifyMember(_currentMember.CardNo);   // 重新拉一次，刷新余额
        FocusMain();
    }

    private void OpenRecordsBtn_Click(object sender, RoutedEventArgs e)
    {
        SetWorkPanel(false);   // v1.0.106：工作台铺满整屏，点了入口先回收银台
        // 单据查询独立权限（pos:order:lookup）：记录窗里带「退款/撤销」，等于半个钱箱钥匙。
        if (!RequirePerm("单据查询", p => p.Records)) { FocusMain(); return; }
        // 非模态：可常驻在旁，边收款边看记录/退款
        var win = new RecordsWindow();
        win.Owner = this;
        win.Show();
    }

    /// <summary>
    /// 工作台「收银日志」→ 本机操作日志窗（v94）。
    ///
    /// 为什么要给收银员也能看：一是断网时后台那份传不上去，本机这份是唯一凭据；
    /// 二是"我这一班动过什么"当面就能核对，比事后翻后台更服人。
    /// </summary>
    private void OpenLogBtn_Click(object sender, RoutedEventArgs e)
    {
        SetWorkPanel(false);
        var win = new CashierLogWindow { Owner = this };
        win.Show();
    }

    /// <summary>
    /// 交班对账（v84）：弹窗展示本班汇总 → 点钞填实点现金 → 确认后上报后台并开始下一班。
    /// 统计/上报/断网留底全在 <see cref="Data.ShiftReporter"/>。
    /// </summary>
    private void BtnShift_Click(object sender, RoutedEventArgs e)
    {
        SetMorePanel(false);          // 先收起「更多」面板，别让浮层压在弹窗上

        var dlg = new ShiftDialog { Owner = this };
        bool done = dlg.ShowDialog() == true;

        if (done)
        {
            // v1.0.72：交班完成 → 换人 / 退出（不是"提示一下就继续开着"）
            var quit = dlg.ShiftQuitRequested;
            FocusMain();
            App.AfterShift(quit);
            return;
        }

        SetStatus("交班未确认，本班继续计数", true);
        FocusMain();
    }

    // ---------------- 常用设置（需求方 v73） ----------------

    /// <summary>点「设置」/ 按 F1 → 常用设置弹窗（商品块大小 / 本单列宽 / 收银习惯）。</summary>
    private void SettingsBtn_Click(object sender, RoutedEventArgs e)
    {
        SetWorkPanel(false);   // v1.0.106：工作台铺满整屏，点了入口先回收银台
        OpenSettings();
    }

    /// <param name="gotoCategory">直接翻到某一页（"系统" / "打印" / "外观" …）；空 = 停在上次那页。</param>
    private void OpenSettings(string? gotoCategory = null)
    {
        // v1.0.17：把「这台机商品区最多几列几行」传给设置窗 —— 设置页里直接显示上限，
        // 填超了当场夹回来并说明原因（需求方：选 50×50 也得知道这台机到底能放多少）。
        GetGoodsGridLimits(out var maxCols, out var maxRows);
        SettingsDialog.LimitCols = maxCols;
        SettingsDialog.LimitRows = maxRows;

        var dlg = new SettingsDialog(_ui) { Owner = this };
        if (!string.IsNullOrEmpty(gotoCategory)) dlg.ShotGoto(gotoCategory);   // 「关于」入口直接落到系统页
        if (dlg.ShowDialog() == true)
        {
            ApplyUiSettings(dlg.Result);
            SetStatus($"设置已保存并生效（商品块 {_effGoodsW:0}×{_effGoodsH:0}，本单列宽 {_ui.ColName:0}/{_ui.ColPrice:0}/{_ui.ColQty:0}/{_ui.ColAmount:0}/{_ui.ColFlag:0}）", true);

            // v1.2.7：在设置里点了「修改密码 / 班中离机 / 交班」→ 设置窗先关掉，这里接着弹对应的窗
            switch ((dlg.PendingAction ?? "").Trim().ToLowerInvariant())
            {
                case "pwd":   TopPwdBtn_Click(this, new RoutedEventArgs()); break;
                case "away":  TopAwayBtn_Click(this, new RoutedEventArgs()); break;
                case "shift": TopShiftBtn_Click(this, new RoutedEventArgs()); break;
            }
        }
        FocusMain();
    }

    /// <summary>把设置套到界面上（列宽 / 字号 / 商品块尺寸 / 分栏宽度 / 快捷键提示），并落盘记住。</summary>
    private void ApplyUiSettings(UiSettings s)
    {
        _ui = s ?? new UiSettings();

        // v96：日志上传开关（「关 → 开」的这一刻记下起始时间并写回 _ui），必须在 Save 之前
        LogPrefs.Apply(_ui);
        _ui.Save();

        ApplyColumnWidths();
        ApplyPaneWidths();       // v77：购物车 / 操作栏宽度
        ApplyPaneLayout();       // v105：左右互换（购物车在左 / 在右）
        ShortcutHint.Visibility = _ui.ShowShortcutHint ? Visibility.Visible : Visibility.Collapsed;
        RefreshProductPanel();   // 商品块尺寸 / 显示项变了 → 重建一遍按钮

        // v1.0.17：行列数被本机屏幕压小了就明说一句（不然收银员以为设置没生效）
        if (!string.IsNullOrEmpty(_gridClampedTo))
            SetStatus($"这台机的商品区最多放 {_gridClampedTo}，已按最大值显示（设置里填的更大也放不下）", true);

        // 本机日志按新的保留天数清理一次（改小了立刻见效，别等下次开机）
        try
        {
            var days = _ui.LogKeepDays;
            System.Threading.Tasks.Task.Run(() => { try { FileLog.Cleanup(days); } catch { } });
        }
        catch { }

        // ⑥ 快捷键设置改完回来（这里 s 就是最新设置）→ 字母徽标/文字立刻跟着变。
        RefreshHotkeyLabels();

        // v1.0.71：多购物车开关改完回来→切换条立刻显/隐并重建。
        RefreshCartTabs();

        // v1.0.66：顾客副屏按最新设置同步（开了没在跑就起一块、关了收掉、一直在跑只换配色）。
        // 放在这儿而不是设置窗里：这里是「设置已落盘」的唯一出口，副屏读的就是这份。
        try { App.SyncCustomerScreen(this, _ui); } catch { }

        // v1.0.103：UI 显示设置落盘后同步回 ERP（换机器登录也能拿到同样设置）
        try { Data.PosConfigStore.SaveFromUiSettings(_ui); } catch { }
    }

    /// <summary>⑥ 把界面上所有字母徽标/文字刷成当前快捷键设置（加载完 + 设置返回后各调一次）。</summary>
    private void RefreshHotkeyLabels()
    {
        try
        {
            // ⑥ 底栏：字母芯片（M/G/F/W/H + 结算键）
            SetKeyChip(MemberKeyText, HotKeys.Member);
            SetKeyChip(HoldKeyText, HotKeys.Hold);
            SetKeyChip(GoodsKeyText, HotKeys.Goods);
            SetKeyChip(WorkKeyText, HotKeys.Work);
            SetKeyChip(PrizeKeyText, HotKeys.Prize);
            if (SettleKeyText != null) SettleKeyText.Text = _ui.KeySettle;   // 结算键只可能是 Enter / 空格

            // v1.0.36（需求方 2026-09-23）：不启用快捷键时，按钮上只留功能名，**不带 M / G / Enter 这类提示**。
            ApplyHotkeyChipVisibility();

            // 工作台：图标 + 文字 + 字母徽标，用 LabelOf（"G 挂单" 式）
            if (WpHoldName != null) WpHoldName.Text = HotKeys.LabelOf(_ui, HotKeys.Hold);
            if (WpGoodsFindName != null) WpGoodsFindName.Text = HotKeys.LabelOf(_ui, HotKeys.Goods);
            if (WpPrizeName != null) WpPrizeName.Text = HotKeys.LabelOf(_ui, HotKeys.Prize);
        }
        catch { /* 标签刷不出来不影响收银 */ }
    }

    /// <summary>
    /// v1.0.36：快捷键没启用（或某功能根本没设键）时，把对应的字母芯片整块收起来。
    /// 需求方原话：「不启用快捷键，按钮的提示文字就删除，比如 M 会员，不启用快捷键，就只有会员两个字。」
    /// 芯片（MemberKeyText 等）在 XAML 里各自贴在一个 Border 里 —— 连 Border 一起收，
    /// 否则会留下一个空的金色圆角方块。
    /// </summary>
    private void ApplyHotkeyChipVisibility()
    {
        SetChipVisible(MemberKeyChip, HotKeys.Member);
        SetChipVisible(HoldKeyChip, HotKeys.Hold);
        SetChipVisible(GoodsKeyChip, HotKeys.Goods);
        SetChipVisible(WorkKeyChip, HotKeys.Work);
        SetChipVisible(PrizeKeyChip, HotKeys.Prize);
        SetChipVisible(SettleKeyChip, HotKeys.Settle);
    }

    /// <summary>键位提示容器整块显隐；没启用快捷键就收起来（按钮上只剩功能名）。</summary>
    private void SetChipVisible(System.Windows.FrameworkElement? chip, string id)
    {
        if (chip == null) return;
        chip.Visibility = HotKeys.HasChipHint(_ui, id) ? Visibility.Visible : Visibility.Collapsed;
    }

    /// <summary>⑥ 给一个字母芯片填当前生效的字母；关了字母键时先回退默认字母，避免空徽标。</summary>
    private void SetKeyChip(System.Windows.Controls.TextBlock? chip, string id)
    {
        if (chip == null) return;
        var l = HotKeys.LetterOf(_ui, id);
        if (l.Length == 0) l = HotKeys.DefaultOf(id);
        chip.Text = l;
    }

    /// <summary>
    /// 把设置里的列宽套到本单列表（GridViewColumn 不是可视元素，只能按下标取）。
    ///
    /// ★ v1.8.0 起下标整体后移一位：0 序号（新增） → 1 商品 → 2 单价 → 3 数量 → 4 金额 → 5 标记 → 6 条码。
    ///   序号列宽度固定 <see cref="NoColWidth"/>，不开放设置；关掉「显示序号列」时收成 0 隐藏。
    /// </summary>
    private void ApplyColumnWidths()
    {
        if (CartList.View is not GridView gv || gv.Columns.Count < 6) return;
        gv.Columns[0].Width = _ui.CartShowNo ? NoColWidth : 0;
        gv.Columns[1].Width = _ui.ColName;
        gv.Columns[2].Width = _ui.ColPrice;
        gv.Columns[3].Width = _ui.ColQty;
        gv.Columns[4].Width = _ui.ColAmount;
        gv.Columns[5].Width = _ui.ColFlag;
        // v1.0.45：条码列在末位（v1.8.0 起下标 6）。开关关了就把宽度收到 0（隐藏）
        if (gv.Columns.Count >= 7) gv.Columns[6].Width = _ui.CartShowBarcode ? _ui.ColBarcode : 0;
        CartList.FontSize = _ui.CartFontSize;
    }

    /// <summary>序号列固定宽度：三号字两位数字够用，再宽就白吃商品列的位次。</summary>
    private const double NoColWidth = 40;

    /// <summary>
    /// v1.0.16：购物车列宽自适应面板宽度。
    /// 为什么加：六列固定宽度加起来 484，而 1920 屏右侧「本单」面板只有 450 左右宽，
    /// 最右边的条码列被面板右边界裁掉半截（需求方 2026-12-18 截图能看到「00000」缺字）。
    /// 做法：条码列先保 110，名称列吃掉剩余宽度；实在不够再压条码列，最低只压到 70。
    /// 收银员在列头上手动拖过的宽度（设置里存的）仍然是优先值，这里只在**放不下**时才收。
    /// </summary>
    private void FitCartColumns()
    {
        if (CartList?.View is not GridView gv || gv.Columns.Count < 6) return;
        var avail = CartList.ActualWidth - 16;      // 行内 Padding 5,3 ×2 + 边框
        if (avail < 200) return;                    // 还没布局出来，等下次 SizeChanged

        // v1.8.0：序号列也吃宽度，先把它从可用宽度里扣掉再排其余列
        var noCol = _ui.CartShowNo ? NoColWidth : 0;
        var price = Math.Max(44, gv.Columns[2].Width > 1 ? gv.Columns[2].Width : _ui.ColPrice);
        var qty = Math.Max(38, gv.Columns[3].Width > 1 ? gv.Columns[3].Width : _ui.ColQty);
        var amt = Math.Max(50, gv.Columns[4].Width > 1 ? gv.Columns[4].Width : _ui.ColAmount);
        var flag = Math.Max(34, gv.Columns[5].Width > 1 ? gv.Columns[5].Width : _ui.ColFlag);
        var showBarcode = gv.Columns.Count >= 7 && _ui.CartShowBarcode;
        // ★ v1.0.24（需求方 2026-12-18「前面那么多 0 干啥」复查顺带修）：
        //   13 位厂家条码在 12.5 号字下要 ~100px 才不被切成「690000000...」。
        //   原来下限只保到 90 且优先压条码，13 位必断；现在条码列保 104，压宽度先压名称。
        var barcode = showBarcode ? Math.Max(104, Math.Min(200, _ui.ColBarcode)) : 0;
        var name = Math.Max(112, _ui.ColName);

        // ① 放得下 → 原样（收银员自己在设置里定的宽度优先）
        // ② 差一点点 → 先把「标记」列收掉（促销/折扣/赠品小标签，商品列里本来就有一模一样的一行）
        // ③ 还不行 → 先压名称（最低 112），条码列保 104；实在挤爆才动条码列
        if (noCol + name + price + qty + amt + flag + barcode > avail)
        {
            flag = 0;
            var total = noCol + name + price + qty + amt + barcode;
            if (total > avail)
            {
                var deficit = total - avail;
                var give = Math.Min(deficit, Math.Max(0, name - 112));
                name -= give;
                deficit -= give;
                if (deficit > 0) barcode = Math.Max(96, barcode - deficit);
            }
        }

        gv.Columns[0].Width = noCol;
        gv.Columns[1].Width = name;
        gv.Columns[5].Width = flag;
        if (gv.Columns.Count >= 7) gv.Columns[6].Width = showBarcode ? barcode : 0;
    }

    /// <summary>
    /// 把当前**实际**列宽记回设置：收银员直接在列头上左右拖过也能被记住
    /// （不用每次都进设置里填数字，拖一拖就行 —— 拖完下次开还是一样宽）。
    /// </summary>
    private void CaptureColumnWidths()
    {
        if (CartList.View is not GridView gv || gv.Columns.Count < 6) return;
        // v1.8.0：序号列宽度固定，不记（下标 0 是它）
        _ui.ColName = W(gv.Columns[1], _ui.ColName);
        _ui.ColPrice = W(gv.Columns[2], _ui.ColPrice);
        _ui.ColQty = W(gv.Columns[3], _ui.ColQty);
        _ui.ColAmount = W(gv.Columns[4], _ui.ColAmount);
        _ui.ColFlag = W(gv.Columns[5], _ui.ColFlag);
        // v1.0.45：条码列只在开着时记宽（关着记 0 会把设置洗成 0）
        if (gv.Columns.Count >= 7 && _ui.CartShowBarcode) _ui.ColBarcode = W(gv.Columns[6], _ui.ColBarcode);
    }

    /// <summary>列宽取值：没量到 / 异常值都视为"没动过"，沿用旧值。</summary>
    private static double W(GridViewColumn c, double fallback)
    {
        var v = c.Width;   // .NET 8 起 GridViewColumn.Width 就是 double
        return v > 1 && !double.IsNaN(v) && !double.IsInfinity(v) ? v : fallback;
    }

    // ---------------- v77：分栏宽度；v105：左右互换 ----------------

    /// <summary>
    /// 把设置里的分栏宽度套到主区 Grid 上。
    ///
    /// 购物车那一栏用**固定像素**（就是设置里的「销售区宽度」），商品区那栏吃剩余（`*`）
    /// —— 商品块要"能塞多少塞多少"，让它自适应才对。
    ///
    /// ★ v105：谁是"购物车那栏"取决于左右模式（_ui.CartOnLeft）：
    ///   购物车在右 → 右栏固定；购物车在左 → 左栏固定。设置项 SaleWidth 的语义始终是
    ///   「购物车 / 结算区的宽度」，换个边不用重新填数字。
    ///
    /// ⚠️ v105 起**不再有 GridSplitter**（需求方要求删掉那条竖线、快捷键条宽度锁死），
    ///   所以这里的宽度只有一个来源：设置里填的数字。
    /// </summary>
    private void ApplyPaneWidths()
    {
        double total = Math.Max(ActualWidth, Width);
        if (total <= 0) total = 1400;

        double sale = _ui.SaleWidth;
        double ctrl = _ui.CtrlWidth;

        // 左(20) + 购物车 + 空隙(8) + 快捷键条 + 商品区(min 280) + 右(20) ≤ 窗口宽
        double budget = total - 20 - 8 - 20 - 280;
        if (budget > 200 && sale + ctrl > budget)
        {
            double k = budget / (sale + ctrl);
            sale = Math.Max(320, sale * k);
            ctrl = Math.Max(70, ctrl * k);
        }

        var cartCol = _ui.CartOnLeft ? LeftCol : RightCol;    // 固定宽那一栏（购物车）
        var goodsCol = _ui.CartOnLeft ? RightCol : LeftCol;   // 吃剩余那一栏（商品区）

        cartCol.Width = new GridLength(sale);
        cartCol.MinWidth = 380;
        goodsCol.Width = new GridLength(1, GridUnitType.Star);
        goodsCol.MinWidth = 320;

        CtrlCol.Width = new GridLength(ctrl);   // v105：宽度锁死，界面上的分隔条已删
    }

    /// <summary>
    /// v105：左右两栏内容互换（购物车在左 / 在右）。
    ///
    /// 做法：两个大 Border（商品区 GoodsPane / 购物车 CartPane）本身不重建，
    /// 只改它们的 Grid.Column 与左右外边距 —— 里面的商品块、本单列表、合计全都不动，
    /// 所以切换是**纯搬家**：本单不清空、选中行不丢、滚动位置不跳。
    ///
    /// 为什么不让"宽的那栏"跟着位置走（左栏永远吃剩余）：那样切到购物车在左后，
    /// 商品区会被压到购物车那么窄（476），一屏放不下几个商品块。
    /// 这里的规则是**宽度跟着购物车走**，商品区永远吃剩余空间，两边模式手感一致。
    /// </summary>
    private void ApplyPaneLayout()
    {
        if (GoodsPane == null || CartPane == null) return;

        bool cartLeft = _ui.CartOnLeft;

        // v1.0.45：中间那条 8px 空白竖线列删了，右栏从 3 变 2
        Grid.SetColumn(GoodsPane, cartLeft ? 2 : 0);
        Grid.SetColumn(CartPane, cartLeft ? 0 : 2);

        // 外边距跟着换边：窗口左右各留 14 的呼吸位，贴着快捷键条的那一侧不留
        GoodsPane.Margin = cartLeft ? new Thickness(0, 12, 14, 12) : new Thickness(14, 12, 0, 12);
        CartPane.Margin = cartLeft ? new Thickness(14, 12, 0, 12) : new Thickness(0, 12, 14, 12);

        ApplyPaneWidths();
    }

    /// <summary>
    /// 把**实际**分栏宽度记回设置（退出时调）。
    /// v105 起界面上已经拖不动了（那条竖线删了），这里留着是为了：
    /// ① 快捷键条宽度若被代码改过，能记下真实值；② 以后若再加回拖动，不会漏记。
    /// </summary>
    private void CapturePaneWidths()
    {
        var cartCol = _ui.CartOnLeft ? LeftCol : RightCol;
        if (cartCol.Width.IsAbsolute && cartCol.Width.Value > 100) _ui.SaleWidth = cartCol.Width.Value;
        if (CtrlCol.Width.IsAbsolute && CtrlCol.Width.Value > 40) _ui.CtrlWidth = CtrlCol.Width.Value;
    }

    // ---------------- 官网后台同步：收银设置 / 商品档案 ----------------

    /// <summary>
    /// 底部版权（v86，需求方需求）：内容来自后台「参数设置 → 版权信息」，与登录页底部同源，
    /// 后台改一处、两个地方一起变（下次启动生效；点顶部「同步设置」当场生效）。
    ///
    /// 这里只放短版（© 年份 + 主体）—— 底栏还要留给状态消息和快捷键提示，
    /// 备案号、版本号、技术支持电话在「设置 → 关于本机」里有全的。
    /// </summary>
    private void ApplyCopyrightLine(BrandConfig? brand = null)
    {
        try
        {
            brand ??= MiLiCashier.Data.CashierConfigStore.Cached()?.Brand;

            var owner = brand?.Copyright ?? "";
            // v88：兜底不写死公司名 —— 取 BuildInfo.Publisher（= 版本配置.ini 的 publisher），
            //      需求方在后台没配版权信息时，显示的也是自家配置里那家公司。
            if (string.IsNullOrWhiteSpace(owner)) owner = BuildInfo.Publisher;

            CopyText.Text = "© " + DateTime.Now.Year + " " + owner.Trim();
        }
        catch
        {
            // 版权显示不出来不是什么大事，绝不能因此影响收银
            CopyText.Text = "";
        }
    }

    /// <summary>
    /// 把后台下发的营业参数落到本机（v1.0.36，需求方反复反馈的「小票打印没读取服务器参数」就是这里）。
    ///
    /// ★ 历史 bug：后台从 v1.0.15 起就在 api/cashier.php 里下发 biz 段，
    ///   但前台 CashierConfig 里没有这个字段 —— JSON 反序列化静默忽略多余字段，
    ///   于是后台改了「收款后自动打印小票」，收银台一点反应都没有。
    ///   现在补上 BizConfig 接收 + 这里落到 _ui。
    ///
    /// ★ 落地策略（很重要，不然会变成"每次同步都把用户本机选择覆盖掉"）：
    ///   后台的值是**店铺默认值**，只在本机用户没主动改过时才套用。
    ///   本机改过 → 尊重本机（收银员现场勾选最贴近实际）。
    /// </summary>
    private void ApplyBizCfg(BizConfig? biz)
    {
        try
        {
            if (biz == null) return;   // 老后台 / 没下发：保持本机设置不动

            // 折扣上限（后台 90 = 最多 9 折）
            if (biz.DiscountMax > 0 && biz.DiscountMax <= 100)
            {
                _discountMaxFromSrv = biz.DiscountMax;
            }

            // 收款后自动打印小票：本机没主动改过 → 用后台的
            if (!_ui.AutoPrintTouched && _ui.AutoPrintReceipt != biz.AutoPrint)
            {
                _ui.AutoPrintReceipt = biz.AutoPrint;
                _ui.Save();
            }

            // 抹零方式：后台口径只在"本机没改过"时生效
            var rm = (biz.RoundMode ?? "").Trim();
            if (!_ui.RoundTouched && rm.Length > 0)
            {
                var code = rm switch
                {
                    "fen"  => 1,     // 抹分（到角）
                    "jiao" => 2,     // 抹角（到元）→ 四舍五入到角
                    "yuan" => 3,     // 四舍五入到元
                    _      => 0,     // none = 不抹零
                };
                if (_ui.CashRounding != code)
                {
                    _ui.CashRounding = code;
                    _ui.Save();
                }
            }

            FileLog.Device("营业参数已应用",
                "自动打印=" + (_ui.AutoPrintReceipt ? "开" : "关")
                + " | 后台值=" + (biz.AutoPrint ? "开" : "关")
                + " | 本机改过=" + (_ui.AutoPrintTouched ? "是" : "否")
                + " | 折扣上限=" + _discountMaxFromSrv
                + " | 抹零=" + _ui.CashRounding);
        }
        catch { /* 营业参数落不下去不影响收款 */ }
    }

    /// <summary>
    /// 套用后台「设置中心 → 结算与抹零」的规则（v1.3.0）。
    /// 同样只在本机没主动改过（<see cref="UiSettings.RoundTouched"/> = false）时生效，本机改过就尊重本机。
    /// </summary>
    private void ApplyRoundingRule(RoundRule? rule)
    {
        try
        {
            if (rule == null || _ui.RoundTouched) return;
            var code = rule.LocalCode;
            var free = Math.Clamp(rule.Threshold, 0m, 9.99m);
            if (_ui.CashRounding == code && _ui.CashRoundingFree == free) return;
            _ui.CashRounding = code;
            _ui.CashRoundingFree = free;
            _ui.Save();
            FileLog.Device("抹零规则已应用",
                "后台=" + (rule.Text.Length > 0 ? rule.Text : ("mode " + rule.Mode))
                + " | 本机档位=" + code + " | 阈值=" + free);
        }
        catch { /* 抹零规则落不下去不影响收款 */ }
    }

    // ③ 原 SyncCfgBtn_Click / SyncGoodsBtn_Click 已随两个旧按钮一起删除；
    //   同步商品 + 同步设置合并为「同步数据」，改由 SyncDataBtn_Click 调并行同事的
    //   SyncService.RunSyncData（见下方）。这里不再保留任何死引用。

    /// <summary>③ 顶栏「同步设置」+ 工作台「同步数据」共用入口：拉取后台商品档案与付款方式开关。
    ///   交给并行同事的 <see cref="SyncService.RunSyncData"/> 统一处理，本方法只包 try/catch 兜底。</summary>
    private void SyncDataBtn_Click(object sender, RoutedEventArgs e)
    {
        SetWorkPanel(false);   // v1.0.106：工作台铺满整屏，点了入口先回收银台
        try
        {
            SyncService.RunSyncData(this, _ui);
        }
        catch (Exception ex)
        {
            SetStatus("同步数据失败：" + ex.Message, false);
        }
    }

    /// <summary>
    /// 同步数据跑完后由 <see cref="SyncService"/> 回调：把新配置 / 新商品真正落到界面上。
    ///
    /// 为什么做成 internal 让外部回调，而不是让 SyncService 直接改主界面私有字段：
    /// 付款方式开关、商品列表、支付通道都是主界面的状态，散在四个私有字段里，
    /// 外部挨个硬改迟早漏一处（历史上"付款方式少一个"就是这么来的）。
    /// 这里统一收口成一次刷新，同步之后界面与后台一定是一致的。
    /// </summary>
    internal void AfterSyncData()
    {
        try
        {
            var cfg = CashierConfigStore.Cached();
            if (cfg != null)
            {
                _methods = cfg.Methods ?? new MethodSwitches();
                if (!_methods.AnyOn) _methods = new MethodSwitches();   // 后台全关属于配置错误，兜底全开
                ApplyMethodSwitches(_methods);
                ApplyCopyrightLine(cfg.Brand);
                ApplyBizCfg(cfg.Biz);      // v1.0.36：营业参数（含「收款后自动打印小票」）
                // v1.3.0：抹零规则同样跟后台走（网络请求放后台线程，不卡界面）
                _ = Task.Run(() =>
                {
                    var r = CashierConfigStore.FetchRounding();
                    if (r != null) Dispatcher.Invoke(() => ApplyRoundingRule(r));
                });

                if (cfg.Jucaifu != null)
                {
                    AppConfig.ApplyRemote(cfg.Jucaifu, true);
                    _payment = PaymentService.CreateConfigured();   // 用新参数重建支付通道
                }
            }

            LoadProductsFromDb();
            RefreshStatusBar();
            RefreshHotkeyLabels();
            RefreshNoticeBadge();
            FocusMain();
        }
        catch (Exception ex)
        {
            FileLog.Device("同步后刷新失败", ex.Message);
        }
    }

    /// <summary>⑤ 刷新顶栏消息角标：未读数来自并行同事的 NoticeStore.Unread；&gt;0 显示，&gt;99 显示「99+」。</summary>
    private void RefreshNoticeBadge()
    {
        try
        {
            var n = NoticeStore.Unread;
            if (n <= 0)
            {
                MsgBadge.Visibility = Visibility.Collapsed;
                return;
            }
            MsgBadgeText.Text = n > 99 ? "99+" : n.ToString();
            MsgBadge.Visibility = Visibility.Visible;
        }
        catch (Exception ex)
        {
            SetStatus("读取消息数失败：" + ex.Message, false);
        }
    }

    /// <summary>v1.0.102：刷新今日经营概况标签（顶部 WhoText 旁边）。</summary>
    private void RefreshTodayLabel()
    {
        if (TodayText == null) return;
        var d = Data.TodayStore.Last;
        if (d == null)
        {
            TodayText.Text = "";
            return;
        }
        var net = d.SaleAmount - d.ReturnAmount;
        TodayText.Text = d.OrderCount > 0 ? $"今日 {d.OrderCount} 单  ¥{net:F2}" : "今日 0 单";
    }

    /// <summary>⑤ 顶栏铃铛：打开消息通知窗（并行同事 NoticeWindow.Open），回来刷新角标。</summary>
    private void TopMsgBtn_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            NoticeWindow.Open(this, _ui);
            RefreshNoticeBadge();
        }
        catch (Exception ex)
        {
            SetStatus("打开消息失败：" + ex.Message, false);
        }
    }

    // ---------------- 工作台浮层：商品 / 库存 / 收支（v110 需求方需求） ----------------
    // 四个入口都包死 try/catch：收银台绝不允许因为某个按钮崩掉（本项目血泪铁律）。
    // 出错只写设备日志 + 状态栏说人话，不让异常冒泡到界面。

    /// <summary>工作台「商品建档」→ 复用既有的 <see cref="ProductCreateDialog"/>（和后台一样填名称/条码/类别/售价/进价）。</summary>
    private void CreateGoodsBtn_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            SetWorkPanel(false);   // 收起浮层，别压在弹窗上（和其它入口一致）
            if (!RequirePerm("收银台快速建档", p => p.GoodsCreate)) { FocusMain(); return; }
            // 照既有扫码建档的写法传 owner + 类别/条码集合；空条码 = 让收银员当场手输。
            var dlg = new ProductCreateDialog("", ProductCats.Load(), AppDb.AllProductSkus()) { Owner = this };
            if (dlg.ShowDialog() == true && dlg.Created != null)
            {
                // ★ 2026-10-14 修：以前这里只刷界面 + 提示"已写进本机档案"，其实**什么都没写**
                //   （没 UpsertProduct、没排上传）—— 一关程序这件货就没了，后台也永远收不到。
                //   现在走和扫码建档完全相同的收尾（本机落地 + 排补传 + 留痕 + 后台推一次）。
                //   工作台里没有"本单"，所以 addToCart:false（不能顺手塞进收银员正在收的那一单）。
                SaveCreatedProduct(dlg.Created, dlg.NameFromLibrary, addToCart: false, how: "商品建档");
            }
            else
                SetStatus("已取消建档", true);
            FocusMain();
        }
        catch (Exception ex)
        {
            FileLog.Device("工作台「商品建档」按钮异常", ex.Message);
            SetStatus("建档窗口没能打开：" + ex.Message + "（不影响收款，可到后台建档）", false);
            FocusMain();
        }
    }

    /// <summary>工作台「调价」→ 选商品改最新零售价，本机立即生效并同步后台。</summary>
    private void RepriceBtn_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            SetWorkPanel(false);
            var d = new RepriceDialog(this);
            if (d.ShowDialog() == true && d.Changed)
            {
                LoadProductsFromDb();   // 改价本机立即生效，商品区同步
                SetStatus("已更新商品零售价，本机已生效并同步后台", true);
            }
            FocusMain();
        }
        catch (Exception ex)
        {
            FileLog.Device("工作台「调价」按钮异常", ex.Message);
            SetStatus("调价窗口没能打开：" + ex.Message, false);
            FocusMain();
        }
    }

    /// <summary>工作台「出入库报损」→ 入库/出库/报损；保存=草稿不动库存，审核才动库存。</summary>
    private void StockBizBtn_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            SetWorkPanel(false);
            var d = new StockBizDialog(this);
            if (d.ShowDialog() == true && d.Saved != null)
                SetStatus("出入库 / 报损已保存（草稿待审核，审核后才动库存）", true);
            FocusMain();
        }
        catch (Exception ex)
        {
            FileLog.Device("工作台「出入库报损」按钮异常", ex.Message);
            SetStatus("出入库窗口没能打开：" + ex.Message, false);
            FocusMain();
        }
    }

    /// <summary>
    /// 工作台「库存查询」→ 扫条码查后台实时库存（本店 / 全店 / 预警线）。
    /// 库存只在后台（本机档案不带库存），所以断网时窗口自己会给人话提示，这里不用额外拦。
    /// </summary>
    private void StockQueryBtn_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            SetWorkPanel(false);
            if (!RequirePerm("库存查询", p => p.StockView)) { FocusMain(); return; }
            new StockQueryDialog { Owner = this }.ShowDialog();
            FocusMain();
        }
        catch (Exception ex)
        {
            FileLog.Device("工作台「库存查询」按钮异常", ex.Message);
            SetStatus("库存查询窗口没能打开：" + ex.Message, false);
            FocusMain();
        }
    }

    /// <summary>
    /// 工作台「价签打印」（v1.0.46）：本机档案挑商品 → 排标签 → 系统打印机出签。
    /// 商品/设置全在本机与打印对话框里，这里只管开窗。
    /// </summary>
    private void PriceTagBtn_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            SetWorkPanel(false);
            new PriceTagDialog { Owner = this }.ShowDialog();
            FocusMain();
        }
        catch (Exception ex)
        {
            FileLog.Device("工作台「价签打印」按钮异常", ex.Message);
            SetStatus("价签打印窗口没能打开：" + ex.Message, false);
            FocusMain();
        }
    }

    /// <summary>工作台「收支」→ 记一笔收入或支出（现金为主），可选类型与支付方式。</summary>
    private void FinanceBtn_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            SetWorkPanel(false);
            var d = new FinanceDialog(this);
            if (d.ShowDialog() == true && d.Saved != null)
                SetStatus("收支已记一笔（本机留存，联网后同步后台）", true);
            FocusMain();
        }
        catch (Exception ex)
        {
            FileLog.Device("工作台「收支」按钮异常", ex.Message);
            SetStatus("收支窗口没能打开：" + ex.Message, false);
            FocusMain();
        }
    }

    /// <summary>
    /// 拉取后台收银设置：付款方式开关 + 巨彩付参数。
    /// 拉不到时用本机缓存，再没有就沿用 appsettings.json（绝不因此影响收款）。
    /// </summary>
    private async Task SyncConfigAsync(bool manual)
    {
        if (manual) SetStatus("正在同步后台收银设置…", true);

        // v1.0.20：先按门店编码校正「门店主键 + 出货仓」（老装机没有 storeId、仓库还写死总部仓）。
        // 静默、失败不影响后面；订单上报要靠这两个值才不会记到总部 000 去。
        try { await Task.Run(() => BackendActivator.HealStoreBinding()); } catch { }

        var cfg = await Task.Run(() => CashierConfigStore.FetchOrCached());
        if (cfg == null)
        {
            // v96 设备日志：取不到后台设置要留痕（现场"付款方式少了一个"多半是这里没取到）
            FileLog.Device("同步收银设置失败",
                "未取到后台收银设置（检查网络 / 后端地址），已沿用本机配置" + (manual ? "（手动点同步）" : "（启动自动）"));
            if (manual) SetStatus("未取到后台收银设置（检查网络 / 后端地址），已沿用本机配置", false);
            return;
        }

        _methods = cfg.Methods ?? new MethodSwitches();
        if (!_methods.AnyOn) _methods = new MethodSwitches();   // 后台全关属于配置错误，兜底全开
        ApplyMethodSwitches(_methods);
        ApplyCopyrightLine(cfg.Brand);   // v86：版权主体后台改完，点「同步设置」这里立刻跟着变
        ApplyBizCfg(cfg.Biz);            // v1.0.36：营业参数（含「收款后自动打印小票」）
        // v1.3.0：后台「结算与抹零」规则（独立接口，pay-method 里没有营业参数也能吃到）
        try { ApplyRoundingRule(await Task.Run(() => CashierConfigStore.FetchRounding())); } catch { }

        if (cfg.Jucaifu != null)
        {
            AppConfig.ApplyRemote(cfg.Jucaifu, true);
            _payment = PaymentService.CreateConfigured();   // 用新参数重建通道
        }
        RefreshStatusBar();

        if (manual)
        {
            var on = new List<string>();
            if (_methods.WeChat) on.Add("微信");
            if (_methods.AliPay) on.Add("支付宝");
            if (_methods.UnionPay) on.Add("银联");
            if (_methods.Aggregate) on.Add("巨彩付");
            if (_methods.Balance) on.Add("会员余额");
            if (_methods.Cash) on.Add("现金");
            SetStatus("已同步后台收银设置　可用方式：" + string.Join(" / ", on), true);
        }

        // v96 设备日志：同步成功也记一笔（付款方式开关 / 巨彩付参数被后台改过时，这里对得上账）
        try
        {
            var ons = new List<string>();
            if (_methods.WeChat) ons.Add("微信");
            if (_methods.AliPay) ons.Add("支付宝");
            if (_methods.UnionPay) ons.Add("银联");
            if (_methods.Aggregate) ons.Add("巨彩付");
            if (_methods.Balance) ons.Add("会员余额");
            if (_methods.Cash) ons.Add("现金");
            FileLog.Device("同步收银设置",
                (manual ? "手动" : "启动自动")
                + " | 可用方式=" + string.Join("/", ons)
                + " | 巨彩付参数=" + (AppConfig.JuCaiFuReady ? "已配置" : "未配齐（缺商户号 / 密钥）"));
        }
        catch { }

        FocusMain();
    }

    /// <summary>
    /// 拉取后台「线下商品」档案写进本机缓存。
    /// 拉不到 / 后台没升级 / 鉴权失败 → **保留本机上一次的档案**，只在手动同步时报错；
    /// 启动时的静默失败不弹红字，改用商品选择区那行"本机 N 个商品"让人一眼看出档案是不是空的。
    /// </summary>
    private async Task SyncGoodsAsync(bool manual)
    {
        if (manual) SetStatus("正在同步商品档案…", true);

        var r = await Task.Run(() => ProductStore.Sync(manual));

        if (r.Ok)
        {
            LoadProductsFromDb();
            if (manual) SetStatus(r.Msg, true);
            FocusMain();
            return;
        }

        // 失败：手动同步一定报出来（并弹窗给完整原因，状态栏一行写不下）；
        // 启动时的静默失败只在"本机一个商品都没有"时提醒，免得每次开机一片红字。
        if (manual)
        {
            SetStatus(r.Msg, false);
            MessageBox.Show(this, r.Msg, "同步商品档案失败", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
        else if (!ProductStore.HasLocalProducts())
        {
            SetStatus("还没有商品档案：点顶部「同步商品」从后台拉取（或到后台「线下商品」建档）；也可以先用「手动金额」收款", false);
        }

        FocusMain();
    }

    /// <summary>
    /// 后台付款方式开关的落地（v102 改）。
    ///
    /// 主界面上原来那排「现金付款 / 巨彩付 / 更多 ▾」按钮**整排删掉了** ——
    /// 结算统一走「Enter 结算」弹出的「确认收款」窗。所以这里不再需要显隐按钮，
    /// 只需要保证 <see cref="_methods"/> 是最新的：结算窗按它决定哪几格能点、
    /// 哪几格显示成「后台已关闭」。
    /// </summary>
    private void ApplyMethodSwitches(MethodSwitches m)
    {
        _methods = m ?? new MethodSwitches();
        // v1.0.34：付款方式列表同样跟着刷新（后台可自定义，含名称/顺序/币种）
        _channels = CashierConfigStore.Cached()?.Channels() ?? MethodSwitches.Channels(_methods);
        _channels = FilterChannelsLocal(_channels);

        // v1.2.2：付款方式一刷新就决定「太米积分」浮动钮露不露 —— 后台关掉太米，它就该消失
        try { RefreshTaimiQuick(); } catch { }
    }

    /// <summary>
    /// v1.0.19（需求方 2026-12-18）：付款方式按**本机实际情况**再筛一道，绝不让点不动的格子留在界面上。
    ///
    /// 两条规则，都是为了"防止空白记账"：
    ///  1) 走支付通道的方式（聚合收款 / 银联）在本机没配通道参数时**直接不出现** ——
    ///     以前它照样能点，点了要么报错要么被收银员当成"已收"，账就空了。
    ///  2) 微信 / 支付宝就是**记录收款码收款**（不接通道），默认关闭；
    ///     只有门店在「设置 → 移动支付」里手动勾开，才把这两格放出来。
    ///
    /// 筛完一个不剩时兜底给现金：宁可只留现金，也不能让结算窗空着没法收。
    /// </summary>
    internal static List<PayChannel> FilterChannelsLocal(List<PayChannel> src)
    {
        var list = new List<PayChannel>();
        foreach (var c in src ?? new List<PayChannel>())
        {
            if (c == null) continue;
            var key = (c.Key ?? "").Trim().ToLowerInvariant();

            /* ① 通道类：v1.2.3（需求方 2026-12-20）改法 —— 不再悄悄删掉，而是**标成不可用**。
               以前是 `if (!JuCaiFuReady) continue;`，两个坑：
                 · 出厂 appsettings 带巨彩**测试**参数，JuCaiFuReady 恒为 true，于是"没配好"的通道
                   照样出现在结算窗里，点一下就假成功、结算出票，钱一分没到；
                 · 真删掉时收银员只看到"这格没了"，不知道是自己没配参数，打电话来问"我的巨彩付呢"。
               现在统一交给 PayChannelGuard 判，判不可用的置灰 + 标「未配置」，点了给一句人话。
               v1.2.7：每次筛都**重新判一遍**（不再只判 c.Ready=true 的那些）。
                 以前后台标过一次未就绪，这格就永远翻不了身 —— 收银员在设置里补好参数回来，
                 还是灰的，只能重启程序，看着就是"配置了不生效"。 */
            if (c.IsAggregate || key == "unionpay" || key == "bank" || key.Contains("congming"))
            {
                // v1.2.8：把后台原值留一份，再改写 Ready/NotReadyWhy ——
                // 否则「后台停用」和「本机没配」混在一个字段里，本机补好参数也翻不回来。
                c.ReadyFromBackend ??= c.Ready;
                var ok = PayChannelGuard.Ready(c, out var why);
                c.Ready = ok;
                c.NotReadyWhy = ok ? "" : why;
            }

            // ② 微信 / 支付宝：纯记账，必须本机手动开
            if (key == "wechat" && !AppConfig.RecordPay.WeChat) continue;
            if (key == "alipay" && !AppConfig.RecordPay.AliPay) continue;

            list.Add(c);
        }
        if (list.Count == 0)
        {
            list.Add(new PayChannel { Key = "cash", Name = "现金", Kind = "cash", Currency = "CNY", Symbol = "¥", Recharge = true });
        }
        return list;
    }

    /// <summary>
    /// 本单「现金类」付款方式名集合。
    /// 后台允许把现金改名（如“现付”“老毛子”），所以判断“这一笔是不是现金”**不能写死“现金”两个字**。
    /// </summary>
    private HashSet<string> CashNameSet()
    {
        var set = new HashSet<string>();
        foreach (var c in _channels)
        {
            if (c != null && c.IsCash && !string.IsNullOrEmpty(c.Name)) set.Add(c.Name);
        }
        if (set.Count == 0) set.Add("现金");   // 后台没配现金时兼容老行为
        return set;
    }

    // ---------------- 收款 ----------------

    /// <summary>
    /// 本单当前应收：拆分中就是"剩余待收"，否则就是本单合计 − 券减。
    ///
    /// 拆分中不再减券：拆分账建账时（_bill.Begin）用的就是已经扣过券的应收，再减一次会重复抵扣。
    /// </summary>
    private decimal DueAmount
    {
        get
        {
            var v = _bill.Active ? _bill.Remaining : _cart.Total - CouponCut;
            return v < 0m ? 0m : v;
        }
    }

    // ---------------- 上一单提示（收款成功后铺在商品区，提醒找零） ----------------

    /// <summary>上一单摘要；null = 还没有可显示的上一单。</summary>
    private LastOrderSummary? _lastOrder;

    /// <summary>
    /// 记下刚收完的这一单，并刷新商品区的提示卡。
    ///
    /// ⚠️ 必须在 <see cref="ResetAfterPayment"/> **之后**调用（那里会把 _ticketNo 清掉），
    /// 所以小票号由调用方提前取好、当参数传进来。
    /// </summary>
    /// <param name="due">本单应收（现金就是取整后的现金应付，保证 实收 − 找零 = 应收 对得上）。</param>
    /// <param name="received">实收；非现金等于应收。</param>
    /// <param name="change">找零；非现金恒为 0。</param>
    /// <param name="tendered">是否顾客递了现钱（决定要不要突出显示找零）。</param>
    /// <param name="parts">拆分成几笔收完（1 = 一笔收清）。</param>
    private void ShowLastOrder(decimal due, decimal received, decimal change,
        string method, bool tendered, string ticket, int parts = 1)
    {
        _lastOrder = new LastOrderSummary(
            No: ticket, Time: DateTime.Now.ToString("HH:mm:ss"), Method: method,
            Due: due, Received: received, Change: change, Tendered: tendered, Parts: parts);

        // v1.0.20：本单已入本机账，顶部「今日」立刻反映，别等后台那 5 分钟一次。
        if (!UiSettings.ShotDefaults)
        {
            try { Data.TodayStore.AddLocal(due); } catch { }
            RefreshTodayLabel();
        }

        UpdateLastOrderPanel();
    }

    /// <summary>
    /// 同步「上一单」提示卡的显隐与内容。
    ///
    /// 只在【本单已清空】时显示：默认设置下收款成功后自动开下一单，商品区正好空着，
    /// 这块灰卡就顶在那儿提醒找零；商品一进车（<see cref="RefreshCart"/>）它立刻让位。
    /// 若门店关掉了"收款后自动开始下一单"（UiSettings.AutoClearAfterPay），
    /// 商品区还留着刚收的那单，就不显示（收银员正核对它，不能再盖一层）。
    /// </summary>
    private void UpdateLastOrderPanel()
    {
        // 构造函数早期 RefreshCart 就会跑到这里，此时控件字段还没赋值（v78 的教训）
        if (LastOrderPanel == null) return;

        if (_lastOrder == null || !_cart.IsEmpty)
        {
            LastOrderPanel.Visibility = Visibility.Collapsed;
            return;
        }

        var o = _lastOrder;
        LastOrderTitle.Text = $"上一单已完成 · {o.Time} · {o.Method}";

        // 找零是这块卡唯一要"喊"出来的东西（v1.0.71 参考行业主流支付成功页）：
        // 有零钱 → 大号绿字（主题键 PaySumPaid，双色主题各自成对配置），一眼看到该找多少钱；
        // 没零钱 → 小一号的暗字"无需找零"，别抢视线。
        // ⚠️ 颜色一律走主题字典 SetResourceReference，不写死 #RRGGBB（铁律：双色主题成对同名键）。
        var hasChange = o.Change > 0.005m;
        LastOrderChange.Text = hasChange ? $"找零 {o.Change:0.00} 元" : "无需找零";
        LastOrderChange.FontSize = hasChange ? 58 : 20;
        LastOrderChange.SetResourceReference(TextBlock.ForegroundProperty,
            hasChange ? "PaySumPaid" : "TxtOff");
        LastOrderChange.Margin = hasChange ? new Thickness(0, 10, 0, 10) : new Thickness(0, 8, 0, 6);

        var money = o.Tendered
            ? $"应收 {o.Due:0.00} 元 · 实收 {o.Received:0.00} 元"
            : $"收款 {o.Due:0.00} 元";
        if (o.Parts > 1) money += $" · 分 {o.Parts} 笔";
        if (o.No.Length > 0) money += $" · 单号 {o.No}";
        LastOrderDetail.Text = money;
        // 提示语也在这里给：XAML 里留空，否则面板还没显示 UIA 就能读到这行字（自动化断言会假绿）
        LastOrderTip.Text = "扫商品码 / 点右侧商品 即开始下一单";

        LastOrderPanel.Visibility = Visibility.Visible;
    }

    /// <summary>截图模式（App.RunShotMode）专用：造一单"应收 12 / 实收 20 / 找零 8"的现金收款提示。</summary>
    internal void ShotShowLastOrderSample()
        => ShowLastOrder(12.00m, 20.00m, 8.00m, "现金", true, "MT202609162200120001");

    /// <summary>
    /// 截图专用（v1.0.16，需求方 2026-12-18「18 行全叫杏鲍菇」复查）：
    /// 照公网那批档案摆车 —— **简称全是「杏鲍菇」**，全靠全名/规格区分。
    /// 购物车必须显示成「优选杏鲍菇 2.5kg」「本地杏鲍菇 500g」这种一眼能分清的名字。
    /// 只动内存，不写库。
    /// </summary>
    internal void ShotCartSameShortName()
    {
        _cart.Clear();
        void Add(string sku, string barcode, string name, string spec, decimal price)
            => _cart.AddOrMerge(new Product
            {
                Sku = sku, Barcode = barcode, Name = name, ShortName = "杏鲍菇",
                Spec = spec, Unit = "袋", PriceSale = price, CatName = "菌菇",
            });
        // ⚠️ v1.0.24（需求方 2026-12-18「称重商品不应该是 5 位条码吗？前面那么多 0 干啥」）：
        //   这一版摆拍数据原来把条码写成 "00000000257"（11 位、一串前导 0），
        //   需求方一看截图就以为系统在给条码补零 —— 其实真库里是 01701（5 位店内码）
        //   和 2000000000015（13 位厂家码），补零的是这行假数据，不是程序。
        //   现在按真实规则摆：散装称重 5 位店内码，预包装 13 位厂家条码。
        Add("00257", "6900000002571", "优选杏鲍菇 2.5kg", "2.5kg", 60.90m);
        Add("00258", "6900000002588", "本地杏鲍菇 500g", "500g", 16.90m);
        Add("00259", "00259", "有机杏鲍菇 散装", "散装", 24.90m);          // 称重：5 位店内码
        Add("00260", "6900000002601", "鲜采杏鲍菇 500g", "500g", 14.90m);
        RefreshCart();
        UpdateLayout();
    }

    /// <summary>
    /// 截图专用（v1.0.16）：照公网那批档案摆商品区 —— 名字长、带规格（「基地直供小白菜 500g」），
    /// 用来验证「名称一行 + 规格行完整露出来」不会互相压。只动内存，不写库、不联网。
    /// </summary>
    internal void ShotSeedGoodsWithSpec()
    {
        _products.Clear();
        void Add(string sku, string barcode, string name, string spec, string unit, decimal price, decimal member)
            => _products.Add(new Product
            {
                Sku = sku, SkuId = long.Parse(sku), Barcode = barcode, Name = name,
                ShortName = name.Substring(0, 3), Spec = spec, Unit = unit,
                PriceSale = price, PriceMember = member, CatName = "菌菇", CatId = 1,
                PriceMode = "weight", IsBulk = true,
            });
        // 条码按真实规则摆（同 ShotCartSameShortName）：散装称重 5 位店内码，预包装 13 位厂家条码
        Add("00257", "6900000002571", "优选杏鲍菇 2.5kg", "2.5kg", "袋", 60.90m, 57.90m);
        Add("00258", "6900000002588", "本地杏鲍菇 500g", "500g", "袋", 16.90m, 16.10m);
        Add("00259", "00259", "有机杏鲍菇 散装", "散装", "斤", 24.90m, 23.70m);
        Add("00260", "6900000002601", "鲜采杏鲍菇 500g", "500g", "袋", 14.90m, 14.20m);
        Add("00261", "6900000002618", "基地直供小白菜 500g", "500g", "袋", 4.90m, 4.60m);
        Add("00262", "6900000002625", "基地直供大白菜 5kg", "5kg", "袋", 59.90m, 56.90m);
        Add("00263", "6900000002632", "精品白玉菇 150g", "150g", "盒", 19.90m, 18.90m);
        Add("00264", "00264", "散装金针菇", "散装", "斤", 10.90m, 0m);
        _catFilter = "";
        _search = "";
        RefreshProductPanel();
        UpdateLayout();
    }

    /// <summary>
    /// 截图专用（v1.0.106，需求方 2026-10-15「多购物车也没实现」复查）：
    /// 打开多购物车开关 + 摆一单样品 → 切换条真的显出来（本单 / 暂存N / ＋ 新单）。
    /// 只动内存（_ui 开关 + 购物车），不写本地库、不落盘 —— 拍完调 <see cref="ShotHideCartTabs"/> 还原。
    /// </summary>
    internal void ShotShowCartTabs()
    {
        _ui.MultiCartOn = true;
        _cart.Clear();
        _cart.AddOrMerge(new Product
        {
            Sku = "010001", Barcode = "6901234567890", Name = "可口可乐 330ml",
            PriceSale = 3.50m, Unit = "瓶", Spec = "330ml", CatName = "饮料",
        }, 2m);
        _cart.AddOrMerge(new Product
        {
            Sku = "020001", Barcode = "6902345678901", Name = "康师傅红烧牛肉面 桶装",
            PriceSale = 4.50m, Unit = "桶", CatName = "方便食品",
        });
        RefreshCart();
        RefreshCartTabs();
        UpdateLayout();
    }

    /// <summary>截图专用：把多购物车开关还原成关（切换条收回），避免影响后面几十张图。</summary>
    internal void ShotHideCartTabs()
    {
        _ui.MultiCartOn = false;
        RefreshCartTabs();
        UpdateLayout();
    }

    /// <summary>
    /// 截图演示用：先清空购物车、造三行商品，再绑一位会员 ——
    /// 一次拍全「购物车 + 左下角 M 会员卡已绑定（会员名/手机打星/余额/积分）」。
    /// 只动内存（购物车 / 当前会员两个字段），不写本地库、不上传后台。
    /// </summary>
    /// <summary>
    /// v106 截图用：把本单摆成「刚从挂单取回来」的样子 —— 三条商品，**默认选中最后一条**。
    ///
    /// 刻意走真代码路径：Capture → Restore → RefreshCart(LastLineId())，
    /// 也就是 <see cref="RecallHeldOrder"/> 里那两步（Restore 会**重新发行号**，
    /// 所以"最后一条"的行号必须在重排之后再算 —— 这正是要拍给人看的地方）。
    /// 只是不去动挂单表、不查会员，免得截图污染需求方机器上的真实数据。
    /// </summary>
    internal void ShotCartAfterRecall()
    {
        var src = new Cart();
        src.AddOrMerge(new Product
        {
            Sku = "010001", Barcode = "6901234567890", Name = "可口可乐 330ml",
            PriceSale = 3.50m, Unit = "瓶", Spec = "330ml", CatName = "饮料",
        });
        src.AddOrMerge(new Product
        {
            Sku = "010002", Barcode = "6901234567891", Name = "农夫山泉 550ml",
            PriceSale = 2.00m, Unit = "瓶", Spec = "550ml", CatName = "饮料",
        }, 2m);
        src.AddOrMerge(new Product
        {
            Sku = "020001", Barcode = "6902345678901", Name = "康师傅红烧牛肉面 桶装",
            PriceSale = 4.50m, Unit = "桶", CatName = "方便食品",
        });

        _cart.Clear();
        HoldStore.Restore(_cart, HoldStore.Capture(src, null, "20260922-001"));
        _ticketNo = "20260922-001";

        RefreshCart(LastLineId());     // ← 和取单走的是同一句
        SetStatus($"已取单：{_cart.LineCount} 种商品 ￥{_cart.Total:0.00}（挂单于 09-22 14:05）。可以接着收。", true);
        UpdateLayout();
    }

    internal void ShotFillCartAndMember()
    {        _cart.Clear();
        _cart.AddOrMerge(new Product
        {
            Sku = "010001", Barcode = "6901234567890", Name = "可口可乐 330ml",
            PriceSale = 3.50m, Unit = "瓶", Spec = "330ml", CatName = "饮料",
        });
        _cart.AddOrMerge(new Product
        {
            Sku = "010002", Barcode = "6901234567891", Name = "农夫山泉 550ml",
            PriceSale = 2.00m, Unit = "瓶", Spec = "550ml", CatName = "饮料",
        }, 2m);
        _cart.AddOrMerge(new Product
        {
            Sku = "020001", Barcode = "6902345678901", Name = "康师傅红烧牛肉面 桶装",
            PriceSale = 4.50m, Unit = "桶", CatName = "方便食品",
        });

        ApplyMember(new Member
        {
            CardNo  = "8801234567890",
            Name    = "张小明",
            Phone   = "13312345678",
            Balance = 128.50m,
            Points  = 360,
            Level   = "黄金会员",
        });

        RefreshCart();
        UpdateLayout();
    }

    // ---------------- 结算（v102：确认收款窗） ----------------

    /// <summary>
    /// 结算入口：底栏「Enter 结算」、键盘 Enter（本单有货且没有待提交的码时）都走这里。
    ///
    /// 弹「确认收款」窗 —— 应收 / 已付 / 待付、六种付款方式（默认选中现金）、
    /// 实收金额直接输入替换、找零、结算后自动打印小票，外加键盘 ↑↓←→ 与数字键 1~6。
    ///
    /// ★ 顾客付款码：在结算窗里扫到就**当场自动走巨彩付扣款**（不用再点一下），
    ///   所以结算窗可能一次回给我们「方式 + 付款码」两样东西。
    /// </summary>
    /// <param name="autoTaimi">
    /// v1.2.2：true = 从主界面「太米积分」浮动钮进来的，窗一开就自动落到太米积分那一格。
    /// </param>
    private void OpenCheckout(bool autoTaimi = false)
    {
        var amount = DueAmount;
        // v1.0.105：车里还有"真商品"（含赠送行，排除「手动金额」虚拟行）时，0 元也算有效单 ——
        //   顾客和老板认识、全单赠送也要能结算出库（需求方 2026-10-15）。空车才拦。
        if (amount <= 0m && !HasSettleableLines())
        {
            SetStatus("本单还没有应收金额：先扫商品码，或点左侧商品选择区里的商品，或用「手动金额」", false);
            FocusMain();
            return;
        }

        /* 兜底一道：本单里混进了禁售商品就不能收钱（同 StartPay 里那段说明）。
           赠品行（促销自动 / 手工赠送）是白送、不是卖钱，不拦（IsGiftRow 口径）。 */
        var badLine = _cart.Lines.FirstOrDefault(l => !l.IsGiftRow && _blocked.ContainsKey(l.Sku ?? ""));
        if (badLine != null)
        {
            _blocked.TryGetValue(badLine.Sku ?? "", out var badProduct);
            var why = badProduct?.Life == "retire" ? "已淘汰" : "已停用";
            SetStatus($"本单含禁售商品：「{badLine.Name}」{why}，不能收款 —— 请删掉这一行再结账", false);
            FocusMain();
            return;
        }

        // ★ 0 元单直通（需求方 2026-10-15）：有货但应收为 0（全单赠送 / 券积分把应收抵光）——
        //   不弹「确认收款」窗（窗里 ReadyToSettle 恒为真，退回时 Selected=null 白绕一圈），
        //   也不能走现金路径（CashChange.Check 把 due<=0 一律判 InvalidReceived）。
        //   直接按「0 元收齐」落单：商品照常出库、上报 ERP、可打小票。
        if (amount <= 0m) { SettleZeroAmount(); return; }

        // 拆分收款中：已付 = 已经收到的那几笔，待付 = 剩余
        var paid = _bill.Active ? _bill.Paid : 0m;

        // 现金这条按店铺设置的取整规则（分 / 角 / 元）给一个"应付现金"，
        // 结算窗里预填、按它找零 —— 和老 PayByCash 里算的是同一个数。
        var cashDue = CashChange.RoundCash(amount, _ui.CashRounding, _ui.CashRoundingFree);

        // v1.0.32：明细带进去（券的「指定品类 / 指定商品」要按它算），已选券也带进去（重开窗不丢）
        // v1.0.101：积分规则先拉一次再开窗（后台线程，不卡界面）；拉失败用本机缓存兜底
        if ((_currentMember?.ErpId ?? 0) > 0)
        {
            var mid = _currentMember!.ErpId;
            System.Threading.Tasks.Task.Run(() => PointRuleStore.RefreshQuiet(mid));
        }
        // 积分抵现（pos:points / pos:points:redeem）与券核销（pos:coupon）各自独立控：
        // 没权限就把规则快照传 null（结算窗不显示积分区）、券列表传空（用不上券），
        // 而不是把人拦在结算门外 —— 该收的钱照收，只是不能额外让利。
        var pointRule = Session.Perms.PointsRedeem ? PointRuleStore.Last : null;
        var usableCoupons = Session.Perms.Coupon ? _coupons : new List<UsedCoupon>();
        var dlg = new CheckoutDialog(amount, paid, _cart.TotalQty, cashDue, _currentMember, _methods,
            _ui.AutoPrintReceipt, _channels, _cart.Lines.ToList(), usableCoupons, _ui.CashFullByDefault,
            pointRule)
        {
            Owner = this,
            // ★ v1.0.48（需求方）：结算窗里点「聚合收款 / 微信 / 支付宝 / 银联」这些走通道的方式，
            //   点中格子就当场弹出支付窗真扣款（扫顾客付款码）。扣款成功才算收下这一笔。
            //   修掉「点了聚合格子不弹窗、直接入账」那个假收款 bug。
            PayThroughChannel = PayChannelFromCheckout,
            // ★ v1.0.118：点中「太米积分」格子 → 查顾客手机号的太米积分，按 1 元 = 1 分整分抵扣，
            //   零头留在待付让现金/微信补（8.01 元的单只抵 8 分，剩 0.01 继续收）。
            PayTaimiChannel = PayTaimiFromCheckout,
            // v1.2.2：主界面浮动钮进来时，窗一开就落到太米积分那一格（等于收银员点了它一下）
            AutoPickTaimi   = autoTaimi,
        };
        var ok = dlg.ShowDialog() == true;
        if (!ok) { FocusMain(); return; }

        // v1.0.101：本单要用的积分（结算窗里输的；0 = 没抵）。贯穿到上报 ERP 的 use_points。
        _usePoints = dlg.UsePoints;
        _pointCut  = dlg.PointCut;

        // 结算窗里可能选了券：同步回来（清空再装，避免重复开窗时叠加）
        _coupons.Clear();
        _coupons.AddRange(dlg.Coupons);

        // 勾选框状态记下来（下次打开还是上次的选择）
        if (dlg.PrintReceipt != _ui.AutoPrintReceipt)
        {
            _ui.AutoPrintReceipt = dlg.PrintReceipt;
            _ui.AutoPrintTouched = true;   // v1.0.36：本机已表态，之后不再被后台默认值覆盖
            _ui.Save();
        }

        // ⑧a 对话框已拆好多笔付款 → 优先按 Parts 逐笔入账；空列表则退回下面的 Selected + 现金路径。
        if (dlg.Parts != null && dlg.Parts.Count > 0)
        {
            // amount = 未取整的整单应收；dlg.Payable 可能是取整后的现金应付，差额 = 抹零额
            SettleParts(dlg.Parts, dlg.Payable, dlg.Change, CashNameSet(), amount);
            return;
        }

        // ★ 扫到顾客付款码 → 自动走配置好的第三方支付（巨彩付被扫），不再让收银员点第二次
        if (dlg.ScannedCode.Length > 0)
        {
            StartPay(PayMethod.Aggregate, dlg.ScannedCode);
            return;
        }

        if (dlg.Selected == null) { FocusMain(); return; }

        StartPay(dlg.Selected.Value, "", dlg.CashReceived);
    }

    /// <summary>⑧a 结算窗拆分好的多笔付款（<see cref="MiLiCashier.PayPart"/>），按既有拆分收款通道逐笔入账。
    ///   打开拆分账让每笔都走 <see cref="SettlePart"/> 的累积分支，最后一笔收齐时由它统一上报 + 打票 + 复位；
    ///   空列表由 <see cref="OpenCheckout"/> 退回 Selected + 现金路径，这里直接 no-op。</summary>
    /// <param name="payable">
    /// 结算基准（结算窗给的应收）：现金取整时是取整后的现金应付，其余等于整单应收。
    /// ★ 以前这里写死 <see cref="DueAmount"/>，现金取整（19.98 → 收 19.90）时拆分账永远差那几分收不齐，
    ///   这一单会卡在"剩余 0.08"、账也上不了后台。
    /// </param>
    /// <param name="change">找零：顾客现金多付的部分。末笔带上它，小票和结算语音才说得对。</param>
    /// <param name="cashNames">
    /// 「现金类」付款方式名集合（v1.0.34）。后台允许把现金改名，所以不能写死“现金”两个字；
    /// 传 null 时回退到“现金”（旧调用方兼容）。
    /// </param>
    /// <param name="dueBasis">未取整的应收基准（抹零前整单应收），用于算 round_off；-1 = 无取整。</param>
    private void SettleParts(List<MiLiCashier.PayPart> parts, decimal payable, decimal change,
        HashSet<string>? cashNames = null, decimal dueBasis = -1m)
    {
        if (parts == null || parts.Count == 0) return;
        cashNames ??= new HashSet<string> { "现金" };

        var lines = parts.Where(p => p.Amount > 0m).ToList();   // 0 元的笔跳过，免得卡在拆分中
        if (lines.Count == 0) return;

        // ★ v1.0.92：现金笔按「真正入账的金额」记，不记顾客递过来的钱（见 BookCashParts）。
        //   应收 6.00 顾客给 5000，结算窗里那一笔记的是 5000；直接拿它入账，
        //   交班就写「销售 5000.00 / 应交现金 5000.00」，可钱箱里只有 6 块。
        var basePayable = payable > 0m ? payable : lines.Sum(p => p.Amount);
        lines = BookCashParts(lines, basePayable, cashNames);

        EnsureTicket();
        var ticket = _ticketNo;

        /* ★★★ v1.0.43 修两个真 bug（以前这么写是错的）：
           ① _bill.Begin() 只登记应收、GroupNo 仍是空串 → _bill.Active 恒 false →
              每笔 SettlePart 都走「单笔收讫」分支：第一笔就把整单按它的金额上报（应收 46 报成 30）
              并立刻复位本单，第二笔起小票号已空、上报与落明细全被拦掉 —— 那笔钱凭空消失。
              所以这里先 AddPartial 第一笔把拆分组建起来，后面几笔才进累积分支。
           ② 整条路径以前一笔都不写本机 PaymentRecords，而交班对账与「收款记录」窗口都查这张表
              → 走结算窗收的单在交班里根本查不到。现在逐笔落库，带同一个拆分组号。 */
        _bill.Begin(basePayable);
        _partLabels.Clear();

        var group = _bill.AddPartial(lines[0].Amount);   // 第一笔：入账 + 生成拆分组号
        _partLabels.Add(LabelOf(lines[0]));
        for (var i = 1; i < lines.Count; i++)
        {
            _bill.AddFull(lines[i].Amount);
            _partLabels.Add(LabelOf(lines[i]));
        }

        if (!UiSettings.ShotDefaults)
        {
            var now = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");
            foreach (var p in lines)
            {
                AppDb.UpsertPaymentRecord(new PaymentRecord
                {
                    OrderNo    = LocalOrderNo(),
                    Amount     = p.Amount,
                    Method     = LabelOf(p),
                    Channel    = ChannelOf(LabelOf(p)),
                    Status     = "成功",
                    MemberCard = _currentMember?.CardNo ?? "",
                    MemberName = _currentMember?.Name ?? "",
                    CreatedAt  = now,
                    SplitGroup = group,
                    TicketNo   = ticket
                });
            }
        }

        var lastLabel = LabelOf(lines[lines.Count - 1]);
        var lastCash  = cashNames.Contains(lastLabel);   // 只有末笔是现金才有"实收/找零"一说
        var due       = _bill.OriginalDue;
        var paid      = _bill.Paid;

        FinishBill(ticket, due, paid, lastCash ? change : 0m, lastLabel, lastCash,
            BuildPayParts(lines), BuildReceiptParts(lines), cashNames, dueBasis);
    }

    /// <summary>
    /// v1.0.92：把结算窗交回来的现金笔，从「顾客实付」换算成「本笔真正入账的金额」。
    /// 顾客一把给足现金时（应收 6.00 递 5000），结算窗那一笔记的是 5000 —— 直接拿它入账，
    /// 交班就会写「销售 5000.00 / 应交现金 5000.00」，可钱箱里只有 6 块。
    /// 现金该承担的应收 = 整单应收 − 其他非现金笔之和；多笔现金按原额比例分摊，
    /// 末笔兜住舍入残差，保证合计正好等于该承担的应收。
    /// 非现金笔（微信 / 会员余额…）本来就是按应付收的，原样返回。
    /// </summary>
    private static List<MiLiCashier.PayPart> BookCashParts(List<MiLiCashier.PayPart> lines,
        decimal payable, HashSet<string> cashNames)
    {
        var idx = new List<int>();
        for (var i = 0; i < lines.Count; i++)
        {
            if (cashNames.Contains(lines[i].Method ?? "")) idx.Add(i);
        }
        if (idx.Count == 0) return lines;          // 没有现金笔（全扫码 / 全余额）

        var cashTotal = 0m;
        foreach (var i in idx) cashTotal += lines[i].Amount;
        if (cashTotal <= 0m) return lines;

        var nonCash = 0m;
        for (var i = 0; i < lines.Count; i++)
        {
            if (!cashNames.Contains(lines[i].Method ?? "")) nonCash += lines[i].Amount;
        }

        var cashShould = payable - nonCash;        // 现金这一路真正要入账的金额
        if (cashShould < 0m) cashShould = 0m;
        if (cashShould >= cashTotal) return lines;  // 没多付（或正好），原样

        var res = new List<MiLiCashier.PayPart>(lines);
        var booked = 0m;
        for (var k = 0; k < idx.Count; k++)
        {
            var p = lines[idx[k]];
            var amt = (k == idx.Count - 1)
                ? cashShould - booked                              // 末笔兜残差
                : Math.Round(cashShould * (p.Amount / cashTotal), 2, MidpointRounding.AwayFromZero);
            booked += amt;
            res[idx[k]] = new MiLiCashier.PayPart
            {
                Method  = p.Method,
                Name    = p.Name,
                Amount  = amt,
                Foreign = p.Foreign,
                Symbol  = p.Symbol,
                Time    = p.Time,
            };
        }
        return res;
    }

    /// <summary>付款笔的显示名（方式名优先，空则回退"其他"——后台允许改名，不能写死）。</summary>
    private static string LabelOf(MiLiCashier.PayPart p)
    {
        var s = (p.Name ?? p.Method ?? "").Trim();
        return s.Length == 0 ? "其他" : s;
    }

    /// <summary>把结算窗给的付款笔转成上报后台用的结构（金额恒人民币，外币已在结算窗折算过）。</summary>
    private List<OrderUploader.PayPart> BuildPayParts(List<MiLiCashier.PayPart> lines)
        => lines.Select(p => new OrderUploader.PayPart
        {
            Method  = LabelOf(p),
            Channel = ChannelOf(LabelOf(p)),
            Amount  = p.Amount,
            // v1.0.118：太米积分那笔要带手机号（后台据此扣分），其他方式为空
            Phone   = p.Phone ?? "",
        }).ToList();

    /// <summary>小票上要列付款构成 —— 外币把原币金额/符号一起带上，否则小票看不出收的是美元。</summary>
    private static List<MiLiCashier.PayPart> BuildReceiptParts(List<MiLiCashier.PayPart> lines)
        => lines.Select(p => new MiLiCashier.PayPart
        {
            Method  = LabelOf(p),
            Name    = LabelOf(p),
            Amount  = p.Amount,
            Foreign = p.Foreign,
            Symbol  = p.Symbol ?? "",
            Time    = p.Time ?? DateTime.Now.ToString("HH:mm"),
        }).ToList();

    /// <summary>
    /// 拆分账收齐后的统一收尾：上报后台 + 收银日志 + 拍小票快照 + 复位本单 + 语音播报。
    /// SettlePart（逐笔累积收齐）与 SettleParts（结算窗一次给全多笔）共用这一条，
    /// 免得两处各写一份、一处漏了上报或漏了打票。
    /// </summary>
    private void FinishBill(string ticket, decimal due, decimal paid, decimal change, string label,
        bool tendered, List<OrderUploader.PayPart>? payParts, List<MiLiCashier.PayPart>? receiptParts,
        HashSet<string>? cashNames = null, decimal dueBasis = -1m)
    {
        var text  = _bill.PartsText(_partLabels);   // 如「现金 30.00 + 微信 16.00」
        var parts = _bill.Parts;                    // 笔数（_bill.Reset() 之后就没了）

        // 小票上的「实收/找零」：只要这一单里有过现金（哪怕末笔是微信），就该显示 ——
        // 末笔非现金时 tendered 传的是 false，这里按付款方式名补回来。
        var tenderReceipt = tendered
            || (cashNames != null && _partLabels.Any(cashNames.Contains));

        SaveSaleItemsOnce();
        UploadOrderToBackend(ticket, due, paid, change, payParts, label, dueBasis);
        // ★ v1.0.92：积分按「应收 due」算，不是「已收 paid」。
        //   拆分/结算窗路径下 paid 是各笔金额之和，现金那笔记的是**顾客递过来的钱**
        //   （应收 21 给 200 → paid=200），按它算积分会凭空翻好几倍。
        //   due 是券后应收，扣掉里面的余额部分就是真正该积分的非余额消费额。
        NotifyMemberSpend(ticket, due, payParts, text);   // 挂会员的消费入账（余额部分已扣过，只补现金/聚合部分）
        // ★ v1.0.98：券核销不在前台做 —— 上报报文带 coupon_ids，ERP 结算事务里原子核销
        //   （UploadOrderToBackend → /pos/checkout → calcCoupons + writeOffCoupons）。

        LogStore.Write(LogAct.PaySettle,
            $"收款结清（拆分 {parts} 笔）：{text}　应收 {due:0.00}，实收 {paid:0.00}"
            + (change > 0m ? $"，找零 {change:0.00}" : "")
            + $"，小票 {ticket}，{_cart.LineCount} 种商品 {Num.Fmt(_cart.TotalQty)} 件",
            totalBefore: due, totalAfter: 0m,
            diff: decimal.Round(_cart.Subtotal - due, 2, MidpointRounding.AwayFromZero),
            orderNo: ticket, ticketNo: ticket,
            extra: LogStore.CartJson(_cart, $"拆分收款收齐：{text}"));

        _bill.Reset();
        _partLabels.Clear();

        var receipt = _ui.AutoPrintReceipt
            ? BuildReceipt(ticket, due, paid, change, text, tenderReceipt, receiptParts)
            : null;

        var note = ResetAfterPayment();
        ShowLastOrder(due, paid, change, label, tendered, ticket, parts);
        FirePrint(receipt);
        SetStatus($"本单已收齐：{text}" + note, true);
        Voice.Settle(paid, change);
        // v1.2.9 硬件外设：本单里有现金（含混付里的现金）就弹钱箱；客显亮实收/找零
        //   ⚠️ 用上面算好的 tenderReceipt —— _partLabels 在这之前已经 Clear 了
        if (tenderReceipt) CashDrawer.KickIfCash();
        CustomerDisplay.ShowSettled(due, paid, change);
    }

    /// <summary>
    /// 会员消费入账：结账挂着会员、且本单有非余额支付部分时，通知后台补记消费流水
    /// （积分 / 累计消费 / 到店）。会员余额部分已在 PayByBalance 里扣款入账，这里只报差额，
    /// 否则积分和累计消费会双记。失败不挡结账，只记日志提示去后台核对。
    /// </summary>
    private void NotifyMemberSpend(string orderNo, decimal paid, List<OrderUploader.PayPart>? payParts, string payText)
    {
        if (_currentMember == null || UiSettings.ShotDefaults) return;

        var balancePart = payParts?
            .Where(p => p.Method != null && p.Method.Contains("余额"))
            .Sum(p => p.Amount) ?? 0m;
        var cashPart = paid - balancePart;
        if (cashPart <= 0.005m) return;   // 全额会员余额支付：deduct 已经入过账了

        var r = MemberStore.Current.RecordSpend(_currentMember.CardNo, cashPart, orderNo, "消费（" + payText + "）");
        if (!r.Ok)
        {
            LogStore.Write(LogAct.PayFail,
                $"会员消费入账失败：{_currentMember.CardNo} 消费 {cashPart:0.00} 元未记流水 —— {r.Message}（请到后台「会员消费流水」核对）",
                goodsName: _currentMember.Name,
                totalBefore: paid, totalAfter: paid, diff: cashPart, orderNo: orderNo);
            SetStatus($"⚠ 会员消费没记上流水：{r.Message}（收款已完成，请到后台核对）", false);
        }
    }

    /// <param name="scannedCode">扫码枪扫到的顾客付款码；为空则弹窗让收银员刷码。</param>
    /// <param name="cashReceived">
    /// 「确认收款」窗里已经输好的实收现金；**-1 = 没给**（那就走原来的现金弹窗）。
    /// 有了它，现金收款不用再弹第二个窗问一遍实收 —— 一次输完直接记账。
    /// </param>
    private void StartPay(PayMethod method, string scannedCode = "", decimal cashReceived = -1m)
    {
        var amount = DueAmount;
        // v1.0.105：同 OpenCheckout —— 有真商品时 0 元也算有效单（全单赠送要能结算出库）
        if (amount <= 0m && !HasSettleableLines())
        {
            SetStatus("本单还没有应收金额：先扫商品码，或点右侧商品选择区里的商品，或用「手动金额」", false);
            FocusMain();
            return;
        }

        if (!_methods.IsOn(method))
        {
            SetStatus("该支付方式已在后台关闭", false);
            FocusMain();
            return;
        }

        // v1.0.19：本机策略再挡一道。快捷键 / 扫码枪这些入口不经过付款方式列表，
        // 不在这里拦就会出现「界面没这一格，却照样记了一笔」的空白账。
        // v1.2.3（需求方 2026-12-20）：判据统一收到 PayChannelGuard —— 以前只看 JuCaiFuReady，
        // 而出厂带的是巨彩**测试**参数（本地跑得通、平台不扣钱），于是「点一下就当收了」。
        if (!PayChannelGuard.Ready(method, out var notReady))
        {
            SetStatus(notReady, false);
            FocusMain(); return;
        }

        /* ★ 兜底一道：本单里混进了禁售商品就不能收钱。
           什么时候会这样：商品是在「同步商品」之前录进购物车的，录的时候还能卖，
           这期间后台把它改成淘汰/停用，同步之后它就进了禁售名单。
           不拦的话，明明后台说不让卖，前台照样能结账上传，等于白禁。 */
        var badLine = _cart.Lines.FirstOrDefault(l => !l.IsGiftRow && _blocked.ContainsKey(l.Sku ?? ""));
        if (badLine != null)
        {
            _blocked.TryGetValue(badLine.Sku ?? "", out var badProduct);
            var why = badProduct?.Life == "retire" ? "已淘汰" : "已停用";
            SetStatus($"本单含禁售商品：「{badLine.Name}」{why}，不能收款 —— 请删掉这一行再结账", false);
            FocusMain();
            return;
        }

        // 0 元单直通：同 OpenCheckout 的说明（防御性分支，正常流在弹窗前就分岔了）
        if (amount <= 0m) { SettleZeroAmount(); return; }

        /* 本单基准：
           · 不在拆分中 → 这是一张新单，应收 = 当前合计；
           · 已在拆分中 → 当前应收就是"剩余待收"，把本单应收跟着对齐。
           （少了这一步，部分收款会算出负数剩余。） */
        if (_bill.Active) _bill.AdjustRemaining(amount);
        else              _bill.Begin(amount);

        EnsureTicket();

        // 会员余额：经会员数据源扣减，无需付款码
        if (method == PayMethod.Balance) { PayByBalance(amount); return; }

        // 现金：不经通道，算找零 / 部分收款；实收金额已在结算窗输好了就直接用
        if (method == PayMethod.Cash) { PayByCash(amount, cashReceived); return; }

        // 其他方式：按「当前应收」整笔收（不接受只收一部分），必须扫描/输入顾客付款码后才扣款
        PayByChannel(method, amount, scannedCode);
    }

    /// <summary>
    /// 车里有没有"真商品"（排除「手动金额」虚拟行）—— 0 元单放行的判据。
    /// 赠品行（促销自动 / 手工赠送）带真实商品编码、要出库，算真商品。
    /// </summary>
    private bool HasSettleableLines() =>
        _cart.Lines.Any(l => l.Sku != Cart.ManualSku && l.Qty > 0);

    /// <summary>
    /// 0 元单直通落账（需求方 2026-10-15：顾客和老板认识，全单赠送也要结算出库）。
    ///
    /// 车里有商品、应收为 0（全单赠送 / 券积分把应收抵光）时不弹收款窗，
    /// 直接走 <see cref="SettlePart"/> 的「单笔收齐」出口：本机落明细、上报 ERP
    /// （0 元单后端本来就收，兑奖买一赠一实测过）、打小票、复位。
    ///
    /// ⚠️ 为什么不能复用别的路径：
    ///   · PayByCash → CashChange.Check 对 due&lt;=0 一律 InvalidReceived；
    ///   · 确认收款窗 → ReadyToSettle 恒真，关窗回传 Selected=null，OpenCheckout 白绕一圈。
    /// 支付方式记「现金」：后台报表里 0 元现金收款 = 赠送出库，口径最直白。
    /// </summary>
    private void SettleZeroAmount()
    {
        if (!HasSettleableLines())
        {
            SetStatus("本单还没有可结算的商品", false);
            FocusMain();
            return;
        }

        if (_bill.Active) _bill.AdjustRemaining(0m);   // 拆分中的单把剩余对齐成 0（对 0 无副作用）
        EnsureTicket();

        var note = "赠送出库（0 元结算）：本单未收款，商品照常出库";
        AppDb.UpsertPaymentRecord(new PaymentRecord
        {
            OrderNo = LocalOrderNo(),
            Amount = 0m,
            Method = "现金",
            Channel = "现金",
            Status = "成功",
            MemberCard = _currentMember?.CardNo ?? "",
            MemberName = _currentMember?.Name ?? "",
            CreatedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
            TicketNo = _ticketNo,
            Remark = note
        });

        SettlePart(0m, "现金", note, 0m, 0m, 0m);
    }

    /// <summary>
    /// 本单小票号：本单第一次要收款时生成，收款记录带着它就能回查本单商品。
    /// 规则（需求方）：纯数字 21 位 = 时间14 + 设备号3 + 流水4，见 <see cref="TicketNo"/>。
    /// </summary>
    private void EnsureTicket()
    {
        if (_ticketNo.Length == 0)
            _ticketNo = TicketNo.Next();
    }

    /// <summary>把本单商品明细落库（每次收款成功只写一次）。</summary>
    private void SaveSaleItemsOnce()
    {
        if (_saleItemsSaved || _ticketNo.Length == 0 || _cart.IsEmpty) return;
        AppDb.AddSaleItems(_ticketNo, _cart.Lines.ToList());
        _saleItemsSaved = true;
    }

    /// <summary>付款方式 → 上报用的渠道名（巨彩付是聚合收款走的通道）。</summary>
    private static string ChannelOf(string method) => method switch
    {
        "现金" => "现金",
        "会员余额" => "会员余额",
        "微信" => "巨彩付",
        "支付宝" => "巨彩付",
        "银联云闪付" => "巨彩付",
        "聚合收款" => "巨彩付",
        _ => method
    };

    /// <summary>
    /// 把刚收完的这一单推给「米粒掌柜收银台后台」（先入本机队列、再异步上传，详见 <see cref="OrderUploader"/>）。
    ///
    /// **订单号直接用小票号**（MT + 时间戳，一单只生成一次）：
    /// 收款记录里的 OrderNo 是"每笔收款"的单号，拆分收款时一单有好几条；
    /// 上报给后台的是一整单，两者必须分开 —— 否则拆分单会被后台记成好几张小单。
    /// </summary>
    /// <param name="parts">各笔收款；null / 空 = 按 payable 单笔收。</param>
    /// <param name="mainMethod">主方式（拆分时取金额最大的那笔；后台也会自己按金额推断）。</param>
    /// <param name="dueBasis">
    /// 未取整的应收基准（抹零前的整单应收）。现金抹零时 payable 传的是取整后的现金应付，
    /// 两者的差就是抹零额 —— 必须作为 round_off 上报，否则 ERP 按重算应收校验
    /// 「实收 ≥ 应收」，顾客按抹零后金额付款的每一单都会被永久拒在队列外
    /// （2026-10-12 实测：149.76 舍到 149.70，差 6 分，单卡了 38 次重试）。
    /// 传 -1（默认）= 没有取整，round_off 记 0。
    /// </param>
    private void UploadOrderToBackend(string ticket, decimal payable, decimal received, decimal change,
        List<OrderUploader.PayPart>? parts, string mainMethod, decimal dueBasis = -1m)
    {
        // ⑧c 截图/自检模式：不真正写库、不上报后台（避免在需求方机器上留下假订单），直接跳过。
        if (UiSettings.ShotDefaults) return;

        try
        {
            if (ticket.Length == 0 || _cart.IsEmpty) return;

            var pays = new List<OrderUploader.PayPart>();
            if (parts != null && parts.Count > 0)
            {
                pays.AddRange(parts);
            }
            else
            {
                pays.Add(new OrderUploader.PayPart
                {
                    Method = mainMethod,
                    Channel = ChannelOf(mainMethod),
                    Amount = payable,
                });
            }

            // 抹零额 = 未取整应收 − 本单实际入账基数（现金取整时即取整差额；无取整时为 0）。
            var basis    = dueBasis >= 0m ? dueBasis : payable;
            var roundOff = Math.Max(0m, decimal.Round(basis - pays.Sum(p => p.Amount), 2, MidpointRounding.AwayFromZero));

            var payload = OrderUploader.BuildPayload(
                orderNo: ticket,
                ticketNo: ticket,
                lines: _cart.Lines.ToList(),
                payable: payable,
                received: received,
                change: change,
                pays: pays,
                memberCard: _currentMember?.CardNo ?? "",
                memberName: _currentMember?.Name ?? "",
                memberId: _currentMember?.ErpId ?? 0,
                remark: (parts != null && parts.Count > 1) ? $"拆分收款 {parts.Count} 笔" : "",
                couponCodes: string.Join(",", _coupons.Select(c => c.Code).Where(c => c.Length > 0)),
                couponCut: CouponCut,
                // ★ v1.0.98：券的核销 + 抵扣额都由 ERP 结算事务权威计算，凭 id 认券
                //   （以前只传券码，ERP 没有按码核销的入口，券等于白送）。
                couponIds: _coupons.Select(c => c.CouponId).Where(id => id > 0).ToList(),
                roundOff: roundOff,
            // ★ v1.0.101：积分抵现。屏幕按缓存规则估、这里如实上报，
            //   ERP 结算事务里权威重算（calcPointDeduct：起抵/上限/余额三道闸）。
            usePoints: _usePoints,
            memberPhone: _currentMember?.Phone ?? "");  // v1.0.102：补透传会员手机号

            OrderUploader.Queue(ticket, payload);
            // 注意：_usePoints 不在这里清 —— 小票在 FinishBill 里后生成还要用它。
            // 统一在 ResetAfterPayment（收单复位）里清，和 _coupons 一个时机。
        }
        catch
        {
            // 上报绝不能影响收款本身：出问题就只是这单晚点再传
        }
    }

    /// <summary>
    /// 微信 / 支付宝 / 银联 / 巨彩付：按金额整笔扣款。
    /// scannedCode 非空（扫码枪已扫到付款码）时不再让人输码，直接发起收款。
    /// </summary>
    private void PayByChannel(PayMethod method, decimal amount, string scannedCode = "")
    {
        // v1.2.3：所有通道入口的最后一道闸（快捷键 / 扫码枪 / 结算窗都汇到这里）
        if (!PayChannelGuard.Ready(method, out var notReady))
        {
            SetStatus(notReady, false);
            FocusMain();
            return;
        }

        var group = _bill.Active ? _bill.GroupNo : "";
        var note  = _bill.Active ? $"拆分单 {group} 第 {_bill.Parts + 1} 笔（收清剩余 {amount:0.00}）" : "";

        /* 顾客手机账单上显示的商品名称（v99）：必须在收款之前从购物车取好 ——
           收完这一单购物车就被清空了，那时候再拼就只剩个兜底文案。 */
        var subject = PaySubject.Build(_cart.Lines);

        var dlg = new PayDialog(method, amount, _currentMember, _payment, group, note, scannedCode, _ticketNo, subject) { Owner = this };
        dlg.ShowDialog();

        /* 收款成功后弹窗会自己关（v99 自动确定完成）——回来必须把键盘焦点还给收银台，
           否则收银员接着扫下一件商品会“没反应”。 */
        if (dlg.Paid) SettlePart(amount, MethodLabel(method));
        FocusMain();
    }

    /// <summary>
    /// v1.0.48（需求方）：结算窗回调 —— 点中通道类付款方式时弹出支付窗真扣款。
    /// 返回 true = 扣款成功（结算窗据此把这一笔记入明细）。
    ///
    /// 金额语义：ch 是外币方式时 amount 是该币种金额（窗口按此显示），
    /// 入账人民币由结算窗自己按汇率折算（账目一律人民币的铁律不变）。
    /// </summary>
    private bool PayChannelFromCheckout(PayChannel ch, decimal amount, string remark)
    {
        // v1.2.3：兜底一道 —— 结算窗已经拦过，但这里也不能让"没配好的通道"真的去扣款
        if (!PayChannelGuard.Ready(ch, out var notReady))
        {
            SetStatus(notReady, false);
            return false;
        }

        var method = ch?.Builtin ?? PayMethod.Aggregate;

        /* 兜底：本单已在拆分中（结算窗重开/部分收款残留）也不影响 —— PayDialog 只按 amount 扣，
           与 _bill 状态无关；这里不为它调整 _bill，避免和结算窗的逐笔入账重复计数。 */

        var subject = PaySubject.Build(_cart.Lines);
        var dlg = new PayDialog(method, amount, _currentMember, _payment,
            "", remark ?? "", "", _ticketNo, subject, ch?.Key ?? "") { Owner = this };
        dlg.ShowDialog();

        return dlg.Paid;
    }

    /// <summary>
    /// v1.0.118：结算窗回调 —— 点「太米积分」时弹太米查询窗，带回首笔可抵金额与手机号。
    /// 返回值里的金额是**按整分抵完**的钱（8.01 元 → 8.00 元），零头由结算窗留在待付继续收。
    /// </summary>
    private (bool Ok, string Phone, decimal Amount) PayTaimiFromCheckout(PayChannel ch, decimal amount)
    {
        if (amount <= 0m) return (false, "", 0m);
        var dlg = new TaimiDialog(amount) { Owner = this };
        if (dlg.ShowDialog() != true) return (false, "", 0m);
        return (true, dlg.Phone, dlg.DeductAmount);
    }

    // ==================== 太米积分浮动快捷钮（v1.2.2，需求方 2026-12-20） ====================
    //
    // 为什么要这个钮：太米积分每天都要用，可它藏在「结算 → 确认收款 → 第 2 格」里，
    // 收银员每单都要多按两下。主界面上给一个自己的入口，单击直接落到太米那一格。
    // 位置可拖动（每个店/每个收银员的顺手工位不一样），存在本机 ui_settings.json，
    // 右键复位。没有任何新增的算钱逻辑 —— 走的还是同一个「确认收款」窗。

    private Point _taimiDragFrom;          // 按下时鼠标在窗口内的位置
    private double _taimiDragChipX, _taimiDragChipY;
    private bool _taimiDragPrimed;         // 已按下、还没松手
    private bool _taimiDragging;           // 位移超过阈值 = 真在拖（否则算单击）

    /// <summary>本店有没有启用太米积分（后台付款方式里勾了才会有这一格）。</summary>
    private bool HasTaimiChannel =>
        (_channels ?? new List<PayChannel>()).Any(c => c != null && c.IsTaimi);

    /// <summary>刷新快捷钮显隐并摆位：没启用太米 / 设成本机不显示 → 不出现。</summary>
    private void RefreshTaimiQuick()
    {
        if (TaimiQuickBtn == null) return;
        var show = _ui.TaimiQuickShow && HasTaimiChannel;
        TaimiQuickBtn.Visibility = show ? Visibility.Visible : Visibility.Collapsed;
        if (show) PlaceTaimiQuick();
    }

    /// <summary>
    /// 摆位：记着上次拖到的位置；没拖过用默认位（右下角、底栏上方）。
    /// 窗口变小 / 换分辨率时夹回可见范围，绝不会拖出去就找不回来。
    /// </summary>
    private void PlaceTaimiQuick()
    {
        if (TaimiQuickBtn == null || QuickPayLayer == null) return;
        var w = QuickPayLayer.ActualWidth;
        var h = QuickPayLayer.ActualHeight;
        if (w <= 10 || h <= 10) return;                    // 还没量好，等布局事件再说

        var bw = TaimiQuickBtn.ActualWidth > 0 ? TaimiQuickBtn.ActualWidth : 148;
        var bh = TaimiQuickBtn.ActualHeight > 0 ? TaimiQuickBtn.ActualHeight : 46;

        var x = _ui.TaimiQuickX;
        var y = _ui.TaimiQuickY;
        // 默认位：底栏空白处（会员卡右侧、版权文字左边）——
        //   不放右下角：那儿压着「结算」和应收金额，是收银时最不能挡的两块。
        if (x < 0 || y < 0) { x = 300; y = h - 56; }

        Canvas.SetLeft(TaimiQuickBtn, Math.Max(0, Math.Min(x, Math.Max(0, w - bw))));
        Canvas.SetTop(TaimiQuickBtn, Math.Max(0, Math.Min(y, Math.Max(0, h - bh))));
    }

    private void TaimiQuick_MouseDown(object sender, MouseButtonEventArgs e)
    {
        _taimiDragPrimed = true;
        _taimiDragging = false;
        _taimiDragFrom = e.GetPosition(this);
        _taimiDragChipX = Canvas.GetLeft(TaimiQuickBtn);
        _taimiDragChipY = Canvas.GetTop(TaimiQuickBtn);
        if (double.IsNaN(_taimiDragChipX)) _taimiDragChipX = 0;
        if (double.IsNaN(_taimiDragChipY)) _taimiDragChipY = 0;
        TaimiQuickBtn.CaptureMouse();
        e.Handled = true;
    }

    private void TaimiQuick_MouseMove(object sender, MouseEventArgs e)
    {
        if (!_taimiDragPrimed || e.LeftButton != MouseButtonState.Pressed) return;
        var p = e.GetPosition(this);
        var dx = p.X - _taimiDragFrom.X;
        var dy = p.Y - _taimiDragFrom.Y;

        // 4px 以内当单击 —— 手抖一下不该把按钮挪走，也不该吃掉这次点击
        if (!_taimiDragging && Math.Abs(dx) < 4 && Math.Abs(dy) < 4) return;
        _taimiDragging = true;

        var w = QuickPayLayer.ActualWidth;
        var h = QuickPayLayer.ActualHeight;
        var bw = TaimiQuickBtn.ActualWidth;
        var bh = TaimiQuickBtn.ActualHeight;
        Canvas.SetLeft(TaimiQuickBtn, Math.Max(0, Math.Min(_taimiDragChipX + dx, Math.Max(0, w - bw))));
        Canvas.SetTop(TaimiQuickBtn, Math.Max(0, Math.Min(_taimiDragChipY + dy, Math.Max(0, h - bh))));
        e.Handled = true;
    }

    private void TaimiQuick_MouseUp(object sender, MouseButtonEventArgs e)
    {
        if (!_taimiDragPrimed) return;
        _taimiDragPrimed = false;
        try { TaimiQuickBtn.ReleaseMouseCapture(); } catch { }
        e.Handled = true;

        if (_taimiDragging)
        {
            _taimiDragging = false;
            _ui.TaimiQuickX = Canvas.GetLeft(TaimiQuickBtn);
            _ui.TaimiQuickY = Canvas.GetTop(TaimiQuickBtn);
            try { _ui.Save(); } catch { }
            SetStatus("太米积分按钮已挪到这儿，下次开机还在原位（右键可复位）", true);
            FocusMain();
            return;
        }

        TaimiQuickGo();     // 没拖动 = 单击
    }

    private void TaimiQuick_RightUp(object sender, MouseButtonEventArgs e)
    {
        e.Handled = true;
        _ui.TaimiQuickX = -1;
        _ui.TaimiQuickY = -1;
        try { _ui.Save(); } catch { }
        PlaceTaimiQuick();
        SetStatus("太米积分按钮已复位到右下角", true);
        FocusMain();
    }

    /// <summary>
    /// 单击：等同「Enter 结算」弹出确认收款窗，并自动落到「太米积分」那一格。
    /// 后面的抵多少、零头怎么补、怎么上报，全走原有逻辑，这里不另起一套。
    /// </summary>
    private void TaimiQuickGo()
    {
        if (!HasTaimiChannel)
        {
            SetStatus("本店还没启用太米积分：请到后台「付款方式」里启用并登录太米", false);
            FocusMain();
            return;
        }
        OpenCheckout(autoTaimi: true);
    }

    /// <summary>截图 / 自检：塞一组付款方式并刷新浮动钮（只改界面，不落库）。</summary>
    public void ShotChannels(List<PayChannel> chans)
    {
        _channels = FilterChannelsLocal(chans);
        RefreshTaimiQuick();
        UpdateLayout();
        PlaceTaimiQuick();
        UpdateLayout();
    }

    /// <summary>截图 / 自检：把浮动钮摆到指定位置（模拟收银员拖过之后的样子），不写本机设置。</summary>
    public void ShotMoveTaimi(double x, double y)
    {
        if (TaimiQuickBtn == null) return;
        Canvas.SetLeft(TaimiQuickBtn, x);
        Canvas.SetTop(TaimiQuickBtn, y);
        UpdateLayout();
    }

    /// <summary>
    /// v1.0.45（需求方）：会员充值收款 —— 复用「确认收款」结算窗（<see cref="CheckoutDialog"/>），
    /// 各种付款方式都能选；**确认支付成功后才给会员卡入账**。
    ///
    /// 流程：结算窗收齐（现金当场记、渠道方式逐笔经 <see cref="PayDialog"/> 真扣款）→
    /// 全部收齐才走 <see cref="MemberStore.ChangeBalance(isRecharge:true)"/> 入账。
    /// 中途任何一笔失败：余额不动，已收到的钱留在「收款记录」里并提示联系管理员。
    /// 返回 true = 已充值入账成功。
    /// </summary>
    public bool CollectRecharge(decimal amount)
    {
        if (amount <= 0m) return false;

        var cashDue = CashChange.RoundCash(amount, _ui.CashRounding, _ui.CashRoundingFree);
        // v1.0.47：会员充值只展示「允许充值」的付款方式（后台按 allow_recharge 下发）。
        // 全被关掉（理论上不会，现金默认允许）时回落到全量，避免充值弹窗变空。
        var rechargeChannels = (_channels ?? new List<PayChannel>()).Where(c => c != null && c.Recharge).ToList();
        if (rechargeChannels.Count == 0) rechargeChannels = _channels ?? new List<PayChannel>();
        var dlg = new CheckoutDialog(amount, 0m, 0m, cashDue, _currentMember, _methods, false, rechargeChannels)
        {
            Owner = this,
            // v1.0.48：充值窗里点通道类方式同样当场真扣款（否则点了聚合格子不弹窗就"充好了"）
            PayThroughChannel = PayChannelFromCheckout,
        };
        if (dlg.ShowDialog() != true) return false;

        var cashNames = CashNameSet();
        var parts = new List<MiLiCashier.PayPart>();

        /* ★ v1.0.48（需求方）：`dlg.Parts` 非空 = 结算窗里**已经真扣过款**的那些笔
           （现金当场点清、通道类方式点格子时已弹支付窗扣款成功才会被记进去）——
           直接去入账，**绝不能再发起一次支付**，否则同一笔钱会被扣两次。 */
        var alreadyPaid = dlg.Parts is { Count: > 0 };
        if (alreadyPaid)
        {
            var done = dlg.Parts.Where(p => p.Amount > 0m).Sum(p => p.Amount);
            if (done < amount - 0.005m)
            {
                SetStatus($"充值收款不足：收了 {done:0.00} 元、应充 {amount:0.00} 元，余额未变动", false);
                return false;
            }
            return FinishRecharge(amount);
        }

        if (dlg.ScannedCode.Length > 0)
        {
            // 扫了顾客付款码：整笔按聚合收款真扣款（同收银主流程的约定）
            parts.Add(new MiLiCashier.PayPart { Method = MethodLabel(PayMethod.Aggregate), Name = MethodLabel(PayMethod.Aggregate), Amount = amount });
        }
        else if (dlg.Selected != null)
        {
            parts.Add(new MiLiCashier.PayPart { Method = MethodLabel(dlg.Selected.Value), Name = MethodLabel(dlg.Selected.Value), Amount = amount });
        }
        if (parts.Count == 0) return false;

        // 逐笔收款：现金当场点清（无需通道）；渠道方式真扣款
        decimal collected = 0m;
        foreach (var p in parts)
        {
            var label = (p.Name ?? p.Method ?? "").Trim();
            if (label.Length == 0) label = "其他";

            if (cashNames.Contains(label)) { collected += p.Amount; continue; }

            var pm = MethodOfLabel(label);
            if (pm == PayMethod.Balance)
            {
                SetStatus("会员充值不能用会员余额支付 —— 请换现金或扫码等方式", false);
                return false;
            }

            var pd = new PayDialog(pm, p.Amount, _currentMember, _payment, "", "会员充值", dlg.ScannedCode, "", "会员充值")
            {
                Owner = this
            };
            pd.ShowDialog();
            if (!pd.Paid)
            {
                SetStatus(collected > 0m
                    ? $"充值收款中断：已收 {collected:0.00} 元（见「收款记录」），余额未变动 —— 请联系管理员处理"
                    : "充值收款未完成，余额未变动", false);
                return false;
            }
            collected += p.Amount;
        }

        if (collected < amount - 0.005m)
        {
            SetStatus($"充值收款不足：收了 {collected:0.00} 元、应充 {amount:0.00} 元，余额未变动", false);
            return false;
        }

        return FinishRecharge(amount);
    }

    /// <summary>
    /// 会员充值收款完成 → 给会员卡入账（v1.0.48 从 CollectRecharge 抽出来，
    /// 让「结算窗已扣款」与「本窗逐笔扣款」两条路径共用同一份入账逻辑）。
    /// </summary>
    private bool FinishRecharge(decimal amount)
    {
        // 全部收齐 → 这才给会员卡入账
        var orderNo = "RC" + DateTime.Now.ToString("yyyyMMddHHmmss") + new Random().Next(1000, 9999);
        var r = MemberStore.Current.ChangeBalance(_currentMember?.CardNo ?? "", amount, isRecharge: true, orderNo, "会员充值");
        if (!r.Ok)
        {
            LogStore.Write(LogAct.PayFail,
                $"会员充值入账失败：款已收齐 {amount:0.00} 元，但写余额失败 —— {r.Message}",
                goodsName: _currentMember?.Name ?? "",
                totalBefore: 0m, totalAfter: 0m, diff: amount, orderNo: orderNo);
            SetStatus($"充值入账失败：{r.Message}（款已收齐，请到后台「会员流水」核对后手工处理）", false);
            return false;
        }

        LogStore.Write(LogAct.PaySettle,
            $"会员充值：{_currentMember?.Name}（{_currentMember?.CardNo}）充 {amount:0.00} 元，余额 {r.Balance:0.00} 元，单号 {orderNo}",
            totalBefore: 0m, totalAfter: 0m, diff: amount, orderNo: orderNo);
        Voice.AddOk();
        SetStatus($"充值成功：{_currentMember?.Name} 余额 {r.Balance:0.00} 元", true);
        return true;
    }

    /// <summary>付款方式名 → 枚举（结算窗 Parts 只带名字；认不出的按聚合收款处理）。</summary>
    private PayMethod MethodOfLabel(string label)
    {
        foreach (PayMethod m in Enum.GetValues<PayMethod>())
            if (string.Equals(MethodLabel(m), label, StringComparison.Ordinal))
                return m;
        return PayMethod.Aggregate;
    }

    /// <summary>会员余额支付：经会员数据源原子扣减（远程=服务器接口），无需付款码。本地另落一条收款记录便于对账。</summary>
    private void PayByBalance(decimal amount)
    {
        if (_currentMember == null) { SetStatus("请先识别会员条码卡", false); FocusMain(); return; }

        var group   = _bill.Active ? _bill.GroupNo : "";
        var orderNo = LocalOrderNo();
        InsertRecord(orderNo, amount, PayMethod.Balance, "会员余额", "支付中", _currentMember.CardNo, _currentMember.Name, group);

        var r = MemberStore.Current.ChangeBalance(_currentMember.CardNo, amount, isRecharge: false, orderNo, "会员余额消费");
        if (r.Ok)
        {
            AppDb.UpdatePaymentRecord(orderNo, "成功", remark: "会员余额扣减");
            SettlePart(amount, "会员余额");
        }
        else
        {
            AppDb.UpdatePaymentRecord(orderNo, "失败", remark: r.Message);
            LogStore.Write(LogAct.PayFail,
                $"会员余额支付失败：{_currentMember.CardNo} 扣款 {amount:0.00} 元被拒 —— {r.Message}",
                goodsName: _currentMember.Name,
                totalBefore: _cart.Total, totalAfter: _cart.Total,
                diff: amount, ticketNo: _ticketNo);
            SetStatus($"会员余额支付失败：{r.Message}", false);
            FocusMain();
        }
    }

    /// <summary>插入一条收款记录（默认"支付中"）。</summary>
    private void InsertRecord(string orderNo, decimal amount, PayMethod method, string channel, string status,
        string memberCard, string memberName, string splitGroup = "")
    {
        AppDb.UpsertPaymentRecord(new PaymentRecord
        {
            OrderNo = orderNo,
            Amount = amount,
            Method = MethodLabel(method),
            Channel = channel,
            Status = status,
            MemberCard = memberCard,
            MemberName = memberName,
            CreatedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
            SplitGroup = splitGroup,
            TicketNo = _ticketNo
        });
    }

    private static string LocalOrderNo() =>
        "ML" + DateTime.Now.ToString("yyyyMMddHHmmss") + new Random().Next(1000, 9999);

    private static string MethodLabel(PayMethod m) => m switch
    {
        PayMethod.WeChat => "微信",
        PayMethod.AliPay => "支付宝",
        PayMethod.UnionPay => "银联云闪付",
        PayMethod.Balance => "会员余额",
        PayMethod.Cash => "现金",
        _ => "聚合收款"
    };

    // ---------------- 现金付款（可只付一部分） ----------------

    /// <summary>
    /// 现金收款：弹窗输实收现金 → 自动算找零（找零 &gt; 100 元直接拒绝）。
    /// 实收少于应收时按【部分收款】记账，差额成为本单剩余，继续用现金或其它方式收。
    ///
    /// 应付现金会先按 <see cref="UiSettings.CashRounding"/> 取整（舍分 / 四舍五入），
    /// 让顾客付整钱、找零更顺；原始应收作为"应收基准"保留在弹窗与记账备注里，方便对账。
    /// </summary>
    private void PayByCash(decimal due, decimal receivedProvided = -1m)
    {
        var cashDue = CashChange.RoundCash(due, _ui.CashRounding, _ui.CashRoundingFree);   // 现金这条的"应付"（已取整）

        decimal received, change;
        bool partial;

        if (receivedProvided >= 0m)
        {
            /* ★ v102：实收金额已经在「确认收款」窗里输好了 —— 直接记账，不再弹第二个窗。
               规则一个字没改，还是 CashChange 那一套：实收 ≥ 应付 → 收齐（找零上限 100），
               实收 < 应付 → 部分收款。 */
            var r = CashChange.Check(cashDue, receivedProvided, out change, out var rest);
            if (r != CashChange.Result.Ok && r != CashChange.Result.Partial)
            {
                SetStatus(CashChange.Describe(r, cashDue, receivedProvided, change, rest), false);
                FocusMain();
                return;
            }
            received = receivedProvided;
            partial  = r == CashChange.Result.Partial;
        }
        else
        {
            /* 老路径（独立现金弹窗）：留给"从别的地方调进来"的兜底，行为与 v101 完全一致。 */
            var dlg = new CashDialog(cashDue, due) { Owner = this };
            dlg.ShowDialog();
            if (!dlg.Paid) { FocusMain(); return; }
            received = dlg.Received;
            change   = dlg.Change;
            partial  = dlg.Partial;
        }

        var roundingNote = Math.Abs(cashDue - due) >= 0.005m
            ? $"（应收基准 {due:0.00} → 现金应付 {cashDue:0.00}）"
            : "";

        // ---- 部分收款：记一笔现金，剩余继续收 ----
        if (partial)
        {
            var group = _bill.AddPartial(received);   // 第一笔部分款时生成本单拆分组号
            _partLabels.Add("现金");

            AppDb.UpsertPaymentRecord(new PaymentRecord
            {
                OrderNo = LocalOrderNo(),
                Amount = received,
                Method = "现金",
                Channel = "现金",
                Status = "成功",
                MemberCard = _currentMember?.CardNo ?? "",
                MemberName = _currentMember?.Name ?? "",
                CreatedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
                SplitGroup = group,
                TicketNo = _ticketNo,
                Remark = $"拆分单 {group} 第 {_bill.Parts} 笔：现金部分收款 {received:0.00} 元，本单剩余 {_bill.Remaining:0.00} 元{roundingNote}"
            });

            RefreshCart();   // 保持选中，继续收款时不用重新点一行
            UpdateSplitBar();
            SetStatus($"已收现金 {received:0.00} 元（部分收款），本单剩余 {_bill.Remaining:0.00} 元，请继续收款", true);
            FocusMain();
            return;
        }

        // ---- 收齐：含找零提示 ----
        var settledGroup = _bill.Active ? _bill.GroupNo : "";
        var settledNote  = settledGroup.Length > 0
            ? $"拆分单 {settledGroup} 第 {_bill.Parts + 1} 笔：现金结清{roundingNote}，实收 {received:0.00}，找零 {change:0.00}"
            : $"现金收款成功{roundingNote}：实收 {received:0.00} 元，找零 {change:0.00} 元";

        AppDb.UpsertPaymentRecord(new PaymentRecord
        {
            OrderNo = LocalOrderNo(),
            Amount = cashDue,
            Method = "现金",
            Channel = "现金",
            Status = "成功",
            MemberCard = _currentMember?.CardNo ?? "",
            MemberName = _currentMember?.Name ?? "",
            CreatedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
            SplitGroup = settledGroup,
            TicketNo = _ticketNo,
            Remark = settledNote
        });

        SettlePart(cashDue, "现金", settledNote, received, change, due);
    }

    // ---------------- 拆分收款：状态与收尾 ----------------

    /// <summary>
    /// 记一笔收齐/收完的款项：
    ///   · 不在拆分中 → 收款成功后恢复默认状态；
    ///   · 在拆分中 → 累加本笔，收齐则结算整单（对账文案写清每一笔），未收齐则继续收剩余。
    /// </summary>
    /// <param name="dueBasis">未取整的应收基准（抹零前整单应收），用于算 round_off；-1 = 无取整。</param>
    private void SettlePart(decimal amount, string label, string? successMsg = null,
        decimal cashReceived = 0m, decimal cashChange = 0m, decimal dueBasis = -1m)
    {
        // 小票号在 ResetAfterPayment 里会被清掉，而"上一单"卡要用它，先拓住
        var ticket = _ticketNo;

        if (!_bill.Active)
        {
            SaveSaleItemsOnce();
            var tendered = cashReceived > 0m;
            var due      = amount;
            var received = tendered ? cashReceived : amount;
            var change   = tendered ? cashChange : 0m;
            UploadOrderToBackend(ticket, due, received, change, null, label, dueBasis);   // 上报整单（先入队，异步传）
            // ★ 单笔收齐也要补会员消费入账 —— 拆分账收齐走 FinishBill 里有 NotifyMemberSpend，
            //   这里之前漏了，导致挂会员单笔收款（现金/扫码一笔结清）后台看不到消费流水。
            //   余额单笔：label 含"余额" → 现金部分算出 0，NotifyMemberSpend 内部自动跳过，不会双记。
            // v1.0.84（需求方）：积分按「券后应收 due」算，不是「实付金额 received」。
            //   现金支付时顾客给100元，应付11元，抹零后 cashDue=11元。
            //   积分应该按消费额11元算，不能按实付100元算。
            //   和 FinishBill 保持一致：传 paid（实际支付额），但单笔时 paid = due = amount。
            NotifyMemberSpend(ticket, due, new List<OrderUploader.PayPart>
            {
                new OrderUploader.PayPart { Method = label, Channel = ChannelOf(label), Amount = due },
            }, label);
            // v94 收银日志：收款结清（一单一笔）—— 连着商品明细一起留痕
            var settleExtra = LogStore.CartJson(_cart, $"收款结清：{label}");
            LogStore.Write(LogAct.PaySettle,
                $"收款结清 {label} {amount:0.00} 元（应收 {due:0.00}，实收 {received:0.00}，找零 {change:0.00}）"
                + $"，小票 {ticket}，{_cart.LineCount} 种商品 {Num.Fmt(_cart.TotalQty)} 件",
                totalBefore: due, totalAfter: 0m,
                diff: decimal.Round(_cart.Subtotal - due, 2, MidpointRounding.AwayFromZero),
                orderNo: ticket, ticketNo: ticket, extra: settleExtra);

            // ★ 小票快照必须在 ResetAfterPayment 之前抓：那里会清掉购物车和会员，
            //   之后再去取就只剩一张空单了。
            var singleParts = new List<MiLiCashier.PayPart>   // ⑧b 单笔收款：小票上列出这一笔构成
            {
                new MiLiCashier.PayPart { Method = label, Name = label, Amount = due, Time = DateTime.Now.ToString("HH:mm") },
            };
            var receipt = _ui.AutoPrintReceipt
                ? BuildReceipt(ticket, due, received, change, label, tendered, singleParts)
                : null;

            var note = ResetAfterPayment();
            // ⚠️ 先 ResetAfterPayment（清空本单）再显示：商品区空出来，提示卡才站得住
            ShowLastOrder(due, received, change, label, tendered, ticket);
            FirePrint(receipt);   // 小票快照是上面 Reset 之前抓的，这里丢后台去打
            SetStatus((successMsg ?? $"{label}收款成功 {amount:0.00} 元") + note, true);
            Voice.Settle(received, change);   // v110：结算成功语音播报（实收/找零；内部吞异常）
            // v1.2.9 硬件外设：现金单弹钱箱（配置里关掉就不动），客显亮一笔实收/找零
            if (tendered) CashDrawer.KickIfCash();
            CustomerDisplay.ShowSettled(due, received, change);
            return;
        }

        _bill.AddFull(amount);
        _partLabels.Add(label);

        if (_bill.IsSettled)
        {
            // 拆分的每一笔都要上报（后台按「一单多笔支付」记 pos_order_pay），
            // 所以快照必须在 _bill.Reset() 之前取
            var payParts = new List<OrderUploader.PayPart>();
            var receiptParts = new List<MiLiCashier.PayPart>();   // ⑧b 小票上列付款构成（与上报用 PayPart 区分）
            for (int i = 0; i < _bill.PartAmounts.Count; i++)
            {
                var m = i < _partLabels.Count ? _partLabels[i] : label;
                payParts.Add(new OrderUploader.PayPart
                {
                    Method  = m,
                    Channel = ChannelOf(m),
                    Amount  = _bill.PartAmounts[i],
                });
                receiptParts.Add(new MiLiCashier.PayPart
                {
                    Method = m,
                    Name   = m,
                    Amount = _bill.PartAmounts[i],
                    Time   = DateTime.Now.ToString("HH:mm"),
                });
            }

            // v1.0.43：收尾统一交给 FinishBill（与结算窗多笔路径同一条，免得两处走偏）
            FinishBill(ticket, _bill.OriginalDue, _bill.Paid, cashChange, label,
                cashReceived > 0m, payParts, receiptParts, CashNameSet(), dueBasis);
            return;
        }

        // 还差钱（商品被加进来等情况）：继续收剩余
        RefreshCart();
        UpdateSplitBar();
        SetStatus(successMsg ?? $"已收 {label} {amount:0.00} 元，本单剩余 {_bill.Remaining:0.00} 元，请继续收款", true);
        FocusMain();
    }

    /// <summary>刷新拆分收款提示条（不在拆分中则隐藏）。</summary>
    private void UpdateSplitBar()
    {
        if (!_bill.Active)
        {
            SplitBar.Visibility = Visibility.Collapsed;
            return;
        }
        SplitBar.Visibility = Visibility.Visible;
        SplitInfo.Text = $"应收 {_bill.OriginalDue:0.00}　·　已收 {_bill.Paid:0.00}（{_bill.Parts} 笔）　·　剩余 {_bill.Remaining:0.00}";
        SplitHint.Text = $"拆分组号 {_bill.GroupNo}（收款记录里按此组号归集）。剩余可继续用现金部分收，或用微信 / 支付宝 / 银联 / 巨彩付 / 会员余额按剩余金额整笔收完。";
    }

    // ---------------- 小票打印（结算窗里勾了「结算后自动打印小票」才走） ----------------

    /// <summary>
    /// 把这一单的小票内容抓成快照。
    ///
    /// ★ 必须在 <see cref="ResetAfterPayment"/> **之前**调 —— 那里会把购物车和会员都清掉，
    ///   之后再取就只剩一张空单（上一单提示卡当年就踩过这个坑）。
    /// </summary>
    /// <param name="parts">各笔付款（对话框拆分好的多笔 / 单笔），用来在小票上列出付款构成；
    ///   用全限定名 <see cref="MiLiCashier.PayPart"/> 以区别于上报用的 <see cref="Data.OrderUploader.PayPart"/>。</param>
    private ReceiptData BuildReceipt(string ticket, decimal payable, decimal received,
        decimal change, string method, bool tendered, List<MiLiCashier.PayPart>? parts = null)
        => new()
        {
            TicketNo   = ticket,
            Time       = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
            ShopName   = ShopInfoText.Text,
            Cashier    = Session.Display.Length > 0 ? Session.Display : Session.Code,
            Member     = _currentMember == null ? "" : MemberSummary(_currentMember),
            // v1.0.128：会员主键给推荐接口用（后台据此翻该会员的历史购买偏好）
            MemberId   = _currentMember?.ErpId ?? 0,
            Lines      = _cart.Lines.ToList(),
            Subtotal   = _cart.Subtotal,
            Discount   = _cart.DiscountPercent,
            Payable    = payable,
            Received   = received,
            Change     = change,
            Method     = method,
            Tendered   = tendered,
            Parts      = parts ?? new List<MiLiCashier.PayPart>(),
            Copyright  = CopyText.Text,
            CouponCut  = CouponCut,
            CouponText = _coupons.Count == 0 ? ""
                       : string.Join("、", _coupons.Select(c => c.Name)),
            // v1.0.101：积分抵现（小票印「积分抵 -X.XX / 积分：Y 分」）
            PointUse   = _usePoints,
            PointCut   = _pointCut,
            // 品牌小票（好想来模板）用到的票面信息：手机号打码、会员总积分、本次积分估算、门店信息
            MemberPhone  = _currentMember == null ? "" : MaskPhone(_currentMember.Phone),
            MemberPoints = _currentMember?.Points ?? 0,
            PointEarn    = PointEarnOf(payable),
            StoreAddress = CashierConfigStore.LastStore.Address,
            StorePhone   = CashierConfigStore.LastStore.Phone,
            StoreHours   = CashierConfigStore.LastStore.Hours,
            StoreHotline = CashierConfigStore.LastStore.Hotline,
        };

    /// <summary>
    /// 本次积分（票面用）：按门店积分比例（后台 points_earn_rate，默认 1 元 1 分）估算。
    ///
    /// ⚠️ 只是「给顾客看的估算」：后台若配了按品类的积分规则、会员日倍数、不参与积分的商品，
    ///    实际入账以后台积分流水为准。没会员 / 门店没配比例时返回 0，票面整行不印 —— 宁可不印，不印错的。
    /// </summary>
    private int PointEarnOf(decimal payable)
    {
        if (_currentMember == null) return 0;
        var rate = CashierConfigStore.LastStore.EarnRate;
        if (rate <= 0m) return 0;
        var pts = Math.Floor(Math.Max(0m, payable) * rate);
        return pts <= 0m || pts > int.MaxValue ? 0 : (int)pts;
    }

    /// <summary>
    /// 丢后台线程去打小票。
    ///
    /// 三条底线：① 绝不在 UI 线程上等打印机（老式小票机很慢）；
    /// ② 没接打印机 / 驱动报错一律不抛，只在状态栏说一句；
    /// ③ 打印只是"账目复述"，不改任何金额、不重复记账。
    /// </summary>
    private void FirePrint(ReceiptData? data)
    {
        if (data == null) return;
        // ★ v1.0.111 打印必须跑在 STA 线程：小票排版要构造 WPF 视觉对象（二维码/表格线），
        //   Task.Run 拉起来的线程是 MTA，一排版就抛「调用线程必须为 STA」——以前小票打不出来就是这个。
        //   单开一条后台 STA 线程，既不卡收银界面，也不会再被线程单元卡死。
        var th = new System.Threading.Thread(() =>
        {
            var r = (Ok: false, Message: "");
            try { r = ReceiptPrinter.Print(data); }
            catch (Exception ex) { r = (false, ex.Message); }
            if (!r.Ok && Dispatcher != null)
                Dispatcher.BeginInvoke(new Action(() => SetStatus("小票没打出来：" + r.Message, false)));
        });
        th.SetApartmentState(System.Threading.ApartmentState.STA);
        th.IsBackground = true;
        th.Start();
    }

    private void CancelSplitBtn_Click(object sender, RoutedEventArgs e) => EndOrder();

    /// <summary>
    /// 收款成功后回到默认状态：清空会员 + 清空本单商品 + 结束拆分状态。
    ///
    /// 「收款后是否自动开始下一单」可在「设置」里关掉（UiSettings.AutoClearAfterPay）：
    /// 关掉时只清会员、保留本单商品，由收银员自己点「清空本单」——有些门店习惯收完先核对一遍。
    /// 但**小票号与明细落库标记一定要复位**，否则下一笔收款会并进上一单的小票里。
    ///
    /// 返回一句收尾文案，由调用方拼到状态栏消息后面（"是不是已经开下一单"说清楚）。
    /// </summary>
    private string ResetAfterPayment()
    {
        ClearMember();
        _coupons.Clear();          // 券只属于这一单（核销由 ERP 结算事务完成，见 _coupons 注释）
        _usePoints = 0m;           // v1.0.101：积分同样只属于这一单（小票已打完，这里清安全）
        _pointCut  = 0m;
        _ticketNo = "";
        _saleItemsSaved = false;

        if (_ui.AutoClearAfterPay)
        {
            ClearOrder();
            FocusMain();
            return "，已恢复默认状态";
        }

        FocusMain();
        return "；按设置保留了本单，核对完请点「清空本单」开始下一单";
    }

    /// <summary>折扣百分比 → 人话（100 → 「不打折」；85 → 「8.5 折（85%）」）。操作日志文案用。</summary>
    private static string DiscPctText(decimal pct)
        => pct >= 99.99m ? "不打折" : $"{pct / 10m:0.##} 折（{pct:0.##}%）";

    // ---------------- 状态栏 ----------------

    private void SetStatus(string msg, bool ok)
    {
        StatusText.Text = msg;
        // v92 深色主题：状态行底色是深藏青，原来的深绿/深红在深底上发闷看不清
        StatusText.Foreground = ok
            ? new SolidColorBrush(Color.FromRgb(0x3F, 0xD0, 0x7A))   // 亮绿：成功
            : new SolidColorBrush(Color.FromRgb(0xFF, 0x8A, 0x80));  // 亮红：需要注意

    }

    /// <summary>
    /// 上一单摘要：收款成功后显示在商品录入区，提醒收银员找零（见 <see cref="UpdateLastOrderPanel"/>）。
    /// </summary>
    /// <param name="No">小票号（可空）。</param>
    /// <param name="Time">收款时刻 HH:mm:ss。</param>
    /// <param name="Method">付款方式；拆分成多笔时是最后一笔的方式。</param>
    /// <param name="Due">应收；现金为取整后的应付现金。</param>
    /// <param name="Received">实收（顾客递的钱）；非现金等于应收。</param>
    /// <param name="Change">找零。</param>
    /// <param name="Tendered">是否收的现钱（决定卡片要不要突出找零）。</param>
    /// <param name="Parts">拆成几笔收完，1 = 一笔收清。</param>
    private sealed record LastOrderSummary(
        string No, string Time, string Method,
        decimal Due, decimal Received, decimal Change,
        bool Tendered, int Parts);
}
