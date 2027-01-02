using System;
using System.Text.RegularExpressions;
using System.Threading.Tasks;   // v1.0.72：确认/退出两条路径共用 DoConfirmAsync
using System.Windows;
using System.Windows.Input;
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 交班对账弹窗（v84）：把本班（上次交班 → 现在）的收款汇总给收银员看一眼，
/// 点钞填「实点现金」，确认后上报后台并开始下一班。
///
/// 为什么放在「更多 → 交班对账」而不占窄条：
///   窄条是收款动作（改价/数量/删除），天天点；交班一天一两次，是"下班动作"，
///   收进更多面板不打扰收款节奏（需求方 v77 定的窄条原则）。
///
/// 统计与上报逻辑全在 <see cref="ShiftReporter"/>（刻意不依赖 WPF，控制台测试台可以直接调）。
/// </summary>
public partial class ShiftDialog : Window
{
    private ShiftReporter.Summary _s = new();
    private bool _busy;
    /// <summary>截图模式预置了演示数据时，Loaded 里不再用真实统计覆盖它。</summary>
    private bool _preset;

    /// <summary>
    /// 盲交（v1.0.78）：当前登录者没有「交班对账」权限（Session.Perms.ShiftReport = false）。
    /// 本班金额一律打码，只让他自己点钱、自己填 —— 不然屏幕上的应交数字就是作弊的参考答案。
    /// ⚠️ 只是**不给看**：上报给后台的报文、本机收银日志仍然是真实金额，一分不差。
    /// </summary>
    private bool _blind;

    public ShiftDialog()
    {
        InitializeComponent();
        Loaded += ShiftDialog_Loaded;
    }

    private void ShiftDialog_Loaded(object sender, RoutedEventArgs e)
    {
        // v1.0.78：权限在这里定一次（盲交 = 没有 shift_report）。截图模式的演示数据走 _preset，
        //   想拍盲交的样子就调用方自己调 SetBlind(true)，别让权限把演示图拍成打码的。
        if (!_preset) _blind = !Session.Perms.ShiftReport;
        ApplyBlind();

        if (!_preset)
        {
            _s = ShiftReporter.Compute();
            Fill(_s);
        }

        // 实点现金默认 = 应交现金：大多数时候钱箱是平的，收银员点完没差直接确认。
        // ⚠️ 盲交时不预填 —— 把应交金额白送给他，盲交就没意义了（他自己点多少填多少）。
        if (!_preset && !_blind) CashActualBox.Text = _s.CashShould.ToString("0.00");
        CashActualBox.SelectAll();
        CashActualBox.Focus();
    }

    /// <summary>盲交开关（截图模式用）。设完后要自己调一次 Fill/ApplyBlind 才会重画。</summary>
    public void SetBlind(bool blind)
    {
        _blind = blind;
        ApplyBlind();
    }

    /// <summary>把盲交的界面差异套上去：提示条显形 + 金额标签改口供。</summary>
    private void ApplyBlind()
    {
        BlindTip.Visibility = _blind ? Visibility.Visible : Visibility.Collapsed;

        // 盲交时「应交现金」那块大字不写数字，写一行字说明为什么空着
        CashShouldLabel.Text = _blind ? "应交现金（你没有对账权限，不显示）"
                                     : "应交现金（现金收款 − 现金退款 − 现金支出）";
        CashActualLabel.Text = _blind ? "你点出来的现金（点一遍钱箱里的钱填这里）"
                                      : "实点现金（点一遍钱箱里的钱填这里）";
    }

    /// <summary>打码串：盲交时所有金额位都显示这个（长度跟真数字差不多，看不出位数）。</summary>
    private const string Masked = "••••";

