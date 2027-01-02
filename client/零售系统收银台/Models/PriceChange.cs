using System;
using System.Collections.Generic;
using System.Linq;

namespace MiLiCashier.Models;

/// <summary>取单时，商户对「价格变过的商品」怎么结算。</summary>
public enum PriceChoice
{
    /// <summary>按下单时（挂单时）的价格结算 —— 保持挂单原样，一分不改。</summary>
    KeepOld,

    /// <summary>按当前档案里的最新价格结算 —— 价格变过的那些行换成新价。</summary>
    UseNew,

    /// <summary>取消取单 —— 本单与挂单都不动（什么都不改，最安全）。</summary>
    Cancel,
}

/// <summary>
/// 一条"挂单期间价格变了"的差异明细（弹窗一行）。
///
/// 金额一律按行算（单价 × 数量 × 单品折扣，各自四舍五入到分），
/// 不做"单价差额 × 总数量"这种算法 —— 那样子凑整会差一分，对账时说不清。
/// </summary>
public sealed class PriceDiffItem
{
    public string Sku { get; set; } = "";
    public string Barcode { get; set; } = "";
    public string Name { get; set; } = "";
    public string Unit { get; set; } = "";

    public decimal Qty { get; set; }

    /// <summary>挂单时该行的**成交单价**（可能被收银员改过价）。</summary>
    public decimal HoldPrice { get; set; }

    /// <summary>挂单时该行的**档案价**（判断"档案价有没有变"的基准）。</summary>
    public decimal HoldOrigPrice { get; set; }

    /// <summary>当前档案里的最新售价。</summary>
    public decimal NowPrice { get; set; }

    public decimal LineDiscountPercent { get; set; } = 100m;

    /// <summary>挂单时这一行单价被收银员改过（跟当时档案价不一样）。</summary>
    public bool WasEdited { get; set; }

    /// <summary>按下单时价结算，这一行的金额。</summary>
    public decimal HoldAmount => Money(HoldPrice);

    /// <summary>按当前最新价结算，这一行的金额。</summary>
    public decimal NowAmount => Money(NowPrice);

    /// <summary>差额（正数 = 按现价会**多收**，负数 = 会**少收**）。</summary>
    public decimal DiffAmount => NowAmount - HoldAmount;

    /// <summary>档案价涨还是跌（给界面标红/标绿用）。</summary>
    public bool IsUp => decimal.Round(NowPrice, 2) > decimal.Round(HoldOrigPrice, 2);

    private decimal Money(decimal price) =>
        decimal.Round(price * Qty * LineDiscountPercent / 100m, 2, MidpointRounding.AwayFromZero);

    /// <summary>弹窗列表里的一行："可乐 330ml　2 件　￥3.00 → ￥3.50　+1.00"。</summary>
    public string ListText
    {
        get
        {
            var d = DiffAmount;
            var sign = d > 0m ? "+" : (d < 0m ? "-" : "");
            return $"{Name}　×{Num.Fmt(Qty)}　￥{HoldPrice:0.00} → ￥{NowPrice:0.00}　{sign}￥{Math.Abs(d):0.00}";
        }
    }

    /// <summary>副行：把"当时改过价"这件事说清楚，免得收银员以为软件算错了。</summary>
    public string SubText
    {
        get
        {
            var s = $"数量 {Num.Fmt(Qty)}" + (Unit.Length > 0 ? " " + Unit : "");
            if (HasLineDiscount) s += $"　单品 {(LineDiscountPercent / 10m):0.##} 折";
            if (WasEdited) s += $"　（挂单时已改价，当时档案价 ￥{HoldOrigPrice:0.00}）";
            else s += $"　（挂单时按档案价 ￥{HoldOrigPrice:0.00}）";
            return s;
        }
    }

    public bool HasLineDiscount => LineDiscountPercent < 100m;
}

/// <summary>
/// 「取单时价格变了吗」的判定（纯逻辑，不依赖 WPF，可单独单测）。
///
/// 为什么必须提醒（需求方需求）：
///   挂单 → 中间调价（改档 / 促销结束）→ 取单。如果什么都不说就按某一头的价收了钱，
///   要么多收顾客、要么店里少收，事后谁也说不清当时该按哪个价。
///   所以取单前把差异摆出来，让商户明确选一次。
///
/// 判定口径（★ 改这里前先读）：
///   · 基准是**挂单时的档案价**（HoldLine.OrigPrice），不是成交价。
///     收银员当时手工改过价的行（Price ≠ OrigPrice），如果档案价没变，**不该提醒** ——
///     档案价没变就说明"最新价"本来就等于当时那个价，没什么可选的；
///     而且那种情况下把行改成"最新价"反倒会把收银员特意让的利抹掉。
///   · 手动金额行（无商品直接收款）没有档案价，一律跳过。
///   · 现在的档案里查不到这个商品（下架/删除/淘汰）→ 跳过，不猜价。
/// </summary>
public static class PriceChangeCheck
{
    /// <summary>
    /// 扫出所有"档案价变过"的行。返回空列表 = 价格没变，取单不用弹窗（不打扰收银）。
    /// </summary>
    /// <param name="lines">挂单快照里的明细</param>
    /// <param name="nowProducts">本机当前的商品档案（按自编码索引）</param>
    public static List<PriceDiffItem> Scan(IEnumerable<HoldLine> lines,
        IReadOnlyDictionary<string, Product> nowProducts)
    {
        var list = new List<PriceDiffItem>();
        if (lines == null || nowProducts == null) return list;

        foreach (var h in lines)
        {
            var sku = h.Sku ?? "";
            if (sku.Length == 0 || sku == Cart.ManualSku) continue;      // 手动金额行没有档案价
            if (!nowProducts.TryGetValue(sku, out var p)) continue;      // 档案里查不到，不猜

            var oldOrig = decimal.Round(h.OrigPrice, 2);
            var now = decimal.Round(p.PriceSale, 2);

            // ★ 未定价商品（档案价 0）不能参与比价（v1.0.53）。
            //   联营 / 不定价商品的档案价**故意**留 0，成交价是收银员当场报的；
            //   拿 0 当"最新价"比，会提示"￥20.00 → ￥0.00"，取单时一点「按最新价」
            //   就把这一行的钱抹成 0 —— 不是提醒，是直接白送。所以直接跳过。
            if (now <= 0m) continue;

            if (oldOrig == now) continue;                                 // 档案价没变 → 不用提醒

            list.Add(new PriceDiffItem
            {
                Sku = sku,
                Barcode = h.Barcode ?? "",
                Name = string.IsNullOrWhiteSpace(h.Name) ? sku : h.Name,
                Unit = h.Unit ?? "",
                Qty = h.Qty,
                HoldPrice = decimal.Round(h.Price, 2),
                HoldOrigPrice = oldOrig,
                NowPrice = now,
                LineDiscountPercent = h.LineDiscountPercent <= 0m ? 100m : h.LineDiscountPercent,
                WasEdited = decimal.Round(h.Price, 2) != oldOrig,
            });
        }
        return list;
    }

    /// <summary>按档案字典索引商品（自编码唯一）。</summary>
    public static Dictionary<string, Product> Index(IEnumerable<Product> products)
    {
        var d = new Dictionary<string, Product>(StringComparer.Ordinal);
        foreach (var p in products)
        {
            if (p == null || string.IsNullOrEmpty(p.Sku)) continue;
            d[p.Sku] = p;   // 自编码唯一，重复也以后来的为准（不该发生）
        }
        return d;
    }
}
