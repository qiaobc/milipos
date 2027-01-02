using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Input;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>
/// 「取单时价格变过了」提醒弹窗（需求方需求）。
///
/// 场景：挂单 → 中间调价（改档 / 促销结束 / 进价涨了）→ 取单。
/// 不提醒就直接按某一头的价收钱，最容易出的事就是多收或少收，事后谁也说不清。
/// 所以取单前把差异摆出来，让商户明确选一次。
///
/// 两条设计取向：
///   ① **不设默认按钮**：不给回车留后门。按回车/空格不会误用某个价，
///      必须手点（或触摸）明确选一个 —— 这是"动到钱"的选择，不该有默认。
///   ② **取消 = 什么都不动**：选「取消取单」时本单与挂单都保持原样
///      （连"先挂当前单"那一步都不会发生，见 MainWindow.BarHoldBtn_Click 的顺序）。
/// </summary>
public partial class PriceChangeDialog : Window
{
    private readonly List<PriceDiffItem> _diffs;

    /// <summary>商户的选择。取消时是 <see cref="PriceChoice.Cancel"/>。</summary>
    public PriceChoice Choice { get; private set; } = PriceChoice.Cancel;

    /// <param name="diffs">价格变过的行（至少一条，空的不该弹这个窗）</param>
    /// <param name="holdTotal">按下单时价结算，本单合计（含整单折扣）</param>
    /// <param name="nowTotal">按当前最新价结算，本单合计（含整单折扣）</param>
    /// <param name="holdTimeText">挂单时间（人话，如 "昨天 14:32"）</param>
    public PriceChangeDialog(IReadOnlyList<PriceDiffItem> diffs, decimal holdTotal, decimal nowTotal,
        string holdTimeText)
    {
        InitializeComponent();

        _diffs = new List<PriceDiffItem>(diffs);
        DiffList.ItemsSource = _diffs;

        WarnText.Text = $"以下 {_diffs.Count} 个商品，在挂单期间（{holdTimeText}）改了价。"
                      + "按哪个价结算由您定 —— 选完只是把这张单拿回来接着收，挂单记录本身不受影响。";

        HoldTotalText.Text = $"￥{holdTotal:0.00}";
        NowTotalText.Text = $"￥{nowTotal:0.00}";
        KeepSubText.Text = $"合计 ￥{holdTotal:0.00}";
        NewSubText.Text = $"合计 ￥{nowTotal:0.00}";

        var d = decimal.Round(nowTotal - holdTotal, 2);
        DiffHint.Text = d == 0m
            ? "两种算法合计一样，选哪个都行。"
            : (d > 0m
                ? $"说明：按现价结算会多收 ￥{d:0.00}（涨价了）；按下单时价结算还是原来那个数。"
                : $"说明：按现价结算会少收 ￥{Math.Abs(d):0.00}（降价了）；按下单时价结算还是原来那个数。");
    }

    private void KeepBtn_Click(object sender, RoutedEventArgs e)
    {
        Choice = PriceChoice.KeepOld;
        DialogResult = true;
    }

    private void UseNewBtn_Click(object sender, RoutedEventArgs e)
    {
        Choice = PriceChoice.UseNew;
        DialogResult = true;
    }

    private void CancelBtn_Click(object sender, RoutedEventArgs e)
    {
        Choice = PriceChoice.Cancel;
        DialogResult = false;
    }

    private void Window_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Escape) return;
        Choice = PriceChoice.Cancel;
        DialogResult = false;
    }
}
