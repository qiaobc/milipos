using System;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using MiLiCashier.Data;
using MiLiCashier.Models;
using MiLiCashier.Payments;

namespace MiLiCashier;

/// <summary>
/// 收款弹窗：点击某种支付方式后弹出，要求扫描/输入顾客付款码，确认后才发起真实扣款。
/// 这样彻底避免"无付款码就直接成功"的误操作，也符合收银员直觉。
///
/// v99（2026-09-21）三处改动，都冲着需求方说的"支付过程非常慢、要立即付款、成功自动完成"：
///   1) <b>扫到就付</b>：付款码是纯数字且长度够（≥16），停顿一下即自动发起收款 ——
///      扫码枪没配回车后缀也不用收银员再按回车；
///   2) <b>成功后自动完成</b>：检测到收款成功，留 0.7 秒让收银员看清金额，自动关窗回到收银界面，
///      不用再点一下「完成」；
///   3) <b>不再让 UI 线程等数据库</b>：本地"支付中"记录挪进后台线程，和付款请求一起发，
///      UI 不再先卡一次 SQLite 写再发网络请求。
/// </summary>
public partial class PayDialog : Window
{
    private readonly PayMethod _method;
    private readonly decimal _amount;
    private readonly Member? _member;
    private readonly PaymentService _payment;
    private readonly string _splitGroup;
    private readonly string _remark;
    private readonly string _autoAuthCode;
    private readonly string _ticketNo;
    private readonly string _subject;

    /// <summary>后台付款方式原始通道码（jucai / congmingpay / …）：决定这笔走哪家网关。</summary>
    private readonly string _channelKey;
    private bool _paid;

    /// <summary>正在发起/等待扣款结果。这期间不允许 Esc 关窗（见 <see cref="OnKeyDown"/>）。</summary>
    private bool _paying;

    /// <summary>已经收款成功、正在自动关窗（这之后任何操作都不该再打断）。</summary>
    private bool _closing;

    /// <summary>「扫到就付」的停顿检测：付款码打完停这么久没新字符 → 直接发起收款。</summary>
    private readonly DispatcherTimer _scanTimer;

    /// <summary>停顿多久算"码打完了"。取 300ms：扫码枪整串是在几十毫秒内一次打完的，
    /// 只有它中途卡顿才会误触发；万一真触发早了，通道会报付款码无效，收银员重扫即可。</summary>
    private const int ScanIdleMs = 300;

    /// <summary>收款成功后留多久自动关窗（毫秒）：够收银员看清金额和"收款成功"四个字。</summary>
    private const int AutoCloseMs = 700;

    /// <summary>是否已收款成功（主界面据此清空会员与金额、恢复默认状态）。</summary>
    public bool Paid => _paid;

