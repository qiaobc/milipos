using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MiLiCashier.Data;

/// <summary>出入库单 / 收支流水里的一行（一个 sku 的数量与单价）。</summary>
public sealed class BizLine
{
    // 注意：明细行用字段（照约定），而 System.Text.Json 默认只序列化属性，
    // 必须加 [JsonInclude] 才能让 Sku/Qty/Price 进 JSON（Lines 落库靠它，否则存成空 {}）。
    /// <summary>商品自编码（空 = 赠品/无码项）。</summary>
    [JsonInclude] public string Sku = "";

    /// <summary>商品名称（快照，防止后台改名后本机对不上）。</summary>
    [JsonInclude] public string Name = "";

    /// <summary>数量（出入库可为负，但落库时一般已规整为正）。</summary>
    [JsonInclude] public decimal Qty;

    /// <summary>单价，单位：元（上传时换算成分）。</summary>
    [JsonInclude] public decimal Price;
}

/// <summary>
/// 一张出入库单（入库 / 出库 / 报损 / 赠品 / 退货 都走它，靠 BizType 区分）。
/// 本机用 No 做主键，离线先落地、联网后由 <see cref="BizUploader"/> 补传。
/// </summary>
public sealed class StockBizDoc
{
    /// <summary>单号，本机生成，唯一（见 <see cref="BizStore.NewNo"/>）。</summary>
    public string No = "";

    /// <summary>"in"=入库 / "out"=出库（报损也用 out，靠 BizType 区分）。</summary>
    public string Type = "in";

    /// <summary>业务类型名快照，如「报损」「赠品」。空 = 普通出入库。</summary>
    public string BizType = "";

    public string Remark = "";
    public string Operator = "";

    /// <summary>"draft" 草稿 / "done" 已入账。</summary>
    public string Status = "draft";

    /// <summary>明细行（落库时序列化成 JSON 字符串）。</summary>
    public List<BizLine> Lines = new();

    public string CreatedAt = "";
    public string AuditedAt = "";

    /// <summary>已同步到后台（草稿态也算同步过 → true，见 DraftSynced）。</summary>
    public bool Uploaded;

    /// <summary>草稿态已经传过（审核时要改走 audit 而不是重新 submit）。</summary>
    public bool DraftSynced;

    public string FailMsg = "";

    /// <summary>合计数量（明细求和）。</summary>
    public decimal TotalQty => Lines.Sum(l => l.Qty);

    /// <summary>合计金额（元，明细数量×单价求和）。</summary>
    public decimal TotalAmount => Lines.Sum(l => l.Qty * l.Price);
}

/// <summary>
/// 一笔收支流水（收入 / 支出）。AmountCents 用分存，避免浮点误差（照订单金额那套）。
/// </summary>
public sealed class FinanceEntry
{
    public string No = "";

    /// <summary>"in"=收入 / "out"=支出。</summary>
    public string Direction = "in";

    /// <summary>类型 id（对应 DictStore 下拉项的序号，后台用）。</summary>
    public int TypeId;

    /// <summary>类型名快照（收入/支出类目名）。</summary>
    public string TypeName = "";

    /// <summary>金额，单位：分。</summary>
    public int AmountCents;

    /// <summary>支付方式码（cash/alipay/wechat…）。</summary>
    public string Method = "cash";

    /// <summary>支付方式名快照。</summary>
    public string MethodName = "现金";

    public string Remark = "";
    public string Operator = "";

    /// <summary>"draft" / "done" / "void"。</summary>
    public string Status = "done";

    /// <summary>业务日期 yyyy-MM-dd（收支按天记账用）。</summary>
    public string BizDate = "";

    public string CreatedAt = "";

    /// <summary>已同步到后台。</summary>
    public bool Uploaded;

    public string FailMsg = "";
}

