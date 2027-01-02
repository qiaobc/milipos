using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>扫码内容的意图：空 / 商品码 / 顾客付款码。</summary>
public enum ScanIntent
{
    /// <summary>没扫到东西（缓冲为空）。</summary>
    None,
    /// <summary>商品码：国际条码（EAN/UPC）或店内自编码 → 录商品。</summary>
    Product,
    /// <summary>顾客付款码（微信 / 支付宝 / 银联）→ 直接发起收款。</summary>
    Payment,
}

/// <summary>
/// 扫码识别（纯逻辑，不依赖 WPF，可单独单测）。
///
/// 两件事：
///   1) 扫到的东西是【商品码】还是【顾客付款码】；
///   2) 按码找商品时，允许「国际条码重复」→ 返回多个候选让收银员挑。
///
/// ★ 怎么区分商品码与付款码：靠长度。
///   商品码：EAN-8 = 8 位、EAN-13 = 13 位、店内自编码 = P + 6 位 = 7 位；
///   付款码：微信 18 位、云闪付约 19 位、支付宝 25~30 位。
///   16 位是两者之间最宽的安全间隔 —— 商品码不可能到 16 位，付款码不会低于 16 位。
///   再加一条「必须全是数字」的要求：自编码可能含字母，那种一定不是付款码。
/// </summary>
public static class ProductLookup
{
    /// <summary>付款码最短长度（商品码绝不会这么长）。</summary>
    public const int PaymentCodeMinLength = 16;

    /// <summary>
    /// 归一化一个码：去掉首尾空白，以及中间的【不可见字符】。
    ///
    /// 为什么需要：键盘口扫码枪 / 输入法 / 粘贴都可能带进零宽字符（U+200B、U+FEFF 之类，
    /// Unicode 分类是 Cf「格式字符」，char.IsControl 判不出来）。看着和正常码一模一样，
    /// 但字符串比较必然不相等 —— 表现为"界面左边明明有这个商品，扫进去偏说没有这个码"。
    /// 匹配前统一清一遍，这类问题直接消失。
    /// </summary>
    public static string Normalize(string? code)
    {
        var s = (code ?? "").Trim();
        if (s.Length == 0) return "";

        var sb = new StringBuilder(s.Length);
        foreach (var ch in s)
        {
            var cat = char.GetUnicodeCategory(ch);
            if (cat == UnicodeCategory.Control || cat == UnicodeCategory.Format ||
                cat == UnicodeCategory.SpaceSeparator) continue;

            // 全角 → 半角：输入法、复制粘贴都可能给出全角数字字母（Ｐ１００００４），
            // 看着和半角一样但字符串比不相等。收银码只有 ASCII，折算掉最稳。
            sb.Append(ch >= '\uFF01' && ch <= '\uFF5E' ? (char)(ch - 0xFEE0) : ch);
        }
        return sb.ToString();
    }

    /// <summary>判断扫到的是商品码还是顾客付款码。</summary>
    public static ScanIntent Classify(string? code)
    {
        var c = Normalize(code);
        if (c.Length == 0) return ScanIntent.None;

        if (c.Length >= PaymentCodeMinLength && AllDigits(c)) return ScanIntent.Payment;
        return ScanIntent.Product;
    }

    /// <summary>
    /// 码的等价写法。
    ///
    /// 为什么需要：UPC-A 是 12 位、EAN-13 是 13 位，同一个商品在国际上两种码可以等价
    /// （UPC-A 前面补一个 0 就是 EAN-13）。实际门店里常见"包装印 13 位、扫码枪按 12 位吐"
    /// 或反之，只按原串比对会找不到商品。这里把等价写法都列出来一起比。
    /// </summary>
    public static string[] CodeVariants(string? code)
    {
        var c = Normalize(code);
        if (c.Length == 0) return Array.Empty<string>();

        var list = new List<string> { c };
        if (AllDigits(c))
        {
            if (c.Length == 12) list.Add("0" + c);                    // UPC-A → EAN-13
            else if (c.Length == 13 && c[0] == '0') list.Add(c[1..]); // EAN-13 → UPC-A
        }
        return list.Distinct(StringComparer.Ordinal).ToArray();
    }

