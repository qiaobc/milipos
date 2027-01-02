using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Threading;
using MiLiCashier.Data;
using MiLiCashier.Models;
using MiLiCashier.Payments;

namespace MiLiCashier;

/// <summary>
/// 「确认收款」窗（v112 起重做，结算的唯一入口）。
///
/// 需求方 2026-09-21 的参考图 + 2026-09-23 的七条验收标准，本轮一次性落地：
///   ① 付款方式只显示后台启用且最常用 5 个，第 6 格「更多支付」列出其余已启用方式；
///   ② 已付改成「逐笔多行明细」，每行可单独撤销，待付实时刷新；
///   ③ 已付合计 ≥ 应收即点亮「结算」（主色），同时算找零；
///   ④ 会员余额不再置灰 —— 没录会员时点它会引导先录会员，再回来扣；
///   ⑤ 实收框点一下全选，输数字整体替换（修「10 后加 5 变 105」的 bug）；
///   ⑦ 截图摆拍模式（UiSettings.ShotDefaults）下结算只关窗不落库，外加 ShotFill/ShotRead 供自检。
///
/// 删掉了 v111 那套「拆分付款 / 先收一部分回头再收」的状态机（_partialArmed 按两次才记账）：
/// 现在一笔单可以在同一个窗里分多次收、每行留痕，收满即结算，不再关窗重开。
///
/// v111.1（2026-09-23 需求方反馈）修两处：
///   · 「输完金额要点两次确定才结算」→ <see cref="PrimaryAction"/> 记完这一笔若正好收满，当场结算；
///   · 现金取整 / 多付现金时本单结不了账、找零丢 → <see cref="ReadyToSettle"/> 放行取整差额，
///     并新增 <see cref="Payable"/> / <see cref="Change"/> 两个出口带给 MainWindow。
///
/// 对外公开签名（构造函数 / Selected / CashReceived / ScannedCode / PrintReceipt）保持不变量，
/// 主界面无需改动即可编译；多笔明细通过新增的 <see cref="Parts"/> 暴露给后续接线。
/// </summary>
public partial class CheckoutDialog : Window
{
    /// <summary>
    /// 付款方式格子的角标底色（按后台下发的 key 认，两套主题都跟）。
    /// v112.2（2026-09-23）：付款方式改成**后台可自定义的列表**后，名称 / 顺序 / 币种都由后台说了算，
    /// 这里只管「哪个 key 用哪个颜色」；后台新加的自定义方式用中性色 PayOther。
    /// </summary>
    private static string BrushKeyOf(string key) => (key ?? "").Trim().ToLowerInvariant() switch
    {
        "cash"      => "Teal",
        "aggregate" => "Brand",
        "wechat"    => "WeChat",
        "alipay"    => "AliPay",
        "unionpay"  => "Danger",
        "balance"   => "Purple",
        _           => "PayOther",
    };

    // v1.0.32：_due / _cashDue 去掉 readonly —— 用券之后应收要被压低（见 ApplyCoupons）
    private decimal _due;               // 本单应收（用券后 = 原始应收 − 券减）
    private readonly decimal _paid;     // 开场前已经收过的（历史拆分残留，仅用于待付基准）
    private decimal _cashDue;           // 现金应付（按店铺取整规则算过，用券后同步压低）
    private readonly decimal _due0;     // 原始应收（未扣券）：换券 / 退券的回滚基准
    private readonly decimal _cashDue0; // 原始现金应付
    private Member? _member;            // 当前会员（可运行时被录入窗改写）
    private readonly MethodSwitches _methods;

    /// <summary>v1.0.47：现金是否默认预填全款（来自 UiSettings.CashFullByDefault）。</summary>
    private readonly bool _cashFullByDefault;

    /// <summary>本次铺进格子的付款方式（后台下发的有序列表；老后台时由开关拼出默认 6 个）。</summary>
    private readonly List<PayChannel> _channels;

    private PayChannel _selected = new() { Key = "cash", Name = "现金", Kind = "cash" };
    private bool _chosen;

    /// <summary>本窗逐笔收款记录（需求方要的「多行明细」）。</summary>
    private readonly List<PayPart> _parts = new();

    /// <summary>前 5 格上「可见可用」的付款方式（含会员余额，未录会员也照样可点）。</summary>
    private readonly List<Cell> _cells = new();

    /// <summary>前 5 个之外、点「更多支付」才列出的已启用方式。</summary>
    private List<PayChannel> _moreChannels = new();

    /// <summary>扫码自动收款时暂存的顾客付款码（兼容老 MainWindow 的 ScannedCode 出口）。</summary>
    private string _scannedPending = "";

    /// <summary>窗口级扫码：把“扫码枪扫来的顾客付款码”和“收银员手输的实收金额”分开（看输入速度）。</summary>
    private readonly InputRouter _router;

    /// <summary>
    /// v103.1 修复「输入 1 显示 11」：最近一次由慢速人输路径写进实收框的字符串。
    /// 扫码枪扫码开始时（首字符往往先按慢速落框）用它把字符从框里收回来。
    /// </summary>
    private string _landed = "";

    /// <summary>扫码枪没配回车后缀时的兜底轮询（停 120ms 就当作扫完了）。</summary>
    private readonly DispatcherTimer _scanTimer = new() { Interval = TimeSpan.FromMilliseconds(120) };

    /// <summary>付款方式格子的一条记录（按钮 + 方式 + 快捷键 + 是否可点）。</summary>
    private sealed class Cell
    {
        public required Button Button { get; init; }
        public required PayChannel Channel { get; init; }
        public required int Hotkey { get; init; }
        public bool On { get; set; }

        // v1.2.3：选中态要"一眼看得见"，得能摸到格子里的零件
        public required TextBlock NameText { get; init; }
        public required Border BadgeWall { get; init; }
        /// <summary>选中时左侧那条品牌色竖条。</summary>
        public required Border SelBar { get; init; }
        /// <summary>右上角那颗角标：平时显示快捷键号，选中变「已选」，未配置变「未配」。</summary>
        public required Border Cap { get; init; }
        /// <summary>角标里的字。</summary>
        public required TextBlock CapText { get; init; }
    }

    // ---------------- 给调用方（MainWindow）的结果 ----------------

    /// <summary>收银员选中的付款方式；取消为 null。</summary>
    public PayMethod? Selected { get; private set; }

    /// <summary>现金实收金额（仅当 <see cref="Selected"/> 是现金时有意义）。</summary>
    public decimal CashReceived { get; private set; } = -1m;

    /// <summary>扫到的顾客付款码。非空 = 直接走配置好的第三方支付（巨彩付被扫）。</summary>
    public string ScannedCode { get; private set; } = "";

    /// <summary>「结算后自动打印小票」是否勾着。</summary>
    public bool PrintReceipt => PrintChk.IsChecked == true;

    /// <summary>本窗逐笔收款明细（新增出口，供 MainWindow 拼小票 / 上报后台）。</summary>
    public List<PayPart> Parts { get; private set; } = new();

    /// <summary>v1.2.2：窗口内「已收合计」只读出口（自检 / 截图用，收货时按它判定是否收满）。</summary>
    public decimal PaidNow => PaidTotal;

    /// <summary>
    /// v1.0.48（需求方）：走支付通道的方式（聚合收款 / 微信 / 支付宝 / 银联云闪付）点中格子时，
    /// 由本窗回调 MainWindow 弹出真实扣款窗（PayDialog 扫顾客付款码）；返回 true = 扣款成功。
    ///
    /// 参数：(该付款方式渠道, 本笔金额（外币方式为该币种金额、人民币方式即人民币）, 备注文案)。
    /// null = 不接通道（自检 / 截图 / 老调用方），此时通道类方式点击被忽略，不会误记一笔。
    /// </summary>
    public Func<PayChannel, decimal, string, bool>? PayThroughChannel { get; set; }

    /// <summary>
    /// v1.0.118（2026-12-18）：点中「太米积分」格子的回调。
    /// 参数：(该方式, 本笔剩余应付（元）)；返回：（是否收下, 顾客手机号, 实际抵扣金额（元））。
    ///
    /// 太米不像聚合收款那样「扣多少就是多少」——1 元 = 1 分按整分抵，
    /// 8.01 元只能抵 8 分（8.00 元），剩下 0.01 必须留在待付让现金/微信补收。
    /// 所以抵扣额由回调算好带回来（查的是太米那边的实时余额），这里只负责记一笔。
    /// null = 没接（自检 / 截图），此时点太米不记账。
    /// </summary>
    public Func<PayChannel, decimal, (bool Ok, string Phone, decimal Amount)>? PayTaimiChannel { get; set; }

    /// <summary>
    /// v1.2.2（需求方 2026-12-20）：主界面「太米积分」浮动钮点进来时置 true ——
    /// 窗一开就自动落到太米积分那一格（<see cref="PickTaimi"/>），收银员少按一下。
    /// 关掉 / 没启用时就只给一句提示，其余照旧，不影响收钱。
    /// </summary>
    public bool AutoPickTaimi { get; set; }

    /// <summary>
    /// 把「太米积分」这一格选中（等同收银员自己点一下）。
    /// 找不到这一格（后台没启用）返回 false，什么都不改。
    /// </summary>
    public bool PickTaimi()
    {
        var ch = _cells.Select(c => c.Channel).FirstOrDefault(c => c != null && c.IsTaimi);
        if (ch == null) return false;
        Select(ch);
        return true;
    }

    /// <summary>
    /// 本单结算基准（= MainWindow 记账用的「应收」）：
    /// 整单走现金且店铺开了取整时是取整后的现金应付，其余情况就是原始应收。
    /// ⚠️ 不带这个数出去，MainWindow 只能用「原始应收」开始拆分账 —— 现金取整时那几分差额
    ///    会让拆分账永远收不齐（本单卡在"剩余 0.08"，账也上不了报）。
    /// </summary>
    public decimal Payable { get; private set; }

    /// <summary>找零（只可能来自现金多付；没有现金笔或没多付就是 0）。</summary>
    public decimal Change { get; private set; }

    /// <summary>本单用掉的券（含每张抵了多少），MainWindow 拿去核销 / 打小票 / 上报。</summary>
    public List<UsedCoupon> Coupons { get; } = new();

    /// <summary>券一共抵了多少（元）。</summary>
    public decimal CouponCut => Coupons.Sum(c => c.Amount);

    /// <summary>
    /// v1.0.101 积分抵现：本单实际使用的积分（0 = 没用）。
    /// MainWindow 上报时原样带给 ERP（use_points），权威抵扣由服务端重算。
    /// </summary>
    public decimal UsePoints { get; private set; }

    /// <summary>v1.0.101 积分抵现抵扣的金额（元，屏幕估算值；权威以 ERP 结算为准）。</summary>
    public decimal PointCut { get; private set; }

