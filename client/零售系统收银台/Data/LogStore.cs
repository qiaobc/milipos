using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using MiLiCashier.Models;

namespace MiLiCashier.Data;

/// <summary>
/// 收银操作日志（v94）—— 前台唯一写日志的入口。
///
/// 为什么要有这个东西（需求方要求）：
///   收银台是"钱和货同时动"的地方，也是最容易出内耗的地方 ——
///   挂单取单、删行、改价、改数量这些动作，如果只在收银员自己那台机里发生过就没了痕迹，
///   事后老板只能凭记忆和口头解释。所以：**每一个会动到钱的动作用，都要留痕，并且传到后台**。
///
/// 三条铁律：
///   ① **先落本机，再上传**：日志的价值在"事后能查"，断网时更要记 —— 绝不能因为传不上去就不记。
///      本机表 CashierLogs 同时充当待传队列（Uploaded=0），联网后由 LogUploader 批量补传。
///   ② **记前值也记后值**：只写"改了价"没用，要能回答"原价 12 块改成 3 块，这一单少收 9 块"。
///   ③ **绝不抛异常**：日志是旁路，任何写日志的失败都不许影响收银本身（全部 try 吞掉）。
///
/// 风险等级（防作弊的抓手，后台可按它筛）：
///   0 正常　1 关注　2 高危（大幅改价 / 大额删行 / 有货清空本单 / 整单大折）
/// </summary>
public static class LogStore
{
    private static readonly JsonSerializerOptions Js = new()
    {
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        WriteIndented = false,
    };

    /// <summary>
    /// 静默开关：截图模式（--shot）下打开。
    /// 截图会走真实的业务方法（不是假界面），不关掉就会在需求方机器的本机库里写一堆
    /// 演示日志 —— 跟"截图只填内存样例、不碰真实数据"的一贯做法保持一致。
    /// </summary>
    public static bool Silent;

    /// <summary>风险阈值：改价一件少收多少钱算高危</summary>
    private const decimal PriceDropHigh = 20m;      // 元
    private const decimal RemoveHigh    = 100m;     // 删掉一行满多少元算高危
    private const decimal ClearHigh     = 50m;      // 有货清空本单满多少元算高危
    private const decimal DiscHighPct   = 70m;      // 单品/整单折扣低于几折算高危

    // ==================================================================
    //  写一条
    // ==================================================================

    /// <summary>
    /// 记一条日志。参数全部有默认值，调用处只传它关心的那几个（改价就传改价的前后值）。
    /// 返回日志号；写不进去返回空串（调用处**不需要**处理 —— 记日志失败绝不能影响收银）。
    /// </summary>
    /// <param name="risk">-1 = 按动作与前值后值自动判（一般不用手动传）</param>
    public static string Write(
        string action,
        string detail,
        string sku = "", string barcode = "", string goodsName = "",
        decimal qtyBefore = 0m, decimal qtyAfter = 0m,
        decimal priceBefore = 0m, decimal priceAfter = 0m,
        decimal totalBefore = 0m, decimal totalAfter = 0m,
        decimal diff = 0m,
        string orderNo = "", string ticketNo = "", string extra = "",
        int risk = -1)
    {
        if (Silent) return "";   // 截图模式：不落任何真实日志
        try
        {
            var l = new CashierLog
            {
                LogNo       = NewNo(),
                Type        = LogAct.Type(action),
                Action      = action,
                ActionName  = LogAct.Name(action),
                Risk        = risk >= 0 ? risk : RiskOf(action, qtyBefore, qtyAfter, priceBefore, priceAfter, diff),
                CashierCode = Session.Code ?? "",
                CashierName = Session.Display ?? "",
                DeviceNo    = OrderUploader.DeviceNo,
                TicketNo    = ticketNo ?? "",
                OrderNo     = orderNo ?? "",
                Sku         = sku ?? "",
                Barcode     = barcode ?? "",
                GoodsName   = goodsName ?? "",
                QtyBefore   = qtyBefore,
                QtyAfter    = qtyAfter,
                PriceBefore = priceBefore,
                PriceAfter  = priceAfter,
                TotalBefore = totalBefore,
                TotalAfter  = totalAfter,
                Diff        = decimal.Round(diff, 2, MidpointRounding.AwayFromZero),
                Detail      = Trunc(detail, 500),
                Extra       = Trunc(extra, 60000),
                LogAt       = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
            };

            var ok = AppDb.LogAdd(l, BuildPayload(l));
            if (ok.Length == 0) return "";

            WriteFileLog(l);        // v96：同一条同时落到安装目录 log\cashier\（本机底账）
            LogUploader.Kick();     // 顺手推一次（不阻塞收银）
            return ok;
        }
        catch
        {
            return "";   // 记日志失败绝不往上抛：收银本身不能被日志挡着
        }
    }