    /// <summary>
    /// 按扫到的码找商品。
    ///
    /// 顺序很关键：**先按自编码精确匹配**（自编码唯一，一击必中，不必看条码），
    /// 再按国际条码匹配（条码允许重复，所以可能返回多个 → 调用方弹选择框）。
    /// 返回空列表 = 档案里没有这个码。
    /// </summary>
    public static List<Product> Match(string? code, IEnumerable<Product>? all)
    {
        var result = new List<Product>();
        var c = Normalize(code);
        if (c.Length == 0 || all == null) return result;

        var items = all as IList<Product> ?? all.ToList();
        if (items.Count == 0) return result;

        // 1) 自编码精确（唯一）
        foreach (var p in items)
        {
            if (Eq(p.Sku, c))
            {
                result.Add(p);
                return result;
            }
        }

        // 2) 国际条码（可能重码 → 多个候选）
        var variants = CodeVariants(c);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var p in items)
        {
            if (string.IsNullOrWhiteSpace(p.Barcode)) continue;
            var bc = p.Barcode.Trim();
            if (!variants.Any(v => Eq(v, bc))) continue;
            if (seen.Add(p.Sku)) result.Add(p);
        }
        if (result.Count > 0) return result;

        // 3) 电子秤店内码（22 + 5 位商品码 + 5 位重量/金额 + 校验位）
        //    按秤上打的 5 位商品码去匹配，命中后由调用方按 scaleQty 带入重量。
        if (ScaleBarcode.TryParse(c, out var plu, out _, out _))
        {
            foreach (var p in items)
            {
                if (Eq(p.Barcode, plu) || Eq(p.Sku, plu))
                {
                    if (seen.Add(p.Sku)) result.Add(p);
                }
            }
        }
        return result;
    }

    /// <summary>全部数字（付款码一定满足；自编码可能含字母，故不能反向推断）。</summary>
    public static bool AllDigits(string s)
    {
        if (s.Length == 0) return false;
        foreach (var ch in s)
        {
            if (ch < '0' || ch > '9') return false;
        }
        return true;
    }

    private static bool Eq(string a, string b) =>
        string.Equals(a?.Trim() ?? "", b?.Trim() ?? "", StringComparison.OrdinalIgnoreCase);
}

/// <summary>
/// 电子秤「店内码」解析（对接条码秤）。规则与后台「商品设置 → 生鲜码 / 电子秤」一致，
/// 登录后由 <see cref="Data.PermsStore"/> 拉 /api/pos/config 覆盖下面几个静态配置。
///
/// 13 位（EAN-13 店内码）：
/// <code>
///   22 + 00001 + 01234 + 5
///   │    │       │       └ 校验位（部分秤固定 0，不校验）
///   │    │       └ 数值 5 位：金额码=分（01234 → 12.34 元）；重量码=克（01234 → 1.234kg）
///   │    └ 5 位商品码（PLU），与本系统 product.barcode 一致（生鲜商品已统一改成 5 位）
///   └ 2 位前缀，GB/T 18283 规定 20~29，默认 22
/// </code>
/// 18 位（大华 / 寺冈条码类型 03/07 正、04/08 反）：
/// <code>
///   22 + 00001 + 01234 + 05678 + 5
///   │    │       │       │       └ 校验位
///   │    │       │       └ 另一个数值
///   │    │       └ 金额或重量（正=金额在前，反=重量在前）
///   │    └ 5 位商品码
///   └ 2 位前缀
/// </code>
/// </summary>
public static class ScaleBarcode
{
    /// <summary>商品码（PLU）位数。</summary>
    public const int PluLength = 5;

    /// <summary>店内码前缀，默认 22。</summary>
    public static string Prefix { get; set; } = "22";

    /// <summary>13 位规则：13_weight / 13_amount。</summary>
    public static string Rule { get; set; } = "13_weight";