    /// <param name="due">本单应收。</param>
    /// <param name="paid">开场前已收（历史拆分残留）。</param>
    /// <param name="itemCount">商品总件数（显示“共 N 件商品”）。</param>
    /// <param name="cashDue">现金应付（已按店铺取整规则算过）。</param>
    /// <param name="member">当前会员（会员余额那格要不要引导录入看它）。</param>
    /// <param name="methods">后台付款方式开关（老后台没下发列表时用它拼一套）。</param>
    /// <param name="autoPrint">上次的“结算后自动打印小票”选择。</param>
    /// <param name="channels">后台下发的付款方式有序列表（v1.0.34）。null / 空 = 按开关拼默认 6 个。</param>
    /// <param name="lines">本单明细（券的「指定品类 / 指定商品」要按它算可用金额）。</param>
    /// <param name="usedCoupons">已经选好的券（重复打开结算窗时带上，不丢）。</param>
    /// <param name="pointRule">积分抵现规则快照（v1.0.101；null = 不显示积分区）。</param>
    public CheckoutDialog(decimal due, decimal paid, decimal itemCount, decimal cashDue,
        Member? member, MethodSwitches methods, bool autoPrint, List<PayChannel>? channels = null,
        IEnumerable<CartLine>? lines = null, IEnumerable<UsedCoupon>? usedCoupons = null,
        bool cashFullByDefault = false, PointRuleSnapshot? pointRule = null)
    {
        InitializeComponent();
        Ime.Disable(this);   // 只输码 / 数字，关掉中文输入法

        // v103.1 修复「输入 1 变 11 / 0.1 变 0.111」：Router 只挂纯内存缓冲，
        // 实收框写入全部由 OnPreviewTextInput 自己接管（见下）。
        _router = new InputRouter(new MemoryBuffer());

        _due     = due < 0m ? 0m : due;
        _paid    = paid < 0m ? 0m : paid;
        _due0    = _due;                       // 未扣券的原始应收（换券/退券时回滚用）
        _cashDue = cashDue <= 0m ? _due : cashDue;
        _cashDue0 = _cashDue;
        _lines   = lines?.ToList() ?? new List<CartLine>();
        if (usedCoupons != null) Coupons.AddRange(usedCoupons);
        _member  = member;
        _methods = methods ?? new MethodSwitches();
        _cashFullByDefault = cashFullByDefault;
        _pointRule = pointRule;   // v1.0.101：积分规则快照（InitPointRow 时兜底读 PointRuleStore.Last）
        // v1.0.34：后台下发的付款方式列表优先；没下发（老后台）就按开关拼一套
        _channels = (channels != null && channels.Count > 0)
            ? channels
            : MethodSwitches.Channels(_methods);

        // 大按钮跟着 2 行格子一样高：清掉 BtnBase 里写死的 Height=44，交给 VerticalAlignment=Stretch。
        PayBtn.Height = double.NaN;

        AmountText.Text = Money(_due);
        DueText.Text    = Money(_due);
        PaidText.Text   = Money(_paid);
        CountText.Text  = $"共 {Num.Fmt(itemCount)} 件商品";
        // 实收框**不预填**：点一下输入框、输数字即整体替换（修「10 后加 5 变 105」）。
        AmountBox.Text  = "";
        PrintChk.IsChecked = autoPrint;

        BuildCells();
        BuildQuickRow();
        ApplyCoupons();     // 有已选券先把应收压下来，再刷新
        InitPointRow();     // v1.0.101：有会员 + 有可用积分才显示积分抵现行
        Refresh();
        RenderParts();
        RenderCouponText();

        _scanTimer.Tick += ScanTimer_Tick;

        // ★ v1.0.108（需求方）：**主界面先选会员、后开结算窗**时，券也要自动带出来。
        //   原来 TryAutoShowCouponPicker 只挂在「结算窗内现场录会员」(EnsureMember) 这一条路上，
        //   先选会员再加商品的用户永远享受不到自动弹券（识别会员那一刻购物车是空的，
        //   MainWindow.AutoShowCouponPicker 直接 return 了，之后没有任何补弹点）。
        //   Loaded 触发保证窗体摆好之后再弹（构造里弹会被父窗的位置计算卡住）；
        //   已带券进来（Coupons 非空）就不重复弹。
        if (Coupons.Count == 0)
        {
            Loaded += (_, __) => TryAutoShowCouponPicker();
        }
    }

    // ---------------- v1.0.32 用券 ----------------
    //
    // 券减**不塞进整单折扣**：折扣是「打折」按钮改的、会印在小票「折扣」行、也进上报的
    // discount_amount_cents；券是独立的让利，必须单独一行、单独上报，否则对账分不清
    // 这单到底是打了折还是用了券。所以这里单独存 Coupons，直接把应收压低。

    private readonly List<CartLine> _lines = new();

    /// <summary>用券入口：弹出券列表（会员名下的 + 手输券码），选中即校验并压应收。</summary>
    private void CouponBtn_Click(object sender, RoutedEventArgs e)
    {
        var card = _member?.CardNo ?? "";
        var memberId = _member?.ErpId ?? 0;

        // ★ v1.0.98：先查名下有没有「本单能抵」的券，没有就不弹窗。
        //   （没录会员时不拦：手输纸质券码是散客唯一用券途径。）
        //   v1.0.93 起就有这道闸，但以前只判「有没有券」不判「能不能抵」——
        //   满 100 减 30 的券在 20 元的单上也会弹出来，选了还被告知用不了。
        if (memberId > 0)
        {
            try
            {
                var list = CouponStore.List(memberId, _lines);
                if (!list.Any(c => c.Usable))
                {
                    ShowWarn(list.Count == 0
                        ? "该会员名下没有可用优惠券"
                        : "该会员的券在本单都抵不了（差门槛或限指定商品）");
                    Activate();
                    return;
                }
                OpenCouponPicker(card, memberId, list);
                return;
            }
            catch { /* 查询失败就照旧弹窗，让窗内自己提示 */ }
        }

        OpenCouponPicker(card, memberId, null);
    }

    /// <summary>
    /// 开券选择窗（v1.0.98 从两个入口抽出来共用）。
    /// <paramref name="preloaded"/> 非空 = 调用方已经查过一轮（带每张的本单可抵额），
    /// 窗口直接绑定并自动选中第一张可用的券，不再自己查第二次。
    /// </summary>
    private void OpenCouponPicker(string card, long memberId, List<CouponInfo>? preloaded)
    {
        try
        {
            var dlg = new CouponPickerDialog(card, _due0, _lines, Coupons, preloaded, memberId)
            {
                Owner = this,
            };
            var ok = dlg.ShowDialog() == true;
            if (!ok || dlg.Picked == null) return;
            Coupons.Add(dlg.Picked);
            ApplyCoupons();
            Refresh();
            RenderParts();
            RenderCouponText();
        }
        catch (Exception ex)
        {
            ShowWarn("用券失败：" + ex.Message);
        }
        finally
        {
            Activate();
        }
    }

    /// <summary>把已选券的抵扣从应收里扣掉（原始应收 _due0 不动，换券时才有据可依）。</summary>
    private void ApplyCoupons()
    {
        var afterCoupon = _due0 - CouponCut;
        _due = afterCoupon < 0m ? 0m : afterCoupon;
        // ★ v1.0.101：积分抵现叠在券之后 —— 与 ERP 的计算顺序一致
        //   （goods → 促销 → 整单优惠 → 券 → 积分 → 抹零，见 services/sale.ts computeTail）
        ApplyPoints();
    }

    /* ---------------- v1.0.101 积分抵现 ---------------- */

    /// <summary>积分规则快照（开窗时由 MainWindow 传入；EnsureMember 后重新拉取）。</summary>
    private PointRuleSnapshot? _pointRule;

    /// <summary>本单确认使用的积分（估算后实际可用的，可能小于收银员输入）。</summary>
    private decimal _pointUse;

    /// <summary>积分抵减金额（元）。</summary>
    private decimal _pointCut;

    /// <summary>积分区显隐：有会员 + 有可用积分 + 后台开了抵现三者缺一不可。</summary>
    private void InitPointRow()
    {
        // 始终读最新快照：EnsureMember 现场录入会员后会后台刷新 PointRuleStore.Last
        _pointRule ??= PointRuleStore.Last;
        if (_pointRule == null || !_pointRule.Usable || (_member?.ErpId ?? 0) <= 0)
        {
            PointRow.Visibility = Visibility.Collapsed;
            return;
        }
        PointRow.Visibility = Visibility.Visible;
        PointAvailText.Text = $"可用 {_pointRule.MemberPoints:0.##} 分";
    }

    /// <summary>把已确认的积分抵扣从应收里扣掉，现金应付 / 大数字 / 抵扣文案跟着刷新。</summary>
    private void ApplyPoints()
    {
        // 券后应收都抵光了就不再多抵（与 ERP afterCoupon 兜底同向）
        var max = Math.Max(0m, _due);
        var cut = _pointUse > 0m ? Math.Min(_pointCut, max) : 0m;
        _pointCut = cut;
        _due = max - cut;
        // ★ 先减券额/积分，再抹零 —— 不能先抹零再减（否则抹零差额被放大）
        //   例：合计 5.01，券抵 0.01，应收应为 5.00。
        //   错误做法：cashDue0 = Round(5.01) = 5.00，cashDue = 5.00 - 0.01 = 4.99
        //   正确做法：due = 5.01 - 0.01 = 5.00，cashDue = Round(5.00) = 5.00
        var settings = UiSettings.Load();
        var rounding = settings.CashRounding;
        _cashDue = CashChange.RoundCash(_due, rounding, settings.CashRoundingFree);
        AmountText.Text = Money(_due);
        PointCutText.Text = cut > 0m ? $"抵 -{cut:0.00}" : "";
    }

    /// <summary>积分输入框变化：本地估算抵扣额（与 ERP calcPointDeduct 同向），实时刷新应收。</summary>
    private void PointBox_TextChanged(object sender, TextChangedEventArgs e)
    {
        if (!IsLoaded) return;
        HideWarn();
        RecalcPoints();
    }

    /// <summary>
    /// 按输入积分重新估算。屏幕金额是**估算**：起抵门槛、可用积分、单笔上限
    /// 都在本机按缓存规则判；权威抵扣以 ERP 结算重算为准（本机只保证不多估）。
    /// </summary>
    private void RecalcPoints()
    {
        var raw = (PointBox.Text ?? "").Trim();
        var want = raw.Length > 0 && decimal.TryParse(raw, out var w) ? w : 0m;
        if (want < 0m) want = 0m;

        // 券后应收才是积分的抵扣基准（ERP：积分抵的是「券后」的剩余）
        var (use, cut) = PointRuleStore.Estimate(_pointRule, Math.Max(0m, _due0 - CouponCut), want);
        _pointUse = use;
        _pointCut = cut;

        // 输入了却抵不了：给人话原因，不静默按 0 处理（收银员会以为抵过了）
        if (want > 0m && use <= 0m && _pointRule != null && _pointRule.Usable)
        {
            ShowWarn(want < _pointRule.MinPoints
                ? $"积分抵现至少 {_pointRule.MinPoints} 分起抵"
                : "本单可抵扣额度不足（受可用积分 / 本笔上限限制）");
        }
        else if (want > 0m && use > 0m && use < want)
        {
            ShowWarn($"按 {use:0.##} 分抵扣（受可用积分 / 本单上限限制）");
        }

        ApplyPoints();
        Refresh();
    }