    /// <summary>日志号：LG + 时间戳(到毫秒) + 3 位随机 —— 换机重装也不会撞（撞了后台按幂等处理）。</summary>
    private static string NewNo()
        => "LG" + DateTime.Now.ToString("yyyyMMddHHmmssfff") + new Random().Next(100, 999);

    /// <summary>
    /// 风险等级自动判定（防作弊的核心判据，数值都写在类顶部常量里，好调）。
    /// 全部按"这次动作让店里少收了多少钱 / 让库存凭空少了多少"来定，而不是按动作类型一刀切。
    /// </summary>
    private static int RiskOf(string action, decimal qtyBefore, decimal qtyAfter,
        decimal priceBefore, decimal priceAfter, decimal diff)
    {
        switch (action)
        {
            case LogAct.LinePrice:
                // 恢复原价（改回来）不算风险；往下改才看幅度
                if (priceBefore <= 0m || priceAfter >= priceBefore) return 0;
                var drop = priceBefore - priceAfter;
                var pct = drop / priceBefore;
                return (drop >= PriceDropHigh || pct >= 0.5m) ? 2 : 1;

            case LogAct.LineDiscount:
            case LogAct.BillDiscount:
                // 折扣用 qtyBefore/qtyAfter 记"折扣比例(%)"：100 = 不打折
                if (qtyAfter >= 99.99m) return 0;
                return qtyAfter <= DiscHighPct ? 2 : 1;

            case LogAct.LineRemove:
                return diff >= RemoveHigh ? 2 : 1;

            case LogAct.BillClear:
                return diff >= ClearHigh ? 2 : 1;

            case LogAct.BillManual:
            case LogAct.HoldDelete:
            case LogAct.MemberClear:
            case LogAct.PayFail:
                return 1;

            case LogAct.HoldCreate:
            case LogAct.HoldRecall:
                return 0;   // 挂单取单本身不是风险，但次数要能统计（后台按人汇总）

            case LogAct.GoodsPriceAsk:
                // 未定价商品现报价（v1.0.53）：这类商品**没有档案价可作基准**，
                // 报多少都是"正常业务"，算不出让利幅度，所以定 0。
                // 后台靠这个动作码本身就能筛出"这件货卖了多少"（detail 里写着本次售价）。
                return 0;

            case LogAct.HoldPriceChoice:
                // 取单遇调价：diff 记"按挂单价收 vs 按现价收"少收了多少。
                // 涨价了还按下单时的低价收 → 等于让利给顾客，超过阈值就该看一眼（可能被用来送人情）。
                // 降价了按下单时的高价收 → 是"按原价执行"，顾客本来就认这个价，不算风险。
                return diff >= PriceDropHigh ? 1 : 0;

            default:
                return 0;
        }
    }

    /// <summary>
    /// v96：把这条日志**同步落一份**到安装目录的 log\cashier\ 文本文件。
    ///
    /// 与 SQLite 里那份的分工：
    ///   · 本机库（日志窗）= 给人查的、可筛选的历史；
    ///   · 文本文件 = **装机目录下的原始底账** —— 断了网、后台挂了、机器换硬盘之前，
    ///     把 log 文件夹拷走就是全部痕迹，也是"主动提交日志"要打包的东西。
    /// 这里只负责拼一行可读文本，写盘由 FileLog 兜底（失败绝不影响收银）。
    /// </summary>
    private static void WriteFileLog(CashierLog l)
    {
        try
        {
            var goods = Join(l.Sku, l.Barcode, l.GoodsName);

            var price = (l.PriceBefore > 0m || l.PriceAfter > 0m)
                ? $"单价 {l.PriceBefore:0.00}→{l.PriceAfter:0.00}"
                : "";

            string qty;
            if (l.Action == LogAct.LineDiscount || l.Action == LogAct.BillDiscount)
                qty = $"折扣 {Fmt(l.QtyBefore)}%→{Fmt(l.QtyAfter)}%";
            else if (l.QtyBefore > 0m || l.QtyAfter > 0m)
                qty = $"数量 {Fmt(l.QtyBefore)}→{Fmt(l.QtyAfter)}";
            else
                qty = "";

            var total = (l.TotalBefore > 0m || l.TotalAfter > 0m)
                ? $"本单 {l.TotalBefore:0.00}→{l.TotalAfter:0.00}"
                : "";

            var diff = l.Diff != 0m ? l.Diff.ToString("0.00") : "";

            var extra = l.Extra ?? "";
            if (extra.Length > 2000) extra = extra.Substring(0, 2000) + "…(截断)";

            FileLog.Cashier(
                l.ActionName, l.Action,
                (l.CashierCode + " " + l.CashierName).Trim(), l.DeviceNo, l.TicketNo,
                goods, price, qty, total, diff, RiskText(l.Risk), l.Detail ?? "", extra);
        }
        catch { }
    }

