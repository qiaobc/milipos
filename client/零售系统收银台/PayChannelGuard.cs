using MiLiCashier.Data;
using MiLiCashier.Payments;

namespace MiLiCashier;

/// <summary>
/// v1.2.3（需求方 2026-12-20）：通道就绪闸门 —— 一个付款方式能不能**真收到钱**，只在两处判断：
/// <list type="number">
///   <item>这格要不要走支付通道（聚合 / 银联）；</item>
///   <item>走通道时，本机到底有没有**能用的正式参数**。</item>
/// </list>
///
/// 为什么要单开一个类：以前判据散在 MainWindow.FilterChannelsLocal、MainWindow.StartPay、
/// PayDialog.FillChannelHint 三处，而且只看 <see cref="AppConfig.JuCaiFuReady"/>（商户号 + 密钥非空）。
/// 出厂 appsettings.json 带的是巨彩**文档测试参数**（dev.jucaishangfu.com + 测试商户号），
/// 这三处全都判成"已就绪" —— 收银员点一下「巨彩付」，界面显示收款成功、账单结算出票，
/// 但钱根本没到账。需求方实测到的就是这个。同样的坑还有「聪明付款」：后台付款方式里有这一项，
/// 客户端却压根没有它的对接实现，key 又不是 jucai，于是被当成聚合通道拿巨彩的参数去扣，
/// 结果一样是假成功。
///
/// 所以现在就绪 = ① 不走通道 → 可用；② 走通道 → 必须是**正式参数**、非模拟、且客户端确实接了这个通道。
/// 不满足的一律「未配置」：格子里明明白白标出来，点了只提示、绝不计账。
/// </summary>
public static class PayChannelGuard
{
    /// <summary>本机巨彩付能不能真扣款；不能时 why 是给收银员看的一句话。</summary>
    public static bool JuCaiFuUsable(out string why)
    {
        if (AppConfig.UseMock)
        {
            why = "本机现在开着「模拟支付」（appsettings.json 里 UseMock=true），扫码只会假装成功、不会真扣款；"
                + "请到「设置 → 移动支付」关掉模拟，或先用现金 / 会员余额收款";
            return false;
        }
        if (!AppConfig.JuCaiFuReady)
        {
            why = "本机还没填巨彩付商户参数（设置 → 移动支付），扫码收款用不了 —— 请更换其他付款方式";
            return false;
        }
        if (AppConfig.JuCaiFuIsTestGateway)
        {
            why = "本机巨彩付用的还是测试网关 / 测试商户号（dev.jucaishangfu.com），只能演示、不会真收钱 —— "
                + "请在「设置 → 移动支付」填正式商户号与密钥，或更换其他付款方式";
            return false;
        }
        why = "";
        return true;
    }

    /// <summary>
    /// 某个付款方式现在能不能用。
    /// <para>cash / 会员余额 / 太米积分 / 微信 / 支付宝（记录收款码）/ 代金券 / 自定义纯记账 → 可用。</para>
    /// <para>聚合类（巨彩付、银联云闪付）→ 看本机正式参数。</para>
    /// <para>聪明付款等「后台有、客户端没接」的通道 → 永远不可用。</para>
    /// </summary>
    public static bool Ready(PayChannel? ch, out string why)
    {
        why = "";
        if (ch == null) { why = "没选付款方式"; return false; }

        // 纯记账 / 本地扣减：不经过第三方网关，永远可用
        if (ch.IsCash || ch.IsBalance || ch.IsTaimi) return true;

        var key = (ch.Key ?? "").Trim().ToLowerInvariant();
        var b = ch.Builtin;

        /* ① v1.2.8（需求方 2026-12-20 复查）：后台说了"没启用"，就照后台。
           后台的 channel_ready=false 只可能来自 config_json 里写了 "enabled": false
           （见 pos-compat.service.ts 的 channelReady），也就是**后台明确停用了这条通道**，
           不是"后台没登记、不知道本机填了啥"。v1.2.7 把这条排到本机参数之后，
           等于后台停用的巨彩付被本机参数"救活"，后台管不住钱路 —— 现在改回后台优先。 */
        if (!(ch.ReadyFromBackend ?? ch.Ready))
        {
            why = string.IsNullOrWhiteSpace(ch.NotReadyWhy)
                ? $"「{ch.Name}」通道还没配好参数，请更换其他付款方式"
                : ch.NotReadyWhy;
            return false;
        }

        /* ② 聪明付款（萤火虫）v1.3.0：改成走**自家后台**（/api/payments/create → congming.channel.ts），
           不再直连、也不再"客户端没接就永远点不动"。
           它和巨彩的分工：巨彩参数在本机（直连），聪明付款的商户号/密钥在后台。
           所以判据换成「后台连得上吗」，参数齐不齐由服务端自己判，服务端会明确回 demo / PAYING / FAILED，
           —— 演示模式和支付中我们都按失败处理，绝不假成功。 */
        if (key.Contains("congming"))
        {
            if (!BackendAuth.Configured)
            {
                why = "「" + ch.Name + "」走后台通道，这台机现在没连上后台（未登录 / 后台地址为空）—— "
                    + "请先用现金或其他方式收款";
                return false;
            }
            why = "";
            return true;
        }

        // ③ 走巨彩网关的：本机必须填了正式参数（这是唯一真能收到钱的通道）
        var isJuCai = b == PayMethod.Aggregate || b == PayMethod.UnionPay
                      || key == "jucai" || key == "aggregate" || key == "unionpay" || key == "bank";
        if (isJuCai) return JuCaiFuUsable(out why);

        // ④ Kind=aggregate 但既不是巨彩也不是聪明付款：还没接的第三方聚合，一律不放行
        if (ch.IsAggregate)
        {
            why = "「" + ch.Name + "」通道还没配好支付参数，请更换其他付款方式";
            return false;
        }

        return true;   // 微信 / 支付宝 / 代金券 / 自定义纯记账
    }

    /// <summary>按内置枚举判（主界面快捷键、扫码枪这类入口手里只有枚举）。</summary>
    public static bool Ready(PayMethod method, out string why)
    {
        why = "";
        switch (method)
        {
            case PayMethod.Aggregate:
            case PayMethod.UnionPay:
                return JuCaiFuUsable(out why);
            case PayMethod.WeChat when !AppConfig.RecordPay.WeChat:
                why = "微信收款没开启：这是「记录收款码」方式，要在「设置 → 移动支付」里勾上才能用";
                return false;
            case PayMethod.AliPay when !AppConfig.RecordPay.AliPay:
                why = "支付宝收款没开启：这是「记录收款码」方式，要在「设置 → 移动支付」里勾上才能用";
                return false;
            default:
                return true;
        }
    }
}