    /// <summary>「最多」：按本单上限把可用积分填满（应收 × 上限比例 × 每分抵额）。</summary>
    private void PointMaxBtn_Click(object sender, RoutedEventArgs e)
    {
        var max = _pointRule?.MaxPointsFor(Math.Max(0m, _due0 - CouponCut)) ?? 0m;
        if (max <= 0m)
        {
            ShowWarn("本单没有可用的积分抵扣额度");
            return;
        }
        PointBox.Text = max.ToString("0.##");
        PointBox.CaretIndex = PointBox.Text.Length;
        HideWarn();          // 「最多」是明确动作，把过程提示收掉
        RecalcPoints();
    }

    private void RenderCouponText()
    {
        var cut = CouponCut;
        CouponCutText.Text = cut > 0m ? $"券已减 -{cut:0.00}" : "";
    }

    /// <summary>默认选中的付款方式（截图自检断言用）。</summary>
    internal PayMethod CurrentSelection => _selected.Builtin ?? PayMethod.Cash;

    /// <summary>当前选中的付款方式名（自检 / 测试用）。</summary>
    internal string CurrentSelectionName => _selected.Name;

    /// <summary>某个付款方式此刻能不能点（后台开着即可；会员余额未录会员也照样可点）。</summary>
    internal bool IsCellOn(PayMethod m) => _cells.Any(c => c.Channel.Builtin == m);

    /// <summary>按 key 判某方式在不在格子上（自定义方式用它）。</summary>
    internal bool IsCellOnKey(string key) => _cells.Any(c => (c.Channel.Key ?? "") == (key ?? ""));

    /// <summary>前 5 格之外、「更多支付」浮层里还收着几种方式（自检断言用）。</summary>
    internal int MoreCount => _moreChannels.Count;

    /// <summary>当前平铺了几格（自检断言用：后台只配 3 个方式就该只出 3 格）。</summary>
    internal int CellCount => _cells.Count;

    /// <summary>当前格子上的付款方式名，形如 “现金/银行转账/美元现钞”（自检断言用）。</summary>
    internal string CellNames() => string.Join("/", _cells.Select(c => c.Channel.Name));

    /// <summary>某方式是不是收在「更多支付」浮层里（自检断言用）。</summary>
    internal bool IsInMore(PayMethod m) => _moreChannels.Any(c => c.Builtin == m);

    /// <summary>当前可见格子上的快捷键映射，形如 “1=现金,2=聚合收款,...”（截图自检断言用）。</summary>
    internal string HotkeyMap() => string.Join(",", _cells.Select(c => $"{c.Hotkey}={c.Channel.Name}"));

    /// <summary>这一笔的金额基准：现金按取整后的应付，其它方式按本单应收。</summary>
    private decimal PayBase => _selected.IsCash ? _cashDue : _due;

    // ---------------- v1.0.35 多币种 ----------------
    //
    // 铁律：**账目一律人民币**。外币只活在「显示」和「录入」两层 ——
    //   实收框里输的是外币金额，乘汇率折成本币写进 _parts.Amount；
    //   已付/待付/找零/结算基准/小票/上报全还是人民币，所以报表和交班一个字都不用改。

    /// <summary>当前方式是不是外币（非人民币且后台配了汇率）。</summary>
    private bool SelForeign => _selected != null && _selected.IsForeign;

    /// <summary>当前方式的货币符号（外币是 $ / HK$ 等；符号没配就拿币种代码顶）。</summary>
    private string SelSymbol
    {
        get
        {
            if (!SelForeign) return "¥";
            var s = (_selected.Symbol ?? "").Trim();
            return s.Length > 0 ? s : (_selected.Currency ?? "");
        }
    }

    /// <summary>本笔应付的**外币金额**（人民币基准 ÷ 汇率）。人民币方式就是原值。</summary>
    private decimal PayBaseForeign => SelForeign ? _selected.FromCny(PayBase) : PayBase;

    /// <summary>
    /// 外币折算尾差上限：外币按「分」录入，乘汇率回折后最多差半个最小单位（0.005 外币）。
    /// 折算额 ≥ 剩余应付 − 这个尾差时，直接把这一笔按「剩余应付」入账 ——
    /// 外币没有本币零钱可找，硬按折算额入账会永远差几分钱，本单就永远结不了账
    /// （外币结算的常规做法：抹掉折算尾差）。
    /// </summary>
    private static decimal FxTail(PayChannel ch)
        => Math.Max(0.01m, Math.Ceiling((ch != null && ch.Rate > 0m ? ch.Rate : 1m) * 0.005m * 100m) / 100m);

    /// <summary>
    /// 本单所有「现金类」方式的名称集合。
    /// 后台允许把现金改名（如改成“现付”），所以判断“这一笔是不是现金”**不能写死“现金”两个字**。
    /// </summary>
    private HashSet<string> CashNames =>
        _channels.Where(c => c.IsCash).Select(c => c.Name ?? "").ToHashSet();

    /// <summary>已收合计（含开场前已收 + 本窗逐笔）。</summary>
    private decimal PaidTotal => _paid + _parts.Sum(p => p.Amount);

    /// <summary>金额比较容差（分以下的浮点毛刺，不当成"还差钱"）。</summary>
    private const decimal Tolerance = 0.005m;

    /// <summary>
    /// 是否已收满（待付 ≤ 0）：满了「收款」按钮变「结算」主色，再点一下就关窗。
    ///
    /// 现金取整那一路要单独放行：店铺把「现金应付」取整到角 / 元时（<see cref="UiSettings.CashRounding"/>，
    /// 如 19.98 → 19.90），顾客掏的就是取整后的钱 —— 按原始应收判定会永远差那几分、怎么点都结不了账。
    /// 这条只在**整单全是现金**时生效；混付（现金 + 扫码）仍旧按原始应收判定。
    /// </summary>
    private bool ReadyToSettle
    {
        get
        {
            var paid = PaidTotal;
            if (_due - paid <= Tolerance) return true;

            var cashNames = CashNames;
            return _cashDue < _due - Tolerance
                && _parts.Count > 0
                && cashNames.Count > 0
                && _parts.All(p => cashNames.Contains(p.Method ?? ""))
                && _cashDue - paid <= Tolerance;
        }
    }

    private static string Money(decimal v) => "¥" + v.ToString("0.00");

    // ---------------- 付款方式格子（动态，按启用情况） ----------------

    /// <summary>
    /// 按「后台启用」重建格子：前 5 个平铺进 3×2 网格，其余收进「更多支付」。
    /// 关掉的方式**彻底不出现**（需求方：未启用的不要置灰占位）。
    /// 会员余额即使没录会员也照样出现在格子里（只在使用时才引导录入）。
    /// </summary>
    private void BuildCells()
    {
        MethodGrid.Children.Clear();
        _cells.Clear();

        // _channels 已经是「后台启用 + 按后台排序」的列表（上游已兜底至少留一个）
        var enabled = _channels.Where(c => c != null && !string.IsNullOrWhiteSpace(c.Name)).ToList();
        if (enabled.Count == 0)
        {
            enabled = MethodSwitches.Channels(_methods);   // 配置坏了也不能让格子空着
        }

        // ★ v1.0.118：太米积分是「每天都要用」的方式，不能被挤进「更多支付」浮层里
        //   （后台付款方式有 7 个，按原顺序它正好排第 7）—— 插到第 2 格，收银员一开窗就看得见。
        var taimi = enabled.FirstOrDefault(c => c.IsTaimi);
        if (taimi != null)
        {
            enabled.Remove(taimi);
            enabled.Insert(Math.Min(1, enabled.Count), taimi);
        }

        /* v1.7.5：这条规则文案原来写死「巨彩付 / 聪明付款」，后台改名后对不上；
           现在按后台下发的聚合渠道名动态拼，几个聚合通道就列几个。 */
        try
        {
            var aggNames = new List<string>();
            foreach (var c in enabled)
            {
                if (c == null || !c.IsAggregate) continue;
                var n = (c.Name ?? "").Trim();
                if (n.Length > 0 && !aggNames.Contains(n)) aggNames.Add(n);
            }
            if (aggNames.Count > 0 && ChannelRuleText != null)
                ChannelRuleText.Text = string.Join(" / ", aggNames) + "：按当前待付金额收款，金额不可改（付过现金就只扫剩下的）";
        }
        catch { /* 文案失败不影响收款 */ }

        var visible = enabled.Take(5).ToList();
        _moreChannels = enabled.Skip(5).ToList();

        var i = 0;
        foreach (var ch in visible)
        {
            var made = MakeMethodButton(ch, i + 1);
            var btn = made.Btn;
            Grid.SetRow(btn, i / 3);
            Grid.SetColumn(btn, i % 3);
            MethodGrid.Children.Add(btn);
            _cells.Add(new Cell
            {
                Button = btn, Channel = ch, Hotkey = i + 1, On = true,
                NameText = made.NameText, BadgeWall = made.BadgeWall,
                SelBar = made.SelBar, Cap = made.Cap, CapText = made.CapText,
            });
            i++;
        }

        if (_moreChannels.Count > 0)
        {
            // 第 6 格固定是「更多支付」，只有启用数 > 5 才出现；≤5 个时这格留空不占位。
            var more = MakeMoreButton();
            Grid.SetRow(more, 1);
            Grid.SetColumn(more, 2);
            MethodGrid.Children.Add(more);
        }

        if (_cells.Count > 0)
        {
            // v1.2.3：默认选中第一个**能用**的方式（通道没配好的格子不能当默认选中项）
            _selected = (_cells.FirstOrDefault(c => PayChannelGuard.Ready(c.Channel, out _)) ?? _cells[0]).Channel;
        }
        RefreshSelection();
        ApplyPrefill();   // v1.0.47：初始选中也按「现金不预填」规则走一遍
    }

