using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using MiLiCashier.Data;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>
/// 会员积分明细窗口：展示某会员的积分变动流水。
/// 数据来源：后台 api/member.php 的 txns action。
/// </summary>
public partial class PointsTxnWindow : Window
{
    private readonly Member _member;
    private readonly List<TxnsRecord> _all = new();

    public PointsTxnWindow(Member member)
    {
        InitializeComponent();
        Ime.Disable(this);

        _member = member ?? throw new ArgumentNullException(nameof(member));
        MemberInfoText.Text = $"会员：{_member.Name}（{_member.CardNo}）　当前积分 {_member.Points}";
    }

    private void Window_Loaded(object sender, RoutedEventArgs e) => Refresh();

    private void Refresh()
    {
        StatusText.Text = "正在查询积分明细…";
        Grid.ItemsSource = null;

        var card = _member.CardNo;
        var type = GetTypeFilterValue();
        Task.Run(() =>
        {
            var list = MemberStore.Current.GetTxns(card, limit: 200, typeFilter: type);
            Dispatcher.Invoke(() =>
            {
                _all.Clear();
                _all.AddRange(list);
                ApplyFilter();
            });
        });
    }

    private void ApplyFilter()
    {
        var kw = (KwBox?.Text ?? "").Trim();
        var type = GetTypeFilterValue();
        var filtered = _all.AsEnumerable();

        if (!string.IsNullOrEmpty(type))
            filtered = filtered.Where(r => r.Type == type);
        if (kw.Length > 0)
            filtered = filtered.Where(r =>
                r.OrderNo.Contains(kw, StringComparison.OrdinalIgnoreCase)
                || r.Remark.Contains(kw, StringComparison.OrdinalIgnoreCase)
                || r.Operator.Contains(kw, StringComparison.OrdinalIgnoreCase));

        var display = filtered.ToList();
        Grid.ItemsSource = display;

        var pos = display.Count(r => (r.PointsDelta ?? 0) > 0);
        var neg = display.Count(r => (r.PointsDelta ?? 0) < 0);
        var totalDelta = display.Sum(r => r.PointsDelta ?? 0);
        SummaryText.Text = $"共 {display.Count} 条　净变动 {totalDelta:+0;-0;0} 分（得 {pos} 笔 / 扣 {neg} 笔）";

        if (FilterText != null)
            FilterText.Text = kw.Length > 0 || !string.IsNullOrEmpty(type)
                ? $"已筛出 {display.Count} 条（原 {_all.Count} 条）" : "";

        StatusText.Text = _all.Count == 0 ? "这位会员还没有积分变动记录。" : "";
    }

    private string? GetTypeFilterValue()
    {
        if (TypeFilter?.SelectedItem is ComboBoxItem ci && ci.Content is string s && s != "全部")
            return s switch
            {
                "消费" => "consume",
                "充值" => "recharge",
                "退款" => "refund",
                "积分" => "points",
                "赠送" => "gift",
                "等级升级" => "level",
                _ => null,
            };
        return null;
    }

    private void TypeFilter_SelectionChanged(object sender, SelectionChangedEventArgs e) => ApplyFilter();

    private void KwBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) { Refresh(); e.Handled = true; }
    }

    private void SearchBtn_Click(object sender, RoutedEventArgs e) => Refresh();

    private void ClearKwBtn_Click(object sender, RoutedEventArgs e)
    {
        KwBox.Text = "";
        if (TypeFilter?.SelectedIndex > 0) TypeFilter.SelectedIndex = 0;
        Refresh();
        KwBox.Focus();
    }
}