    /// <param name="autoAuthCode">扫码枪已经扫到的顾客付款码；非空则弹窗后直接发起收款（收银员不用点任何键）。</param>
    /// <param name="ticketNo">本单小票号；收款记录里带着它，就能回查这一单卖了哪些商品。</param>
    /// <param name="subject">顾客手机账单上显示的商品名称（<see cref="PaySubject.Build"/>）；空则用兜底文案。</param>
    public PayDialog(PayMethod method, decimal amount, Member? member, PaymentService payment,
                     string splitGroup = "", string remark = "", string autoAuthCode = "", string ticketNo = "",
                     string subject = "", string channelKey = "")
    {
        InitializeComponent();
        Ime.Disable(this);   // 这窗口只输码/数字，关掉中文输入法（否则字母数字会被 IME 组成汉字）
        _method = method;
        _amount = amount;
        _member = member;
        _payment = payment;
        _splitGroup = splitGroup ?? "";
        _remark = remark ?? "";
        _autoAuthCode = autoAuthCode ?? "";
        _ticketNo = ticketNo ?? "";
        _subject = (subject ?? "").Trim();
        _channelKey = (channelKey ?? "").Trim().ToLowerInvariant();
        // v1.0.18：聚合通道原来拼成「聚合收款收款」—— 标签自带"收款"就不再叠一遍。
        // v1.3.0：聪明付款和巨彩付都是 Aggregate，标题按通道码分开叫，收银员一眼知道走的哪家。
        /* v1.7.5：标题一律取后台下发的名称（萤火虫 / 巨彩付 / 现金 / 会员卡…），不再写死"聪明付款" */
        var _lbl = PayLabels.Of(method, _channelKey);
        TitleText.Text = _lbl.EndsWith("收款", StringComparison.Ordinal) ? _lbl : _lbl + "收款";
        AmountText.Text = _amount.ToString("0.00") + " 元";
        MemberText.Text = _member != null ? $"会员：{_member.Name}（{_member.CardNo}）" : "会员：未识别";
        ItemsText.Text = "商品：" + (_subject.Length > 0 ? _subject : PaySubject.Fallback);

        _scanTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(ScanIdleMs) };
        _scanTimer.Tick += ScanTimer_Tick;
        PayCodeInput.TextChanged += PayCodeInput_TextChanged;
        Closed += (_, _) => _scanTimer.Stop();
    }

    /// <summary>是不是「聪明付款」这笔（走后台通道，不是巨彩直连）。</summary>
    private bool IsCongming => _channelKey.Contains("congming");

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        FillChannelHint();
        if (_autoAuthCode.Length > 0)
        {
            // 扫码枪已经扫到付款码：不需要人工输入，直接发起收款
            CodeTip.Text = "已扫到顾客付款码，正在发起收款…";
            PayCodeInput.Text = _autoAuthCode;
            PayCodeInput.IsEnabled = false;
            ConfirmPay();
            return;
        }
        PayCodeInput.Focus();
    }

    private void PayCodeInput_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) { ConfirmPay(); e.Handled = true; }
    }

    /// <summary>
    /// v1.0.18：把「这条支付通道现在到底能不能用」写清楚。
    ///
    /// 需求方 2026-12-18：「服务器断网客户端要保证能正常收款，微信/支付宝/巨彩付也要正常用」——
    /// 移动支付走的是**支付公司网关**（巨彩付），不经过我们自己的后台，所以后台挂了照样能收；
    /// 真正会影响的是 ① 参数没配 / 还是测试参数 ② 收银机自己没网。
    /// 这两种情况必须让收银员在点「确认收款」之前就看见，而不是扫完码等 90 秒超时。
    /// </summary>
    private void FillChannelHint()
    {
        try
        {
            var warn = (Brush)FindResource("Warn");
            var ok = (Brush)FindResource("Success");

            // v1.3.0：聪明付款走自家后台，参数在服务端，判据不是"本机巨彩参数齐不齐"
            if (IsCongming)
            {
                if (!BackendAuth.Configured)
                {
                    ChannelHint.Foreground = warn;
                    ChannelHint.Text = "⚠ 这台机没连上后台：" + PayLabels.Of(PayMethod.Aggregate, _channelKey) + "要经后台通道，现在收不了。请改用现金或大彩付。";
                    return;
                }
                ChannelHint.Foreground = ok;
                ChannelHint.Text = "通道：" + PayLabels.Of(PayMethod.Aggregate, _channelKey) + "（经本店后台转发，需联网；商户号与密钥在后台，收银台不保存）。"
                                 + "后台若是演示模式，本窗会明确提示「不会真收到钱」。";
                return;
            }

            if (AppConfig.UseMock)
            {
                ChannelHint.Foreground = warn;
                ChannelHint.Text = "⚠ 当前是「模拟支付」模式（UseMock=true）：不会真扣款，只用于培训/演示。正式收款前请在 appsettings.json 关掉。";
                return;
            }
            if (!AppConfig.JuCaiFuReady)
            {
                ChannelHint.Foreground = warn;
                ChannelHint.Text = "⚠ 移动支付参数没配全（缺商户号或密钥）：扫码收款会直接失败。"
                                 + "只能用现金 / 会员余额；店里自己的收款码请用「微信 / 支付宝（记录收款码）」方式记账。";
                // v1.0.19：通道都没配好，就不允许「顾客已付·手动确认」——
                //   否则收银员随手一按就是一笔空白记账，账上根本没有这笔钱。
                try { ManualBtn.IsEnabled = false; ManualBtn.ToolTip = "移动支付参数没配全，不允许手动确认（防止空白记账）。"; } catch { }
                return;
            }
            // 参数齐 = 能收（出厂测试凭证也已实测可收款，不再吓人）。
            ChannelHint.Foreground = ok;
            if (AppConfig.JuCaiFuIsTestGateway)
            {
                // v1.0.18a（需求方 2026-12-18 实测纠正）：出厂这套巨彩付测试凭证**是能真收款的**
                //   （一分钱实测通过），所以这里绝不能再写"会被拒"。只做中性说明，不吓人。
                ChannelHint.Text = "通道：巨彩付直连（当前为测试环境网关，已实测可收款；不经过本店服务器，后台断了也能收）。";
                return;
            }
            ChannelHint.Text = "通道：巨彩付直连（不经过本店服务器，后台断了也能收）。付款码无效或超时可改用「顾客已付 · 手动确认」。";
        }
        catch { /* 提示失败不影响收款 */ }
    }

    /// <summary>
    /// v1.0.18：断网兜底 —— 顾客手机上确实付了，但我们这边通道不通（超时 / 没网 / 参数不对）。
    ///
    /// 门店真实场景里这种情况必须能"把账记上、把人放走"，否则顾客站在柜台前干等。
    /// 所以给一个显式的、要二次确认的人工入口，并在收款记录里标成
    /// <c>离线确认</c>（备注写清原因），交班 / 对账时按这个状态逐笔核。
    /// ★ 刻意不做成"支付失败自动就成功"：那等于把风险藏起来；必须是收银员主动按。
    /// </summary>
    private void ManualBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_paid) { CompleteAndClose(); return; }
        if (_paying) { SetStatus("正在等通道结果，别急着人工确认 —— 等它出结果再来", false); return; }

        var ok = MessageBox.Show(this,
            $"确认这笔 {_amount:0.00} 元顾客已经付到店里了？\n\n"
            + "只在【顾客手机上显示已扣款】时点「是」。\n"
            + "记账方式：本单正常入账，收款记录里标成「离线确认」，备注写原因，交班对账时逐笔核。\n"
            + "如果通道稍后也返回成功，不会重复收钱，但会出现两条记录，核对时按单号合并。",
            "顾客已付 · 手动确认", MessageBoxButton.YesNo, MessageBoxImage.Warning);
        if (ok != MessageBoxResult.Yes) return;

        var orderNo = LocalOrderNo();
        var reason = AppConfig.UseMock ? "模拟模式人工确认"
                   : !AppConfig.JuCaiFuReady ? "通道未配置，人工确认"
                   : AppConfig.JuCaiFuIsTestGateway ? "通道超时，人工确认"
                   : "通道超时/断网，人工确认";
        try
        {
            AppDb.UpsertPaymentRecord(new PaymentRecord
            {
                OrderNo = orderNo,
                Amount = _amount,
                Method = MethodLabel(_method),
                Channel = AppConfig.UseMock ? "模拟" : "巨彩付",
                Status = "离线确认",
                MemberCard = _member?.CardNo ?? "",
                MemberName = _member?.Name ?? "",
                CreatedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
                SplitGroup = _splitGroup,
                TicketNo = _ticketNo,
                Remark = (_remark.Length > 0 ? _remark + " | " : "") + reason
            });
        }
        catch { }

        try
        {
            FileLog.Device("离线确认收款",
                $"通道={_method} | 金额={_amount:0.00} | 单号={orderNo} | 原因={reason}");
        }
        catch { }

        _paid = true;
        SetStatus("已按「顾客已付」记账（离线确认，待对账）", true);
        ConfirmBtn.Content = "完成";
        PayCodeInput.IsEnabled = false;
        CompleteAndClose();
    }

    /// <summary>
    /// 扫到就付：付款码是「纯数字 + 长度 ≥ 16」（和主界面同一个判据 <see cref="ProductLookup.Classify"/>），
    /// 且输入停了 <see cref="ScanIdleMs"/> 毫秒 → 自动发起收款。
    ///
    /// 为什么要有它：很多扫码枪出厂不带回车后缀，原来收银员扫完必须再按一下回车（或点「确认收款」），
    /// 这在忙的时候很别扭 —— "获取到顾客付款码就该立即付款"。
    /// 为什么必须判长度：商品条码最长 14 位，中途停顿如果就提交，会把半截码当成付款码发出去。
    /// </summary>
    private void PayCodeInput_TextChanged(object sender, TextChangedEventArgs e)
    {
        if (_paying || _paid || _closing) return;
        if (_autoAuthCode.Length > 0) return;   // 已经自动发起了，别再插一脚

        _scanTimer.Stop();
        if (LooksLikePaymentCode(PayCodeInput.Text)) _scanTimer.Start();
    }

    private void ScanTimer_Tick(object? sender, EventArgs e)
    {
        _scanTimer.Stop();
        if (_paying || _paid || _closing) return;
        if (!LooksLikePaymentCode(PayCodeInput.Text)) return;
        ConfirmPay();
    }

    /// <summary>码是否已经是完整的顾客付款码（够长 + 全是数字）。</summary>
    private static bool LooksLikePaymentCode(string? code) =>
        ProductLookup.Classify(code) == ScanIntent.Payment;

    private void CancelBtn_Click(object sender, RoutedEventArgs e)
    {
        // 钱已经收了 → 这个按钮此时是「完成」，点了就完成收货；否则才是「取消」
        if (_paid) { CompleteAndClose(); return; }
        Close();
    }

    /// <summary>
    /// Esc = 关闭窗口（收银机有键盘，比摸鼠标快）。
    ///
    /// 但【收款进行中不响应】—— 那时通道已经把这笔扣款发出去了，
    /// 让窗口凭空消失会让收银员不知道这笔到底成没成功（是重扫一遍，还是等一等？）。
    /// 所以发起后必须留在界面上看结果，按取消按钮也一样（按钮文案此时已换成「关闭」）。
    /// 收款成功后更要挡住：正在自动完成收银，别被一下 Esc 拦在半路。
    /// </summary>
    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.Key == Key.Escape && !_paying && !_closing)
        {
            e.Handled = true;
            Close();
        }
    }

    private void ConfirmBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_paid) { CompleteAndClose(); return; }
        ConfirmPay();
    }

    private void ConfirmPay()
    {
        if (_paid) { CompleteAndClose(); return; }
        if (_paying || _closing) return;

        var authCode = PayCodeInput.Text.Trim();
        if (authCode.Length == 0)
        {
            SetStatus("请先扫描或输入顾客付款码", false);
            PayCodeInput.Focus();
            return;
        }

        _scanTimer.Stop();
        ConfirmBtn.IsEnabled = false;
        CancelBtn.Content = "关闭";
        SetStatus("正在发起收款，请顾客在手机上确认支付…", true);
        _paying = true;

        var orderNo = LocalOrderNo();
        var payLabel = PayLabels.Of(_method, _channelKey);
        var channel = AppConfig.UseMock ? "模拟" : PayLabels.Of(_method, _channelKey);
        var subject = _subject.Length > 0 ? _subject : PaySubject.Fallback;
        var splitGroup = _splitGroup;
        var remark = _remark;
        var ticketNo = _ticketNo;
        var member = _member;
        var amount = _amount;
        var method = _method;

        Task.Run(() =>
        {
            /* ★ 本地"支付中"记录挪到后台线程：以前它在 UI 线程上、且排在发起付款之前，
               等于让收银员先等一次 SQLite 写盘再等网络 —— 白送一段卡顿。 */
            try
            {
                AppDb.UpsertPaymentRecord(new PaymentRecord
                {
                    OrderNo = orderNo,
                    Amount = amount,
                    Method = payLabel,
                    Channel = channel,
                    Status = "支付中",
                    MemberCard = member?.CardNo ?? "",
                    MemberName = member?.Name ?? "",
                    CreatedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
                    SplitGroup = splitGroup,
                    TicketNo = ticketNo,
                    Remark = remark
                });
            }
            catch { }

            var req = new PayRequest
            {
                OutTradeNo = orderNo,
                Amount = amount,
                Method = method,
                AuthCode = authCode,
                Subject = subject,
                // v1.3.0：把后台通道码带下去 —— 巨彩付直连巨彩，聪明付款走后台 /payments/create
                ChannelKey = _channelKey
            };
            req.OnProgress = msg => Dispatcher.Invoke(() => SetStatus(msg, true));
            var r = _payment.Pay(req);

            Dispatcher.Invoke(() =>
            {
                _paying = false;

                if (r.Success)
                {
                    _paid = true;
                    AppDb.UpdatePaymentRecord(orderNo, "成功", r.TransactionId);
                    SetStatus($"收款成功！渠道流水号 {r.TransactionId}", true);
                    ConfirmBtn.Content = "完成";
                    ConfirmBtn.IsEnabled = true;
                    PayCodeInput.IsEnabled = false;

                    // 收款成功 → 自动确定完成收银（不再等收银员点「完成」）
                    CompleteAndClose();
                }
                else
                {
                    AppDb.UpdatePaymentRecord(orderNo, "失败", remark: r.Message);
                    SetStatus($"收款失败：{r.Message}", false);
                    ConfirmBtn.IsEnabled = true; // 允许重新输入付款码重试
                    PayCodeInput.Text = "";
                    PayCodeInput.Focus();
                }
            });
        });
    }

    /// <summary>
    /// 收下这一单并关窗（<see cref="Window.DialogResult"/> = true，主界面据此落账、清空本单）。
    /// 幂等：自动关窗、点「完成」、按 Esc 都不会重复触发。
    /// </summary>
    private void CompleteAndClose()
    {
        if (_closing) return;
        _closing = true;
        _scanTimer.Stop();

        /* 直接设 DialogResult 会立刻关窗，收银员看不到结果 ——
           所以先留 AutoCloseMs 让「收款成功」四个字落到眼里，再自动收掉。 */
        var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(AutoCloseMs) };
        t.Tick += (_, _) =>
        {
            t.Stop();
            try { DialogResult = true; }
            catch { Close(); }
        };
        t.Start();
    }

    private static string LocalOrderNo() =>
        "ML" + DateTime.Now.ToString("yyyyMMddHHmmss") + new Random().Next(1000, 9999);

    /// <summary>v1.7.5：名字统一由 <see cref="PayLabels"/> 决定（后台名称优先，含通道码）。</summary>
    private string MethodLabel(PayMethod m) => PayLabels.Of(m, _channelKey);

    private void SetStatus(string msg, bool ok)
    {
        StatusText.Text = msg;
        StatusText.Foreground = ok
            ? new SolidColorBrush(Color.FromRgb(0x22, 0xAA, 0x22))
            : new SolidColorBrush(Color.FromRgb(0xE6, 0x00, 0x12));
    }
}
