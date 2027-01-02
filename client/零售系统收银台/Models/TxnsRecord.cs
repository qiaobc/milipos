namespace MiLiCashier.Models;

/// <summary>
/// 会员积分/余额流水单条记录（对应后台 pos_member_txn 表）。
/// PointsDelta = 本笔积分变动（正=得、负=扣、0 或 null=本笔不涉及积分）。
/// </summary>
public sealed class TxnsRecord
{
    public string Type { get; init; } = "";         // recharge / consume / refund / points / gift / level
    public string TypeLabel { get; init; } = "";     // 中文标签
    public int? PointsDelta { get; init; }           // null/0 = 本笔不涉及积分
    public int PointsAfter { get; init; }            // 变动后累计积分
    public decimal Amount { get; init; }             // 金额变动（元）
    public decimal BalanceAfter { get; init; }        // 变动后余额（元）
    public string OrderNo { get; init; } = "";
    public string Remark { get; init; } = "";
    public string Operator { get; init; } = "";
    public string CreatedAt { get; init; } = "";
}