    /// <summary>造一个付款方式格子按钮（角标 + 名 + 快捷键角标 + 已选/未配置标识）。</summary>
    private (Button Btn, TextBlock NameText, Border BadgeWall, Border SelBar, Border Cap, TextBlock CapText)
        MakeMethodButton(PayChannel ch, int hotkey)
    {
        var btn = new Button
        {
            Style = (Style)FindResource("MethodCell"),
            Tag = ch,
            Cursor = Cursors.Hand,
        };

        var badge = new Border
        {
            Width = 30, Height = 30, CornerRadius = new CornerRadius(8),
            VerticalAlignment = VerticalAlignment.Center,
        };
        // Border 的 Background 是 Border.BackgroundProperty（不是 Control.BackgroundProperty），直接取笔刷更稳
        // 主题里没有对应色键（后台新加的自定义方式）时回落到品牌色，绝不因为色键缺失崩掉收银台
        badge.Background = TryFindResource(BrushKeyOf(ch.Key)) as System.Windows.Media.Brush
                           ?? (System.Windows.Media.Brush)FindResource("Brand");
        badge.Child = new TextBlock { Text = ch.Badge, Style = (Style)FindResource("BadgeChar") };

        var name = new TextBlock
        {
            Text = ch.Name, FontSize = 15.5, FontWeight = FontWeights.Bold,
            Margin = new Thickness(8, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center,
        };
        name.SetResourceReference(TextBlock.ForegroundProperty, "TxtMain");

        var capText = new TextBlock { Text = hotkey.ToString(), FontSize = 10.5,
            Foreground = (System.Windows.Media.Brush)FindResource("KeyCapFg") };
        var cap = new Border
        {
            HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Top,
            Margin = new Thickness(0, 5, 6, 0),
            Background = (System.Windows.Media.Brush)FindResource("KeyCapBg"),
            CornerRadius = new CornerRadius(4), Padding = new Thickness(4, 0, 4, 0),
            Child = capText,
        };

        var grid = new Grid();
        var stack = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        stack.Children.Add(badge);
        stack.Children.Add(name);
        grid.Children.Add(stack);
        grid.Children.Add(cap);

        /* v1.2.3（需求方 2026-12-20）：选中态太不明显 —— 以前只换一层底色，收银员看不出选了哪格。
           现在三处一起给：① 2px 主色描边；② 左侧品牌色竖条；③ 右上角角标从「数字」变成「已选」。
           角标挪到右上（原来在左上会压住品牌方块），未配置的格子这里显示红字「未配」。 */
        var selBar = new Border
        {
            Width = 4, HorizontalAlignment = HorizontalAlignment.Left,
            Margin = new Thickness(0, 9, 0, 9), CornerRadius = new CornerRadius(2),
            Visibility = Visibility.Collapsed, IsHitTestVisible = false,
        };
        selBar.SetResourceReference(Border.BackgroundProperty, "Brand");
        grid.Children.Add(selBar);

        btn.Content = grid;

        btn.Click += Cell_Click;
        btn.Tag = ch;
        return (btn, name, badge, selBar, cap, capText);
    }

    /// <summary>第 6 格的「更多支付」按钮（Segoe MDL2 的“更多”图标）。</summary>
    private Button MakeMoreButton()
    {
        var btn = new Button
        {
            Style = (Style)FindResource("MethodCell"),
            Tag = "more",
            Cursor = Cursors.Hand,
        };

        var icon = new TextBlock
        {
            FontFamily = (System.Windows.Media.FontFamily)Application.Current.Resources["IconFont"],
            Text = "", FontSize = 18, HorizontalAlignment = HorizontalAlignment.Center,
        };
        icon.SetResourceReference(TextBlock.ForegroundProperty, "TxtMain");

        var name = new TextBlock
        {
            Text = "更多支付", FontSize = 14, FontWeight = FontWeights.Bold,
            Margin = new Thickness(6, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center,
        };
        name.SetResourceReference(TextBlock.ForegroundProperty, "TxtMain");

        var stack = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        stack.Children.Add(icon);
        stack.Children.Add(name);
        btn.Content = stack;
        btn.Click += MoreCell_Click;
        return btn;
    }

    /// <summary>选中一种付款方式；会员余额未录会员时先引导录入，录到才选中。</summary>
    private void Cell_Click(object sender, RoutedEventArgs e)
    {
        if ((sender as Button)?.Tag is PayChannel ch)
        {
            Select(ch);
            MorePopup.IsOpen = false;   // 从「更多支付」浮层点进来的，选完顺手收起浮层
        }
    }

    /// <summary>「更多支付」→ 弹出浮层列出其余已启用方式。</summary>
    private void MoreCell_Click(object sender, RoutedEventArgs e) => OpenMore();

    private void OpenMore()
    {
        MorePanel.Children.Clear();
        for (var i = 0; i < _moreChannels.Count; i++)
        {
            var ch = _moreChannels[i];
            var made = MakeMethodButton(ch, 0);
            var b = made.Btn;
            b.Margin = new Thickness(0, 0, 0, 6);
            b.HorizontalAlignment = HorizontalAlignment.Stretch;
            // 浮层里不显示快捷键角标；没配好的通道照样把角标写成「未配」并置灰（点了只会提示）
            made.Cap.Visibility = Visibility.Collapsed;
            if (!PayChannelGuard.Ready(ch, out _))
            {
                b.SetResourceReference(Control.BackgroundProperty, "PayCellOffBg");
                made.NameText.SetResourceReference(TextBlock.ForegroundProperty, "PayCellOffFg");
                made.BadgeWall.Opacity = 0.45;
                made.Cap.Visibility = Visibility.Visible;
                PaintCap(made.Cap, made.CapText, ch, false, 0);
            }
            // MakeMethodButton 已挂 Cell_Click（Tag=ch 会被正确识别），点选即选中并收起浮层
            MorePanel.Children.Add(b);
        }
        MorePopup.IsOpen = true;
    }

    /// <summary>选中（高亮）某方式并聚焦实收框；会员余额没会员先弹录入窗。</summary>
    private void Select(PayChannel ch)
    {
        if (ch == null) return;

        /* ★ v1.2.3（需求方 2026-12-20）：通道没配好 = 一格都收不了钱，先挡在这里。
           以前「巨彩付」「聪明付款」在没配正式参数时照样能点，点了要么被平台拒、
           要么（出厂测试参数 / 模拟模式）直接假成功 → 账上记了收款、钱一分没到。
           现在点它只给一句话，不选中、不记账、不弹支付窗。 */
        if (!PayChannelGuard.Ready(ch, out var notReady))
        {
            ShowWarn(notReady);
            return;
        }

        if (ch.IsBalance && _member == null)
        {
            // ④ 会员余额不再置灰：没录会员就引导先录，录到再继续，而不是禁用。
            if (!EnsureMember()) return;
        }

        /* ★ v1.0.48（需求方）修「聚合收款点了不弹支付窗、直接就付款了」：
           走通道的方式（聚合 / 微信 / 支付宝 / 银联）**点中格子就当场发起真实扣款**，
           扣款成功才把这一笔记入明细；失败 / 取消则本次不记、保持原来的选中项。
           —— 判据用 Builtin 枚举（不是 kind）：代金券（voucher）和自定义方式 Builtin==null，
              它们只记账、不走通道，不受这里影响（保持老行为）。
           没有接通道回调（自检 / 截图）时退化为老行为。 */

        // ★ v1.0.118：太米积分单独一条路 —— 点格子弹「查积分」窗，按整分抵扣，
        //   抵不完的部分留在待付（继续用现金/微信补），不会把整单当已付清。
        if (ch.IsTaimi)
        {
            if (!TryPayTaimi(ch)) return;
        }
        else if (IsThroughChannel(ch))
        {
            if (PayThroughChannel == null) return;   // 没接通道：忽略这次点击，不误记一笔

            /* v1.3.0（需求方 2026-12-21）：巨彩付 / 聪明付款这类扫码通道**只按当前待付金额收，金额不可改**。
               实收框里的数字本来就不参与扣款（扣的是 PayBase - PaidTotal），
               但收银员看着框能改，就会以为"改小了就少收" —— 付款期间把框和面额键一起锁住，把话说死。 */
            AmountBox.IsReadOnly = true;
            QuickRow.IsEnabled = false;
            bool paid;
            try { paid = TryPayThroughChannel(ch); }
            finally { AmountBox.IsReadOnly = false; QuickRow.IsEnabled = true; }
            if (!paid) return;                       // 扣款失败 / 取消 → 不选中、不记账
        }

        _selected = ch;
        HideWarn();            // v1.2.3：选中一个能用的方式 → 把上一次「未配置 / 还差钱」的提示收掉
        RefreshSelection();
        BuildQuickRow();
        ApplyPrefill();

        AmountBox.Focus();
    }

    /// <summary>这个方式是不是要「走支付通道真实扣款」。v1.0.19 起只剩聚合收款 / 银联；
    /// 微信、支付宝改成「记录收款码收款」的纯记账（顾客扫店里码牌，收银员确认后记账，
    /// 不发起任何通道请求），代金券、自定义方式同样只记账。</summary>
    private static bool IsThroughChannel(PayChannel ch)
    {
        var b = ch?.Builtin;
        return b == PayMethod.Aggregate || b == PayMethod.UnionPay;
    }

    /// <summary>
    /// 点中通道类方式时：按「本笔应付」发起真实扣款，成功则记入明细并返回 true。
    /// 金额取剩余应付（人民币）—— 已收过一部分时只收剩下的，避免多扣。
    /// </summary>
    private bool TryPayThroughChannel(PayChannel ch)
    {
        var remainCny = Math.Max(0m, PayBase - PaidTotal);
        if (remainCny <= Tolerance)
        {
            ShowWarn("本单已收满，不用再收了");
            return false;
        }

        var through = PayThroughChannel;
        if (through == null) return false;

        // 外币方式走通道：按外币应付扣（窗口里显示的是外币），入账仍折回人民币
        var amount = ch.IsForeign ? ch.FromCny(remainCny) : remainCny;

        bool ok;
        try { ok = through(ch, amount, "收银台结算"); }
        catch (Exception ex)
        {
            ShowWarn("发起支付失败：" + ex.Message);
            return false;
        }
        if (!ok) return false;   // PayDialog 自己会报错 / 收银员取消，这里不重复提示

        // 扣款成功 → 把这一笔记入明细（人民币入账，外币保留原币与符号）
        _parts.Add(new PayPart
        {
            Method  = ch.Name,
            Name    = ch.Name,
            Amount  = ch.IsForeign ? ch.ToCny(amount) : remainCny,
            Foreign = ch.IsForeign ? amount : 0m,
            Symbol  = ch.IsForeign ? SelSymbolOf(ch) : "",
            Time    = DateTime.Now.ToString("HH:mm"),
        });

        HideWarn();
        Refresh();
        RenderParts();
        return true;
    }

    /// <summary>
    /// v1.0.118：点「太米积分」→ 查该顾客手机号的太米积分，按 1 元 = 1 分整分抵扣，
    /// 记一笔「太米积分」到明细里。抵不完的零头留在待付（例：8.01 元抵 8 分，剩 0.01 用现金补）。
    ///
    /// 为什么不在这一格直接记满：太米积分是**别人家的余额**，能抵多少要问太米，
    /// 而且只能整分抵（没有 0.01 分的积分），所以金额必须由回调带回来，不能拍脑袋写 remain。
    /// </summary>
    private bool TryPayTaimi(PayChannel ch)
    {
        var remainCny = Math.Max(0m, PayBase - PaidTotal);
        if (remainCny <= Tolerance)
        {
            ShowWarn("本单已收满，不用再收了");
            return false;
        }

        var cb = PayTaimiChannel;
        if (cb == null)
        {
            ShowWarn("当前未接入太米积分（请先在后台启用并登录太米）");
            return false;
        }

        (bool Ok, string Phone, decimal Amount) r;
        try { r = cb(ch, remainCny); }
        catch (Exception ex)
        {
            ShowWarn("太米积分收款失败：" + ex.Message);
            return false;
        }
        if (!r.Ok) return false;                       // 窗口自己提示过原因（没登录 / 取消 / 余额不足）
        if (string.IsNullOrWhiteSpace(r.Phone)) return false;

        var cut = r.Amount;
        if (cut > remainCny) cut = remainCny;          // 抵扣不能超过本笔待付
        if (cut <= 0m)
        {
            ShowWarn("该顾客太米积分不足 1 分，无法抵扣");
            return false;
        }

        _parts.Add(new PayPart
        {
            Method = ch.Name,
            Name   = ch.Name,
            Amount = cut,
            Time   = DateTime.Now.ToString("HH:mm"),
            Phone  = r.Phone,
        });

        HideWarn();
        Refresh();
        RenderParts();
        // 还有零头没抵完 → 直接提示，收银员接着用现金/微信补
        var left = Math.Max(0m, PayBase - PaidTotal);
        if (left > Tolerance) ShowWarn($"太米积分抵 {cut:0.00} 元，还需收款 ¥{left:0.00}");
        return true;
    }

    /// <summary>截图/自检：塞一笔明细（只改内存，不落库、不扣款）。</summary>
    public void ShotAddPart(string method, decimal amount, string phone = "")
    {
        _parts.Add(new PayPart
        {
            Method = method, Name = method, Amount = amount,
            Time = DateTime.Now.ToString("HH:mm"), Phone = phone ?? "",
        });
        Refresh();
        RenderParts();
    }

    /// <summary>某方式的币种符号（外币没配符号就拿币种代码顶）。</summary>
    private static string SelSymbolOf(PayChannel ch)
    {
        if (ch == null || !ch.IsForeign) return "¥";
        var s = (ch.Symbol ?? "").Trim();
        return s.Length > 0 ? s : (ch.Currency ?? "");
    }

    /// <summary>
    /// 把「币种」相关的界面刷成当前方式该有的样子：货币前缀符号、实收框提示文案。
    /// 人民币方式下一律 ¥ + 原文案，界面与以前**一模一样**（只有外币才多出汇率说明），
    /// 所以这里挂在 <see cref="RefreshSelection"/> 末尾 —— 凡是要重画选中态的地方都要跟着走一遍。
    /// </summary>
    private void ApplyCurrencyUi()
    {
        try
        {
            var fx = SelForeign;
            AmountSymbol.Text = fx ? SelSymbol : "¥";
            AmountLabel.Text = fx
                ? $"本笔实收金额（{_selected.Currency}，1 {_selected.Currency} = {_selected.Rate:0.##} 元；输外币金额，自动折人民币入账）"
                : "本笔实收金额（点一下输入框，输数字即整体替换）";
            AmountBox.ToolTip = fx
                ? $"{_selected.Name}：收多少 {_selected.Currency}，按 1 = {_selected.Rate:0.##} 元折成人民币入账"
                : null;
        }
        catch { /* 界面还没建好（构造早期）时忽略，Loaded 之后还会再刷一次 */ }
    }

    /// <summary>弹会员查询/录入窗，录到就写回 _member；识别成功后自动带出可用券。</summary>
    private bool EnsureMember()
    {
        try
        {
            var dlg = new MemberDialog { Owner = this };
            if (dlg.ShowDialog() == true && dlg.Found != null)
            {
                _member = dlg.Found;
                // v1.0.101：现场录入的会员可能带可用积分 —— 后台拉一次该会员的规则，
                // 拉回来积分区才现身（现场录入时开窗快照是别人的或没有）。
                var newId = _member.ErpId;
                if (newId > 0 && _member.Points > 0)
                {
                    Task.Run(() => PointRuleStore.RefreshQuiet(newId)).ContinueWith(_ =>
                    {
                        try { Dispatcher.Invoke(new Action(() => { try { InitPointRow(); } catch { } })); }
                        catch { /* 窗已经关了 */ }
                    });
                }
                RefreshSelection();   // 余额格此刻已可用，高亮跟着刷新
                // v1.0.81（需求方）：结算窗里录入会员后，自动带出可用券 —— 不用收银员再去点「用券」按钮。
                // 键盘让位同 MainWindow.xaml.cs 的 AutoShowCouponPicker（防 Topmost 键盘压住弹窗）。
                TryAutoShowCouponPicker();
                return true;
            }
        }
        catch (Exception ex)
        {
            ShowWarn("打开会员窗失败：" + ex.Message);
        }
        return false;
    }

    /// <summary>会员识别成功后自动弹优惠券选择窗（v1.0.81 起，v1.0.98 改「先查再弹 + 自动选中」）。</summary>
    private void TryAutoShowCouponPicker()
    {
        if (_member == null || _due0 <= 0m || _lines.Count == 0) return;
        if (UiSettings.ShotDefaults) return;          // 摆拍模式不连后台
        var memberId = _member.ErpId;
        if (memberId <= 0) return;                    // 本机/散会员没有 ERP 主键，查不了券
        var card = _member.CardNo;

        // ★ v1.0.98（需求方）：名下没有「本单能抵」的券就不弹窗 —— 以前只判有没有券，
        //   现在按本单明细逐张试算，一张都抵不了就静默跳过（想手动开还能点「用券」）。
        //   查询走后台线程：券接口超时是 10 秒，卡在 UI 线程上能把结算窗冻住。
        Task.Run(() =>
        {
            try { return CouponStore.List(memberId, _lines); }
            catch { return new List<CouponInfo>(); }
        }).ContinueWith(t =>
        {
            try
            {
                Dispatcher.Invoke(new Action(() =>
                {
                    var list = t.Result;
                    if (list.Count == 0 || !list.Any(c => c.Usable)) return;
                    OpenCouponPicker(card, memberId, list);
                }));
            }
            catch { /* 窗关了就不弹 */ }
        });
    }

    private void RefreshSelection()
    {
        foreach (var c in _cells)
        {
            var on = ReferenceEquals(c.Channel, _selected);
            var ok = PayChannelGuard.Ready(c.Channel, out _);

            /* v1.2.3：选中态要"一眼看见"。底色 + 2px 主色描边 + 左侧竖条 + 右上角「已选」，
               四样一起上 —— 只换底色在暗色主题里几乎看不出来（需求方实测反馈）。 */
            c.Button.SetResourceReference(Control.BackgroundProperty, ok ? (on ? "PayCellOnBg" : "PayCellBg") : "PayCellOffBg");
            c.Button.BorderThickness = new Thickness(on && ok ? 2 : 1);
            c.Button.SetResourceReference(Control.BorderBrushProperty, ok ? (on ? "PayCellOn" : "PayCellLine") : "PayCellOffBg");

            c.SelBar.Visibility = on && ok ? Visibility.Visible : Visibility.Collapsed;
            PaintCap(c.Cap, c.CapText, c.Channel, on, c.Hotkey);

            c.NameText.SetResourceReference(TextBlock.ForegroundProperty, ok ? "TxtMain" : "PayCellOffFg");
            c.NameText.FontWeight = on && ok ? FontWeights.Bold : FontWeights.SemiBold;
            c.BadgeWall.Opacity = ok ? 1 : 0.45;
        }
        ApplyCurrencyUi();   // v1.0.35：换方式时货币前缀 / 提示文案跟着换
    }

    /// <summary>右上角那颗角标：可用未被选 = 快捷键号；可用且选中 = 「已选」；不可用 = 红字「未配」。</summary>
    private static void PaintCap(Border cap, TextBlock text, PayChannel ch, bool on, int hotkey)
    {
        var ok = PayChannelGuard.Ready(ch, out _);
        if (!ok)
        {
            text.Text = "未配";
            text.FontSize = 9.5;
            text.FontWeight = FontWeights.Bold;
            cap.SetResourceReference(Border.BackgroundProperty, "DangerWash");
            text.SetResourceReference(TextBlock.ForegroundProperty, "DangerText");
            cap.Visibility = Visibility.Visible;
        }
        else if (on)
        {
            text.Text = "已选";
            text.FontSize = 9.5;
            text.FontWeight = FontWeights.Bold;
            cap.SetResourceReference(Border.BackgroundProperty, "Brand");
            text.SetResourceReference(TextBlock.ForegroundProperty, "TxtOnBrand");
            cap.Visibility = Visibility.Visible;
        }
        else
        {
            text.Text = hotkey > 0 ? hotkey.ToString() : "";
            text.FontSize = 10.5;
            text.FontWeight = FontWeights.Normal;
            cap.SetResourceReference(Border.BackgroundProperty, "KeyCapBg");
            text.SetResourceReference(TextBlock.ForegroundProperty, "KeyCapFg");
            cap.Visibility = hotkey > 0 ? Visibility.Visible : Visibility.Collapsed;
        }
    }

    /// <summary>
    /// v1.0.47：根据当前选中方式决定实收框是否预填「剩余应付」。
    ///   非现金方式：选中即预填剩余应付（点「收款」即收齐结算，需求方要的"默认付全款"）。
    ///   现金方式：默认**不**预填 —— 收银员必须手输实收，避免误按回车直接把本单变现金结算；
    ///             仅当 _cashFullByDefault = true（本机「常用设置 → 默认现金付全款」打开）才同非现金预填。
    /// 外币方式预填的是**外币**金额（框里输的就是外币），人民币方式就是人民币。
    /// </summary>
    private void ApplyPrefill()
    {
        if (_selected == null) return;

        var fill = !_selected.IsCash || _cashFullByDefault;
        if (!fill)
        {
            // 现金且未开"默认付全款"：清空，逼收银员手输实收
            AmountBox.Text = "";
            AmountBox.SelectAll();
            return;
        }

        var remainCny = _selected.IsCash
            ? Math.Max(0m, _cashDue - PaidTotal)
            : Math.Max(0m, _due - PaidTotal);
        var fillVal = _selected.IsForeign ? _selected.FromCny(remainCny) : remainCny;
        AmountBox.Text = Num.Fmt(fillVal);
        AmountBox.SelectAll();
    }

    /// <summary>明细行的金额文本：外币笔写成「$2.00 = ¥14.00」，一眼看出收的是外币、入账多少人民币。</summary>
    private static string PartAmountText(PayPart p)
        => p.IsForeign ? $"{p.Symbol}{p.Foreign:0.00} = ¥{p.Amount:0.00}" : Money(p.Amount);

    /// <summary>在可见格子里挪一格。delta = ±1 左右、±2 上下；越界停住、关掉的格子不存在（都启用）。
    /// v1.2.3：没配好参数的通道格子直接跳过去 —— 键盘连按不该一路弹提示。</summary>
    private void Move(int delta)
    {
        if (_cells.Count == 0) return;
        var i = _cells.FindIndex(c => ReferenceEquals(c.Channel, _selected));
        if (i < 0) i = 0;

        while (true)
        {
            var next = i + delta;
            if (next < 0 || next >= _cells.Count) return;   // 边界停住
            i = next;
            if (!PayChannelGuard.Ready(_cells[i].Channel, out _)) continue;
            Select(_cells[i].Channel);
            return;
        }
    }

    // ---------------- 已付明细：逐笔 + 撤销 ----------------

    /// <summary>把 _parts 重绘成多行明细（方式名 / 金额 / 时间 / 撤销），超出滚动。</summary>
    private void RenderParts()
    {
        PartsPanel.Children.Clear();
        PartsEmpty.Visibility = _parts.Count == 0 ? Visibility.Visible : Visibility.Collapsed;

        for (var i = 0; i < _parts.Count; i++)
        {
            var p = _parts[i];
            var row = new Grid { Margin = new Thickness(0, 3, 0, 3) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            var name = new TextBlock { Text = p.Name, FontSize = 14, VerticalAlignment = VerticalAlignment.Center };
            name.SetResourceReference(TextBlock.ForegroundProperty, "TxtMain");

            var amt = new TextBlock { Text = PartAmountText(p), FontSize = 14, FontWeight = FontWeights.Bold,
                Margin = new Thickness(12, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center };
            amt.SetResourceReference(TextBlock.ForegroundProperty, "PaySumPaid");

            var time = new TextBlock { Text = p.Time, FontSize = 12.5, Margin = new Thickness(12, 0, 0, 0),
                VerticalAlignment = VerticalAlignment.Center };
            time.SetResourceReference(TextBlock.ForegroundProperty, "TxtOff");

            var undo = new Button
            {
                Content = "撤销", Style = (Style)FindResource("BtnSmall"),
                Height = 44, MinWidth = 64, Margin = new Thickness(12, 0, 0, 0),
                Cursor = Cursors.Hand, Tag = i,
            };
            undo.Click += UndoPart_Click;

            Grid.SetColumn(name, 0);
            Grid.SetColumn(amt, 1);
            Grid.SetColumn(time, 2);
            Grid.SetColumn(undo, 3);
            row.Children.Add(name);
            row.Children.Add(amt);
            row.Children.Add(time);
            row.Children.Add(undo);
            PartsPanel.Children.Add(row);
        }
    }

    private void UndoPart_Click(object sender, RoutedEventArgs e)
    {
        if ((sender as Button)?.Tag is int idx && idx >= 0 && idx < _parts.Count)
        {
            _parts.RemoveAt(idx);
            HideWarn();
            Refresh();
            RenderParts();
            AmountBox.Focus();
            AmountBox.SelectAll();
        }
    }

    // ---------------- 实时刷新已付 / 待付 / 找零 / 按钮 ----------------

    /// <summary>
    /// 每记一笔 / 撤一笔 / 输金额都重算：已付合计、待付、找零，并把「收款」按钮在收满时
    /// 翻成主色「结算」。警告在亮着时不抢它的显示位。
    /// </summary>
    private void Refresh()
    {
        var paid = PaidTotal;
        var remain = _due - paid;
        PaidText.Text = Money(paid);
        DueText.Text  = Money(Math.Max(0m, remain));

        if (WarnText.Visibility == Visibility.Visible) return;   // 有警告时让警告独占这一行

        if (ReadyToSettle)
        {
            // ③ 收满了：主色（绿）强调「结算」，并算找零
            PayBtn.Style = (Style)FindResource("BtnSuccess");
            PayActionText.Text = "结算";
            PayAmountText.Text = Money(paid);

            var cashNames = CashNames;
            var cash = _parts.Where(p => cashNames.Contains(p.Method ?? "")).Sum(p => p.Amount);
            ChangeText.Visibility = Visibility.Visible;
            if (cash > _due)
            {
                ChangeText.Text = $"找零：{Money(cash - _due)}";
                ChangeText.SetResourceReference(TextBlock.ForegroundProperty, "PaySumPaid");
            }
            else
            {
                ChangeText.Text = "已收齐，可结算";
                ChangeText.SetResourceReference(TextBlock.ForegroundProperty, "TxtDim");
            }
        }
        else
        {
            // 没收满：品牌橙「收款」（v1.0.39 从灰色 BtnGhost 改来——需求方反馈"收款按钮还是灰色的"，
            // 灰色看着像禁用，收银员不敢点。收满后才翻绿「结算」）。
            PayBtn.Style = (Style)FindResource("BtnPrimary");
            PayActionText.Text = "收款";
            var ent = ReceivedOrNull();
            if (SelForeign)
            {
                // 外币：按钮上的数是**外币**，符号必须跟着换 ——
                // 显示「¥2.00」会让人以为收了 2 块钱人民币（实际是 2 美元 = 14 元）。
                PayAmountText.Text = SelSymbol + Num.Fmt(ent ?? PayBaseForeign);
            }
            else
            {
                PayAmountText.Text = Money(ent ?? Math.Max(0m, remain));
            }

            ChangeText.Visibility = Visibility.Visible;
            ChangeText.Text = $"还差 {Money(remain)}";
            ChangeText.SetResourceReference(TextBlock.ForegroundProperty, "PaySumDue");
        }
    }

    private void AmountBox_TextChanged(object sender, TextChangedEventArgs e)
    {
        if (!IsLoaded) return;
        HideWarn();
        Refresh();
    }

    /// <summary>⑤ 修 bug：获得焦点 / 被点击一律全选，触摸屏敲数字即整体替换（不会在旧数字后追加）。</summary>
    private void AmountBox_GotKeyboardFocus(object sender, KeyboardFocusChangedEventArgs e) => SelectAllAmount();

    private void AmountBox_GotFocus(object sender, RoutedEventArgs e) => SelectAllAmount();

    private void AmountBox_PreviewMouseDown(object sender, MouseButtonEventArgs e)
    {
        if (!AmountBox.IsKeyboardFocusWithin) AmountBox.Focus();
        SelectAllAmount();
    }

    private void SelectAllAmount()
    {
        AmountBox.SelectAll();
        AmountBox.CaretIndex = 0;
    }

    private void AmountBox_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Back) _landed = "";
        if (e.Key == Key.Enter) { e.Handled = true; PrimaryAction(); }
        else if (e.Key == Key.Escape) { Cancel(); e.Handled = true; }
        else if (e.Key == Key.Up || e.Key == Key.Down)
        {
            Move(e.Key == Key.Up ? -2 : 2);   // 金额框里上下键也换付款方式
            e.Handled = true;
        }
    }

    // ---------------- 快捷金额（v103） ----------------

    /// <summary>
    /// 按交易金额算「快捷金额」候选：本身 + 向上取整到 5 / 10 / 50 / 100，去重、最多 5 个。
    /// 纯函数，SelfCheck102 直接断言它的输出。
    /// </summary>
    internal static string QuickAmounts(decimal baseAmt)
    {
        decimal CeilTo(decimal v, decimal step) => step <= 0m ? v : Math.Ceiling(v / step) * step;

        var picks = new List<decimal>();
        void Add(decimal v)
        {
            v = Math.Round(v, 2);
            if (v > 0m && !picks.Contains(v)) picks.Add(v);
        }

        Add(baseAmt);
        Add(CeilTo(baseAmt, 5m));
        Add(CeilTo(baseAmt, 10m));
        Add(CeilTo(baseAmt, 50m));
        Add(CeilTo(baseAmt, 100m));

        return string.Join(",", picks.Take(5).Select(v => Num.Fmt(v)));
    }

    /// <summary>按当前交易基准把快捷金额摆在实收框下面（换方式也重建）。</summary>
    private void BuildQuickRow()
    {
        QuickRow.Children.Clear();
        // v1.0.35：外币方式下快捷金额是**外币**的整数档（应付 2.00 美元 → 2 / 5 / 10 …）
        var fxUnit = SelForeign ? _selected.Currency : "元";
        foreach (var text in QuickAmounts(PayBaseForeign).Split(','))
        {
            var b = new Button
            {
                Content = text,
                Style = (Style)FindResource("BtnSmall"),
                Margin = new Thickness(0, 0, 8, 0),
                MinWidth = 64,
                Height = 44,   // ⑥ 触摸可点：加高到 44
                FontSize = 13.5,
                Cursor = Cursors.Hand,
                Focusable = false,
                Tag = text,
            };
            b.SetResourceReference(Control.BackgroundProperty, "BgCell");
            b.SetResourceReference(Control.ForegroundProperty, "TxtMain");
            b.Click += QuickAmt_Click;
            ToolTipService.SetToolTip(b, "点一下直接按 " + text + " " + fxUnit + "收款");
            QuickRow.Children.Add(b);
        }
    }

    private void QuickAmt_Click(object sender, RoutedEventArgs e)
    {
        if ((sender as Button)?.Tag is string text)
        {
            AmountBox.Text = text;
            AmountBox.CaretIndex = AmountBox.Text.Length;
            HideWarn();
            Refresh();
        }
        AmountBox.Focus();
        AmountBox.SelectAll();
    }

    // ---------------- 收款 / 结算（替代老的拆分状态机） ----------------

    /// <summary>
    /// 大按钮 / Enter 的统一动作。
    ///
    /// ★ v111.1 修「输完金额要点两次确定才结算」：以前这里是
    ///   「没收满 → 只记一笔，等下一次点击才结算」，于是收银员为同一笔钱得点两下。
    ///   正确的语义是：**输完了、收钱**是一个动作 —— 记完这一笔若正好收满，当场结算关窗。
    /// </summary>
    private void PrimaryAction()
    {
        if (TapOnce()) Settle();
    }

    /// <summary>
    /// 点一次按钮能走多远：已收满 = 可直接结算；否则先记一笔，再看这一笔是否正好把单收满。
    /// 抽成单独方法是为了让自检走**同一条判定路径**（<see cref="TapForTest"/>），
    /// 免得测试钩子自己另写一套"应该结算"的逻辑，两边悄悄跑偏。
    /// </summary>
    private bool TapOnce()
    {
        if (ReadyToSettle) return true;

        RecordPart();

        // 记账失败（金额空 / 非法 / 会员余额不足）时会亮警告 —— 那种情况不结算，等收银员改完再点
        return ReadyToSettle && WarnText.Visibility != Visibility.Visible;
    }

    /// <summary>
    /// 记一笔：把当前实收金额作为「选中方式」的一行追加进明细，清空实收框、待付立刻刷新。
    /// 会员余额会先校验余额够不够；现金精确到分（小数超两位直接拒收，不替收银员四舍五入）。
    /// </summary>
    private void RecordPart()
    {
        if (_chosen) return;

        var r = ReceivedStrict();
        if (r == null)
        {
            if (WarnText.Visibility != Visibility.Visible)
                ShowWarn("请输入本笔实收金额");
            AmountBox.Focus();
            AmountBox.SelectAll();
            return;
        }
        if (r.Value <= 0m)
        {
            ShowWarn("收款金额要大于 0");
            AmountBox.Focus();
            AmountBox.SelectAll();
            return;
        }

        // v1.0.35 多币种：实收框里输的是**当前币种**的金额。
        // 外币先折成人民币入账；折算额够付清（含折算尾差）就直接按剩余应付入账，
        // 不找外币零头 —— 否则「14 元 ÷ 7.10 = 1.97 美元」回折只有 13.99，本单永远差一分。
        var entered = r.Value;
        var cny = _selected.IsForeign ? _selected.ToCny(entered) : entered;
        if (_selected.IsForeign)
        {
            var remainOnBase = Math.Max(0m, PayBase - PaidTotal);
            if (remainOnBase > 0m && cny >= remainOnBase - FxTail(_selected)) cny = remainOnBase;
        }
        if (cny <= 0m) cny = entered;

        if (_selected.IsBalance)
        {
            if (_member == null && !EnsureMember()) return;
            if (_member == null) { ShowWarn("还没有识别会员，不能用会员余额付款"); return; }
            if (_member.Balance < r.Value)
            {
                ShowWarn($"会员余额不足：余额 {Money(_member.Balance)}，本笔要扣 {Money(r.Value)}");
                AmountBox.Focus();
                AmountBox.SelectAll();
                return;
            }
        }

        // ★ v1.0.93：记账时就拦找零超限，别等结算。
        //   以前这笔会先记进「已付明细」（界面都显示了 现金 1000.00），
        //   到结算才被拦住，收银员还得手动撤销那笔。现在直接不记账、当场提示。
        if (!_selected.IsForeign)
        {
            var cashNames = CashNames;
            var isCashPart = cashNames.Contains(_selected.Name);
            if (isCashPart)
            {
                var cashSum = _parts.Where(p => cashNames.Contains(p.Method ?? "")).Sum(p => p.Amount) + cny;
                var allCash = _parts.All(p => cashNames.Contains(p.Method ?? ""));
                var payable = allCash && _cashDue > 0m && _cashDue < _due ? _cashDue : _due;
                var change  = Math.Max(0m, cashSum - payable);
                if (change > CashChange.MaxChange)
                {
                    ShowWarn($"找零 {change:0.00} 元超过上限 {CashChange.MaxChange:0} 元，请让顾客换小面额钞票");
                    AmountBox.Focus();
                    AmountBox.SelectAll();
                    return;   // 不记这笔
                }
            }
        }

        _parts.Add(new PayPart
        {
            Method = _selected.Name,
            Name = _selected.Name,
            Amount = cny,
            Foreign = _selected.IsForeign ? entered : 0m,
            Symbol = _selected.IsForeign ? SelSymbol : "",
            Time = DateTime.Now.ToString("HH:mm"),
        });

        AmountBox.Text = "";     // 收完清空，下一笔敲数字即整体替换（⑤）
        AmountBox.SelectAll();
        HideWarn();
        Refresh();
        RenderParts();
    }

    /// <summary>
    /// 算结算基准与找零（只在收满、真要结算时才调用）。
    /// 抽出来是为了让自检能读到这两个数：<see cref="TapForTest"/> 走的是"点一下"的判定路径，
    /// 不会真的关窗，所以它得自己调一次这个。
    /// </summary>
    private void ComputeSettleBasis()
    {
        var paid      = PaidTotal;
        var cashNames = CashNames;
        var allCash   = _parts.Count > 0 && cashNames.Count > 0
                        && _parts.All(p => cashNames.Contains(p.Method ?? ""));
        Payable = allCash && _cashDue > 0m && _cashDue < _due ? _cashDue : _due;
        Change  = _parts.Any(p => cashNames.Contains(p.Method ?? "")) ? Math.Max(0m, paid - Payable) : 0m;

        // ★ 找零上限 100 元：顾客给太多现金时拒绝结算，防止输错金额导致巨额找零
        if (Change > CashChange.MaxChange)
        {
            ShowWarn($"找零 {Change:0.00} 元超过上限 {CashChange.MaxChange:0} 元，请让顾客换小面额钞票");
        }
    }

    /// <summary>结算：收满后关窗，把结果（含逐笔明细）交给 MainWindow。</summary>
    private void Settle()
    {
        if (_chosen || !ReadyToSettle) return;

        ComputeSettleBasis();   // 结算基准 / 找零（早退分支也要留数，自检读得到）

        // ★ v1.0.92：找零超上限要**真的拦住**，不能只亮个警告。
        //   以前只在 ComputeSettleBasis 里 ShowWarn，而顾客一把给足现金时 ReadyToSettle 已为 true，
        //   TapOnce() 直接 return true 放行 → 警告亮着、单照样结掉，
        //   日志里就出现「应收 21.00，实收 200.00，找零 179.00」。这里补上硬拦截。
        if (Change > CashChange.MaxChange)
        {
            ShowWarn($"找零 {Change:0.00} 元超过上限 {CashChange.MaxChange:0} 元，请让顾客换小面额钞票");
            return;
        }

        // ⑦ 截图摆拍模式：本窗自身不写库（落库在 MainWindow 的结算写库处，
        //    那边也应加同样的 UiSettings.ShotDefaults 闸，见汇报）。这里只关窗、不触发上报。
        //    ★ Parts 故意留空：MainWindow 是拿「Parts 非空」当"走逐笔入账"的开关的，
        //      留着空列表就等于物理上切断了摆拍往真实账本写单的可能。
        if (UiSettings.ShotDefaults)
        {
            _chosen = true;
            CloseAs(true);
            return;
        }

        Parts = _parts.ToList();
        Selected = DominantMethod();
        UsePoints = _pointUse;   // v1.0.101：带给 MainWindow 上报 ERP（use_points）
        PointCut  = _pointCut;
        var cashNames = CashNames;
        CashReceived = _parts.Any(p => cashNames.Contains(p.Method ?? ""))
            ? _parts.Where(p => cashNames.Contains(p.Method ?? "")).Sum(p => p.Amount)
            : -1m;
        ScannedCode = _scannedPending;

        _scanTimer.Stop();
        _chosen = true;
        CloseAs(true);
    }

    /// <summary>
    /// 关窗并回结果。DialogResult 只有「由 ShowDialog 打开」的窗口才能设 ——
    /// 自检里是 new 出来的（没走 ShowDialog），直接赋值会抛 InvalidOperationException。
    /// 那种情况下静默跳过：窗口照关，只是没人接结果，不影响调用方。
    /// </summary>
    private void CloseAs(bool result)
    {
        try { DialogResult = result; }
        catch (InvalidOperationException) { /* 非 ShowDialog 打开的窗口（自检 / 截图）不允许设 DialogResult */ }
        Close();
    }

    /// <summary>金额最大的那笔作为主方式（MainWindow 单方式分支的兜底出口）。</summary>
    private PayMethod DominantMethod()
    {
        if (_parts.Count == 0) return _selected.Builtin ?? PayMethod.Cash;
        var top = _parts.OrderByDescending(p => p.Amount).First();
        foreach (var c in _channels)
        {
            if (c.Name == top.Name && c.Builtin != null) return c.Builtin.Value;
        }
        // 自定义方式（没有对应枚举）→ 回退到当前选中项的内置映射
        return _selected.Builtin ?? PayMethod.Cash;
    }

    // ---------------- 生命周期 ----------------

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        RefreshSelection();
        BuildQuickRow();
        Activate();
        AmountBox.Focus();
        AmountBox.SelectAll();

        // 兜底：个别机器上 Loaded 时序里全选会被后续布局吃掉，等一拍再补一次
        Dispatcher.BeginInvoke(new Action(() =>
        {
            AmountBox.Focus();
            AmountBox.SelectAll();
        }), DispatcherPriority.Input);

        _scanTimer.Start();

        // v1.2.2：从主界面「太米积分」浮动钮一键进来 → 等窗画完再落到太米那一格，
        //   否则在 Loaded 里直接开太米查询窗会跟父窗的首帧抢，弹窗位置会歪。
        if (AutoPickTaimi)
            Dispatcher.BeginInvoke(new Action(() =>
            {
                if (!PickTaimi()) ShowWarn("本店未启用太米积分，请改用其他付款方式");
            }), DispatcherPriority.ApplicationIdle);
    }

    // ---------------- 实收金额输入（v103.1 全接管） ----------------

    /// <summary>实收框里的实收金额；空 / 非法返回 null。</summary>
    private decimal? ReceivedOrNull()
    {
        var raw = RawAmount();
        if (raw.Length == 0) return null;
        return decimal.TryParse(raw, NumberStyles.Number, CultureInfo.InvariantCulture, out var v) ? v : null;
    }

    /// <summary>实收框原文清洗：中文句号当小数点、去千分位和 ¥。</summary>
    private string RawAmount()
        => (AmountBox.Text ?? "").Trim().Replace("，", ".").Replace(",", "").Replace("¥", "");

    /// <summary>实收金额小数位数（无小数点返回 0）。</summary>
    private static int DecimalPlaces(string raw)
    {
        var dot = raw.IndexOf('.');
        return dot < 0 ? 0 : raw.Length - dot - 1;
    }

    /// <summary>
    /// 校验实收金额：空 / 非法 / 小数超两位返回 null 并已亮警告（仅确认/记账时用；
    /// 实时刷新那路走宽款的 <see cref="ReceivedOrNull"/>，避免输到一半抢焦点报警）。
    /// </summary>
    private decimal? ReceivedStrict()
    {
        var raw = RawAmount();
        if (raw.Length == 0) return null;

        if (DecimalPlaces(raw) > 2)
        {
            ShowWarn("金额最多两位小数（精确到分），请核对后重输");
            AmountBox.Focus();
            AmountBox.SelectAll();
            return null;
        }

        return decimal.TryParse(raw, NumberStyles.Number, CultureInfo.InvariantCulture, out var v) ? v : null;
    }

    /// <summary>
    /// 窗口级文本输入拦截（v103.1）：所有文本输入一律自己接管，WPF 不再插手，
    /// 避免「敲 1 出 11」。扫码枪（高速）→ 进扫码缓冲；收银员（慢速）→ 写入实收框。
    /// </summary>
    protected override void OnPreviewTextInput(TextCompositionEventArgs e)
    {
        e.Handled = true;

        var wasScanning = _router.Scanning;
        _router.Feed(NowMs(), e.Text);

        if (_router.Scanning)
        {
            if (!wasScanning) RemoveLanded();
            return;
        }

        InsertAmountText(e.Text);
    }

    /// <summary>把人输的字符按实收框规则写进去（逐字符：选中即替换、只认数字/小数点、小数≤2 位）。</summary>
    private void InsertAmountText(string input)
    {
        foreach (var raw in input)
        {
            var ch = raw == '，' ? '.' : raw;
            if (ch != '.' && (ch < '0' || ch > '9')) continue;
            ApplyCharToAmount(ch);
        }
    }

    private void ApplyCharToAmount(char ch)
    {
        var text = AmountBox.Text ?? "";
        var caret = AmountBox.CaretIndex;
        var selLen = AmountBox.SelectionLength;

        // 整串选中（默认金额 / 快捷金额填完都是全选）→ 敲一个字符就是整串替换
        if (selLen > 0) text = text.Remove(Math.Min(caret, text.Length), selLen);

        if (ch == '.')
        {
            if (text.Contains('.')) return;
        }
        else
        {
            var dot = text.IndexOf('.');
            if (dot >= 0 && caret > dot && text.Length - dot - 1 >= 2) return;   // 小数已两位，第三位拒收
        }

        _landed = ch.ToString();
        AmountBox.Text = text.Insert(Math.Min(caret, text.Length), _landed);
        AmountBox.CaretIndex = Math.Min(caret, AmountBox.Text.Length) + 1;
    }

    /// <summary>把最近落框的字符从实收框末尾收回（扫码开始时调用）。</summary>
    private void RemoveLanded()
    {
        if (_landed.Length == 0) return;
        var text = AmountBox.Text ?? "";
        if (text.Length >= _landed.Length) text = text[..^_landed.Length];
        AmountBox.Text = text;
        AmountBox.CaretIndex = text.Length;
        _landed = "";
    }

    // ---------------- 扫码：扫到顾客付款码就自动走第三方支付 ----------------

    private void ScanTimer_Tick(object? sender, EventArgs e)
    {
        var s = _router.ExpireScan(NowMs());
        if (string.IsNullOrEmpty(s)) return;
        OnScanned(s);
    }

    private void OnScanned(string code)
    {
        if (code.Length >= 16) { AutoPayByCode(code); return; }

        // 高速输入但没到付款码长度：还进实收框，别把人家输的东西吞了
        AmountBox.Text += code;
        _landed = code;
        AmountBox.CaretIndex = AmountBox.Text.Length;
        Refresh();
    }

    /// <summary>扫到顾客付款码 → 直接按巨彩付收满本单剩余，并结算（需求方原话）。</summary>
    private void AutoPayByCode(string code)
    {
        if (_chosen) return;

        var agg = _channels.FirstOrDefault(c => c.IsAggregate);
        if (agg == null)
        {
            ShowWarn("本机没有可用的移动支付通道（聚合收款未配置或后台未启用），顾客付款码收不了 —— 请用现金 / 会员余额");
            return;
        }

        /* ★ v1.0.43 修一个「假收款」bug：
           以前这里先把聚合支付当成一笔塞进 Parts，再 Settle() 交回去。
           MainWindow 是拿「Parts 非空」当"走逐笔入账"的开关的 —— 于是它直接按这笔记账、
           上报、复位本单，**从来没去调巨彩付扣款**：顾客的钱没扣，我们这边单子已经结清了。
           现在改成：只把付款码交回去（Parts 保持原样），由 MainWindow 走 StartPay →
           PayByChannel 真去巨彩付扣款，扣款成功后才记账。 */
        if (_parts.Count > 0)
        {
            ShowWarn("已经记了其它收款笔，扫码收款请先把这些笔清空（点收款笔右侧的 ✕）再扫");
            return;
        }

        _scannedPending = code;
        Settle();
    }

    // ---------------- 键盘 ----------------

    protected override void OnPreviewKeyDown(KeyEventArgs e)
    {
        base.OnPreviewKeyDown(e);
        if (e.Handled) return;

        if (e.Key == Key.Escape) { Cancel(); e.Handled = true; return; }

        if (e.Key == Key.Enter)
        {
            if (_router.Scanning)
            {
                var buf = _router.Enter();
                if (buf.Length >= 16) AutoPayByCode(buf);
                else OnScanned(buf);
                e.Handled = true;
                return;
            }
            PrimaryAction();
            e.Handled = true;
            return;
        }

        // 焦点在实收金额框里时，方向/数字键都留给输金额，不当快捷键
        if (AmountBox.IsKeyboardFocusWithin) return;

        switch (e.Key)
        {
            case Key.Left:  Move(-1); e.Handled = true; return;
            case Key.Right: Move(1);  e.Handled = true; return;
            case Key.Up:    Move(-2); e.Handled = true; return;
            case Key.Down:  Move(2);  e.Handled = true; return;
        }

        var key = e.Key;
        if (key >= Key.NumPad1 && key <= Key.NumPad6)
            key = (Key)((int)Key.D1 + (key - Key.NumPad1));

        if (key >= Key.D1 && key <= Key.D6)
        {
            var n = key - Key.D1 + 1;
            var cell = _cells.FirstOrDefault(c => c.Hotkey == n);
            if (cell is { On: true }) { Select(cell.Channel); e.Handled = true; }
        }
    }

    // ---------------- 确认 / 取消 ----------------

    private void PayBtn_Click(object sender, RoutedEventArgs e) => PrimaryAction();

    private void Cancel()
    {
        _scanTimer.Stop();
        CloseAs(false);
    }

    // ---------------- 提示（与找零同一行，二选一） ----------------

    private void ShowWarn(string msg)
    {
        WarnText.Text = msg;
        WarnText.Visibility = Visibility.Visible;
        ChangeText.Visibility = Visibility.Collapsed;
    }

    private void HideWarn()
    {
        WarnText.Visibility = Visibility.Collapsed;
        WarnText.Text = "";
        ChangeText.Visibility = Visibility.Visible;
    }

    private static long NowMs() => Environment.TickCount64;

    // ---------------- 截图模式专用钩子（⑦） ----------------

    /// <summary>
    /// 截图 32 号图用：摆一个「实收 &lt; 应收」的现场，让「还差」提示现形。只填界面不落库。
    /// </summary>
    internal void ShotPartialWarn(decimal received)
    {
        _selected = CashChannel();
        RefreshSelection();
        AmountBox.Text = Num.Fmt(received);
        ShowWarn($"还差 {Money(_due - received)}");   // 收一半时提示还差多少，不做任何记账
    }

    /// <summary>挑出「现金」那一格（没启用现金就用第一个）。摆拍 / 默认选中用。</summary>
    private PayChannel CashChannel()
        => _channels.FirstOrDefault(c => c.IsCash) ?? (_channels.Count > 0 ? _channels[0] : _selected);

    // ---------------- v1.2.3：通道就绪闸门的自检 / 摆拍出口 ----------------

    /// <summary>每一格的「名称=可用/未配置」，自检断言用。</summary>
    internal string ShotReadyMap()
        => string.Join("/", _cells.Select(c => $"{c.Channel.Name}={(PayChannelGuard.Ready(c.Channel, out _) ? "ok" : "blocked")}"));

    /// <summary>点一格（走真实 Select 路径，未配置的会弹提示且不选中），返回点完之后选中的是谁。</summary>
    internal string ShotTap(string name)
    {
        var cell = _cells.FirstOrDefault(c => (c.Channel.Name ?? "") == (name ?? ""));
        if (cell != null) Select(cell.Channel);
        return CurrentSelectionName;
    }

    /// <summary>当前提示条上的那句话（点了未配置通道后拿它断言）。</summary>
    internal string ShotWarnText() => WarnText.Visibility == Visibility.Visible ? WarnText.Text : "";

    /// <summary>
    /// 截图摆拍：往明细里塞两笔示例（现金 1 / 现金 2），演示「多行 + 撤销 + 待付刷新」。
    /// 只填界面、不关窗、不落库。
    /// </summary>
    internal void ShotFill()
    {
        _parts.Clear();
        var cashName = CashChannel().Name;
        if (_due >= 1m) _parts.Add(new PayPart { Method = cashName, Name = cashName, Amount = 1m, Time = "09:01" });
        if (_due >= 3m) _parts.Add(new PayPart { Method = cashName, Name = cashName, Amount = 2m, Time = "09:02" });
        _selected = CashChannel();
        RefreshSelection();
        BuildQuickRow();
        HideWarn();
        Refresh();
        RenderParts();
    }

    /// <summary>
    /// 截图摆拍（v1.0.35）：选中第一格外币方式，把「本单应付的外币金额」填进实收框。
    /// 只摆界面，**不记账**（区别于会走 RecordPart 的 <see cref="ShotFxRead"/>）。
    /// </summary>
    internal void ShotPickForeign()
    {
        var fx = _channels.FirstOrDefault(c => c.IsForeign);
        if (fx == null) return;
        _selected = fx;
        RefreshSelection();
        BuildQuickRow();
        AmountBox.Text = Num.Fmt(PayBaseForeign);
        AmountBox.CaretIndex = AmountBox.Text.Length;
        HideWarn();
        Refresh();
    }

    /// <summary>
    /// 自检（v1.0.35 多币种）：切到第一格外币方式，按指定**外币金额**记一笔（不结算）。
    /// 用来验「只付一半」：入账人民币按汇率折算、待付正确、不该提前结算。
    /// </summary>
    internal void ShotFxPartial(decimal foreign)
    {
        var fx = _channels.FirstOrDefault(c => c.IsForeign);
        if (fx == null) return;
        _selected = fx;
        RefreshSelection();
        BuildQuickRow();
        AmountBox.Text = Num.Fmt(foreign);
        HideWarn();
        Refresh();
        RecordPart();
    }

    /// <summary>
    /// 自检（v1.0.35 多币种）：切到第一格外币方式，按「本单应付的外币金额」录一笔，
    /// 读回入账人民币 / 是否一次结算 / 找零。走的是生产同一条记账路径（RecordPart → TapOnce），
    /// 不是另写一套"应该结算"的逻辑。稳定格式，供 _v102_check.py 逐项断言。
    /// </summary>
    internal string ShotFxRead()
    {
        try
        {
            var fx = _channels.FirstOrDefault(c => c.IsForeign);
            if (fx == null) return "外币方式=无（后台未配汇率）";

            _selected = fx;
            RefreshSelection();
            BuildQuickRow();

            var want = PayBaseForeign;            // 本单应付的外币金额（人民币基准 ÷ 汇率）
            AmountBox.Text = Num.Fmt(want);
            HideWarn();
            Refresh();

            var willSettle = TapOnce();
            if (willSettle) ComputeSettleBasis();   // 只算数、不关窗
            var last = _parts.Count > 0 ? _parts[_parts.Count - 1] : null;

            return $"外币方式={fx.Name};币种={fx.Currency};汇率={fx.Rate:0.##}"
                 + $";应付外币={want:0.00};输入外币={Num.Fmt(want)}"
                 + $";入账人民币={(last != null ? last.Amount : 0m):0.00}"
                 + $";一次即结算={(willSettle ? "yes" : "no")}"
                 + $";待付={(Math.Max(0m, _due - PaidTotal)):0.00}"
                 + $";找零={Change:0.00}";
        }
        catch (Exception ex)
        {
            return "异常：" + ex.Message;
        }
    }

    /// <summary>自检读数（稳定格式）：应收 / 已付 / 待付 / 笔数。</summary>
    internal string ShotRead()
    {
        var paid = PaidTotal;
        var remain = Math.Max(0m, _due - paid);
        return $"应收={_due:0.00};已付={paid:0.00};待付={remain:0.00};笔数={_parts.Count}";
    }

    /// <summary>
    /// 自检：模拟「输一个金额 → 点一次结算按钮」，返回这一次点击的结果读数。
    /// ★ 走的是生产那条判定路径（<see cref="TapOnce"/>），不是另写一套"应该结算"的逻辑。
    /// 在截图模式（<see cref="UiSettings.ShotDefaults"/>）下 Settle() 只关窗不落库，
    /// 本方法只读不写，可安全调用。
    /// </summary>
    internal string TapForTest(decimal amount)
    {
        AmountBox.Text = Num.Fmt(amount);
        HideWarn();
        Refresh();

        var before = _parts.Count;
        var willSettle = TapOnce();
        if (willSettle) ComputeSettleBasis();   // 只算数、不关窗：把基准/找零也读出来
        return $"输入={amount:0.00} 笔数before={before} 笔数after={_parts.Count}"
             + $" 一次即结算={(willSettle ? "yes" : "no")}"
             + $" 待付={(Math.Max(0m, _due - PaidTotal)):0.00}"
             + $" 基准={Payable:0.00} 找零={Change:0.00}";
    }

    // ---------------- 输入缓冲 ----------------

    /// <summary>
    /// v103.1：Router 的输入缓冲，纯内存记录，不碰实收框（避免「敲 1 出 11」）。
    /// </summary>
    private sealed class MemoryBuffer : IInputBuffer
    {
        private string _s = "";
        public string Raw => _s;
        public void Append(string s) { if (!string.IsNullOrEmpty(s)) _s += s; }
        public void Backspace() { if (_s.Length > 0) _s = _s[..^1]; }
        public void Clear() => _s = "";
    }
}
