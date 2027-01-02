using System;
using System.Collections.Generic;

namespace MiLiCashier.Models;

/// <summary>
/// 挂单（暂存单）—— 收银员把「还没收钱的这一单」整单挪到一边，先给后面排队的顾客结账，
/// 回头再取回来接着收。
///
/// 为什么存本机库而不是只放内存里：
///   挂单最常见的场景恰恰是"店里正忙"，这时候收银机断电、死机、被误关的概率都最高。
///   只放内存 → 一重启整单商品就没了，收银员只能凭记忆重录。所以必须落 SQLite。
///
/// 与「收款记录」的区别：挂单**没有收钱**，不进 PaymentRecords、不上报后台，
/// 所以配置基线清理（见 ConfigBaseline）会连带清掉基线之前的挂单 —— 那也是调试期的脏数据。
/// </summary>
public sealed class HeldOrder
{
    public int Id { get; set; }

    /// <summary>挂单号（HG + 时间戳 + 随机），取单/删单的幂等键。</summary>
    public string HoldNo { get; set; } = "";

    /// <summary>挂单当时本单的小票号（还没收款，多半是空的）；取单后接着用它，保证一单一个号。</summary>
    public string TicketNo { get; set; } = "";

    /// <summary>挂单时挂着的会员卡号（没有则空）。</summary>
    public string MemberCard { get; set; } = "";

    public string MemberName { get; set; } = "";

    /// <summary>件数合计（给列表显示用，真正的明细在 Payload 里）。</summary>
    public decimal ItemCount { get; set; }

    /// <summary>挂单时的应收合计（含整单折扣）。</summary>
    public decimal Total { get; set; }

    /// <summary>整单快照 JSON（明细 + 折扣 + 会员），取单时原样还原。</summary>
    public string Payload { get; set; } = "";

    public string CreatedAt { get; set; } = "";

    /// <summary>备注（自动生成，如"3 件商品"），列表上给人看。</summary>
    public string Remark { get; set; } = "";

    /// <summary>挂单时刻 HH:mm（今天）或 MM-dd HH:mm（隔天）—— 隔夜单必须能看出来。</summary>
    public string TimeText
    {
        get
        {
            if (!DateTime.TryParse(CreatedAt, out var t)) return CreatedAt;
            return t.Date == DateTime.Today
                ? t.ToString("HH:mm")
                : t.ToString("MM-dd HH:mm");
        }
    }

    /// <summary>隔夜的挂单要标出来（当天挂的没标记）。</summary>
    public bool IsYesterday
    {
        get
        {
            if (!DateTime.TryParse(CreatedAt, out var t)) return false;
            return t.Date != DateTime.Today;
        }
    }

    public string MemberText => MemberCard.Length == 0 ? "无会员" : (MemberName.Length > 0 ? MemberName : MemberCard);

    public string SummaryText => ItemCount.ToString("0.###") + " 件 · ￥" + Total.ToString("0.00");

    /// <summary>列表主行："14:32　3.000 件 · ￥25.50"。</summary>
    public string TitleText => TimeText + "　　" + SummaryText;

    /// <summary>列表副行：小票号 / 会员 / 备注。</summary>
    public string SubText
    {
        get
        {
            var parts = new List<string>();
            if (MemberCard.Length > 0) parts.Add("会员 " + MemberText);
            if (TicketNo.Length > 0) parts.Add("票号 " + TicketNo);
            if (IsYesterday) parts.Add("隔夜单，请先核对");
            if (parts.Count == 0) parts.Add("（无会员）");
            return string.Join("　·　", parts);
        }
    }
}