    /// <summary>风险等级文本（文件日志与弹窗口径一致）。</summary>
    public static string RiskText(int risk) => risk >= 2 ? "高危" : (risk == 1 ? "关注" : "正常");

    private static string Join(params string?[] parts)
    {
        var list = new List<string>();
        foreach (var p in parts)
        {
            var s = (p ?? "").Trim();
            if (s.Length > 0 && !list.Contains(s)) list.Add(s);
        }
        return string.Join(" ", list);
    }

    private static string Fmt(decimal v) => v.ToString("0.###");

    // ==================================================================
    //  报文 / 附加明细
    // ==================================================================

    /// <summary>组装上传报文（金额换算成【分】，跟后台/订单接口一个口径）。</summary>
    private static string BuildPayload(CashierLog l)
    {
        var o = new Dictionary<string, object?>
        {
            ["log_no"]            = l.LogNo,
            ["device_no"]         = l.DeviceNo,
            ["cashier_code"]      = l.CashierCode,
            ["cashier_name"]      = l.CashierName,
            ["ticket_no"]         = l.TicketNo,
            ["order_no"]          = l.OrderNo,
            ["type"]              = l.Type,
            ["action"]            = l.Action,
            ["action_name"]       = l.ActionName,
            ["risk"]              = l.Risk,
            ["sku"]               = l.Sku,
            ["barcode"]           = l.Barcode,
            ["goods_name"]        = l.GoodsName,
            ["qty_before"]        = (double)l.QtyBefore,
            ["qty_after"]         = (double)l.QtyAfter,
            ["price_before_cents"] = Cents(l.PriceBefore),
            ["price_after_cents"] = Cents(l.PriceAfter),
            ["total_before_cents"] = Cents(l.TotalBefore),
            ["total_after_cents"] = Cents(l.TotalAfter),
            ["diff_cents"]        = Cents(l.Diff),
            ["detail"]            = l.Detail,
            ["extra"]             = l.Extra,
            ["log_at"]            = l.LogAt,
        };
        return JsonSerializer.Serialize(o, Js);
    }

    private static int Cents(decimal yuan) => (int)Math.Round(yuan * 100m, MidpointRounding.AwayFromZero);

    /// <summary>
    /// 整单快照（JSON）：挂了什么货、改过哪些价、折扣多少、会员是谁、合计多少。
    /// 挂单 / 取单 / 清空本单 / 收款这几类日志都带一份，事后要还原"当时那一单长什么样"。
    /// </summary>
    public static string CartJson(Cart cart, string note = "")
    {
        try
        {
            var items = cart.Lines.Select(l => new Dictionary<string, object?>
            {
                ["sku"]        = l.Sku,
                ["barcode"]    = l.Barcode,
                ["name"]       = l.Name,
                ["unit"]       = l.Unit,
                ["price"]      = l.Price,
                ["orig_price"] = l.OrigPrice,
                ["qty"]        = l.Qty,
                ["amount"]     = l.Amount,
                ["line_disc"]  = l.LineDiscountPercent,
            }).ToList();

            var o = new Dictionary<string, object?>
            {
                ["note"]       = note,
                ["ticket"]     = "",
                ["lines"]      = items,
                ["line_count"] = cart.LineCount,
                ["total_qty"]  = cart.TotalQty,
                ["subtotal"]   = cart.Subtotal,
                ["bill_disc"]  = cart.DiscountPercent,
                ["total"]      = cart.Total,
                ["changed"]    = cart.ChangedLineCount,   // 这单里被改过价的行数
            };
            return JsonSerializer.Serialize(o, Js);
        }
        catch { return ""; }
    }

    private static string Trunc(string? s, int n)
    {
        s ??= "";
        return s.Length <= n ? s : s.Substring(0, n);
    }

    // ==================================================================
    //  概况（本地日志窗 / 状态栏用）
    // ==================================================================

    public static (int Total, int Risk, int Pending) Stats() => AppDb.LogStats();

    public static int Pending() => AppDb.LogPendingCount();
}
