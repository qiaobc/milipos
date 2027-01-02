using System;
using System.Collections.Generic;
using System.Globalization;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MiLiCashier.Data;

/// <summary>待传队列补传结果（给状态栏/日志用）。</summary>
public sealed class BizPushResult
{
    /// <summary>整批是否全部成功（有一条失败就是 false）。</summary>
    public bool Ok;

    /// <summary>给人话的提示。</summary>
    public string Msg = "";

    /// <summary>本次成功条数。</summary>
    public int OkCount;

    /// <summary>本次失败条数（留在队列里下次再传）。</summary>
    public int FailCount;
}

/// <summary>
/// 出入库单 / 收支流水的待传队列补传（v100+）。
///
/// 照 ProductUploader.Flush 的结构写（含 FlushQuiet / Last / Short() / PostJson 判 HTML）。
/// 关键：一条失败只留队列、绝不中断整批 —— 现场网络时好时坏，不能因为一张单子卡住其余的。
///
/// 出入库的补传分三种情况（都是幂等的，后台按 no 去重）：
///   1) 草稿没传（!Uploaded && Status=="draft"）→ POST submit(status=draft)
///   2) 离线录好当场就审核了（!Uploaded && Status=="done"）→ POST submit(status=done)
///   3) 草稿传过、后来在本机审核了（Uploaded && DraftSynced && Status=="done"）
///      → POST audit（不再 submit，否则后台会当成"又是一张草稿"）
/// 返回 ok==false 且 dup==true 视作"后台早收过了" → 当作成功（幂等），照 ProductUploader 的 dup 处理。
/// </summary>
public static class BizUploader
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(20) };
    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };
    private static readonly object Gate = new();

    /// <summary>能不能连后台（没激活就压根别发请求）。</summary>
    public static bool Configured => BackendAuth.Configured;

    /// <summary>上次上传的结果（诊断页直接读，别再自己发一次请求）。</summary>
    public static (int Ok, int Fail, string Msg) Last { get; private set; } = (0, 0, "");

    /// <summary>
    /// 补传一批（可重复调用，幂等）。先出入库、再收支，<paramref name="max"/> 控制总量。
    /// 没配后台直接返回一句人话，不请求。
    /// </summary>
    public static BizPushResult Flush(int max = 20)
    {
        var res = new BizPushResult();
        if (!Configured)
        {
            res.Msg = "这台收银机还没连接后台：出入库单和收支流水先存在本机，连上后台后会自动补传。";
            return res;
        }

        // ⚠️ 截图 / 自检模式一律不发请求。
        // 截图跑的是 dist 里的真 exe，AppConfig 指着**需求方真实的后台** —— 摆拍时点一下
        // 「保存」就会往生产库塞一张假的出入库单。UiSettings.ShotDefaults 是既有总闸
        // （v107 加的，截图模式置 true），借它当开关，不用再新造一个全局标志。
        if (UiSettings.ShotDefaults)
        {
            res.Ok = true;
            return res;
        }

        var budget = Math.Max(1, max);

        // 先出入库，按 CreatedAt 升序（老单先传，符合"先发生先入账"）
        foreach (var d in AppDb.BizStockNeedPush(budget))
        {
            if (budget <= 0) break;
            budget--;
            try
            {
                if (!PushStock(d))
                {
                    res.FailCount++;
                    AppDb.BizStockMarkFail(d.No, d.FailMsg);
                }
                else res.OkCount++;
            }
            catch (Exception ex)
            {
                res.FailCount++;
                AppDb.BizStockMarkFail(d.No, Short(ex.Message));
            }
        }

        // 再收支（预算用完了就等下次 Flush，别硬撑把收支挤掉）
        foreach (var e in AppDb.BizFinanceNeedPush(budget))
        {
            if (budget <= 0) break;
            budget--;
            try
            {
                if (!PushFinance(e))
                {
                    res.FailCount++;
                    AppDb.BizFinanceMarkFail(e.No, e.FailMsg);
                }
                else res.OkCount++;
            }
            catch (Exception ex)
            {
                res.FailCount++;
                AppDb.BizFinanceMarkFail(e.No, Short(ex.Message));
            }
        }

        res.Ok = res.FailCount == 0;
        res.Msg = res.OkCount > 0
            ? $"已补传 {res.OkCount} 条" + (res.FailCount > 0 ? $"（{res.FailCount} 条待重试）" : "")
            : (res.FailCount > 0 ? "还有单据没传上后台，联网后会自动重试" : "没有待上传的单据");

        lock (Gate) Last = (res.OkCount, res.FailCount, res.Msg);
        return res;
    }

    /// <summary>启动时 / 手动同步时补传一次（不抛异常，失败只留排障信息）。</summary>
    public static void FlushQuiet()
    {
        try { Flush(); } catch { }
    }

    /// <summary>
    /// 人话描述待传量，如 "出入库 2 张 / 收支 1 笔待上传"；没有待传返回 ""。
    /// 状态栏徽标用，照 ProductUploader.Pending 的口径。
    /// </summary>
    public static string DescribePending()
    {
        try
        {
            var s = AppDb.BizStockPendingCount();
            var f = AppDb.BizFinancePendingCount();
            if (s == 0 && f == 0) return "";
            var parts = new List<string>();
            if (s > 0) parts.Add($"出入库 {s} 张");
            if (f > 0) parts.Add($"收支 {f} 笔");
            return string.Join(" / ", parts) + "待上传";
        }
        catch
        {
            return "";
        }
    }

    // ---------------- 内部 ----------------

    /// <summary>推一张出入库单（按三种情况选 submit / audit）。返回 true=后端已收（含 dup）。</summary>
    private static bool PushStock(StockBizDoc d)
    {
        // 情况 3：草稿早传过、后来本机审核了 → 走 audit，别再 submit（否则后台会当新草稿）
        if (d.Uploaded && d.DraftSynced && d.Status == "done")
        {
            var audit = Post("stock.php",
                "{\"action\":\"audit\",\"no\":" + J(d.No) + ",\"operator\":" + J(d.Operator) + "}");
            if (audit == null) { d.FailMsg = "后台返回的数据解析不了"; return false; }
            if (!audit.Ok && !audit.Dup) { d.FailMsg = audit.Msg ?? "后台拒绝了这次审核"; return false; }
            // 审核成功 → 终态；内部 Mark 会按 Status='done' 把 DraftSynced 归 0，不再被当成待补传
            AppDb.BizStockMarkUploaded(d.No, true);
            return true;
        }

        // 情况 1 / 2：草稿未传 或 离线已审未传 → 都走 submit，靠 status 字段区分
        var items = new StringBuilder("[");
        for (var i = 0; i < d.Lines.Count; i++)
        {
            var l = d.Lines[i];
            if (i > 0) items.Append(',');
            items.Append("{\"sku\":" + J(l.Sku)
                       + ",\"qty\":" + D(l.Qty)
                       + ",\"price_cents\":" + (int)Math.Round(l.Price * 100m, MidpointRounding.AwayFromZero)
                       + "}");
        }
        items.Append(']');

        var body = "{\"action\":\"submit\""
                 + ",\"no\":" + J(d.No)
                 + ",\"type\":" + J(d.Type)
                 + ",\"biz_type\":" + J(d.BizType)
                 + ",\"status\":" + J(d.Status)
                 + ",\"remark\":" + J(d.Remark)
                 + ",\"operator\":" + J(d.Operator)
                 + ",\"items\":" + items + "}";

        var resp = Post("stock.php", body);
        if (resp == null) { d.FailMsg = "后台返回的数据解析不了"; return false; }
        if (!resp.Ok && !resp.Dup) { d.FailMsg = resp.Msg ?? "后台拒绝了这次提交"; return false; }

        // 草稿提交成功 → draftSynced=true（等本机审核后走 audit）；
        // 已审提交成功 → draftSynced=false（终态，离线当场审核的那种）
        AppDb.BizStockMarkUploaded(d.No, d.Status == "draft");
        return true;
    }

    /// <summary>推一笔收支流水。返回 true=后端已收（含 dup）。</summary>
    private static bool PushFinance(FinanceEntry e)
    {
        var body = "{\"action\":\"submit\""
                 + ",\"no\":" + J(e.No)
                 + ",\"direction\":" + J(e.Direction)
                 + ",\"type_id\":" + e.TypeId
                 + ",\"type_name\":" + J(e.TypeName)
                 + ",\"amount_cents\":" + e.AmountCents
                 + ",\"method\":" + J(e.Method)
                 + ",\"method_name\":" + J(e.MethodName)
                 + ",\"remark\":" + J(e.Remark)
                 + ",\"operator\":" + J(e.Operator)
                 + ",\"status\":" + J(e.Status)
                 + ",\"biz_date\":" + J(e.BizDate) + "}";

        var resp = Post("finance.php", body);
        if (resp == null) { e.FailMsg = "后台返回的数据解析不了"; return false; }
        if (!resp.Ok && !resp.Dup) { e.FailMsg = resp.Msg ?? "后台拒绝了这次提交"; return false; }

        AppDb.BizFinanceMarkUploaded(e.No);
        return true;
    }

    /// <summary>POST 一次后台接口并返回解析后的响应（统一处理 404 HTML / 解析失败）。</summary>
    private static BizRespDto? Post(string file, string body)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, BackendAuth.Api(file));
        BackendAuth.Apply(req);
        req.Content = new StringContent(body, Encoding.UTF8, "application/json");

        var resp = Http.Send(req);
        var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

        // 404（后台还没上传带该接口的部署包）会返回一页 HTML → 解析必然失败，
        // 直接转成人话（照 ProductUploader.PostJson 的判定）
        if (!resp.IsSuccessStatusCode && txt.TrimStart().StartsWith("<"))
            throw new InvalidOperationException("后台还没有接口（HTTP " + (int)resp.StatusCode + "）：请先把新版后台部署包传上去");

        return JsonSerializer.Deserialize<BizRespDto>(txt, Json);
    }

    /// <summary>字符串按 JSON 字符串转义（带引号），避免名称里有引号/中文把报文弄坏。</summary>
    private static string J(string s) => JsonSerializer.Serialize(s ?? "");

    /// <summary>小数按固定文化（invariant）输出，避免德式系统等把小数点写成逗号导致后台解析失败。</summary>
    private static string D(decimal v) => v.ToString(CultureInfo.InvariantCulture);

    /// <summary>错误信息截断（照 ProductUploader.Short）。</summary>
    private static string Short(string s)
    {
        var t = (s ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
        return t.Length <= 60 ? t : t.Substring(0, 60) + "…";
    }
}

/* ---------------- 与 api/stock.php / api/finance.php 对应的响应报文 ---------------- */

internal sealed class BizRespDto
{
    [JsonPropertyName("ok")] public bool Ok { get; set; }
    [JsonPropertyName("msg")] public string? Msg { get; set; }
    /// <summary>后台说这单早收过了（幂等），按成功处理。</summary>
    [JsonPropertyName("dup")] public bool Dup { get; set; }
}
