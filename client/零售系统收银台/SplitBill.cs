using System;
using System.Collections.Generic;

namespace MiLiCashier;

/// <summary>
/// 拆分收款单（一单分几次收）。
/// 场景：顾客现金不够，先给一部分现金，剩余用微信 / 支付宝 / 现金再付 —— 每收到一笔就记一笔，
/// 本单所有收款记录共用同一个 SplitGroup（拆分组号），便于对账时看出「这几笔是同一单」。
///
/// 只有【现金】可以只收一部分；其它支付方式按剩余金额整笔收（不允许拆分）。
/// 本类只做纯计算，不碰界面与数据库，便于单独验证。
/// </summary>
public sealed class SplitBill
{
    private readonly List<decimal> _parts = new();

    /// <summary>拆分组号；空 = 当前这单还是一次性收款。</summary>
    public string GroupNo { get; private set; } = "";

    /// <summary>本单最初的应收金额。</summary>
    public decimal OriginalDue { get; private set; }

    /// <summary>本单已收合计。</summary>
    public decimal Paid { get; private set; }

    /// <summary>剩余待收（不会为负：多收了就是 0）。</summary>
    public decimal Remaining
    {
        get
        {
            var rest = OriginalDue - Paid;
            return rest > 0m ? rest : 0m;
        }
    }

    /// <summary>是否处于拆分状态（已经收过至少一笔部分款）。</summary>
    public bool Active => GroupNo.Length > 0 && Remaining > 0m;

    /// <summary>已收笔数。</summary>
    public int Parts => _parts.Count;

    /// <summary>各笔金额快照（用于界面提示）。</summary>
    public IReadOnlyList<decimal> PartAmounts => _parts;

    /// <summary>开始一张新单（一次性收款：不产生拆分组号）。</summary>
    public void Begin(decimal due)
    {
        GroupNo     = "";
        OriginalDue = due > 0m ? due : 0m;
        Paid        = 0m;
        _parts.Clear();
    }

    /// <summary>
    /// 记一笔【部分】收款：第一笔部分款时才生成拆分组号（一次性付款的单子保持没有组号，行为与以前一致）。
    /// 返回本单的拆分组号（非部分收款时返回空串）。
    /// </summary>
    public string AddPartial(decimal amount)
    {
        if (amount <= 0m) return "";
        // 兜底：万一没登记过应收，就以本笔为整单金额，避免算出负数剩余
        if (OriginalDue <= 0m) OriginalDue = amount;
        if (GroupNo.Length == 0) GroupNo = NewGroupNo();
        _parts.Add(amount);
        Paid += amount;
        return GroupNo;
    }

    /// <summary>记一笔【收齐剩余】的收款（可能是现金整笔、也可能是微信等按剩余金额整笔收）。</summary>
    public void AddFull(decimal amount)
    {
        if (amount <= 0m) return;
        _parts.Add(amount);
        Paid += amount;
    }

    /// <summary>整单是否已收齐。</summary>
    public bool IsSettled => OriginalDue > 0m && Paid >= OriginalDue;

    /// <summary>
    /// 收银员在拆分过程中手动改了金额区 → 金额区就是「剩余待收」，据此把本单应收跟着改掉
    /// （等价于「这一单还要收这么多」）。传入当前剩余，应收 = 已收 + 剩余。
    /// </summary>
    public void AdjustRemaining(decimal remaining)
    {
        if (remaining <= 0m) return;
        OriginalDue = Paid + remaining;
    }

    /// <summary>收齐后的对账文案，如「现金 60.00 + 微信 40.00 = 100.00」。</summary>
    public string PartsText(IReadOnlyList<string> labels)
    {
        var sb = new System.Text.StringBuilder();
        for (int i = 0; i < _parts.Count; i++)
        {
            if (i > 0) sb.Append(" + ");
            var lb = i < labels.Count ? labels[i] : "";
            sb.Append(lb.Length > 0 ? lb + " " : "").Append(_parts[i].ToString("0.00"));
        }
        return sb.ToString();
    }

    /// <summary>清空本单状态（已记账的收款记录不受影响）。</summary>
    public void Reset()
    {
        GroupNo     = "";
        OriginalDue = 0m;
        Paid        = 0m;
        _parts.Clear();
    }

    /// <summary>生成拆分组号（与订单号同一套格式，便于人眼识别）。</summary>
    private static string NewGroupNo() =>
        "ML" + DateTime.Now.ToString("yyyyMMddHHmmss") + new Random().Next(1000, 9999);
}
