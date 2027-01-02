using System;
using System.Collections.Generic;
using MiLiCashier.Data;
using MiLiCashier.Payments;

namespace MiLiCashier;

/// <summary>
/// 付款方式显示名（v1.7.5）。
///
/// 以前这些名字在收银台里写死成一张 switch 表（MainWindow / PayDialog 各一份），
/// 后台把「聪明付款」改名成「萤火虫」，结算页格子跟着变了，
/// 但支付弹窗标题、收款记录、混付明细里还是「聚合收款」—— 只能靠重打安装包解决。
///
/// 现在统一走这里：**优先后台下发的名称**（/api/pay-method/list，含门店别名），
/// 取不到才用内置中文。后台以后随便改付款方式名字，收银台不用再升级。
///
/// 多个聚合渠道（萤火虫 CONGMINGPAY、巨彩付 JUCAI）共用 PayMethod.Aggregate，
/// 所以能拿到具体通道码/名称时一定要传进来 —— 否则只能按「唯一聚合渠道」猜。
/// </summary>
public static class PayLabels
{
    /// <summary>按枚举取名字（拿不到通道码时的简化入口）。</summary>
    public static string Of(PayMethod m) => Of(m, null, null);

    /// <summary>按枚举 + 通道码（CONGMINGPAY / JUCAI / CASH …）取名字。</summary>
    public static string Of(PayMethod m, string? channelKey) => Of(m, channelKey, null);

    /// <summary>
    /// 取显示名。优先级：调用方已知的名称 → 指定通道码 → 唯一匹配的内置键 → 行为类型 → 内置中文。
    /// </summary>
    /// <param name="channelKey">具体通道码（后台 payment_method.code，大小写不敏感）。</param>
    /// <param name="channelName">调用方手里已有的名称（结算窗的 ch.Name），传了就直接用。</param>
    public static string Of(PayMethod m, string? channelKey, string? channelName)
    {
        var known = (channelName ?? "").Trim();
        if (known.Length > 0) return known;

        try
        {
            var list = CashierCfg();
            if (list != null && list.Count > 0)
            {
                var key = (channelKey ?? "").Trim();
                if (key.Length > 0)
                {
                    foreach (var c in list)
                    {
                        if (c != null && string.Equals((c.Key ?? "").Trim(), key, StringComparison.OrdinalIgnoreCase)
                            && !string.IsNullOrWhiteSpace(c.Name))
                            return c.Name.Trim();
                    }
                }

                var byKey = MatchByKeys(list, m);
                if (byKey.Length > 0) return byKey;

                var byKind = MatchByKind(list, m);
                if (byKind.Length > 0) return byKind;
            }
        }
        catch
        {
            // 配置读不出来（缓存坏了 / 首次启动）绝不能影响收款：直接用内置中文
        }

        return Builtin(m);
    }

    /// <summary>某个具体付款方式格子的名字（结算窗用；空名回退到按枚举取）。</summary>
    public static string OfChannel(PayChannel? ch, PayMethod m)
    {
        var n = (ch?.Name ?? "").Trim();
        return n.Length > 0 ? n : Of(m, ch?.Key);
    }

    /// <summary>内置兜底名（后台没下发时用）。</summary>
    public static string Builtin(PayMethod m) => m switch
    {
        PayMethod.WeChat => "微信",
        PayMethod.AliPay => "支付宝",
        PayMethod.UnionPay => "银联云闪付",
        PayMethod.Balance => "会员余额",
        PayMethod.Cash => "现金",
        _ => "聚合收款",
    };

    /// <summary>本机缓存的付款方式列表（后台下发过才有）。</summary>
    private static List<PayChannel>? CashierCfg()
        => CashierConfigStore.Cached()?.Channels();

    private static string[] KeysOf(PayMethod m) => m switch
    {
        PayMethod.Cash => new[] { "cash" },
        PayMethod.WeChat => new[] { "wechat" },
        PayMethod.AliPay => new[] { "alipay" },
        PayMethod.UnionPay => new[] { "unionpay", "bank" },
        PayMethod.Balance => new[] { "balance", "member_card" },
        _ => new[] { "aggregate", "jucai", "congmingpay" },
    };

    /// <summary>按内置键匹配；同名键可能重复（如两个聚合渠道都 -> aggregate），所以只在唯一命中时采用。</summary>
    private static string MatchByKeys(List<PayChannel> list, PayMethod m)
    {
        /* 聚合渠道可能有两个以上（巨彩付 + 萤火虫），只给枚举时**不许猜**：
           猜错会把这一笔显示成别人的通道名。只有唯一一个聚合渠道时才用它的名字。 */
        if (m == PayMethod.Aggregate && CountByKind(list, "aggregate") != 1) return "";

        var keys = KeysOf(m);
        foreach (var k in keys)
        {
            var hits = new List<string>();
            foreach (var c in list)
            {
                if (c == null) continue;
                if (!string.Equals((c.Key ?? "").Trim(), k, StringComparison.OrdinalIgnoreCase)) continue;
                if (string.IsNullOrWhiteSpace(c.Name)) continue;
                if (!hits.Contains(c.Name.Trim())) hits.Add(c.Name.Trim());
            }
            // 多个不同名字的聚合渠道 → 不猜，交给上层把通道码传进来
            if (hits.Count == 1) return hits[0];
            if (hits.Count > 1) return "";
        }
        return "";
    }

    /// <summary>某个行为类型下有几种不同名字的方式（用来判断能不能安全取名字）。</summary>
    private static int CountByKind(List<PayChannel> list, string kind)
    {
        var names = new List<string>();
        foreach (var c in list)
        {
            if (c == null) continue;
            if (!string.Equals((c.Kind ?? "").Trim(), kind, StringComparison.OrdinalIgnoreCase)) continue;
            var n = (c.Name ?? "").Trim();
            if (n.Length > 0 && !names.Contains(n)) names.Add(n);
        }
        return names.Count;
    }

    /// <summary>按行为类型兜底（现金 / 会员余额 / 聚合），同样只认唯一命中。</summary>
    private static string MatchByKind(List<PayChannel> list, PayMethod m)
    {
        var kind = m switch
        {
            PayMethod.Cash => "cash",
            PayMethod.Balance => "balance",
            PayMethod.Aggregate => "aggregate",
            _ => "",
        };
        if (kind.Length == 0) return "";

        var hits = new List<string>();
        foreach (var c in list)
        {
            if (c == null) continue;
            if (!string.Equals((c.Kind ?? "").Trim(), kind, StringComparison.OrdinalIgnoreCase)) continue;
            if (string.IsNullOrWhiteSpace(c.Name)) continue;
            if (!hits.Contains(c.Name.Trim())) hits.Add(c.Name.Trim());
        }
        return hits.Count == 1 ? hits[0] : "";
    }
}
