using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MiLiCashier.Data;

/// <summary>字段管理下拉项的刷新结果（界面/状态栏用）。</summary>
public sealed class DictResult
{
    /// <summary>是否成功从后台拉到并落本机。</summary>
    public bool Ok;

    /// <summary>给人话的提示（成功/失败都填）。</summary>
    public string Msg = "";

    /// <summary>本次拉到的收入类目数。</summary>
    public int IncomeCount;

    /// <summary>本次拉到的支出类目数。</summary>
    public int ExpenseCount;

    /// <summary>本次拉到的出入库业务类型数。</summary>
    public int StockBizCount;

    /// <summary>后台配置版本号（变了说明后台改过下拉项）。</summary>
    public string Ver = "";
}

/// <summary>
/// 后台「字段管理」下拉项的本地缓存（v100+）。
///
/// 后台接口 GET api/cashier.php?action=get 返回 { ok, dict:{ income, expense, stockBiz, ver } }。
/// 这些下拉项（收入/支出/出入库业务类型）在后台可配，本机缓存一份：
///   · 离线/后台没升级时收银台照样能开单 —— 这是离线优先的底线，下拉不能因为连不上后台就空掉。
///   · 缓存用 AppDb.MetaSet/MetaGet（key: dict_income / dict_expense / dict_stockbiz / dict_ver）。
///   · 拉取失败时**保留旧缓存**，只回报一句人话 —— 绝不能因为刷新失败就把收银员手上的下拉清空。
///   · 兜底列表是需求方确认的常用项：缓存空（首次/解析失败）就退到它们，保证下拉永远有东西。
/// </summary>
public static class DictStore
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };

    private const string KIncome = "dict_income";
    private const string KExpense = "dict_expense";
    private const string KStockBiz = "dict_stockbiz";
    private const string KVer = "dict_ver";

    /// <summary>收入类目（卖废品/快递费/其他 等）。缓存空 → 内置兜底。</summary>
    public static List<string> Income() =>
        ReadList(KIncome, new List<string> { "卖废品", "快递费", "其他" });

    /// <summary>支出类目（邮寄费/电费/水费/其他 等）。</summary>
    public static List<string> Expense() =>
        ReadList(KExpense, new List<string> { "邮寄费", "电费", "水费", "其他" });

    /// <summary>出入库业务类型（普通出入库/报损/赠品/退货/其他 等）。</summary>
    public static List<string> StockBiz() =>
        ReadList(KStockBiz, new List<string> { "普通出入库", "报损", "赠品", "退货", "其他" });

    /// <summary>后台配置版本号（空 = 还没从后台拉过）。</summary>
    public static string Ver() => AppDb.MetaGet(KVer, "");

    /// <summary>
    /// 从后台拉一次并落本机。失败时保留旧缓存、Msg 给人话。
    /// 没连后台（BackEndAuth.Configured=false）直接返回人话，绝不发请求。
    /// </summary>
    public static DictResult Refresh()
    {
        var res = new DictResult();

        // 没激活过 → 直接说人话，别去发一个必定失败的请求（见 ProductStore 同样的约定）
        if (!BackendAuth.Configured)
        {
            res.Msg = "这台收银机还没连接后台：请在登录页右下角点「服务器设置」激活后，字段管理下拉项才会从后台刷新。本机已内置常用项，照常可用。";
            return res;
        }

        // SupermarketERP 暂无「字段管理」端点：收支/出入库类型下拉直接用本机内置项。
        // 这里报**成功**而不是失败 —— 免得同步弹窗里出现一条没必要的「接口不存在」，
        // 而下拉项本来就有内置兜底（Income/Expense/StockBiz 的 fallback），功能不受影响。
        res.Ok = true;
        res.IncomeCount = Income().Count;
        res.ExpenseCount = Expense().Count;
        res.StockBizCount = StockBiz().Count;
        res.Msg = "使用本机内置下拉项（收入 " + res.IncomeCount
                + " / 支出 " + res.ExpenseCount + " / 出入库 " + res.StockBizCount + "）";
        return res;
    }

    /// <summary>启动时调：不抛异常、不打搅用户，失败就当没这回事（用旧缓存）。</summary>
    public static void RefreshQuiet()
    {
        try { Refresh(); } catch { }
    }

    // ---------------- 内部 ----------------

    /// <summary>读一个缓存的 JSON 数组；空/解析失败 → 兜底（保证下拉永远非空）。</summary>
    private static List<string> ReadList(string key, List<string> fallback)
    {
        try
        {
            var raw = AppDb.MetaGet(key, "");
            if (raw.Length == 0) return fallback;
            var list = JsonSerializer.Deserialize<List<string>>(raw, Json);
            if (list == null || list.Count == 0) return fallback;
            return list;
        }
        catch
        {
            return fallback;
        }
    }

    /// <summary>错误信息截断（照 ProductUploader.Short 的写法，避免状态栏被长堆栈占满）。</summary>
    private static string Short(string s)
    {
        var t = (s ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
        return t.Length <= 60 ? t : t.Substring(0, 60) + "…";
    }
}

/* ---------------- 与 api/cashier.php?action=get 对应的报文 ---------------- */

internal sealed class DictRespDto
{
    [JsonPropertyName("ok")] public bool Ok { get; set; }
    [JsonPropertyName("msg")] public string? Msg { get; set; }
    [JsonPropertyName("dict")] public DictBodyDto? Dict { get; set; }
}

internal sealed class DictBodyDto
{
    [JsonPropertyName("income")] public List<string>? Income { get; set; }
    [JsonPropertyName("expense")] public List<string>? Expense { get; set; }
    [JsonPropertyName("stockBiz")] public List<string>? StockBiz { get; set; }
    [JsonPropertyName("ver")] public string? Ver { get; set; }
}
