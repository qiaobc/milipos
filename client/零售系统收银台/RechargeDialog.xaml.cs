using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using MiLiCashier.Data;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>会员充值弹窗：给已识别的会员卡加钱（写入会员数据源并记一条流水）。</summary>
public partial class RechargeDialog : Window
{
    private readonly Member _member;

    public RechargeDialog(Member member)
    {
        InitializeComponent();
        _member = member;
        MemberText.Text = $"会员：{_member.Name}（{_member.CardNo}）   当前余额 {_member.Balance:C}";

        // 提示行平时收起；一改金额就当没提过，不让它一直占着键盘上方那块地方
        AmountInput.TextChanged += (s, e) =>
        {
            if (StatusText.Visibility == Visibility.Visible) StatusText.Visibility = Visibility.Collapsed;
        };
    }

    private void Window_Loaded(object sender, RoutedEventArgs e) => AmountInput.Focus();

    private void AmountInput_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) { Recharge(); e.Handled = true; }
    }

    private void QuickBtn_Click(object sender, RoutedEventArgs e)
    {
        if (sender is Button b && b.Tag is string tag) AmountInput.Text = tag;
        AmountInput.Focus();
        AmountInput.CaretIndex = AmountInput.Text.Length;
    }

    private void CancelBtn_Click(object sender, RoutedEventArgs e) => Close();

    private void RechargeBtn_Click(object sender, RoutedEventArgs e) => Recharge();

    private void Recharge()
    {
        if (!decimal.TryParse(AmountInput.Text.Trim(), out var amount) || amount <= 0)
        {
            SetStatus("请输入正确的充值金额", false);
            AmountInput.Focus();
            return;
        }

        // v1.0.45（需求方）：充值不再「确认个 MessageBox 就直接写余额」——
        //   改走「确认收款」结算窗（各种付款方式），**支付成功才入账**。
        //   收款、入账全在 MainWindow.CollectRecharge 里（那里有钱账与日志的完整口径）。
        RechargeBtn.IsEnabled = false;
        SetStatus("正在收款…", true);

        bool ok = false;
        try
        {
            if (Owner is MainWindow mw)
            {
                ok = mw.CollectRecharge(amount);
            }
            else
            {
                // 非 MainWindow 打开（截图自检等）：不能走真收款，也不写余额
                SetStatus("当前环境无法发起收款", false);
            }
        }
        catch (Exception ex)
        {
            SetStatus("收款发起失败：" + ex.Message, false);
        }

        RechargeBtn.IsEnabled = true;
        if (ok)
        {
            DialogResult = true;
            Close();
        }
        // 失败时留在本窗，状态行已由 CollectRecharge / 上面的 catch 给出原因
    }

    private void SetStatus(string msg, bool ok)
    {
        StatusText.Text = msg;
        StatusText.Visibility = Visibility.Visible;   // v108：这行平时是 Collapsed，要说话时才占位
        StatusText.Foreground = ok
            ? new SolidColorBrush(Color.FromRgb(0x22, 0xAA, 0x22))
            : new SolidColorBrush(Color.FromRgb(0xE6, 0x00, 0x12));
    }
}
