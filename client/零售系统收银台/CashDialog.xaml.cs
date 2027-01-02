using System;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;

namespace MiLiCashier;

/// <summary>
/// 现金付款弹窗：输入顾客实付现金 → 自动算找零 / 剩余待收。
/// 规则见 <see cref="CashChange"/>：
///   · 实付 ≥ 应收 → 收齐，找零不得超过 100 元（超出直接拒绝并提示）；
///   · 实付 &lt; 应收 → 允许，按【部分收款】记账，差额回填到主界面继续收（现金先付、剩余再付）。
/// 现金不走任何支付通道，本窗只负责收钱与算账，记账由主界面完成。
/// </summary>
public partial class CashDialog : Window
{
    private static readonly Brush Gray   = new SolidColorBrush(Color.FromRgb(0x88, 0x88, 0x88));
    private static readonly Brush Green  = new SolidColorBrush(Color.FromRgb(0x16, 0xA3, 0x4A));
    private static readonly Brush Orange = new SolidColorBrush(Color.FromRgb(0xB2, 0x6A, 0x00));
    private static readonly Brush Red    = new SolidColorBrush(Color.FromRgb(0xE6, 0x00, 0x12));

    private readonly decimal _due;

    /// <summary>是否确认收款（收齐或部分收款都算确认）。</summary>
    public bool Paid { get; private set; }

    /// <summary>本次是否只收了一部分（实收 &lt; 应收）。</summary>
    public bool Partial { get; private set; }

    /// <summary>实付现金（元）。</summary>
    public decimal Received { get; private set; }

    /// <summary>找零（元）。</summary>
    public decimal Change { get; private set; }

    /// <summary>本次收款后的剩余待收（元）；收齐时为 0。</summary>
    public decimal Remaining { get; private set; }

    /// <summary>
    /// 现金付款弹窗。
    /// <paramref name="due"/> = 经过取整规则处理后的「应付现金」（已抹零 / 进位到设定精度）；
    /// <paramref name="rawDue"/> = 未取整的原始应收（用于"应收基准 → 现金按 X 收"对账提示，相等或省略则不显示）。
    /// </summary>
    public CashDialog(decimal due, decimal? rawDue = null)
    {
        InitializeComponent();
        Ime.Disable(this);   // 这窗口只输码/数字，关掉中文输入法（否则字母数字会被 IME 组成汉字）
        _due = due;
        DueText.Text = due.ToString("0.00") + " 元";

        if (rawDue.HasValue && Math.Abs(rawDue.Value - due) >= 0.005m)
        {
            RawDueText.Text = $"应收基准 {rawDue.Value:0.00} 元 → 现金按 {due:0.00} 元收";
            RawDueText.Visibility = Visibility.Visible;
        }
    }

    private void Window_Loaded(object sender, RoutedEventArgs e) => ReceivedInput.Focus();

    /// <summary>只允许数字与小数点，且最多一个小数点。</summary>
    private void ReceivedInput_PreviewTextInput(object sender, TextCompositionEventArgs e)
    {
        foreach (var ch in e.Text)
        {
            if (!char.IsDigit(ch) && ch != '.')
            {
                e.Handled = true;
                return;
            }
        }
        if (e.Text.Contains('.') && ReceivedInput.Text.Contains('.'))
        {
            e.Handled = true;
        }
    }

    private void ReceivedInput_TextChanged(object sender, System.Windows.Controls.TextChangedEventArgs e) => Recalc();

    private void ReceivedInput_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) { Confirm(); e.Handled = true; }
    }

    private void CancelBtn_Click(object sender, RoutedEventArgs e) => Close();

    private void ConfirmBtn_Click(object sender, RoutedEventArgs e) => Confirm();

    /// <summary>实时算找零 / 剩余（输入过程中就给反馈，并按收齐/部分切换按钮文案）。</summary>
    private void Recalc()
    {
        if (!decimal.TryParse(ReceivedInput.Text.Trim(), out var received))
        {
            ChangeText.Text = "0.00 元";
            ChangeText.Foreground = Gray;
            SetRestVisible(false);
            ConfirmBtn.Content = "确认收款";
            SetStatus(CashChange.Describe(CashChange.Result.InvalidReceived, _due, received), Gray);
            return;
        }

        var result = CashChange.Check(_due, received, out var change, out var remaining);

        ChangeText.Text = change.ToString("0.00") + " 元";
        ChangeText.Foreground = result switch
        {
            CashChange.Result.Ok => Green,
            CashChange.Result.InvalidReceived => Gray,
            _ => Red
        };

        // 部分收款时突出显示「剩余待收」，让收银员一眼知道还要收多少
        if (result == CashChange.Result.Partial)
        {
            RestText.Text = remaining.ToString("0.00") + " 元";
            SetRestVisible(true);
            ConfirmBtn.Content = $"确认收款（部分 {received:0.00}）";
        }
        else
        {
            SetRestVisible(false);
            ConfirmBtn.Content = "确认收款";
        }

        SetStatus(CashChange.Describe(result, _due, received, change, remaining), result switch
        {
            CashChange.Result.Ok => Green,
            CashChange.Result.Partial => Orange,
            CashChange.Result.InvalidReceived => Gray,
            _ => Red
        });
    }

    private void SetRestVisible(bool on)
    {
        var v = on ? Visibility.Visible : Visibility.Collapsed;
        RestLabel.Visibility = v;
        RestText.Visibility = v;
    }

    private void Confirm()
    {
        if (!decimal.TryParse(ReceivedInput.Text.Trim(), out var received))
        {
            SetStatus(CashChange.Describe(CashChange.Result.InvalidReceived, _due, 0m), Red);
            ReceivedInput.Focus();
            return;
        }

        var result = CashChange.Check(_due, received, out var change, out var remaining);
        if (result != CashChange.Result.Ok && result != CashChange.Result.Partial)
        {
            // 找零超限：仍按老规矩直接拒绝，防止实收输错
            SetStatus(CashChange.Describe(result, _due, received, change, remaining), Red);
            ReceivedInput.SelectAll();
            ReceivedInput.Focus();
            return;
        }

        Paid      = true;
        Partial   = (result == CashChange.Result.Partial);
        Received  = received;
        Change    = change;
        Remaining = Partial ? remaining : 0m;
        DialogResult = true;
    }

    /// <summary>
    /// Esc = 取消这笔现金收款。
    ///
    /// 收银机是有键盘的，收银员输错了、或顾客临时改主意，按 Esc 比用鼠标去点「取消」顺手得多。
    /// 关掉等于没发生：不记账、不改本单状态（DialogResult 保持 null，调用方按「未收款」处理）。
    /// </summary>
    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.Key == Key.Escape)
        {
            e.Handled = true;
            Close();
        }
    }

    private void SetStatus(string msg, Brush color)
    {
        StatusText.Text = msg;
        StatusText.Foreground = color;
    }
}
