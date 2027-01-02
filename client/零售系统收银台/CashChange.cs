using System;

namespace MiLiCashier;

/// <summary>
/// 现金收款规则（单独成类，便于验证边界）：
///   · 实付必须 &gt; 0；
///   · 实付【少于】应收 → 允许，按【部分收款】记账，差额留到本单继续收（现金先付、剩余再付是日常场景）；
///   · 实付【不少于】应收 → 找零 = 实付 − 应收，且【不得超过 100 元】（超过一律拒绝，防止实收金额输错）。
/// 说明：只有现金允许「付一部分」；微信 / 支付宝 / 银联 / 聚合 / 会员余额都按剩余金额整笔收，不做拆分。
/// </summary>
public static class CashChange
{
    /// <summary>找零上限（元）。</summary>
    public const decimal MaxChange = 100m;

    public enum Result
    {
        Ok,              // 收齐（可能带找零）
        Partial,         // 现金不足应收 → 作为部分收款，剩余继续收
        InvalidReceived, // 实付没填 / 不是正数
        ChangeTooLarge   // 找零超过上限
    }

    /// <summary>校验并算出找零 / 剩余待收。</summary>
    public static Result Check(decimal due, decimal received, out decimal change, out decimal remaining)
    {
        change    = 0m;
        remaining = due > 0m ? due : 0m;

        if (received <= 0m || due <= 0m) return Result.InvalidReceived;

        if (received < due)
        {
            remaining = due - received;   // 部分收款：差额继续收
            return Result.Partial;
        }

        remaining = 0m;                   // 收齐（或收多了）：本单不再有剩余
        change = received - due;
        return change > MaxChange ? Result.ChangeTooLarge : Result.Ok;
    }

    /// <summary>只要找零的旧签名（等价于不关心剩余）。</summary>
    public static Result Check(decimal due, decimal received, out decimal change)
        => Check(due, received, out change, out _);

    /// <summary>
    /// 现金应收取整（应对"零钱不好找"的小店场景）。
    /// mode 取值见 <see cref="UiSettings.CashRounding"/>：
    ///   0 = 不取整；1 = 舍分到角（截断）；2 = 四舍五入到角；3 = 四舍五入到元；
    ///   4 = 舍去角到元；5 = 零头不足 freeThreshold（元）时舍到元。
    /// 只在"现金这条"算账用，其它支付方式、商品金额一律不动。
    /// </summary>
    public static decimal RoundCash(decimal amount, int mode, decimal freeThreshold = 0.5m) => mode switch
    {
        1 => decimal.Round(amount, 1, MidpointRounding.ToZero),            // 舍分到角
        2 => decimal.Round(amount, 1, MidpointRounding.AwayFromZero),      // 四舍五入到角
        3 => decimal.Round(amount, 0, MidpointRounding.AwayFromZero),      // 四舍五入到元
        4 => decimal.Round(amount, 0, MidpointRounding.ToZero),            // 舍去角到元
        5 => (amount - decimal.Floor(amount)) < Math.Max(0m, freeThreshold) // 零头不足阈值舍到元
                ? decimal.Floor(amount)
                : decimal.Round(amount, 2),
        _ => amount,                                                       // 不取整
    };

    /// <summary>结果文案（收银员看的话）。</summary>
    public static string Describe(Result r, decimal due, decimal received, decimal change = 0m, decimal remaining = 0m) => r switch
    {
        Result.InvalidReceived => "请输入顾客实付现金",
        Result.Partial => $"现金不足应收（还差 {remaining:0.00} 元）：将按【部分收款 {received:0.00} 元】记账，"
                        + $"剩余 {remaining:0.00} 元可继续用现金或其它方式收款",
        Result.ChangeTooLarge => $"找零金额不能大于 {MaxChange:0} 元（当前 {change:0.00} 元），请核对后重新输入",
        _ => change == 0m
            ? $"刚好收齐 {due:0.00} 元，无需找零"
            : $"应收 {due:0.00} 元，实收 {received:0.00} 元，找零 {change:0.00} 元"
    };
}
