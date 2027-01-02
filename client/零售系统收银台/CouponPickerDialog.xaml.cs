using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 用券：列出这个会员名下能用的券，也允许手输券码（散券没有会员归属）。
///
/// 一次只选一张 —— 选完窗口就关，想叠加再点一次「用券」。
/// 能不能叠加由后台说了算，前台不自己判断。
///
/// ★ 校验一律走后台：面额、门槛、封顶、有效期、指定商品、是不是本人的券，
///   全在 ERP「会员本单可用券」里按本单明细逐张算好（<see cref="CouponInfo.Deduct"/>）。
///   前台只负责展示 + 把选中的 id 带回，绝不本地重算 —— 免得算错钱。
///
/// ★ v1.0.98（需求方）：支持「先查再弹」—— 调用方（会员识别成功）已经查过一轮，
///   通过 <paramref name="preloaded"/> 把结果带进来，窗口不再自己查一次；
///   绑定后自动选中第一张可用的券，收银员点一下「使用选中的券」就行。
/// </summary>
public partial class CouponPickerDialog : Window
{
    private readonly string _cardNo;
    private readonly long _memberId;
    private readonly decimal _orderTotal;
    private readonly List<CartLine> _lines;
    private readonly List<UsedCoupon> _used;
    private readonly List<CouponInfo>? _preloaded;
    private List<CouponInfo> _all = new();

    /// <summary>选中的券（取消为 null）。</summary>
    public UsedCoupon? Picked { get; private set; }

    /// <summary>绑定期间置位，避免自动选中把收银员手输的券码冲掉。</summary>
    private bool _syncing;

    public CouponPickerDialog(string cardNo, decimal orderTotal,
        IEnumerable<CartLine>? lines = null, IEnumerable<UsedCoupon>? used = null,
        IEnumerable<CouponInfo>? preloaded = null, long memberId = 0)
    {
        InitializeComponent();
        Ime.Disable(this);   // 券码是字母数字，别弹中文输入法

        _cardNo = cardNo ?? "";
        _memberId = memberId;
        _orderTotal = orderTotal;
        _lines = lines?.ToList() ?? new List<CartLine>();
        _used = used?.ToList() ?? new List<UsedCoupon>();
        _preloaded = preloaded?.ToList();

        RefreshUsedText();
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        CodeInput.Focus();
        if (_preloaded != null) { Bind(_preloaded); return; }   // 调用方已查过，直接用
        LoadList();
    }

    /// <summary>没有预查结果时自己拉一次（点「用券」按钮手动开的窗走这条）。</summary>
    private void LoadList()
    {
        SubText.Text = "正在查询可用券…";
        var memberId = _memberId;
        var lines = _lines;
        Task.Run(() =>
        {
            try { return memberId > 0 ? CouponStore.List(memberId, lines) : new List<CouponInfo>(); }
            catch { return new List<CouponInfo>(); }
        }).ContinueWith(t => Dispatcher.Invoke(new Action(() => Bind(t.Result))));
    }

    /// <summary>把查到的券绑上列表，并自动选中第一张本单能抵的。</summary>
    private void Bind(List<CouponInfo> list)
    {
        _all = list ?? new List<CouponInfo>();
        CouponList.ItemsSource = _all;

        if (_all.Count == 0)
        {
            SubText.Text = _memberId > 0
                ? "名下没有可用券：可以直接输券码"
                : "本单没有会员，只能手输券码";
            return;
        }

        var usable = _all.Count(c => c.Usable);
        SubText.Text = usable > 0
            ? $"名下 {_all.Count} 张券，{usable} 张本单可用（已自动选中第 1 张）：点「使用选中的券」即用，也可以手输券码"
            : $"名下 {_all.Count} 张券，但本单都抵不了（见每张下面的原因）：可以手输券码";

        _syncing = true;
        try
        {
            var first = _all.FirstOrDefault(c => c.Usable);
            if (first != null)
            {
                CouponList.SelectedItem = first;
                CouponList.ScrollIntoView(first);
            }
        }
        finally { _syncing = false; }
    }