    /// <summary>18 位规则：18_amount_weight（正）/ 18_weight_amount（反）。</summary>
    public static string Rule18 { get; set; } = "18_amount_weight";

    /// <summary>秤上重量数值单位：kg / 500g / 100g / 50g / 10g / g。</summary>
    public static string WeightUnit { get; set; } = "kg";

    /// <summary>是否校验 EAN-13 末位校验位。</summary>
    public static bool CheckDigit { get; set; }

    /// <summary>用后台下发的配置覆盖本机默认值（key 见 /api/pos/config 的 map 段）。</summary>
    public static void Apply(string? rule, string? rule18, string? prefix, string? unit, bool check)
    {
        if (!string.IsNullOrWhiteSpace(rule)) Rule = rule!.Trim();
        if (!string.IsNullOrWhiteSpace(rule18)) Rule18 = rule18!.Trim();
        if (!string.IsNullOrWhiteSpace(prefix)) Prefix = prefix!.Trim();
        if (!string.IsNullOrWhiteSpace(unit)) WeightUnit = unit!.Trim();
        CheckDigit = check;
    }

    /// <summary>
    /// 不是秤码时返回 false，调用方继续按普通条码处理。
    /// 按条码实际长度自动选规则：12/13 位走 13 位规则，17/18 位走 18 位规则，
    /// 所以门店里 13 位秤和 18 位秤可以并存。
    /// </summary>
    public static bool TryParse(string? code, out string plu, out decimal qty, out decimal amount)
    {
        plu = "";
        qty = 0m;
        amount = 0m;

        var c = ProductLookup.Normalize(code);
        if (!ProductLookup.AllDigits(c)) return false;
        if (Prefix.Length > 0 && !c.StartsWith(Prefix, StringComparison.Ordinal)) return false;

        var is18 = c.Length == 18 || c.Length == 17;
        var is13 = c.Length == 13 || c.Length == 12;
        if (!is13 && !is18) return false;
        if (CheckDigit && is13 && c.Length == 13 && !Ean13Ok(c)) return false;

        var rule = is18 ? Rule18 : Rule;
        var expect = is18 ? 18 : 13;
        var bodyStart = Prefix.Length;
        var dataEnd = c.Length == expect ? c.Length - 1 : c.Length;   // 末位是校验位
        if (dataEnd < bodyStart + PluLength * 2) return false;

        plu = c.Substring(bodyStart, PluLength);
        var firstStr = c.Substring(bodyStart + PluLength, PluLength);
        if (!int.TryParse(firstStr, out var first)) return false;
        var second = 0;
        if (is18 && !int.TryParse(c.Substring(bodyStart + PluLength * 2, PluLength), out second)) return false;

        switch (rule)
        {
            case "13_amount":
                amount = Math.Round(first / 100m, 2);
                break;
            case "18_amount_weight":
                amount = Math.Round(first / 100m, 2);
                qty = ToKg(second);
                break;
            case "18_weight_amount":
                qty = ToKg(first);
                amount = Math.Round(second / 100m, 2);
                break;
            default: // 13_weight
                qty = ToKg(first);
                break;
        }
        return qty > 0m || amount > 0m;
    }

    private static decimal ToKg(int raw)
    {
        // 秤打的是 5 位整数，单位是「秤设置的重量单位」的最小刻度：
        // kg → 每单位 0.001kg（即克，01234 = 1.234kg）；500g → 每单位 0.5g；g → 每单位 1g
        decimal factor = WeightUnit switch
        {
            "500g" => 0.0005m,
            "100g" => 0.0001m,
            "50g" => 0.00005m,
            "10g" => 0.00001m,
            "g" => 0.001m,
            _ => 0.001m,
        };
        return Math.Round(raw * factor, 3);
    }

    private static bool Ean13Ok(string code)
    {
        var sum = 0;
        for (var i = 0; i < 12; i++)
        {
            var d = code[i] - '0';
            sum += i % 2 == 0 ? d : d * 3;
        }
        var check = (10 - sum % 10) % 10;
        return check == code[12] - '0';
    }
}
