using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MiLiCashier.Data;

/// <summary>一条后台下发的通知（调价 / 新品）。</summary>
public sealed class NoticeItem
{
    /// <summary>业务号（形如 N20260922153001），递增，用来判"是不是新的"。</summary>
    public string Id = "";

    /// <summary>price=调价 / new=新品 / 其他。</summary>
    public string Type = "";

    public string Title = "";
    public string Body = "";

    /// <summary>后台给的时间文本（已格式化）。</summary>
    public string Time = "";

    /// <summary>前台按它上色：amber=调价（橙）/ blue=新品（蓝）/ gray=其他。</summary>
    public string Color = "gray";

    /// <summary>是不是比"上次已读"更新。</summary>
    public bool Unread;
}

/// <summary>拉取结果（状态栏/自检用）。</summary>
public sealed class NoticeResult
{
    public bool Ok;
    public string Msg = "";
    public int Count;
    public int Unread;
}

/// <summary>
/// 后台消息通知的本地读取口（v111 新增）。
///
/// 需求方原话：「消息通知，后台做了调价，新品，同步下发收银台，标记数字，点开看下简介，
///   比如新增某某商品 XX 条，请注意查收。某某商品调价，现价 XX 元（颜色突出）」。
///
/// 设计上守两条底线：
///   ① **绝不能因为拉不到通知就让收银台不好用** —— 网络失败一律静默，保留上一次的列表，
///      未读数归 0 而不是报错；
///   ② "已读到哪"存在本机（AppDb.Meta 的 notice_seen），**不依赖设置文件**——
///      换一次设置文件不该把已读状态洗掉，否则铃铛上的红点会莫名其妙又冒出来。
/// </summary>
public static class NoticeStore
{
    private const string KSeen = "notice_seen";

    /// <summary>当前未读条数（主界面铃铛角标读它）。</summary>
    public static int Unread { get; private set; }

    /// <summary>最近拉到的通知列表（新的在前）。</summary>
    public static List<NoticeItem> Items { get; private set; } = new();

    /// <summary>上一次拉取的人话结果（失败也填，供状态栏/自检看）。</summary>
    public static string LastMsg { get; private set; } = "";

    /// <summary>上次已读到的业务号。</summary>
    public static string SeenId => AppDb.MetaGet(KSeen, "");

    /// <summary>
    /// 从后台拉一次。失败时不抛异常，只把 Msg 填上人话，列表与未读数保持上一次的状态。
    /// </summary>
    public static NoticeResult Refresh()
    {
        var res = new NoticeResult();

        if (!BackendAuth.Configured)
        {
            res.Msg = "还没连接后台，通知暂不可用";
            LastMsg = res.Msg;
            return res;
        }

        // SupermarketERP 暂无消息通知端点：直接当「暂无新通知」处理，
        // 不发一个必定 404 的请求（否则同步弹窗/定时器会不停报「接口不存在」）。
        res.Ok = true;
        res.Count = 0;
        res.Unread = 0;
        Items = new List<NoticeItem>();
        Unread = 0;
        res.Msg = "ERP 后台暂无消息通知";
        LastMsg = res.Msg;
        return res;
    }

    /// <summary>静默刷新：不抛异常，失败就当没事（主界面定时器走这个）。</summary>
    public static void RefreshQuiet()
    {
        try { Refresh(); } catch { }
    }

    /// <summary>
    /// 全部标记已读：把当前列表里最大的业务号写成本机"已读到哪"。
    /// 列表为空时不改写 —— 免得后台一条都没推就把 seen 冲掉。
    /// </summary>
    public static void MarkAllRead()
    {
        try
        {
            var max = SeenId;
            foreach (var it in Items)
                if (string.CompareOrdinal(it.Id, max) > 0) max = it.Id;

            if (Items.Count > 0 && max.Length > 0) AppDb.MetaSet(KSeen, max);
            foreach (var it in Items) it.Unread = false;
            Unread = 0;
        }
        catch { }
    }

    private static string Short(string s)
    {
        var t = (s ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
        return t.Length <= 60 ? t : t.Substring(0, 60) + "…";
    }
}

/* ---------------- 与 api/notice.php?action=list 对应的报文 ---------------- */

internal sealed class NoticeRespDto
{
    [JsonPropertyName("ok")] public bool Ok { get; set; }
    [JsonPropertyName("msg")] public string? Msg { get; set; }
    [JsonPropertyName("data")] public NoticeDataDto? Data { get; set; }
}

internal sealed class NoticeDataDto
{
    [JsonPropertyName("items")] public List<NoticeItemDto>? Items { get; set; }
    [JsonPropertyName("unread")] public int Unread { get; set; }
}

internal sealed class NoticeItemDto
{
    [JsonPropertyName("id")] public string? Id { get; set; }
    [JsonPropertyName("type")] public string? Type { get; set; }
    [JsonPropertyName("title")] public string? Title { get; set; }
    [JsonPropertyName("body")] public string? Body { get; set; }
    [JsonPropertyName("time")] public string? Time { get; set; }
    [JsonPropertyName("color")] public string? Color { get; set; }
}
