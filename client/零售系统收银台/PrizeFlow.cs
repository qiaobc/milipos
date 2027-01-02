using System;
using System.Windows;
using MiLiCashier.Data;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>一次兑奖算出来的结果（主界面按它把商品按应付金额入单）。</summary>
public sealed class PrizeResult
{
    /// <summary>条码（没有条码时给自编码，保证主界面能加进购物车）。</summary>
    public string Barcode { get; init; } = "";

    public string Name { get; init; } = "";

    /// <summary>按兑奖规则算出的应付金额（元）。</summary>
    public decimal Price { get; init; }

    public int Qty { get; init; } = 1;

    /// <summary>规则的人话说明（状态栏提示用，例如「买一赠一　应付 0.00 元」）。</summary>
    public string RuleText { get; init; } = "";
}

/// <summary>
/// 兑奖流程入口（主界面快捷键区与工作台都调它）。
///
/// 规则与算法只有这一处 —— 兑奖窗、以后可能加的"批量兑奖"、后台对账口径都从这里走，
/// 免得同一个"第二瓶半价"在三个地方算出三个价。
///
/// 需求方已确认按规则算钱：
///   bogo    买一赠一   → 0 元
///   halfbuy 第二瓶半价 → 半价
///   plusbuy 加价购     → 后台配的加价额
///   规则为空但勾了兑奖 → 按 0 元，并在说明里写明"未配置规则"（不静默、不猜）
/// </summary>
public static class PrizeFlow
{
    /// <summary>
    /// 弹出兑奖窗。返回 null = 取消或没兑成。
    /// </summary>
    public static PrizeResult? Run(Window owner, UiSettings ui)
    {
        try
        {
            var dlg = new PrizeDialog(owner);
            var ok = dlg.ShowDialog() == true;
            if (!ok) return null;

            var r = dlg.Result;
            if (r == null) return null;

            // 兑奖窗只算钱，真正入单由主界面走正常加购通道（与扫码同一条路）
            try { (owner as MainWindow)?.AddPrizeToCart(r); } catch { }

            return r;
        }
        catch (Exception ex)
        {
            FileLog.Device("兑奖失败", ex.Message);
            return null;
        }
    }

    /// <summary>按规则算出应付，并给出人话说明。</summary>
    public static decimal Calc(Product p, out string text)
    {
        var price = p.PriceSale;
        var rule = (p.PrizeRule ?? "").Trim().ToLowerInvariant();

        switch (rule)
        {
            case "bogo":
                text = "买一赠一　应付 0.00 元";
                return 0m;

            case "halfbuy":
                var half = Math.Round(price * 0.5m, 2, MidpointRounding.AwayFromZero);
                text = $"第二瓶半价　原价 ¥{price:0.00} → 应付 ¥{half:0.00}";
                return half;

            case "plusbuy":
                var plus = Math.Round(p.PrizeParam, 2, MidpointRounding.AwayFromZero);
                if (plus < 0m) plus = 0m;
                text = $"加价购　加价 ¥{plus:0.00}（原价 ¥{price:0.00}）";
                return plus;

            // ★ v112 补：后台 v1.0.14 用的就是这两个规则码，前台 v111 漏认 ——
            //   后台配了 add / amount，收银台一律落到 default 当"未知规则"，金额全变 0 元，
            //   表现就是需求方说的「兑奖规则，收银台收不到」。
            case "add":
            {
                var addOn = Math.Round(p.PrizeParam, 2, MidpointRounding.AwayFromZero);
                if (addOn < 0m) addOn = 0m;
                var sum = Math.Round(price + addOn, 2, MidpointRounding.AwayFromZero);
                text = $"加价兑换　原价 ¥{price:0.00} + 加价 ¥{addOn:0.00} → 应付 ¥{sum:0.00}";
                return sum;
            }

            case "amount":
            {
                var fix = Math.Round(p.PrizeParam, 2, MidpointRounding.AwayFromZero);
                if (fix < 0m) fix = 0m;
                text = $"固定兑价　应付 ¥{fix:0.00}（原价 ¥{price:0.00}）";
                return fix;
            }

            default:
                text = rule.Length == 0
                    ? "未配置兑奖规则，按 0 元处理（请到后台「商品档案」配规则）"
                    : $"未知规则「{p.PrizeRule}」，按 0 元处理（后台可配：买一赠一 / 第二件半价 / 加价购 / 加价兑换 / 固定兑价）";
                return 0m;
        }
    }
}
