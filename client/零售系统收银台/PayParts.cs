using System;

namespace MiLiCashier;

/// <summary>
/// 一笔付款（v111 新增）。
///
/// 需求方原话：「已付金额支持多行显示，比如售价 10 元，现金付款 1 元，记录一行，
///   现金付款 2 元，记录一行，待付区域动态刷新。直到付款金额大等于结算金额。
///   拆分付款就没有用，删除。」
///
/// 也就是说：一笔单可以分几次付，**每次付都要在结算窗里留一行记录**，
/// 而不是像 v111 之前那样「收了一部分 → 关窗 → 回主界面 → 再收一次」（那套叫拆分收款，
/// 界面上容易让人以为收完了，需求方说没用了）。
///
/// ★ 这个类型被三处共用，所以放在公共文件里、**不要挪到某个窗口的 cs 里**：
///   ① 结算窗 CheckoutDialog —— 逐笔记录、撤销某笔；
///   ② 小票 ReceiptPrinter —— 明细模板要把每一笔都印出来，交班对账才一眼对得上；
///   ③ 主界面 —— 拼小票数据、上报后台（后台按「一单多笔支付」记 pos_order_pay）。
/// </summary>
public sealed class PayPart
{
    /// <summary>付款方式（现金 / 微信 / 会员余额 …）。</summary>
    public string Method { get; init; } = "";

    /// <summary>给中文界面的名字（现金 / 巨彩付 / 微信 …）。</summary>
    public string Name { get; init; } = "";

    /// <summary>这一笔的金额。</summary>
    public decimal Amount { get; init; }

    /// <summary>
    /// v1.0.35 多币种：这一笔的**外币原币金额**（人民币笔为 0）。
    /// <see cref="Amount"/> 永远是折成人民币后的入账金额 —— 账目一律人民币，外币只作展示留痕。
    /// 例：收 2 美元（汇率 7.00）→ Foreign = 2.00、Symbol = "$"、Amount = 14.00。
    /// </summary>
    public decimal Foreign { get; init; }

    /// <summary>外币符号（人民币笔为空串）。</summary>
    public string Symbol { get; init; } = "";

    /// <summary>这一笔的时间（HH:mm，小票上按笔显示，对账时能看出分几次付的）。</summary>
    public string Time { get; init; } = "";

    /// <summary>
    /// v1.0.118：这一笔关联的顾客手机号（目前只有太米积分用）。
    /// 上报后台时会带在 payments[].phone 里 —— 太米靠它找人扣分；
    /// 万一扣分失败，后台订单备注也会写这个号，能人工补扣。
    /// </summary>
    public string Phone { get; init; } = "";

    /// <summary>这一笔是不是外币收款（展示 / 自检用）。</summary>
    public bool IsForeign => Foreign > 0m && !string.IsNullOrEmpty(Symbol);

    /// <summary>
    /// 展示串：外币笔写成「美元 $2.00(¥14.00)」，让收银员一眼看出收的是外币、入账多少人民币；
    /// 人民币笔就是原来的「现金 14.00」。小票明细也走它，所以别塞换行。
    /// </summary>
    public override string ToString()
        => IsForeign ? $"{Name} {Symbol}{Foreign:0.00}(¥{Amount:0.00})" : $"{Name} {Amount:0.00}";
}