    /// <summary>校验 + 采用一张券（列表双击 / 选中点按钮 / 手输码都走这里）。</summary>
    private void TryUse(CouponInfo? info, string manualCode)
    {
        var code = (info?.Code ?? "").Trim();
        if (code.Length == 0) code = (manualCode ?? "").Trim();
        if (code.Length == 0)
        {
            SubText.Text = "先选一张券，或输入券码";
            return;
        }

        // 手输码也只认该会员名下的（ERP 落单时同样要求先有会员，散券在本版用不了）
        if (_memberId <= 0)
        {
            SubText.Text = "本单没有会员：请先录会员再用券（后台要求券挂在会员名下）";
            return;
        }
        var hit = _all.FirstOrDefault(c => string.Equals(c.Code, code, StringComparison.OrdinalIgnoreCase));
        if (hit == null)
        {
            SubText.Text = "券码不在该会员名下（或已过期）：请核对后重输";
            return;
        }
        if (_used.Any(u => string.Equals(u.Code, hit.Code, StringComparison.OrdinalIgnoreCase)))
        {
            SubText.Text = "这张券本单已经用过了";
            return;
        }
        if (!hit.Usable)
        {
            SubText.Text = hit.Reason.Length > 0 ? hit.Reason : "这张券在本单用不了";
            return;
        }

        SubText.Text = "正在校验这张券…";
        UseBtn.IsEnabled = false;
        CodeBtn.IsEnabled = false;

        var memberId = _memberId;
        var lines = _lines;
        Task.Run(() =>
        {
            // 查询期间购物车可能变过（加/删行都会改可抵额）—— 落单前拿当前明细再问一次后台，
            // 别拿旧数收钱。查不动（断网）就用查询时的数，离线优先。
            if (memberId > 0)
            {
                try
                {
                    var fresh = CouponStore.List(memberId, lines);
                    var f = hit.Id > 0
                        ? fresh.FirstOrDefault(c => c.Id == hit.Id)
                        : fresh.FirstOrDefault(c => string.Equals(c.Code, hit.Code, StringComparison.OrdinalIgnoreCase));
                    if (f != null) return f;
                }
                catch { /* 查不动就用旧的 */ }
            }
            return hit;
        }).ContinueWith(t => Dispatcher.Invoke(new Action(() =>
        {
            UseBtn.IsEnabled = true;
            CodeBtn.IsEnabled = true;

            var c = t.Result;
            if (c.Deduct <= 0m)
            {
                SubText.Text = c.Reason.Length > 0 ? c.Reason : "这张券在本单用不了";
                return;
            }

            // 封顶：可抵额不能超过本单剩余应收 —— 和 ERP 落单的封顶口径一致，
            // 否则实收会小于后台应收，整单被后台拒掉（钱收了、单落不下）。
            var left = _orderTotal - _used.Sum(u => u.Amount);
            var amount = c.Deduct < left ? c.Deduct : left;
            if (amount <= 0m)
            {
                SubText.Text = "本单剩余应收不足，这张券抵不了";
                return;
            }

            Picked = new UsedCoupon
            {
                CouponId = c.Id,
                Code = c.Code,
                Name = c.Name,
                Amount = amount,
            };
            DialogResult = true;
        })));
    }

    private void RefreshUsedText()
    {
        if (_used.Count == 0)
        {
            UsedText.Text = "";
            return;
        }
        var cut = _used.Sum(u => u.Amount);
        UsedText.Text = "本单已用：" + string.Join("、", _used.Select(u => u.Name + " -" + u.Amount.ToString("0.00")))
                      + $"（共抵 {cut:0.00} 元）";
    }

    private void CouponList_MouseDoubleClick(object sender, MouseButtonEventArgs e)
        => TryUse(CouponList.SelectedItem as CouponInfo, "");

    private void CouponList_SelectionChanged(object sender, System.Windows.Controls.SelectionChangedEventArgs e)
    {
        if (_syncing) return;   // 自动选中别冲掉收银员手输的券码
        if (CouponList.SelectedItem is CouponInfo c)
            CodeInput.Text = c.Code;
    }

    private void UseBtn_Click(object sender, RoutedEventArgs e)
        => TryUse(CouponList.SelectedItem as CouponInfo, CodeInput.Text);

    private void CodeBtn_Click(object sender, RoutedEventArgs e)
        => TryUse(null, CodeInput.Text);

    private void CodeInput_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter || e.Key == Key.Return)
        {
            e.Handled = true;
            TryUse(null, CodeInput.Text);
        }
        else if (e.Key == Key.Escape)
        {
            e.Handled = true;
            DialogResult = false;
        }
    }

    private void CloseBtn_Click(object sender, RoutedEventArgs e) => DialogResult = false;
}