/// <summary>
/// 出入库单 / 收支流水的本机落库 + 编号生成（v100+）。
///
/// 设计要点（照 ProductStore / ProductUploader 的离线优先范式）：
///   · 收银台先落本机（马上能开单、能对账），上传交给 BizUploader 在后台线程补传；
///   · 断网/后台没升级/密钥没配 都不丢单；
///   · SaveStock 用 upsert 但**刻意不覆盖 Uploaded/DraftSynced/FailMsg**：
///     本机审核（草稿→done）会再存一次，若把已同步标记抹掉，单据会被当成"没传过"反复重推。
///     上传态只由 MarkXxxUploaded / MarkXxxFail 改动，上传链路是唯一权威。
/// </summary>
public static class BizStore
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };

    /// <summary>
    /// 生成唯一单号。例：NewNo("RK") → "RK20260922-163250-1234"。
    /// 时间戳到秒 + 4 位随机基本不会撞；万一撞了就重试，极端情况加毫秒兜底。
    /// </summary>
    public static string NewNo(string prefix)
    {
        for (int i = 0; i < 20; i++)
        {
            var no = prefix + DateTime.Now.ToString("yyyyMMdd-HHmmss") + "-" + new Random().Next(1000, 9999);
            if (StockGet(no) == null && FinanceGet(no) == null) return no;
        }
        return prefix + DateTime.Now.ToString("yyyyMMdd-HHmmss-fff") + "-" + new Random().Next(1000, 9999);
    }

    /// <summary>保存/覆盖一张出入库单（按 No）。</summary>
    public static void SaveStock(StockBizDoc d)
    {
        if (d == null || string.IsNullOrWhiteSpace(d.No)) return;
        // 截图 / 自检模式不落库：截图跑的是 dist 里的真 exe，库是 %LOCALAPPDATA% 那份
        // **需求方真实在用**的账。摆拍时哪怕不小心走了保存，也不能往真账里塞假单子。
        if (UiSettings.ShotDefaults) return;
        AppDb.BizStockSave(d);
    }

    /// <summary>按单号取一张出入库单（含反序列化的明细）；没有返回 null。</summary>
    public static StockBizDoc? StockGet(string no) => AppDb.BizStockGet(no ?? "");

    /// <summary>出入库单列表（按 CreatedAt 倒序，最多 max 张）。</summary>
    public static List<StockBizDoc> StockList(int max = 300) => AppDb.BizStockList(max);

    /// <summary>删本机一条出入库记录（调用方保证只对草稿调）。</summary>
    public static void DeleteStock(string no) => AppDb.BizStockDelete(no ?? "");

    /// <summary>保存/覆盖一笔收支流水（按 No）。</summary>
    public static void SaveFinance(FinanceEntry e)
    {
        if (e == null || string.IsNullOrWhiteSpace(e.No)) return;
        if (UiSettings.ShotDefaults) return;   // 同上：截图模式不碰真账
        AppDb.BizFinanceSave(e);
    }

    /// <summary>按单号取一笔收支流水；没有返回 null。</summary>
    public static FinanceEntry? FinanceGet(string no) => AppDb.BizFinanceGet(no ?? "");

    /// <summary>收支流水列表（按 CreatedAt 倒序，最多 max 笔）。</summary>
    public static List<FinanceEntry> FinanceList(int max = 300) => AppDb.BizFinanceList(max);

    /// <summary>出入库里还没同步上去的条数（含"草稿已传、待审核补传"的）。</summary>
    public static int StockPendingCount() => AppDb.BizStockPendingCount();

    /// <summary>收支里还没同步上去的笔数。</summary>
    public static int FinancePendingCount() => AppDb.BizFinancePendingCount();

    /// <summary>两类待上传总量（状态栏徽标用）。</summary>
    public static int PendingCount() => StockPendingCount() + FinancePendingCount();

    /// <summary>标记一张出入库单已同步（草稿提交 / 已审提交 / 审核补传 都走它）。</summary>
    public static void MarkStockUploaded(string no, bool draftSynced) => AppDb.BizStockMarkUploaded(no ?? "", draftSynced);

    /// <summary>标记一笔收支已同步。</summary>
    public static void MarkFinanceUploaded(string no) => AppDb.BizFinanceMarkUploaded(no ?? "");

    /// <summary>记一次出入库上传失败（留队列下次再试）。</summary>
    public static void MarkStockFail(string no, string msg) => AppDb.BizStockMarkFail(no ?? "", msg ?? "");

    /// <summary>记一次收支上传失败。</summary>
    public static void MarkFinanceFail(string no, string msg) => AppDb.BizFinanceMarkFail(no ?? "", msg ?? "");

    /// <summary>
    /// 交接班用：统计 [from, to] 班次内「现金支付 + 支出」的合计（元）。
    /// 需求方需求 5：这类现金支出（电费 / 水费 / 邮寄费…）交接班时**自动从应交现金里扣掉**，
    /// 老板不用把这笔钱上交。只算现金、只算支出、只算已生效(done)；无记录或异常返回 0（不抛）。
    /// 调用方：MainWindow / RecordsWindow 的交接班界面（非本文件负责，主代理接线）。
    /// </summary>
    public static decimal ShiftCashExpense(DateTime from, DateTime to)
    {
        try { return AppDb.BizFinanceCashExpense(from, to); }
        catch { return 0m; }
    }

    // ---- 明细行（Lines）的序列化，集中在这里，避免散落在上传/读取各处 ----

    internal static string LinesToJson(List<BizLine> lines) =>
        JsonSerializer.Serialize(lines ?? new List<BizLine>(), Json);

    internal static List<BizLine> LinesFromJson(string json)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(json)) return new List<BizLine>();
            var list = JsonSerializer.Deserialize<List<BizLine>>(json, Json);
            return list ?? new List<BizLine>();
        }
        catch
        {
            return new List<BizLine>();
        }
    }
}
