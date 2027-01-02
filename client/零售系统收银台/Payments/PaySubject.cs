using System;
using System.Collections.Generic;
using System.Linq;

namespace MiLiCashier.Payments;

/// <summary>
/// 顾客手机账单上显示的「商品名称」—— 对应巨彩付下单接口的 subject / body 字段。
///
/// 为什么要单独抽一个类（2026-09-21 需求方反馈）：
///   之前 subject 写死成「米粒掌柜收银台消费」，顾客在微信/支付宝里翻账单看到的是**软件名**，
///   不是自己买的东西。顾客对不上账、店员也说不清这一单卖了什么，退款和开发票都费劲。
///   现在按本单商品实时拼：单品就写品名，多品写「首件 等N种商品」，让账单一眼能对上。
///
/// 纯逻辑、不依赖 WPF，可单独单测。
/// </summary>
public static class PaySubject
{
    /// <summary>
    /// 商品名称最长字数。手机账单那一行本来就窄，且部分通道按字节限长
    /// （中文 1 字 = 3 字节，24 字 ≈ 72 字节，留足余量）。
    /// </summary>
    public const int MaxLength = 24;

    /// <summary>实在拼不出品名时的兜底（例如整单只有一行「手动金额」）。</summary>
    public const string Fallback = "商品";

    /// <summary>拼串的纯数据入参：只有品名和数量，不依赖购物车类型。</summary>
    public readonly struct PayItem
    {
        public PayItem(string? name, decimal qty)
        {
            Name = name ?? "";
            Qty = qty;
        }

        public string Name { get; }
        public decimal Qty { get; }
    }

    /// <summary>
    /// 用本单商品拼一个账单商品名。
    /// <list type="bullet">
    ///   <item>只有一件商品 → 直接用品名（数量大于 1 时带「 x2」）</item>
    ///   <item>多种商品 → 「首件品名 等N种商品」</item>
    ///   <item>多行但都是同一种 → 「品名 xN」</item>
    ///   <item>空单 / 全是没有品名的行 → <see cref="Fallback"/></item>
    /// </list>
    /// </summary>
    public static string Build(IEnumerable<PayItem>? items)
    {
        var all = items?.ToList();
        if (all == null || all.Count == 0) return Fallback;

        /* 手动金额行没有品名（收银员直接输了个数），不打头也不计数 ——
           否则账单上会显示「手动 等3种商品」，顾客更看不懂。 */
        var named = all.Where(i => !string.IsNullOrWhiteSpace(i.Name)).ToList();
        if (named.Count == 0) return Fallback;

        var first = Clean(named[0].Name);

        /* 整单只有一种商品 → 带总数量。
           注意「同一种」要按品名去重：同款改价会拆成两行（v73 规则），
           那是同一件商品，不能算成"2 种"。 */
        var kinds = named.Select(i => Clean(i.Name)).Distinct(StringComparer.Ordinal).Count();
        if (kinds == 1)
        {
            var qty = named.Sum(i => i.Qty > 0 ? i.Qty : 0m);
            if (qty <= 0) qty = named.Count;
            return Clip(qty > 1 ? first + " x" + Qty(qty) : first);
        }

        // 多种商品：首件品名 + 本单件数
        return Clip(first + " 等" + all.Count + "种商品");
    }

    /// <summary>购物车行 → 拼串入参。</summary>
    public static string Build(IEnumerable<CartLine>? lines) =>
        // 赠品行不进账单商品名 —— 顾客账单上要显示"他买的"，赠品不是他掏钱买的
        //（否则买 2 赠 1 会显示成「测试商品11 x3」，顾客看着像被多收了一件）
        Build(lines?.Where(l => l == null || !l.IsGift).Select(l => new PayItem(l?.Name, l?.Qty ?? 1m)));

    /// <summary>数量显示：整数不带小数点（2 而不是 2.00），散装 2.5 保留。</summary>
    private static string Qty(decimal q) => q.ToString("0.##");

    /// <summary>去掉换行/制表符并压掉连续空格 —— 这些字符在账单里会把那一行搞乱。</summary>
    internal static string Clean(string? name)
    {
        var s = (name ?? "").Replace("\r", " ").Replace("\n", " ").Replace("\t", " ").Trim();
        while (s.Contains("  ")) s = s.Replace("  ", " ");
        return s;
    }

    /// <summary>超长按字符截断，留个省略号让人知道还有东西。</summary>
    internal static string Clip(string s)
    {
        if (s.Length <= MaxLength) return s;
        return s.Substring(0, MaxLength - 1) + "…";
    }
}
