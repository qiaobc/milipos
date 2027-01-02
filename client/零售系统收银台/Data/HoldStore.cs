using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

namespace MiLiCashier.Models;

/// <summary>挂单快照里的一行（只存还原需要的字段，冗余字段一概不存）。</summary>
public sealed class HoldLine
{
    public string Sku { get; set; } = "";
    public string Barcode { get; set; } = "";
    public string Name { get; set; } = "";
    public string Unit { get; set; } = "";
    public decimal OrigPrice { get; set; }
    public decimal Price { get; set; }
    public decimal Qty { get; set; }
    public decimal LineDiscountPercent { get; set; } = 100m;

    /// <summary>
    /// 赠品来源（v1.0.106）："manual" = 收银员手工赠送；空 = 不是赠品。
    ///
    /// ★ 为什么必须挂进快照：手工赠送行是**真实出货的一件商品**，得挂单；
    ///   而它 Price=0 又完全靠这个标记才能被上报成 source=gift。
    ///   只存 Price=0 的话，取回来后它就变成一行"被改价到 0 的普通商品"，
    ///   上报时 source=sale + price=0 → 后端按零售价回退重算 → 应收虚高 → 整单被拒收。
    /// </summary>
    public string? GiftKind { get; set; }

    /// <summary>手工赠送前的单价（取单后继续点「赠」取消赠送时要恢复它）。</summary>
    public decimal PriceBeforeGift { get; set; }

    /// <summary>
    /// 兑奖行（v1.0.117）：单价是后台兑奖规则算出来的，取单后必须原样保住 ——
    ///   丢了就变成"0 元普通行"，上报 source=sale + price=0 → 后端按零售价回退 → 整单被拒收。
    ///   （兑奖买一赠一的 0 元行 OrigPrice 也是 0，老单兼容那条「OrigPrice&gt;0 且 Price&lt;=0
    ///   → manual」的规则认不出它，只能靠这一位。）
    /// </summary>
    public bool IsPrize { get; set; }
}

/// <summary>
/// 一单的完整快照：明细 + 整单折扣 + 挂着的会员。
///
/// ★ 只存"能原样还原"的东西，**不存 Subtotal/Total 之类的派生值** ——
///   那些一律由 Cart 重新算，避免快照里的金额和明细对不上（对不上就是账目事故）。
/// </summary>
public sealed class HoldSnapshot
{
    public string TicketNo { get; set; } = "";
    public decimal DiscountPercent { get; set; } = 100m;
    public string MemberCard { get; set; } = "";
    public string MemberName { get; set; } = "";
    public List<HoldLine> Lines { get; set; } = new();
}

/// <summary>
/// 挂单的快照编解码：Cart ↔ JSON 字符串。
///
/// 单独抽一个类（而不是塞进 MainWindow 里）有两个好处：
///   1. 编解码能单独跑测试 —— 挂单最怕的就是"取回来少一件/价格变了"，
///      这种错必须能在不启动界面的情况下验出来；
///   2. 以后挂单要同步到后台（多台收银机互相取单）时，改的是这里，界面不用动。
/// </summary>
public static class HoldStore
{
    private static readonly JsonSerializerOptions Json = new()
    {
        // 中文商品名直接可读，出问题时能用记事本打开 Payload 看明白
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    /// <summary>抓一份快照（挂单时调）。</summary>
    public static HoldSnapshot Capture(Cart cart, Member? member, string ticketNo)
    {
        var snap = new HoldSnapshot
        {
            TicketNo = ticketNo ?? "",
            DiscountPercent = cart.DiscountPercent,
            MemberCard = member?.CardNo ?? "",
            MemberName = member?.Name ?? "",
        };

        foreach (var l in cart.Lines)
        {
            if (l.IsGift) continue;   // 促销赠品行不挂单 —— 它由促销算出来，取单后 RefreshCart 会按当下促销重建

            // ★ 手工赠送行要挂单（它是真实出货的一件货），而且必须把赠送身份一起存下来，
            //   否则取回来就成了一行"改价到 0 的普通商品"，上报会被后端拒收（见 HoldLine.GiftKind）。
            var giftKind = l.GiftKind;
            var beforeGift = l.PriceBeforeGift;
            if (string.IsNullOrEmpty(giftKind) && l.Sku != Cart.ManualSku && l.Price <= 0m && l.OrigPrice > 0m)
            {
                // 兼容升级前挂下的单：那时还没有 gift_kind 标记，但
                // 「档案价 > 0 而成交价 = 0」只可能是赠送（改价填 0 一直是当赠品用的）。
                giftKind = "manual";
                beforeGift = l.OrigPrice;
            }

            snap.Lines.Add(new HoldLine
            {
                Sku = l.Sku ?? "",
                Barcode = l.Barcode ?? "",
                Name = l.Name ?? "",
                Unit = l.Unit ?? "",
                OrigPrice = l.OrigPrice,
                Price = l.Price,
                Qty = l.Qty,
                LineDiscountPercent = l.LineDiscountPercent,
                GiftKind = string.IsNullOrEmpty(giftKind) ? null : giftKind,
                PriceBeforeGift = beforeGift,
                IsPrize = l.IsPrize,
            });
        }
        return snap;
    }

    /// <summary>序列化成 JSON（存进 HeldOrders.Payload）。</summary>
    public static string Encode(HoldSnapshot snap) => JsonSerializer.Serialize(snap, Json);

    /// <summary>反序列化（读不出来返回 null，调用方给一句人话，别静默吞掉）。</summary>
    public static HoldSnapshot? Decode(string payload)
    {
        if (string.IsNullOrWhiteSpace(payload)) return null;
        try { return JsonSerializer.Deserialize<HoldSnapshot>(payload, Json); }
        catch { return null; }
    }

    /// <summary>
    /// 把快照还原进本单（取单时调）：**原样塞回**，不合并、不按档案价重算。
    ///
    /// 为什么必须原样：挂单前收银员可能改过价、打过单品折，
    /// 取单后按档案价重算等于把他改的价格悄悄改回去了 —— 那就是少收/多收钱。
    /// </summary>
    public static int Restore(Cart cart, HoldSnapshot snap)
    {
        var lines = snap.Lines.Select(h => new CartLine
        {
            Sku = h.Sku,
            Barcode = h.Barcode,
            Name = h.Name,
            Unit = h.Unit,
            OrigPrice = h.OrigPrice,
            Price = h.Price,
            Qty = h.Qty,
            LineDiscountPercent = h.LineDiscountPercent <= 0m ? 100m : h.LineDiscountPercent,
            // 赠送身份原样带回：漏掉它，取回来的赠送行就会被当成"改价到 0"的普通商品
            GiftKind = string.IsNullOrEmpty(h.GiftKind) ? null : h.GiftKind,
            PriceBeforeGift = h.PriceBeforeGift,
            // 兑奖身份同样原样带回（0 元兑奖行丢了它就会被后端拒收）
            IsPrize = h.IsPrize,
        }).ToList();

        cart.Restore(lines, snap.DiscountPercent <= 0m ? 100m : snap.DiscountPercent);
        return lines.Count;
    }
}
