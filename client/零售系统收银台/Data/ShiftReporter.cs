using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using MiLiCashier.Models;

namespace MiLiCashier.Data;

/// <summary>
/// 交班（v84）：统计「上一班结束 → 现在」的本机收款，上报 SupermarketERP
/// （GET /api/pos/shift/current 确认班次 → 必要时 POST /api/pos/shift/open 开班 →
///  POST /api/pos/shift/close 交班），落进 ERP 的「交接班」报表。
///
/// 统计口径（与本机 SQLite 的 PaymentRecords 对齐）：
///   · 班次起点：Meta 表 shift_since（上次交班时刻）。第一次交班 = 今天 00:00；
///   · 销售额 / 订单数：Status=成功 且 下单时间(CreatedAt) 在班内。订单数按小票号去重
///     （拆分收款一单会落好几条记录，TicketNo 才是"一单"）；
///   · 退款：Status=已退款 且 退款时间(UpdatedAt，没有则 CreatedAt) 在班内；
///   · 现金 / 非现金 / 会员余额：按收款方式分桶 —— 现金进钱箱，会员余额走卡账，其余（微信/支付宝/
///     银联/聚合）都是非现金；现金退款从"应交现金"里扣（钱是从钱箱里退出去的）；
///   · 应交现金 = 现金收款 − 现金退款 − 本班现金支出（v111：工作台「收支」里现金付的电费 / 水费 /
///     邮寄费等也从钱箱里出去了，本班直接抵掉，老板不用先全交再单报）；实点现金由收银员点钞后填，
///     差异 = 实点 − 应交。
///
/// 断网策略（跟订单上报一个思路，绝不能因为交班丢账）：
///   后台连不上时把报文留底在本机 Meta（shift_pending），启动/下次交班时自动补传。
///   shift_no 由客户端生成，后台按它幂等（重复上报只更新），重传多少次都不会记成两班。
/// </summary>
public static class ShiftReporter
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(15) };

    private const string MetaSince = "shift_since";      // 班次起点
    private const string MetaPending = "shift_pending";  // 待补传的交班报文（JSON 数组）

    /// <summary>一个班次的汇总数。</summary>
    public sealed class Summary
    {
        public string Since { get; set; } = "";
        public string Until { get; set; } = "";
        public int Orders { get; set; }
        public decimal Sale { get; set; }      // 销售额（成功）
        public decimal Refund { get; set; }    // 退款（全部方式合计）
        public decimal Cash { get; set; }      // 现金收款（不含退款扣减）
        public decimal CashRefund { get; set; }// 其中现金方式退掉的（从钱箱里出）
        public decimal CashExpense { get; set; }// 本班用现金付掉的支出（电费 / 水费 / 邮寄费…，从钱箱里出）
        public decimal NonCash { get; set; }   // 微信/支付宝/银联/聚合等
        public decimal Member { get; set; }    // 会员余额
        public decimal CashActual { get; set; }// 实点现金（收银员填）
        public string Remark { get; set; } = "";

        // ---- 兑奖 P1（2026-12-20）：本班兑奖与瓶盖上交 ----
        // 兑奖台账在 ERP（prize_record），本机不落这份数据；交班时调 /pos/shift/prize-summary 取回。
        public decimal PrizeQty { get; set; }     // 本班兑奖瓶数
        public decimal PrizeAmount { get; set; }  // 其中加价购收的钱（计入正常销售额）
        public decimal CapExpect { get; set; }    // 应交瓶盖（按「留存瓶盖」商品 1 瓶 1 盖算）
        public decimal CapActual { get; set; }    // 实收瓶盖（收银员点完填）
        public string CapDiffReason { get; set; } = "其他";  // 少交原因
        public bool CapPayCash { get; set; }      // 少交部分当场补现金（true 则不挂扣款）
        public string CapNote { get; set; } = ""; // 瓶盖差异备注

        public decimal Net => Sale - Refund;
        /// <summary>
        /// 应交现金 = 现金收款 − 现金退款 − 本班现金支出。
        ///
        /// 现金支出（需求方需求 5：收支里用现金付的电费 / 水费 / 邮寄费…）**钱已经从钱箱里出去了**，
        /// 所以这笔账在本班就抵掉，老板不用先把整钱交上来再单独报这笔支出。
        /// 只减现金支付的支出 —— 扫码付的支出从账上走，不碰钱箱。
        /// </summary>
        /// v1.0.43：以前这里套了 Math.Max(…, 0)，现金支出大于现金收款时（如整班都扫码、
        /// 却用现金付了 200 元电费）应交现金被抹成 0，差异就显示成"多了 200"而不是"短了 200"，
        /// 正好把真实的钱箱短缺盖住。负数照实显示 —— 交班表就是要看出问题。
        public decimal CashShould => Cash - CashRefund - CashExpense;
        /// <summary>现金差异 = 实点 − 应交（正=多了，负=短了）。</summary>
        public decimal CashDiff => CashActual - CashShould;
    }

    // ==================================================================
    //  班次起点 / 统计
    // ==================================================================

    /// <summary>当前班次起点（上次交班时刻；没交过 = 今天 00:00）。</summary>
    public static string SinceIso()
    {
        var raw = AppDb.MetaGet(MetaSince, "");
        var s = (raw.Length == 16 || raw.Length == 19) ? raw : DateTime.Today.ToString("yyyy-MM-dd HH:mm:ss");

        // v1.0.09：本班也不能算进「配置还没调好时期」的单 —— 两个界点取更晚的那个。
        var cfg = ConfigBaseline.SinceIso();
        return string.CompareOrdinal(cfg, s) > 0 ? cfg : s;
    }

    /// <summary>交班完成 → 把班次起点推进到 now。此后再统计就是下一班了。</summary>
    public static void Advance(DateTime until) =>
        AppDb.MetaSet(MetaSince, until.ToString("yyyy-MM-dd HH:mm:ss"));

    /// <summary>统计当前班（SinceIso() → now）的汇总数。任何读取失败都按 0 算，绝不让交班弹窗打不开。</summary>
    public static Summary Compute()
    {
        var s = new Summary
        {
            Since = SinceIso(),
            Until = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
        };

        try
        {
            using var conn = AppDb.Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"SELECT OrderNo, TicketNo, Amount, Method, Channel, Status, CreatedAt, UpdatedAt
                                FROM PaymentRecords
                                WHERE CreatedAt >= @since OR UpdatedAt >= @since";
            cmd.Parameters.AddWithValue("@since", s.Since);
            using var r = cmd.ExecuteReader();

            var tickets = new HashSet<string>(StringComparer.Ordinal);
            while (r.Read())
            {
                string S(int i) => r.IsDBNull(i) ? "" : r.GetString(i);
                decimal amt = (decimal)r.GetDouble(2);
                var method = S(4).Length > 0 ? S(4) : S(3);   // 先看渠道，再看方式
                var status = S(5);
                var created = ParseTime(S(6));
                var updated = ParseTime(S(7));

                if (status == "已退款")
                {
                    // 退款算它发生的那一刻（通常是 UpdatedAt），不是原单时间
                    var refundAt = updated > DateTime.MinValue ? updated : created;
                    if (refundAt < ParseTime(s.Since) || amt <= 0) continue;
                    s.Refund += amt;
                    if (method == "现金") s.CashRefund += amt;   // 现金退款从钱箱里出
                    continue;
                }

                if (status != "成功" || created < ParseTime(s.Since)) continue;

                s.Sale += amt;
                switch (method)
                {
                    case "现金": s.Cash += amt; break;
                    case "会员余额": s.Member += amt; break;
                    default: s.NonCash += amt; break;
                }
                tickets.Add(S(1).Length > 0 ? S(1) : S(0));     // 按小票号去重；老记录没有小票号就按收款单号
            }
            s.Orders = tickets.Count;
        }
        catch { /* 统计失败就全 0：交班还能交，只是数字是 0，收银员一眼能看出来不对 */ }

        // 本班用现金付掉的支出（工作台「收支」里录的电费 / 水费 / 邮寄费…），从应交现金里抵掉。
        // 单独查一次而不是掺进上面那条 SQL：那张表是 v110 才有的（BizFinance），
        // 老库/新库都走同一个只读入口，查不到就是 0，绝不让交班弹窗因此打不开。
        try { s.CashExpense = BizStore.ShiftCashExpense(ParseTime(s.Since), DateTime.Now); }
        catch { s.CashExpense = 0m; }

        if (s.Cash < 0) s.Cash = 0;
        if (s.CashRefund > s.Cash) s.CashRefund = s.Cash;
        if (s.CashExpense < 0) s.CashExpense = 0;

        // 兑奖（P1）：本机没有台账，向 ERP 取本班兑奖瓶数与应交瓶盖；取不到就按 0（不影响现金交班）
        LoadPrize(s);
        return s;
    }

    /// <summary>
    /// 取本班兑奖汇总（ERP 按「上次交班 → 现在」同一口径算）。
    /// 后台不可达时静默按 0：交班不能因为兑奖接口挂了就打不开。
    /// </summary>
    private static void LoadPrize(Summary s)
    {
        if (!BackendAuth.Configured) return;
        try
        {
            var r = ErpJson("GET", BackendAuth.Api("pos/shift/prize-summary"), null);
            if (!r.ok || r.data.ValueKind != JsonValueKind.Object) return;
            s.PrizeQty = ReadDec(r.data, "prize_qty");
            s.PrizeAmount = ReadDec(r.data, "prize_amount");
            s.CapExpect = ReadDec(r.data, "cap_expect");
        }
        catch { }
    }

    private static decimal ReadDec(JsonElement obj, string name) =>
        obj.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDecimal() : 0m;

    private static DateTime ParseTime(string s) =>
        DateTime.TryParse(s, out var t) ? t : DateTime.MinValue;

    // ==================================================================
    //  上报（含断网留底补传）
    // ==================================================================

    /// <summary>
    /// 上报这一班。返回 (是否已确认入库, 给收银员看的话)。
    /// 连不上后台 / 后台没就绪 → 报文留底本机，返回 false，但**班次照常推进**（调用方负责）——
    /// 数据已经装进报文里了，补传成功后台就齐了。
    /// </summary>
    public static (bool Ok, string Msg) Submit(Summary s)
    {
        var shiftNo = "SH" + DateTime.Now.ToString("yyMMddHHmmss")
                    + Random.Shared.Next(100, 1000);
        var payload = BuildPayload(shiftNo, s);

        var (ok, msg) = PostShift(payload);
        if (!ok) SavePending(shiftNo, payload);

        // v96 设备日志：交班是"账要封口"的动作，成败都留痕（没传上去也要看得出留底了）
        try
        {
            FileLog.Device("交班上报",
                (ok ? "成功" : "未成功（已留底本机，联网后自动补传）")
                + " | 单号=" + shiftNo
                + " | 收银员=" + Session.Code + " " + Session.Display
                + " | 区间=" + s.Since + " ~ " + s.Until
                + " | 单数=" + s.Orders
                + " | 销售额=" + s.Sale.ToString("0.00")
                + " | 现金=" + s.Cash.ToString("0.00")
                + " | 退款=" + s.Refund.ToString("0.00")
                + " | 返回=" + msg);
        }
        catch { }

        return (ok, ok ? msg : msg + "（已留底本机，联网后自动补传，不会丢）");
    }

    /// <summary>
    /// 组装留底报文（金额一律【元】，与 ERP /pos/shift/close 的 actual_cash 同口径）。
    /// 断网时整包留在本机 shift_pending，联网补传时按它重放「确认班次 → 交班」流程。
    /// </summary>
    public static string BuildPayload(string shiftNo, Summary s)
    {
        var shift = new Dictionary<string, object?>
        {
            ["shift_no"]     = shiftNo,
            ["device_no"]    = OrderUploader.DeviceNo,
            ["cashier_code"] = Session.Code,
            ["cashier_name"] = Session.Display,
            ["warehouse_id"] = AppConfig.Backend.WarehouseId,
            ["start_at"]     = s.Since,
            ["end_at"]       = s.Until,
            ["order_count"]  = s.Orders,
            ["sale_amount"]  = s.Sale,
            ["refund_amount"]= s.Refund,
            ["cash_amount"]  = s.Cash,
            ["cash_expense"] = s.CashExpense,
            ["noncash_amount"] = s.NonCash,
            ["member_amount"]  = s.Member,
            ["cash_should"]    = s.CashShould,
            ["cash_actual"]    = s.CashActual,
            ["remark"]         = s.Remark ?? "",
            // 兑奖 P1：瓶盖与加价兑奖一起上交，后台落 cashier_shift 并向 staff_deduction 挂差额
            ["prize_qty"]      = s.PrizeQty,
            ["prize_amount"]   = s.PrizeAmount,
            ["cap_expect"]     = s.CapExpect,
            ["cap_actual"]     = s.CapActual,
            ["cap_diff_reason"]= s.CapDiffReason ?? "",
            ["cap_diff_note"]  = s.CapNote ?? "",
            ["cap_diff_mode"]  = s.CapPayCash ? 2 : 1,
        };
        return JsonSerializer.Serialize(shift,
            new JsonSerializerOptions
            {
                Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
            });
    }

    private static (bool Ok, string Msg) PostShift(string payload)
    {
        try
        {
            var dto = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(payload);
            decimal actual = dto != null && dto.TryGetValue("cash_actual", out var ac) && ac.ValueKind == JsonValueKind.Number
                ? ac.GetDecimal() : 0m;
            string remark = dto != null && dto.TryGetValue("remark", out var rk) && rk.ValueKind == JsonValueKind.String
                ? rk.GetString() ?? "" : "";
            string localNo = dto != null && dto.TryGetValue("shift_no", out var sn) && sn.ValueKind == JsonValueKind.String
                ? sn.GetString() ?? "" : "";

            // 补传时也要把瓶盖一起带上去（少交的差额要能挂到扣款台账）
            decimal capActual = dto != null && dto.TryGetValue("cap_actual", out var ca) && ca.ValueKind == JsonValueKind.Number
                ? ca.GetDecimal() : -1m;
            string capReason = dto != null && dto.TryGetValue("cap_diff_reason", out var cr) && cr.ValueKind == JsonValueKind.String
                ? cr.GetString() ?? "" : "";
            string capNote = dto != null && dto.TryGetValue("cap_diff_note", out var cn) && cn.ValueKind == JsonValueKind.String
                ? cn.GetString() ?? "" : "";
            int capMode = dto != null && dto.TryGetValue("cap_diff_mode", out var cm) && cm.ValueKind == JsonValueKind.Number
                ? cm.GetInt32() : 1;

            var (ok, msg, erpNo) = PostShiftSummary(actual, remark, capActual, capReason, capNote, capMode);
            if (!ok) return (false, msg);
            return (true, "交班已记录（单号 " + (erpNo.Length > 0 ? erpNo : localNo) + "）");
        }
        catch (Exception ex)
        {
            return (false, "留底报文解析失败：" + ex.Message);
        }
    }

    /// <summary>
    /// 对接 SupermarketERP 的交班流程。汇总数（单数/销售额/分方式金额）由 ERP 按**已上传订单**
    /// 在服务端重算 —— 本机 Compute() 的统计只留给交班弹窗展示，两边口径不一致时以 ERP 为准
    /// （离线单补传完成后补交班，ERP 算出来的就是全的）。
    /// </summary>
    private static (bool Ok, string Msg, string ShiftNo) PostShiftSummary(
        decimal actualCash, string remark, decimal capActual = -1m,
        string capReason = "", string capNote = "", int capMode = 1)
    {
        // ① 确认这个收银员有进行中的班次（ERP 按 status=0 AND cashier_id 找）
        var cur = ErpJson("GET", BackendAuth.Api("pos/shift/current"), null);
        if (!cur.ok) return (false, cur.msg, "");

        if (cur.data.ValueKind != JsonValueKind.Object)
        {
            // 没有开着的班次（比如收银台刚装好第一次交班）→ 先开一班再交
            var open = ErpJson("POST", BackendAuth.Api("pos/shift/open"),
                new { warehouse_id = AppConfig.Backend.WarehouseId, begin_cash = 0m });
            if (!open.ok) return (false, "开班失败：" + open.msg, "");
        }

        // ② 交班：ERP 自己汇总 + 录实缴现金 + 算差异；有兑奖时把瓶盖上交一起带过去
        var closeBody = capActual >= 0m
            ? (object)new
            {
                actual_cash = actualCash, remark = remark ?? "",
                cap_actual = capActual, cap_diff_reason = capReason ?? "",
                cap_diff_note = capNote ?? "", cap_diff_mode = capMode,
            }
            : new { actual_cash = actualCash, remark = remark ?? "" };
        var close = ErpJson("POST", BackendAuth.Api("pos/shift/close"), closeBody);
        if (!close.ok)
        {
            // 补传时班次可能已被别处（网页端）交掉 —— 当成功，别让留底永远补不掉
            if (close.msg.Contains("没有进行中的班次") || close.msg.Contains("已交班"))
                return (true, "班次已交过（ERP）", "");
            return (false, close.msg, "");
        }

        string no = "";
        if (close.data.ValueKind == JsonValueKind.Object
            && close.data.TryGetProperty("shift_no", out var sno) && sno.ValueKind == JsonValueKind.String)
            no = sno.GetString() ?? "";
        return (true, "交班完成", no);
    }

    /// <summary>调 ERP 接口并解析 {code,msg,data} 信封（code==0 视为成功）。</summary>
    private static (bool ok, string msg, JsonElement data) ErpJson(string method, string url, object? body)
    {
        try
        {
            using var req = new HttpRequestMessage(new HttpMethod(method), url);
            BackendAuth.Apply(req);
            if (body != null)
                req.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
            using var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
                return (false, "后台返回异常", default);

            int code = root.TryGetProperty("code", out var c) && c.ValueKind == JsonValueKind.Number ? c.GetInt32() : -1;
            string msg = root.TryGetProperty("msg", out var m) && m.ValueKind == JsonValueKind.String ? m.GetString() ?? "" : "";
            if (code != 0)
                return (false, msg.Length > 0 ? msg : "HTTP " + (int)resp.StatusCode, default);

            // Clone：JsonElement 脱离 JsonDocument 生命周期必须 Clone，否则 using 释放后读它会炸
            JsonElement data = root.TryGetProperty("data", out var d) ? d.Clone() : default;
            return (true, msg, data);
        }
        catch (Exception ex)
        {
            return (false, "连不上后台：" + ex.Message, default);
        }
    }

    // ---- 留底 / 补传 ----

    private sealed record PendingShift(string ShiftNo, string Payload);

    private static void SavePending(string shiftNo, string payload)
    {
        try
        {
            var list = LoadPending();
            list.Add(new PendingShift(shiftNo, payload));
            while (list.Count > 10) list.RemoveAt(0);   // 一天交不了十次班，够用
            AppDb.MetaSet(MetaPending, JsonSerializer.Serialize(list));
        }
        catch { /* 留底失败也保证不炸交班流程 */ }
    }

    private static List<PendingShift> LoadPending()
    {
        var list = new List<PendingShift>();
        try
        {
            var raw = AppDb.MetaGet(MetaPending, "");
            if (raw.Length > 0)
                list = JsonSerializer.Deserialize<List<PendingShift>>(raw) ?? new();
        }
        catch { }
        return list;
    }

    /// <summary>
    /// 把留底的交班补传给后台（成功的出队，失败的留着下次）。
    /// 启动时和每次交班后各试一次，就够 —— 交班本身是低频动作。
    /// </summary>
    public static int FlushPending()
    {
        if (!BackendAuth.Configured) return 0;
        var list = LoadPending();
        if (list.Count == 0) return 0;

        var remain = new List<PendingShift>();
        var sent = 0;
        foreach (var p in list)
        {
            var (ok, _) = PostShift(p.Payload);
            if (ok) sent++; else remain.Add(p);
        }
        if (sent > 0)
            AppDb.MetaSet(MetaPending, JsonSerializer.Serialize(remain));
        return sent;
    }
}
