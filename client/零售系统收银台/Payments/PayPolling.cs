using System;

namespace MiLiCashier.Payments;

/// <summary>
/// 被扫支付的「查结果」节奏（纯逻辑，可单独单测）。
///
/// ★ 为什么要有这个类（2026-09-21 需求方反馈"支付过程中非常慢"）：
///   老写法是「下单成功后先硬等 5 秒，再每 5 秒查一次」——这是照抄文档里
///   "建议交易发起 5 秒后开始查询" 的字面意思。后果是：顾客秒付，收银台也要
///   傻等 5 秒才出"收款成功"；万一顾客 3 秒就付完了，我们第 6 秒才知道。
///   收银员看到的就是"扫完码界面卡着不动"。
///
///   改成阶梯节奏：首查 0.6 秒就开始，之后每档 +0.3 秒，涨到 4 秒封顶不再加。
///   被扫支付绝大多数在 1~3 秒内就出终态，靠前的高频查询直接把感知延迟砍掉约 4 秒；
///   而总时长仍约 91 秒，兜底能力一点没减（顾客慢慢输密码也等得住）。
///
/// 「快」的代价只是多几次查询请求，对通道无压力；「慢」的代价是收银台排队。
/// </summary>
public static class PayPolling
{
    /// <summary>最多查多少次（配合 <see cref="DelayMs"/>，总时长约 91 秒）。</summary>
    public const int MaxAttempts = 28;

    /// <summary>首次查询前等多久（毫秒）。</summary>
    public const int FirstDelayMs = 600;

    /// <summary>每档递增多少（毫秒）。</summary>
    public const int StepMs = 300;

    /// <summary>单次间隔上限（毫秒）：顾客一直在输密码时别一直高压查询。</summary>
    public const int MaxDelayMs = 4000;

    /// <summary>第 attempt 次查询（从 0 开始数）之前要等多久。</summary>
    public static int DelayMs(int attempt)
    {
        if (attempt < 0) attempt = 0;
        var ms = FirstDelayMs + attempt * StepMs;
        return ms > MaxDelayMs ? MaxDelayMs : ms;
    }

    /// <summary>把 <see cref="MaxAttempts"/> 次间隔全加起来的总时长（毫秒）= 兜底超时。</summary>
    public static int TotalTimeoutMs()
    {
        var total = 0;
        for (var i = 0; i < MaxAttempts; i++) total += DelayMs(i);
        return total;
    }
}