    private void Fill(ShiftReporter.Summary s)
    {
        // v1.0.111：520 宽的窗里一行放不下「时段 + 收银员」，右边会被裁成「张小明（」—— 拆成两行
        RangeText.Text = $"本班时段：{s.Since}  →  {s.Until}\n收银员：{Session.Display}（{Session.Code}）";
        OrdersText.Text = s.Orders.ToString("0 单");

        // v1.0.78 盲交：金额一律打码。订单数不算钱，照常给（好让他确认这班是不是自己的）。
        if (_blind)
        {
            SaleText.Text = Masked;
            RefundText.Text = Masked;
            NetText.Text = Masked;
            CashText.Text = Masked;
            NonCashText.Text = Masked;

            // 会员消费、现金支出两行都带金额 → 盲交时整行收起（同时省出高度给提示条）
            MemberLine.Text = "";
            MemberLine.Visibility = Visibility.Collapsed;
            CashExpenseLine.Text = "";
            CashExpenseLine.Visibility = Visibility.Collapsed;

            CashShouldText.Text = Masked;
            CashDiffText.Text = "";
            FillPrize(s);   // 瓶盖是实物，盲交也要点清上交
            return;
        }

        SaleText.Text = s.Sale.ToString("0.00");
        RefundText.Text = "− " + s.Refund.ToString("0.00");
        NetText.Text = s.Net.ToString("0.00");
        CashText.Text = s.Cash.ToString("0.00");
        NonCashText.Text = s.NonCash.ToString("0.00");
        MemberLine.Visibility = Visibility.Visible;
        MemberLine.Text = s.Member > 0
            ? $"另有会员余额消费 {s.Member:0.00} 元（走卡账，不进钱箱）"
            : "本班没有会员余额消费。";

        FillPrize(s);

        // v111 需求方需求 5：本班用现金付掉的支出，明说一句"已经从应交现金里扣掉、不用上交"——
        // 只扣钱不吭声的话，收银员看见应交比现金收款少会以为算错了。
        if (s.CashExpense > 0m)
        {
            CashExpenseLine.Text = $"本班现金支出 − {s.CashExpense:0.00} 元"
                + "（水费 / 电费 / 邮寄费等，已从下面的应交现金里扣掉，这笔钱不用上交）";
            CashExpenseLine.Visibility = Visibility.Visible;
        }
        else
        {
            CashExpenseLine.Text = "";
            CashExpenseLine.Visibility = Visibility.Collapsed;
        }

        CashShouldText.Text = s.CashShould.ToString("0.00");
        UpdateDiff();
    }

