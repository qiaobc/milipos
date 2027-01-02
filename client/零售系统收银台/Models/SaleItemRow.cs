namespace MiLiCashier.Models;

/// <summary>
/// 本机流水里的一条商品明细（v1.5.4）。
/// 收款记录窗的「单品退 / 补打小票」要按行处理：退哪件、退几件、能退几件。
/// 数据源是本机 SaleItems 表（离线也能用）；ERP 在线时以前台订单明细为准。
/// </summary>
public sealed class SaleItemRow
{
    public string Sku { get; set; } = "";
    public string Name { get; set; } = "";
    /// <summary>挂单价（零售价）。</summary>
    public decimal Price { get; set; }
    public decimal Qty { get; set; }
    /// <summary>本行成交金额（已含折扣）。</summary>
    public decimal Amount { get; set; }
    public string Unit { get; set; } = "";
    /// <summary>"manual"=手工赠送 / "promo"=促销赠送 / 空=正常销售。</summary>
    public string GiftKind { get; set; } = "";

    /// <summary>本行成交单价（= 金额 / 数量）；数量为 0 时退回挂单价。</summary>
    public decimal UnitPrice => Qty > 0m ? decimal.Round(Amount / Qty, 2) : Price;
}
