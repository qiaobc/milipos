using System;

namespace MiLiCashier.Models;

/// <summary>
/// 收款记录（本地落库，便于对账与退款）。
/// OrderNo 即商户订单号，是发给巨彩付网关、也是退款时使用的唯一标识。
/// </summary>
public class PaymentRecord
{
    public int Id { get; set; }
    public string OrderNo { get; set; } = "";       // 商户订单号（退款主键）
    public string TransactionId { get; set; } = ""; // 渠道交易流水号（网关返回）
    public decimal Amount { get; set; }             // 金额（元）
    public string Method { get; set; } = "";        // 微信/支付宝/银联云闪付/聚合收款/会员余额
    public string Channel { get; set; } = "";       // 巨彩付 / 会员余额 / 模拟
    public string Status { get; set; } = "";        // 支付中 / 成功 / 失败 / 已退款
    public string MemberCard { get; set; } = "";    // 会员卡号（若有）
    public string MemberName { get; set; } = "";    // 会员姓名（若有）
    public string CreatedAt { get; set; } = "";     // 创建时间 yyyy-MM-dd HH:mm:ss
    public string UpdatedAt { get; set; } = "";     // 最后更新时间
    public string Remark { get; set; } = "";        // 备注（失败原因 / 退款说明等）
    public string SplitGroup { get; set; } = "";    // 拆分组号（同一单分几次收时共用；一次性收款为空）
    public string TicketNo { get; set; } = "";      // 本单小票号（v72）；用它去 SaleItems 查"这一单卖了哪些商品"

    /// <summary>
    /// 已退金额（v1.5.4）：单品退一次只退一部分，钱要一笔笔累加，
    /// 累计到等于 Amount 才算整单退完（Status 才改成「已退款」）。
    /// 老库没这列，AppDb 打开库时会自动补。
    /// </summary>
    public decimal RefundedAmt { get; set; }

    /// <summary>还能退多少（= 金额 - 已退）。</summary>
    public decimal Refundable => Math.Max(0m, Amount - RefundedAmt);
}