    /// <summary>差异提示：实点 − 应交。平了显示绿色「对上了」，有差显示红色金额。</summary>
    private void UpdateDiff()
    {
        // 盲交：不许出现「对上了 / 短了 X 元」—— 那等于把应交金额用加减法送出去
        if (_blind)
        {
            CashDiffText.Text = "";
            return;
        }

        decimal actual = 0m;
        decimal.TryParse((CashActualBox.Text ?? "").Trim(), out actual);
        var diff = actual - _s.CashShould;

        if ((CashActualBox.Text ?? "").Trim().Length == 0)
        {
            CashDiffText.Text = "";
            return;
        }
        if (diff == 0m)
        {
            CashDiffText.Text = "✓ 对上了";
            CashDiffText.Foreground = new System.Windows.Media.SolidColorBrush(
                (System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString("#0F766E"));
        }
        else
        {
            CashDiffText.Text = (diff > 0 ? "多了 " : "短了 ") + Math.Abs(diff).ToString("0.00");
            CashDiffText.Foreground = new System.Windows.Media.SolidColorBrush(
                (System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString("#E0463C"));
        }
    }

    private void CashActual_Changed(object sender, System.Windows.Controls.TextChangedEventArgs e) => UpdateDiff();

    /// <summary>
    /// 兑奖 P1：本班有兑奖才显形（没兑奖时整块 Collapsed，交班窗高度和以前一样）。
    /// 瓶盖数量不是钱，盲交时照常显示；只有加价收入那半句在盲交时不说。
    /// </summary>
    private void FillPrize(ShiftReporter.Summary s)
    {
        var has = s.CapExpect > 0m || s.PrizeQty > 0m;
        CapBlock.Visibility = has ? Visibility.Visible : Visibility.Collapsed;
        if (!has) return;

        // 一屏定高窗（不可滚动）：兑奖块显形时把会员那行收起来腾高度
        MemberLine.Visibility = Visibility.Collapsed;
        MemberLine.Text = "";

        CapLine.Text = _blind
            ? $"本班兑奖 {s.PrizeQty:0.###} 瓶 · 应交瓶盖 {s.CapExpect:0.###} 个（左侧填实收瓶盖，右侧选少交原因）"
            : $"本班兑奖 {s.PrizeQty:0.###} 瓶 · 加价收入 {s.PrizeAmount:0.00} 元 · 应交瓶盖 {s.CapExpect:0.###} 个"
              + "（左侧填实收瓶盖，右侧选少交原因）";
        CapActualBox.Text = s.CapExpect.ToString("0.###");
        UpdateCapDiff();
    }

    /// <summary>少交瓶盖提示：少交不挡交班（需求方口径），只提示会折款挂到员工扣款。</summary>
    private void UpdateCapDiff()
    {
        if (CapBlock.Visibility != Visibility.Visible)
        {
            CapDiffLine.Visibility = Visibility.Collapsed;
            return;
        }
        decimal actual = 0m;
        decimal.TryParse((CapActualBox.Text ?? "").Trim(), out actual);
        var diff = _s.CapExpect - actual;
        CapDiffLine.Visibility = diff > 0m ? Visibility.Visible : Visibility.Collapsed;
        CapDiffLine.Text = diff > 0m
            ? $"少交 {diff:0.###} 个瓶盖：勾选「当场补现金」就当场结清；不勾则按进价折款挂到员工扣款台账，不影响交班"
            : "";
    }

    private void CapActual_Changed(object sender, System.Windows.Controls.TextChangedEventArgs e) => UpdateCapDiff();

    private void Num_PreviewTextInput(object sender, TextCompositionEventArgs e) =>
        e.Handled = !Regex.IsMatch(e.Text, @"^[0-9.]$");

    // ---------------- 确认 / 取消 ----------------

    /// <summary>
    /// v1.0.72：这次交班完了要不要**关闭收银系统**。
    /// false = 回登录页换下一个收银员（默认，两个按钮里只有「交班并退出」才置 true）。
    /// </summary>
    private bool _quitAfterShift;

    /// <summary>「交班并退出」：与确认同一个流程，只是收尾时关程序而不是回登录页。</summary>
    private async void BtnConfirmExit_Click(object sender, RoutedEventArgs e)
    {
        _quitAfterShift = true;
        await DoConfirmAsync();
        _quitAfterShift = false;   // 失败提前 return 时别把标志留在 true，否则下一次普通确认会被带去退出
    }

    private async void BtnConfirm_Click(object sender, RoutedEventArgs e)
    {
        _quitAfterShift = false;
        await DoConfirmAsync();
    }

    private async Task DoConfirmAsync()
    {
        if (_busy) return;

        decimal actual = 0m;
        var raw = (CashActualBox.Text ?? "").Trim();
        if (raw.Length == 0 || !decimal.TryParse(raw, out actual) || actual < 0)
        {
            MsgText.Text = "实点现金请填一个不小于 0 的金额（钱箱是空的也填 0）";
            return;
        }

        // 兑奖 P1：有兑奖时必须点清瓶盖（少交允许，交班不受影响，差额后台挂扣款）
        decimal capActual = 0m;
        var capReason = "其他";
        var capPayCash = false;
        if (CapBlock.Visibility == Visibility.Visible)
        {
            var capRaw = (CapActualBox.Text ?? "").Trim();
            if (capRaw.Length == 0 || !decimal.TryParse(capRaw, out capActual) || capActual < 0)
            {
                MsgText.Text = "本班有兑奖，请填实收瓶盖个数（一个都没收到也填 0，选好少交原因）";
                CapActualBox.Focus();
                return;
            }
            if (capActual > _s.CapExpect)
            {
                MsgText.Text = $"实收瓶盖比应交还多（应交 {_s.CapExpect:0.###}，填了 {capActual:0.###}），请核对后再交";
                CapActualBox.Focus();
                return;
            }
            if (CapReasonBox.SelectedItem is System.Windows.Controls.ComboBoxItem ci)
                capReason = ci.Content?.ToString() ?? "其他";
            capPayCash = CapPayCash.IsChecked == true;
        }

        _busy = true;
        BusyMask.Visibility = Visibility.Visible;
        BtnConfirm.IsEnabled = false;
        BtnConfirmExit.IsEnabled = false;      // v1.0.72：两个按钮都要禁，否则能连点重复交班
        MsgText.Text = "";

        // 快照一份（含实点与备注）—— 之后 _s 被刷新也不影响这份报文
        var snap = new ShiftReporter.Summary
        {
            Since = _s.Since,
            Until = _s.Until,
            Orders = _s.Orders,
            Sale = _s.Sale,
            Refund = _s.Refund,
            Cash = _s.Cash,
            CashExpense = _s.CashExpense,
            NonCash = _s.NonCash,
            Member = _s.Member,
            CashActual = actual,
            Remark = (RemarkBox.Text ?? "").Trim(),
            CapExpect = _s.CapExpect,
            CapActual = capActual,
            CapDiffReason = capReason,
            CapPayCash = capPayCash,
            CapNote = (RemarkBox.Text ?? "").Trim(),
        };

        var (ok, msg) = await System.Threading.Tasks.Task.Run(() => ShiftReporter.Submit(snap));

        BusyMask.Visibility = Visibility.Collapsed;
        BtnConfirm.IsEnabled = true;
        BtnConfirmExit.IsEnabled = true;      // v1.0.72
        _busy = false;

        // v94 收银日志：交班（本班几单、收了多少、钱箱该多少、实点差多少）
        // 现金短款是防作弊最要紧的一条线索，必须逐班留痕。
        try
        {
            Data.LogStore.Write(Models.LogAct.ShiftClose,
                $"交班 {snap.Since} ~ {snap.Until}：{snap.Orders} 单 · 销售 {snap.Sale:0.00} · 退款 {snap.Refund:0.00}"
                + $" · 净额 {snap.Net:0.00}；现金 {snap.Cash:0.00}"
                + (snap.CashExpense > 0m ? $"（现金支出 {snap.CashExpense:0.00}）" : "")
                + $"（应交 {snap.CashShould:0.00}，实点 {snap.CashActual:0.00}，"
                + $"差异 {(snap.CashDiff >= 0 ? "+" : "")}{snap.CashDiff:0.00}）"
                + (snap.Remark.Length > 0 ? $"　备注：{snap.Remark}" : "")
                + (ok ? "" : $"　[后台没收到，已留底补传：{msg}]"),
                totalBefore: snap.Sale, totalAfter: snap.Net, diff: snap.CashDiff);
        }
        catch { }

        // 不管后台收没收到，班次都推进：数据已经装进报文（留底的会自动补传）
        ShiftReporter.Advance(DateTime.Now);
        _ = System.Threading.Tasks.Task.Run(() => { try { ShiftReporter.FlushPending(); } catch { } });

        MsgText.Foreground = new System.Windows.Media.SolidColorBrush(
            (System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString(ok ? "#0F766E" : "#B45309"));
        MsgText.Text = msg;

        // 留 1.2 秒让收银员看清结果，再关窗。
        //
        // v1.0.72（需求方 2026-10-09）：交班完不该"程序照旧开着" —— 下一班的钱会算到同一个人头上，
        // 交接班等于没交接。所以关窗时告诉调用方该怎么办：
        //   _quitAfterShift = false → 回登录页，让下一个收银员登录（App.AfterShift）
        //   _quitAfterShift = true  → 直接关闭收银系统（「交班并退出」）
        var quit = _quitAfterShift;
        var timer = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromMilliseconds(1200) };
        timer.Tick += (s2, e2) =>
        {
            timer.Stop();
            ShiftQuitRequested = quit;
            DialogResult = true;
        };
        timer.Start();
    }

    /// <summary>
    /// v1.0.72：关窗时携带的意图 —— true = 交班后关闭收银系统，false = 回登录页换人。
    /// 调用方（MainWindow）读它决定调 <see cref="App.AfterShift"/> 的哪个分支。
    /// </summary>
    public bool ShiftQuitRequested { get; private set; }

    private void BtnCancel_Click(object sender, RoutedEventArgs e) => DialogResult = false;
    private void BtnClose_Click(object sender, RoutedEventArgs e) => DialogResult = false;

    /// <summary>
    /// v1.0.78：「最小化」—— 收银台收去桌面悬浮图标（继续在跑），交班不算数。
    /// 原来这一项在顶栏「更多」菜单里，需求方要求四项都并到交班窗，所以搬到这里。
    /// ⚠️ 走的是 MainWindow 真实的 HideToTray（不是 WindowState），跟菜单里那个是同一条路，
    ///    不一致就会出现「有的最小化浮标出来、有的不出来」。
    /// </summary>
    private void BtnMinimize_Click(object sender, RoutedEventArgs e)
    {
        if (Owner is MainWindow mw) mw.MinimizeFromDialog();
        DialogResult = false;   // 交班没确认，本班继续计数
    }

    private void TitleBar_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        if (e.ButtonState == MouseButtonState.Pressed) DragMove();
    }

    // ---------------- 截图模式（App.RunShotMode 用） ----------------

    /// <summary>
    /// 自检用：盲交时这几个位置到底显示了什么。
    /// 期望 "••••|••••|" —— 销售额 / 应交现金打码、差异那格必须空着
    /// （差异哪怕显示"对上了"也是泄露：填一个数试一次就等于拿加减法把应交金额算出来了）。
    /// </summary>
    internal string ShotBlindState =>
        $"{SaleText.Text}|{CashShouldText.Text}|{CashDiffText.Text}";

    /// <summary>填一组演示数字，让 --shot 模式能截到"有内容"的交班界面。</summary>
    public void ShotFillSample()
    {
        _preset = true;
        _s = new ShiftReporter.Summary
        {
            Since = DateTime.Today.ToString("yyyy-MM-dd HH:mm:ss"),
            Until = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
            Orders = 27,
            Sale = 1868.50m,
            Refund = 35.00m,
            Cash = 652.30m,
            CashExpense = 40.00m,    // v111：本班用现金付了 40 元电费（应交现金里自动扣掉）
            NonCash = 1186.20m,
            Member = 35.00m,
            // 兑奖 P1：演示本班兑了 5 瓶、收 5 元加价、应交 5 个瓶盖
            PrizeQty = 5m,
            PrizeAmount = 5.00m,
            CapExpect = 5m,
        };
        Fill(_s);
        CashActualBox.Text = _s.CashShould.ToString("0.00");   // 实点 = 应交，演示"钱箱对得上"
        UpdateDiff();
    }

}
