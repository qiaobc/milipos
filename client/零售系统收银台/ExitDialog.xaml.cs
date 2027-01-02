using System;
using System.Windows;
using System.Windows.Input;
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>退出时收银员的选择。</summary>
public enum ExitChoice
{
    /// <summary>取消退出，继续收银（叉掉弹窗 / 点「继续营业」/ Esc）。</summary>
    Stay,

    /// <summary>不做交班，立刻关闭收银台。</summary>
    ExitNow,

    /// <summary>先交班（弹「交班对账」填实点现金并上报），交完自动退出。</summary>
    ShiftThenExit,
}

/// <summary>
/// 退出确认弹窗（v88）：点标题栏 ✕ / 托盘「退出」/ Alt+F4 都走这里。
///
/// 以前 CloseBtn_Click 直接 Close()，收银员手滑点到也没得反悔 ——
/// 一天的单还没结算就关了；真正的下班动作（交班）更是没有任何提示。
/// 现在退出前先把「这一班收了多少」摆出来，再让收银员三选一。
///
/// 统计同样来自 <see cref="ShiftReporter"/>，和「更多 → 交班对账」完全同源、同一个口径。
/// </summary>
public partial class ExitDialog : Window
{
    private bool _preset;

    public ExitDialog()
    {
        InitializeComponent();
        Choice = ExitChoice.Stay;
        Loaded += ExitDialog_Loaded;
        PreviewKeyDown += ExitDialog_PreviewKeyDown;
    }

    /// <summary>收银员的选择（默认 Stay —— 任何没明确选的路径都不许把收银台关掉）。</summary>
    public ExitChoice Choice { get; private set; }

    private void ExitDialog_Loaded(object sender, RoutedEventArgs e)
    {
        if (_preset) return;

        var s = ShiftReporter.Compute();
        Fill(s);
        BtnShift.Focus();
    }

    private void Fill(ShiftReporter.Summary s)
    {
        OrdersText.Text = s.Orders.ToString();
        SaleText.Text = s.Sale.ToString("0.00");
        CashText.Text = s.CashShould.ToString("0.00");
        SubText.Text = $"本班时段：{s.Since}  →  {s.Until}";

        if (s.Orders <= 0)
        {
            HeadText.Text = "这一班还没有收款记录";
            // 没生意就不用催着交班了，主按钮换成「直接退出」更符合当时想干的事
            BtnShift.Content = "交班并退出";
            BtnShift.IsEnabled = false;
            BtnShift.ToolTip = "本班没有收款，不需要交班";
        }
        else
        {
            HeadText.Text = $"这一班收了 {s.Orders} 单，还没交班";
        }
    }

    /// <summary>外部补一句提醒（比如本单还有没收款的商品 —— 这时候更不该一声不响退出）。</summary>
    public void SetWarning(string text)
    {
        WarnText.Text = text ?? "";
        WarnText.Visibility = string.IsNullOrWhiteSpace(text)
            ? Visibility.Collapsed
            : Visibility.Visible;
    }

    // ---------------- 三个选项 ----------------

    private void BtnShift_Click(object sender, RoutedEventArgs e)
    {
        Choice = ExitChoice.ShiftThenExit;
        DialogResult = true;
    }

    private void BtnExitNow_Click(object sender, RoutedEventArgs e)
    {
        Choice = ExitChoice.ExitNow;
        DialogResult = true;
    }

    private void BtnStay_Click(object sender, RoutedEventArgs e)
    {
        Choice = ExitChoice.Stay;
        DialogResult = false;
    }

    /// <summary>Esc = 不退出（收收银台这种场景，误关的代价远大于多点一次确认）。</summary>
    private void ExitDialog_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape)
        {
            e.Handled = true;
            BtnStay_Click(sender, e);
        }
    }

    private void TitleBar_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        if (e.ButtonState == MouseButtonState.Pressed) DragMove();
    }

    // ---------------- 截图模式（App.RunShotMode 用） ----------------

    /// <summary>填一组演示数字，让 --shot 模式能截到"有内容"的退出确认界面。</summary>
    public void ShotFillSample()
    {
        _preset = true;
        var s = new ShiftReporter.Summary
        {
            Since = DateTime.Today.ToString("yyyy-MM-dd HH:mm:ss"),
            Until = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
            Orders = 27,
            Sale = 1868.50m,
            Refund = 35.00m,
            Cash = 612.30m,
            NonCash = 1186.20m,
            Member = 35.00m,
        };
        Fill(s);
        SetWarning("本单还有 3 件商品没收款，退出后这张单就不算了。");
    }
}
