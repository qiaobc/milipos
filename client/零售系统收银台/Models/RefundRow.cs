using System.ComponentModel;
using System.Runtime.CompilerServices;

namespace MiLiCashier.Models;

/// <summary>
/// 收款记录窗「单品退」的一行（v1.5.4）。
/// 一行 = 订单里的一件商品：勾上、填退几件，下方合计就自动变。
/// </summary>
public sealed class RefundRow : INotifyPropertyChanged
{
    /// <summary>前台订单明细主键（ERP）；0 = 离线兜底数据，只能看不能退。</summary>
    public long OrderItemId { get; init; }
    public string Name { get; init; } = "";
    public string Unit { get; init; } = "";
    /// <summary>成交单价（实付口径，含分摊优惠）。</summary>
    public decimal PaidUnit { get; init; }
    /// <summary>卖出去的件数。</summary>
    public decimal Qty { get; init; }
    /// <summary>已经退过的件数。</summary>
    public decimal RefundedQty { get; init; }
    /// <summary>还能退几件。</summary>
    public decimal CanQty { get; init; }
    /// <summary>挂单价（小票补打要印「零售价」）。</summary>
    public decimal Price { get; init; }

    private bool _isChecked;
    public bool IsChecked
    {
        get => _isChecked;
        set
        {
            if (_isChecked == value) return;
            _isChecked = value;
            // 勾上默认「全退」，收银员再按需改数量
            if (value && !(_refundQty > 0m)) RefundQty = CanQty;
            OnPropertyChanged();
            OnPropertyChanged(nameof(Amount));
        }
    }

    private decimal _refundQty;
    /// <summary>本次退几件（勾选后可改）。</summary>
    public decimal RefundQty
    {
        get => _refundQty;
        set
        {
            var v = value < 0m ? 0m : (value > CanQty ? CanQty : value);
            if (_refundQty == v) return;
            _refundQty = v;
            OnPropertyChanged();
            OnPropertyChanged(nameof(Amount));
        }
    }

    /// <summary>本行退款额 = 成交单价 × 退几件。</summary>
    public decimal Amount => decimal.Round(PaidUnit * (_isChecked ? _refundQty : 0m), 2);

    /// <summary>显示用：退数量输入框里的文字（绑定 TwoWay）。</summary>
    public string RefundQtyText
    {
        get => _refundQty <= 0m ? "" : MiLiCashier.Num.Fmt(_refundQty);
        set
        {
            var s = (value ?? "").Trim();
            if (s.Length == 0) { RefundQty = 0m; return; }
            if (decimal.TryParse(s, out var d)) RefundQty = d;
            else OnPropertyChanged();
        }
    }

    /// <summary>可退件数显示（3 / 已退 1）。</summary>
    public string QtyText => MiLiCashier.Num.Fmt(Qty) + (RefundedQty > 0m ? $"（已退 {MiLiCashier.Num.Fmt(RefundedQty)}）" : "");

    public event PropertyChangedEventHandler? PropertyChanged;
    private void OnPropertyChanged([CallerMemberName] string? n = null)
        => PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(n));
}
