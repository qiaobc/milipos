using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using MiLiCashier.Data;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>
/// 促销算出来的一条**赠品**（额外送给顾客的商品，金额恒为 0，在购物车里单独成行）。
///
/// ★ 与"特价"的根本区别：特价是**改钱**（把某一件卖便宜了），买赠是**加货**
///   （照原价收钱、额外多给一件）—— 买 2 赠 1 是"付 2 件钱、拿 3 件"，
///   跟"买 2 付 1"（免单）不是一回事，千万别混。
/// </summary>
public sealed class PromoGift
{
    public string Sku = "";
    public string Barcode = "";
    public string Name = "";
    public string Unit = "";
    public int CatId;

    /// <summary>赠送件数（&gt; 0）。</summary>
    public decimal Qty;

    /// <summary>是哪条促销单送的（提示文案要用）。</summary>
    public string BillNo = "";
    public string BillName = "";
}

/// <summary>一条命中的促销（界面上"本单享受了哪些活动"用它列出来）。</summary>
public sealed class PromoHit
{
    public string BillNo = "";
    public string Name   = "";
    public string Mode   = "";
    public string Tag    = "";

    /// <summary>这条促销共优惠了多少钱（元）。</summary>
    public decimal Cut;

    /// <summary>文字说明（赠品/赠券这类不直接改金额的，写在这里）。</summary>
    public List<string> Notes = new();
}

/// <summary>促销计算结果（纯数据，不改购物车）。</summary>
public sealed class PromoResult
{
    /// <summary>行号 → 该行优惠金额（元，≥0）。</summary>
    public Dictionary<int, decimal> LineCuts = new();

    /// <summary>行号 → 显示标签（"特价" / "9折" / "满减"）。</summary>
    public Dictionary<int, string> LineTags = new();

    /// <summary>整单减现合计（元）。</summary>
    public decimal OrderCut;

    /// <summary>整单促销说明（"满 500 减 50"）。</summary>
    public string OrderNote = "";

    /// <summary>命中的促销（按优惠额从大到小）。</summary>
    public List<PromoHit> Hits = new();

    /// <summary>给收银员看的提示（赠品 / 赠券这类不自动改金额的）。</summary>
    public List<string> Alerts = new();

    /// <summary>
    /// 本单要赠送的商品（金额 0，单独成行）。
    /// 由 <see cref="PromoEngine.Apply"/> 写进购物车 —— <see cref="Calc"/> 本身仍然只算不改。
    /// </summary>
    public List<PromoGift> Gifts = new();

    /// <summary>本单总共省了多少钱。</summary>
    public decimal Saved => decimal.Round(LineCuts.Values.Sum() + OrderCut, 2, MidpointRounding.AwayFromZero);

    public bool Any => LineCuts.Count > 0 || OrderCut > 0 || Alerts.Count > 0;
}

/// <summary>
/// 促销计算引擎（v1.0.67）—— 把后台录的促销单变成收银台上的真金白银。
///
/// 覆盖范围 = <c>inc/promo_mode.php</c> 里标了 <c>live = true</c> 的模式：
///   行级（改某几行金额）：price_item 指定特价 / price_multi 逢倍数特价 /
///                        disc_item 指定折扣
///   整单级（改整单金额）：disc_amount 满额折扣 / cut_amount 满额减现 / cut_qty 满件减现
///   提示级（不改金额，只提醒收银员）：gift_amount 满额赠送 / cpon_amount 满额赠券 / cpon_qty 满件赠券
/// 其余 9 种（组合特价、按供应商折扣、换购、抓堆…）后台能录能审，收银台暂不执行 ——
/// 界面上标「待支持」，不会算错钱。
///
/// ── 三条铁律 ─────────────────────────────────────────────
///   ① **纯函数**：只读购物车、只返回结果，绝不自己动 Cart —— 谁调用谁决定要不要落。
///      这样"改价 / 删行 / 换数量"之后重算，不会留下叠加上一次的脏值。
///   ② **同一行只享受一条促销**（取优惠最大的那条）—— 促销不叠加，
///      否则"满 500 减 50"遇上"9 折"会算成 500×0.9-50，越算越亏，收银员也说不清。
///   ③ **优惠绝不超过商品金额**（结果一律 clamp 到 ≥0）—— 宁可少减，不能算出负数。
/// </summary>
public static class PromoEngine
{
    /// <summary>算一遍（不改购物车）。</summary>
    public static PromoResult Calc(Cart cart, DateTime? now = null)
    {
        var res = new PromoResult();
        if (cart == null || cart.IsEmpty) return res;

        var bills = PromoStore.Bills;
        if (bills == null || bills.Count == 0) return res;

        var t = now ?? DateTime.Now;

        // 同一行被多条命中时，保留优惠最大的那条（含是哪条单带来的）
        var bestLine = new Dictionary<int, (decimal Cut, PromoBill Bill, string Tag)>();
        // 整单减现：取最大的一条
        decimal bestOrderCut = 0m;
        PromoBill? bestOrderBill = null;
        var alerts = new List<string>();
        var alertSeen = new HashSet<string>(StringComparer.Ordinal);
        // 赠品行：同一行被多条买赠命中时取"送得最多"的那条（不叠加，同铁律②）
        var bestGift = new Dictionary<int, PromoGift>();

        // 优先级高的先算，但最终仍按"优惠最大"择优 —— 优先级用于同额时先入为主
        foreach (var b in bills.OrderByDescending(x => x.Priority).ThenByDescending(x => x.Id))
        {
            if (b == null) continue;
            if (!PromoStore.ActiveNow(b, t)) continue;   // 缓存里的过期单，本地再拦一道

            var lines = ScopeLines(b, cart);
            var mode  = (b.Mode ?? "").Trim();

            switch (mode)
            {
                /* ---------- 行级：指定商品特价 ---------- */
                case "price_item":
                {
                    foreach (var l in lines)
                    {
                        var unit = PromoUnitPrice(b, l);
                        if (unit == null) continue;                 // 没设价 → 这条对本品无意义
                        var cut = LineCutByUnit(l, unit.Value);
                        PutLine(bestLine, l, cut, b, "特价");
                    }
                    break;
                }

                /* ---------- 行级：逢倍数特价（买 N 件，其中一件特价）---------- */
                case "price_multi":
                {
                    var mult = b.Num("multiple");
                    if (mult <= 0) mult = 2;
                    foreach (var l in lines)
                    {
                        var unit = PromoUnitPrice(b, l);
                        if (unit == null) continue;                 // 没设价 → 跳过（0 元是"免费"，要算）
                        var hitQty = Math.Floor(l.Qty / mult);           // 能享受几次特价
                        if (hitQty <= 0) continue;
                        var diff = l.Price - unit.Value;                  // 每享受一次省多少
                        if (diff <= 0m) continue;
                        var cut = decimal.Round(diff * (decimal)hitQty * l.LineDiscountPercent / 100m, 2, MidpointRounding.AwayFromZero);
                        PutLine(bestLine, l, cut, b, "特价");
                    }
                    break;
                }

                /* ---------- 行级：指定折扣 ---------- */
                case "disc_item":
                {
                    var rate = b.Num("rate");
                    if (rate <= 0 || rate >= 100) break;
                    var pct = rate / 100m;
                    foreach (var l in lines)
                    {
                        var cut = decimal.Round(l.Amount * (1m - pct), 2, MidpointRounding.AwayFromZero);
                        PutLine(bestLine, l, cut, b, ZheText(rate));
                    }
                    break;
                }

                /* ---------- 整单级：满额折扣 ---------- */
                case "disc_amount":
                {
                    var full = b.Money("full");
                    var rate = b.Num("rate");
                    if (rate <= 0 || rate >= 100) break;
                    if (cart.Subtotal + 0.0001m < full) break;
                    var cut = decimal.Round(cart.Subtotal * (1m - rate / 100m), 2, MidpointRounding.AwayFromZero);
                    if (cut > bestOrderCut) { bestOrderCut = cut; bestOrderBill = b; }
                    break;
                }

                /* ---------- 整单级：满额减现 ---------- */
                case "cut_amount":
                {
                    var full = b.Money("full");
                    var cut  = b.Money("cut");
                    if (full <= 0m || cut <= 0m) break;
                    if (cart.Subtotal + 0.0001m < full) break;
                    if (cut > bestOrderCut) { bestOrderCut = cut; bestOrderBill = b; }
                    break;
                }

                /* ---------- 整单级：满件减现 ---------- */
                case "cut_qty":
                {
                    var minQty = b.Num("min_qty");
                    var cut    = b.Money("cut");
                    if (minQty <= 0 || cut <= 0m) break;
                    if (cart.TotalQty + 0.0001m < minQty) break;
                    if (cut > bestOrderCut) { bestOrderCut = cut; bestOrderBill = b; }
                    break;
                }

                /* ---------- 赠送级：买 N 件赠 M 件（同款，额外加货、金额 0）---------- */
                case "gift_buy":
                {
                    var buyN  = b.Num("buy_n");
                    var freeM = b.Num("free_m");
                    if (buyN <= 0 || freeM <= 0) break;
                    foreach (var l in lines)
                    {
                        // 顾客明确不要这件赠品（收银员取消过）→ 不再算出来
                        if (cart.IsGiftOptedOut(l.Sku, l.Name)) continue;
                        var times = Math.Floor(l.Qty / buyN);          // 满了几轮（买 5 件、每轮 2 件 → 2 轮）
                        if (times <= 0) continue;
                        var gq = decimal.Round((decimal)times * freeM, 3, MidpointRounding.AwayFromZero);
                        if (gq <= 0m) continue;
                        if (bestGift.TryGetValue(l.Id, out var old) && old.Qty >= gq) continue;
                        bestGift[l.Id] = new PromoGift
                        {
                            Sku = l.Sku, Barcode = l.Barcode, Name = l.Name, Unit = l.Unit,
                            CatId = l.CatId, Qty = gq,
                            BillNo = b.No ?? "", BillName = b.Name ?? "",
                        };
                    }
                    break;
                }

                /* ---------- 提示级：满额赠送 / 赠券（不改金额，提醒收银员）---------- */
                case "gift_amount":
                {
                    var full = b.Money("full");
                    if (full <= 0m || cart.Subtotal + 0.0001m < full) break;
                    var txt = "满 " + full.ToString("0.##") + " 元赠品：" + GiftText(b);
                    AddAlert(alerts, alertSeen, txt);
                    break;
                }
                case "cpon_amount":
                {
                    var full = b.Money("full");
                    if (full <= 0m || cart.Subtotal + 0.0001m < full) break;
                    var txt = "满 " + full.ToString("0.##") + " 元赠券：" + CouponText(b);
                    AddAlert(alerts, alertSeen, txt);
                    break;
                }
                case "cpon_qty":
                {
                    var minQty = b.Num("min_qty");
                    if (minQty <= 0 || cart.TotalQty + 0.0001m < minQty) break;
                    var txt = "满 " + minQty + " 件赠券：" + CouponText(b);
                    AddAlert(alerts, alertSeen, txt);
                    break;
                }

                default:
                    // 其余模式（待支持）：不参与计算，老老实实不动钱
                    break;
            }
        }

        /* ---------- 汇总 ---------- */
        var hits = new Dictionary<string, PromoHit>(StringComparer.Ordinal);

        foreach (var kv in bestLine)
        {
            if (kv.Value.Cut <= 0m) continue;
            res.LineCuts[kv.Key] = decimal.Round(kv.Value.Cut, 2, MidpointRounding.AwayFromZero);
            res.LineTags[kv.Key] = kv.Value.Tag;
            var h = HitOf(hits, kv.Value.Bill);
            h.Cut += kv.Value.Cut;
        }

        if (bestOrderCut > 0m && bestOrderBill != null)
        {
            // 整单减现不能超过（小计 − 行级优惠）
            var lineSum = res.LineCuts.Values.Sum();
            var room = cart.Subtotal - lineSum;
            if (room < 0m) room = 0m;
            res.OrderCut = decimal.Round(Math.Min(bestOrderCut, room), 2, MidpointRounding.AwayFromZero);
            res.OrderNote = OrderNoteText(bestOrderBill, res.OrderCut);
            var h = HitOf(hits, bestOrderBill);
            h.Cut += res.OrderCut;
        }

        // 赠品：交给 Apply 落成购物车里的赠品行（金额 0），并给收银员一句提示
        if (bestGift.Count > 0)
        {
            res.Gifts = bestGift.Values.OrderBy(g => g.Sku, StringComparer.Ordinal).ToList();
            foreach (var g in res.Gifts)
            {
                AddAlert(alerts, alertSeen,
                    (string.IsNullOrWhiteSpace(g.BillName) ? "赠品" : g.BillName)
                    + "：赠 " + (string.IsNullOrWhiteSpace(g.Name) ? g.Sku : g.Name)
                    + " ×" + Num.Fmt(g.Qty));
            }
        }

        res.Hits  = hits.Values.Where(h => h.Cut > 0m).OrderByDescending(h => h.Cut).ToList();
        res.Alerts = alerts;
        return res;
    }

    /// <summary>
    /// 算一遍并把结果落到购物车上（MainWindow 用这个）。
    ///
    /// ★ 先 <see cref="Cart.ClearGifts"/> 撤掉上一轮的赠品行再算 ——
    ///   否则赠品行会被当成普通商品，参与满件减现 / 买赠自己的件数统计（越算越多）。
    /// </summary>
    public static PromoResult Apply(Cart cart, DateTime? now = null)
    {
        if (cart == null) return new PromoResult();

        cart.ClearGifts();
        var r = Calc(cart, now);
        // 离线本地引擎拿不到服务端的促销类型，按标签粗盖一枚：特价「特」、折扣「折」、
        // 满减「减」、满赠「赠」、换购「换」、赠券「券」，会员价「会」
        var stamps = new Dictionary<int, string>();
        foreach (var kv in r.LineTags)
        {
            var tag = kv.Value ?? "";
            if (tag.Length == 0) continue;
            stamps[kv.Key] = tag.Contains("特价") ? "特"
                : tag.Contains("折扣") ? "折"
                : tag.Contains("减") ? "减"
                : tag.Contains("赠券") ? "券"
                : tag.Contains("赠") ? "赠"
                : tag.Contains("换") ? "换"
                : tag.Contains("会员") ? "会"
                : "促";
        }
        cart.SetPromoCuts(r.LineCuts, r.LineTags, r.OrderCut, BuildNote(r), stamps);
        cart.SetGiftLines(r.Gifts);
        return r;
    }

    /// <summary>清掉购物车上的促销痕迹（促销全停用 / 结算完成后）。</summary>
    public static void Clear(Cart cart) => cart.SetPromoCuts(null, null, 0m, "", null);

    /* ==================================================================
     *  v3：ERP 服务端权威试算落地（替代本地 PromoBill 引擎，防算错钱）
     * ================================================================== */

    /// <summary>
    /// 把购物车行整理成 ERP 试算入参，并算出本轮购物车指纹（用于判断「要不要再联网试算」）。
    /// 手动金额行 / 赠品行不进试算；本地没有 ERP 商品主键(sku_id) 的行也跳过（没法定位商品）。
    /// </summary>
    public static List<PromoCalcItem> BuildErpItems(Cart cart, out string sig)
    {
        var items = new List<PromoCalcItem>();
        var sb = new StringBuilder();
        if (cart != null)
        {
            foreach (var l in cart.Lines)
            {
                if (l.IsGift || l.IsPrize || l.Sku == Cart.ManualSku) continue;
                var prod = AppDb.ProductGet(l.Sku);
                long skuId = prod != null ? prod.SkuId : 0L;
                sb.Append(l.Id).Append(':').Append(skuId).Append(':')
                  .Append(l.Qty.ToString("0.###")).Append(':').Append(l.Price.ToString("0.##")).Append(':')
                  .Append(l.LineDiscountPercent.ToString("0.##")).Append('|');
                if (skuId > 0)
                    items.Add(new PromoCalcItem
                    {
                        ClientId = l.Id,
                        SkuId = skuId,
                        Qty = l.Qty,
                        Price = l.Price,
                        LineDiscountPercent = l.LineDiscountPercent,
                    });
            }
        }
        sig = sb.ToString();
        return items;
    }

    private static Dictionary<long, Product> BuildSkuIdMap()
    {
        var map = new Dictionary<long, Product>();
        foreach (var p in AppDb.GetAllProducts())
            if (p != null && p.SkuId > 0 && !map.ContainsKey(p.SkuId)) map[p.SkuId] = p;
        return map;
    }

    /// <summary>
    /// 生产路径：用 ERP 服务端权威试算快照渲染购物车促销（特价 / 折扣 / 满减 / 赠品）。
    /// 同步、不联网；若购物车指纹变了，会后台异步再试算一次，算完通过 <paramref name="onRecalc"/> 回贴界面。
    /// 离线时复用上一次成功快照（宁可显示稍旧、也绝不联网阻塞收银）。
    /// </summary>
    public static PromoResult ApplyErp(Cart cart, long memberId = 0, Action? onRecalc = null)
    {
        if (cart == null) return new PromoResult();

        var items = BuildErpItems(cart, out var sig);
        var res = new PromoResult();
        var snap = PromoStore.LastCalc;

        if (snap != null && items.Count > 0)
        {
            // 行级优惠：会员价折让 + 促销折让，按行号(client_id) 回贴
            // ★ 两笔都必须贴：ERP 的 goods_amount = 会员价×数量（再被促销改价），
            //   购物车行恒按零售价起算，少贴任何一笔都会让屏幕应收 ≠ ERP 权威应收
            //   （现金单后台营收偏低 / 余额单被「实收小于应收」拒单）。
            foreach (var l in cart.Lines)
            {
                if (l.IsGift || l.IsPrize || l.Sku == Cart.ManualSku) continue;
                decimal cut = 0m;
                var tag = "";
                if (snap.MemberCutByClient.TryGetValue(l.Id, out var mc) && mc > 0m)
                {
                    cut += mc;
                    tag = "会员价";   // 会员价是顾客最直观的优惠，标签优先显示它
                }
                if (snap.LineCutByClient.TryGetValue(l.Id, out var pc) && pc > 0m)
                {
                    cut += pc;
                    if (tag.Length == 0) tag = "促销";
                }
                if (cut > 0m)
                {
                    res.LineCuts[l.Id] = decimal.Round(cut, 2, MidpointRounding.AwayFromZero);
                    res.LineTags[l.Id] = tag;
                }
            }

            res.OrderCut = snap.OrderCut > 0m ? decimal.Round(snap.OrderCut, 2, MidpointRounding.AwayFromZero) : 0m;

            // 命中的促销（按优惠额从大到小）
            var hits = new List<PromoHit>();
            foreach (var h in snap.Hits)
            {
                if (h.Cut <= 0m) continue;
                hits.Add(new PromoHit
                {
                    Name = h.Name,
                    Mode = "",
                    Tag = h.Type,
                    Cut = decimal.Round(h.Cut, 2, MidpointRounding.AwayFromZero),
                });
            }
            res.Hits = hits.OrderByDescending(x => x.Cut).ToList();

            // 赠品：把 ERP sku_id 映射回本地自编码 / 条码
            if (snap.Gifts.Count > 0)
            {
                var bySkuId = BuildSkuIdMap();
                foreach (var g in snap.Gifts)
                {
                    if (g.Qty <= 0m) continue;
                    bySkuId.TryGetValue(g.SkuId, out var p);
                    res.Gifts.Add(new PromoGift
                    {
                        Sku = p != null ? p.Sku : "",
                        Barcode = p != null ? p.Barcode : g.Barcode,
                        Name = !string.IsNullOrWhiteSpace(g.Name) ? g.Name : (p != null ? p.DisplayName : ""),
                        Unit = !string.IsNullOrWhiteSpace(g.Unit) ? g.Unit : (p != null ? p.Unit : ""),
                        CatId = p != null ? p.CatId : 0,
                        Qty = g.Qty,
                        BillNo = "",
                        BillName = g.PromoName,
                    });
                }
            }

            // ★ 顾客明确不要的赠品（收银员选中赠品行点过「赠」取消）：
            //   这里必须一并剔掉，否则购物车里没有赠品行、提示区却还在喊「赠 X ×1」，
            //   收银员会以为没取消成功，回头又点一遍。
            if (res.Gifts.Count > 0)
            {
                var skipped = res.Gifts.Where(g => cart.IsGiftOptedOut(g.Sku, g.Name)).ToList();
                if (skipped.Count > 0)
                {
                    res.Gifts.RemoveAll(g => cart.IsGiftOptedOut(g.Sku, g.Name));
                    foreach (var g in skipped)
                        res.Alerts.Add("顾客不参加赠品：" + (string.IsNullOrWhiteSpace(g.Name) ? g.Sku : g.Name));
                }
            }

            if (snap.Alerts.Count > 0) res.Alerts.AddRange(snap.Alerts);
            foreach (var g in res.Gifts)
                res.Alerts.Add((string.IsNullOrWhiteSpace(g.BillName) ? "赠品" : g.BillName)
                    + "：赠 " + (string.IsNullOrWhiteSpace(g.Name) ? g.Sku : g.Name) + " ×" + Num.Fmt(g.Qty));
        }

        // 整单说明（"活动名 -省额" 串起来，给小票/状态栏用；会员价折让也列出来，不然省的钱说不清来源）
        var memberCutTotal = decimal.Round(
            snap != null ? snap.MemberCutByClient.Values.Sum() : 0m, 2, MidpointRounding.AwayFromZero);
        res.OrderNote = BuildErpNote(snap, memberCutTotal);

        cart.ClearGifts();
        /* 印章只在「这份快照真的算过本单」时才盖 ——
           items 为空（本机商品还没跟后台同步、拿不到 sku_id）时，快照里的行优惠一张也用不上，
           若照样盖印章，就会出现"挂了「特」章但金额一分没少"的假促销，收银员和顾客都解释不清。 */
        var stamps = (snap != null && items.Count > 0) ? snap.StampByClient : null;
        cart.SetPromoCuts(res.LineCuts, res.LineTags, res.OrderCut, res.OrderNote, stamps);
        cart.SetGiftLines(res.Gifts);

        // 购物车指纹变了 → 后台异步再试算一次；算完回贴界面（离线时复用上次快照、不报错）
        if (items.Count > 0 && sig != PromoStore.LastFetchSig && BackendAuth.Configured && !UiSettings.ShotDefaults)
        {
            var captured = items;   // 避免闭包语义歧义
            _ = System.Threading.Tasks.Task.Run(() =>
            {
                try
                {
                    if (PromoStore.FetchCalc(captured, memberId, sig)) onRecalc?.Invoke();
                }
                catch { }
            });
        }

        return res;
    }

    private static string BuildErpNote(PromoSnapshot? snap, decimal memberCut = 0m)
    {
        if (snap == null) return memberCut > 0m ? "会员价 −" + memberCut.ToString("0.00") : "";
        var sb = new StringBuilder();
        foreach (var h in snap.Hits.OrderByDescending(x => x.Cut))
        {
            if (h.Cut <= 0m) continue;
            if (sb.Length > 0) sb.Append("；");
            sb.Append(h.Name).Append(' ').Append('-').Append(h.Cut.ToString("0.00"));
        }
        if (memberCut > 0m)
        {
            if (sb.Length > 0) sb.Append("；");
            sb.Append("会员价").Append(' ').Append('-').Append(memberCut.ToString("0.00"));
        }
        return sb.ToString();
    }

    /* ==================================================================
     *  内部
     * ================================================================== */

    /// <summary>促销范围内的购物车行（scope=all 且没录明细时 = 全部行）。</summary>
    private static List<CartLine> ScopeLines(PromoBill b, Cart cart)
    {
        var all = new List<CartLine>();
        foreach (var l in cart.Lines)
        {
            if (l.Sku == Cart.ManualSku) continue;   // 手动金额行不参与任何促销
            if (l.IsGift) continue;                  // 赠品行（上一轮残留 / 别处塞进来的）也不参与
            all.Add(l);
        }

        var scope = (b.Scope ?? "all").Trim().ToLowerInvariant();
        var itemSkus = new HashSet<string>(b.ItemSkus(), StringComparer.Ordinal);
        var scopeSkus = new HashSet<string>(b.ScopeSkus ?? new List<string>(), StringComparer.Ordinal);

        if (scope == "product" || scope == "brand" || scope == "sup")
        {
            // 「按单品 / 按品牌 / 按供应商」都由后台把范围**翻译成自编码 sku 列表**（scope_skus）下发，
            // 收银端只认 Sku，三类一视同仁地按 sku 匹配。
            // 200 行以内的购物车里做一次 HashSet 查找，代价可忽略。
            var ok = new HashSet<string>(itemSkus, StringComparer.Ordinal);
            foreach (var s in scopeSkus) ok.Add(s);
            if (ok.Count == 0) return new List<CartLine>();
            return all.Where(l => ok.Contains((l.Sku ?? "").Trim())).ToList();
        }

        if (scope == "cat")
        {
            var ids = new HashSet<int>();
            foreach (var one in (b.ScopeIds ?? "").Split(','))
            {
                if (int.TryParse(one.Trim(), out var v) && v > 0) ids.Add(v);
            }
            if (ids.Count == 0) return new List<CartLine>();
            return all.Where(l => ids.Contains(l.CatId)).ToList();
        }

        if (scope == "all")
        {
            // 整单类促销（满额/满件）一般不录明细；若录了明细，就只算明细里的商品
            if (itemSkus.Count > 0) return all.Where(l => itemSkus.Contains((l.Sku ?? "").Trim())).ToList();
            return all;
        }

        // 未知范围：宁可不算，不可算错
        return new List<CartLine>();
    }

    /// <summary>
    /// 该促销对某行的促销单价（元）；**null = 这个促销压根没设价**。
    ///
    /// ★★ 2026-10-08 事故：以前返回 0 表示"没设"，而调用处写 `if (unit &lt;= 0m) continue;`
    ///    —— 结果「买 2 赠 1（第 2 件免费 = 特价 0 元）」这种最常见的促销被当场跳过，
    ///    后台录了、审核了，收银台一分钱不减，还不报错。
    ///    **0 元是合法促销价（免费 / 赠品），不能跟"未设"混为一谈。**
    ///    现在：没设 → null；设了 0 元 → 0.00（照算）。
    /// </summary>
    private static decimal? PromoUnitPrice(PromoBill b, CartLine l)
    {
        // ① 明细行单独填了促销价（> 0 才算填了；行价填 0 无法与"留空"区分，按未填处理）
        var it = b.ItemOf(l.Sku);
        if (it != null && it.PriceYuan > 0m) return it.PriceYuan;
        // ② 单头统一促销价：**键在就算设了，0 元照样算**（买 2 赠 1 就靠这条）
        if (b.Has("price")) return b.Money("price");
        // ③ 两处都没填 → 这个模式对本品无价可算
        return null;
    }

    /// <summary>按促销单价算这一行省多少（已经考虑了行的单品折扣）。</summary>
    private static decimal LineCutByUnit(CartLine l, decimal promoUnit)
    {
        // 促销价不低于原价 = 没优惠；但 0 元不在此列（0 是最强的优惠，必须放行）
        if (promoUnit >= l.Price) return 0m;
        var after = decimal.Round(promoUnit * l.Qty * l.LineDiscountPercent / 100m, 2, MidpointRounding.AwayFromZero);
        var cut = l.Amount - after;
        return cut > 0m ? cut : 0m;
    }

    private static void PutLine(Dictionary<int, (decimal Cut, PromoBill Bill, string Tag)> best, CartLine l, decimal cut, PromoBill b, string tag)
    {
        if (cut <= 0m) return;
        if (best.TryGetValue(l.Id, out var old) && old.Cut >= cut) return;
        best[l.Id] = (cut, b, tag);
    }

    private static PromoHit HitOf(Dictionary<string, PromoHit> hits, PromoBill b)
    {
        var key = (b.No ?? "") + "#" + b.Id;
        if (!hits.TryGetValue(key, out var h))
        {
            h = new PromoHit { BillNo = b.No ?? "", Name = b.Name ?? "", Mode = b.Mode ?? "", Tag = ModeTag(b.Mode) };
            hits[key] = h;
        }
        return h;
    }

    private static void AddAlert(List<string> list, HashSet<string> seen, string txt)
    {
        if (string.IsNullOrWhiteSpace(txt) || seen.Contains(txt)) return;
        seen.Add(txt);
        list.Add(txt);
    }

    /// <summary>折扣率 → "9折" / "8.5折"。</summary>
    private static string ZheText(int rate)
    {
        var z = rate / 10m;
        var s = z == decimal.Truncate(z) ? z.ToString("0") : z.ToString("0.#");
        return s + "折";
    }

    /// <summary>模式 → 顾客看得懂的短标签。</summary>
    public static string ModeTag(string? mode)
    {
        switch ((mode ?? "").Trim())
        {
            case "price_item":
            case "price_qty":
            case "price_combo":
            case "price_multi":  return "特价";
            case "disc_item":
            case "disc_qty":
            case "disc_amount":
            case "disc_supplier": return "折扣";
            case "cut_amount":
            case "cut_qty":      return "满减";
            case "gift_buy":
            case "gift_amount":
            case "gift_brand":
            case "gift_nm":      return "满赠";
            case "exch_amount":
            case "exch_brand":   return "换购";
            case "cpon_qty":
            case "cpon_amount":  return "赠券";
            case "mix_pile":     return "组合";
            default:             return "促销";
        }
    }

    private static string GiftText(PromoBill b)
    {
        var qty = b.Num("gift_qty");
        if (qty <= 0) qty = 1;
        // 赠品编码在 rule 的 gift_sku（字符串）；没有就退回明细第一行的名称
        var sku = (b.Str("gift_sku") ?? "").Trim();
        if (sku == "" && b.Items != null && b.Items.Count > 0)
        {
            var it = b.Items[0];
            sku = !string.IsNullOrWhiteSpace(it.Name) ? it.Name : (it.Sku ?? "");
        }
        return (sku == "" ? "赠品" : sku) + " ×" + qty;
    }

    private static string CouponText(PromoBill b)
    {
        var qty = b.Num("coupon_qty");
        if (qty <= 0) qty = 1;
        var id = b.Num("coupon_id");
        return "券" + (id > 0 ? "(# " + id + ")" : "") + " ×" + qty + " 张";
    }

    private static string OrderNoteText(PromoBill b, decimal cut)
    {
        var mode = (b.Mode ?? "").Trim();
        if (mode == "cut_amount")
        {
            return "满 " + b.Money("full").ToString("0.##") + " 减 " + cut.ToString("0.##");
        }
        if (mode == "cut_qty")
        {
            return "满 " + b.Num("min_qty") + " 件减 " + cut.ToString("0.##");
        }
        if (mode == "disc_amount")
        {
            return "满 " + b.Money("full").ToString("0.##") + " 打 " + ZheText(b.Num("rate"));
        }
        return "促销优惠 " + cut.ToString("0.##");
    }

    private static string BuildNote(PromoResult r)
    {
        if (!r.Any) return "";
        var sb = new StringBuilder();
        foreach (var h in r.Hits)
        {
            if (sb.Length > 0) sb.Append("；");
            sb.Append(h.Name).Append(' ').Append('-').Append(h.Cut.ToString("0.00"));
        }
        return sb.ToString();
    }

    /* ==================================================================
     *  自检（--promotest=）—— 促销算错钱是收银台最不能犯的错，
     *  所以这里断言的全是**数值**（省了多少钱），不是"界面上看着对"。
     * ================================================================== */

    internal static string ShotSelfCheck()
    {
        var sb = new StringBuilder();
        sb.AppendLine("== V167 促销引擎 ==");

        var t = new DateTime(2026, 10, 8, 12, 0, 0);
        var json = new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true };

        Cart MakeCart(decimal price, decimal qty, string sku = "010001", int catId = 3)
        {
            var c = new Cart();
            c.AddOrMerge(new MiLiCashier.Models.Product
            {
                Sku = sku, Barcode = "6901234567890", Name = "可口可乐 330ml",
                PriceSale = price, CatId = catId,
            }, qty);
            return c;
        }

        PromoBill Bill(string j) => System.Text.Json.JsonSerializer.Deserialize<PromoBill>(j, json)!;

        decimal Run(Cart cart, string billJson)
        {
            PromoStore.ShotSeed(new List<PromoBill> { Bill(billJson) });
            return Calc(cart, t).Saved;
        }

        try
        {
            /* ① 指定商品特价：原价 10 → 特价 8，买 3 件 = 省 6.00 */
            var c1 = MakeCart(10m, 3m);
            var s1 = Run(c1, "{\"id\":1,\"no\":\"P1\",\"name\":\"可乐特价\",\"mode\":\"price_item\",\"scope\":\"product\"," +
                "\"scope_skus\":[\"010001\"],\"rule\":{\"price\":800},\"items\":[{\"sku\":\"010001\",\"price\":800}]}");
            sb.AppendLine("① 指定特价 8 元 ×3 件（原价 10）    省 " + s1.ToString("0.00") + "（应 6.00）" + (s1 == 6m ? " ✓" : " ✗"));

            /* ② 逢倍数特价：买 2 件其中 1 件特价；买 3 件 → 命中 1 次 → 省 2.00 */
            var c2 = MakeCart(10m, 3m);
            var s2 = Run(c2, "{\"id\":2,\"no\":\"P2\",\"name\":\"第二件特价\",\"mode\":\"price_multi\",\"scope\":\"product\"," +
                "\"scope_skus\":[\"010001\"],\"rule\":{\"multiple\":2,\"price\":800}}");
            sb.AppendLine("② 逢 2 件 1 件特价 8 元 ×3 件      省 " + s2.ToString("0.00") + "（应 2.00）" + (s2 == 2m ? " ✓" : " ✗"));

            /* ③ 指定折扣 7 折：小计 20 → 省 6.00 */
            var c3 = MakeCart(10m, 2m);
            var s3 = Run(c3, "{\"id\":3,\"no\":\"P3\",\"name\":\"全场7折\",\"mode\":\"disc_item\",\"scope\":\"all\",\"rule\":{\"rate\":70}}");
            sb.AppendLine("③ 指定折扣 7 折（小计 20）        省 " + s3.ToString("0.00") + "（应 6.00）" + (s3 == 6m ? " ✓" : " ✗"));

            /* ④ 满额减现：满 20 减 5 → 小计 20 → 省 5.00 */
            var c4 = MakeCart(10m, 2m);
            var s4 = Run(c4, "{\"id\":4,\"no\":\"P4\",\"name\":\"满20减5\",\"mode\":\"cut_amount\",\"scope\":\"all\",\"rule\":{\"full\":2000,\"cut\":500}}");
            sb.AppendLine("④ 满 20 减 5（小计 20）           省 " + s4.ToString("0.00") + "（应 5.00）" + (s4 == 5m ? " ✓" : " ✗"));

            /* ⑤ 门槛不够：满 30 减 5 → 小计 20 → 省 0 */
            var c5 = MakeCart(10m, 2m);
            var s5 = Run(c5, "{\"id\":5,\"no\":\"P5\",\"name\":\"满30减5\",\"mode\":\"cut_amount\",\"scope\":\"all\",\"rule\":{\"full\":3000,\"cut\":500}}");
            sb.AppendLine("⑤ 满额门槛不够（20 < 30）          省 " + s5.ToString("0.00") + "（应 0.00）" + (s5 == 0m ? " ✓" : " ✗"));

            /* ⑥ 满件减现：满 5 件减 3 → 买 5 件 → 省 3.00 */
            var c6 = MakeCart(2m, 5m);
            var s6 = Run(c6, "{\"id\":6,\"no\":\"P6\",\"name\":\"满5件减3\",\"mode\":\"cut_qty\",\"scope\":\"all\",\"rule\":{\"min_qty\":5,\"cut\":300}}");
            sb.AppendLine("⑥ 满 5 件减 3（买 5 件）          省 " + s6.ToString("0.00") + "（应 3.00）" + (s6 == 3m ? " ✓" : " ✗"));

            /* ⑦ 不叠加：同一行同时命中「特价省 6」与「9 折省 1」，只能拿大的那条 */
            var c7 = MakeCart(10m, 3m);
            PromoStore.ShotSeed(new List<PromoBill>
            {
                Bill("{\"id\":7,\"no\":\"P7a\",\"name\":\"9折\",\"mode\":\"disc_item\",\"scope\":\"all\",\"rule\":{\"rate\":90}}"),
                Bill("{\"id\":8,\"no\":\"P7b\",\"name\":\"特价8元\",\"mode\":\"price_item\",\"scope\":\"product\"," +
                     "\"scope_skus\":[\"010001\"],\"rule\":{\"price\":800}}"),
            });
            var s7 = Calc(c7, t).Saved;
            sb.AppendLine("⑦ 不叠加（9折 vs 特价，取大的）     省 " + s7.ToString("0.00") + "（应 6.00）" + (s7 == 6m ? " ✓" : " ✗"));

            /* ⑧ 过期单本地也拦得住（缓存里可能是几天前拉的） */
            var c8 = MakeCart(10m, 2m);
            var s8 = Run(c8, "{\"id\":9,\"no\":\"P8\",\"name\":\"已过期\",\"mode\":\"disc_item\",\"scope\":\"all\"," +
                "\"end_date\":\"2026-09-30\",\"rule\":{\"rate\":50}}");
            sb.AppendLine("⑧ 已过期（end 2026-09-30）         省 " + s8.ToString("0.00") + "（应 0.00）" + (s8 == 0m ? " ✓" : " ✗"));

            /* ⑨ 待支持模式绝不动钱（组合特价后台能录，收银台暂不执行） */
            var c9 = MakeCart(10m, 2m);
            var s9 = Run(c9, "{\"id\":10,\"no\":\"P9\",\"name\":\"抓堆\",\"mode\":\"mix_pile\",\"scope\":\"all\",\"rule\":{\"pile_amount\":1000,\"pile_qty\":3}}");
            sb.AppendLine("⑨ 待支持模式（抓堆）不动钱         省 " + s9.ToString("0.00") + "（应 0.00）" + (s9 == 0m ? " ✓" : " ✗"));

            /* ⑩ 赠品/赠券：只提示、不改金额 */
            var c10 = MakeCart(10m, 3m);
            PromoStore.ShotSeed(new List<PromoBill>
            {
                Bill("{\"id\":11,\"no\":\"P10\",\"name\":\"满30送\",\"mode\":\"gift_amount\",\"scope\":\"all\"," +
                     "\"rule\":{\"full\":3000,\"gift_sku\":\"010001\",\"gift_qty\":1}}"),
            });
            var r10 = Calc(c10, t);
            sb.AppendLine("⑩ 满额赠送只提示不改金额           省 " + r10.Saved.ToString("0.00") + "（应 0.00）"
                + " / 提示 " + r10.Alerts.Count + " 条" + ((r10.Saved == 0m && r10.Alerts.Count == 1) ? " ✓" : " ✗"));
            if (r10.Alerts.Count > 0) sb.AppendLine("   提示原文：" + r10.Alerts[0]);

            /* ⑪ 促销落到购物车后：合计真的变了（这是"跑通"的最终证据） */
            var c11 = MakeCart(10m, 3m);
            var before = c11.Total;
            PromoStore.ShotSeed(new List<PromoBill>
            {
                Bill("{\"id\":12,\"no\":\"P11\",\"name\":\"满20减5\",\"mode\":\"cut_amount\",\"scope\":\"all\",\"rule\":{\"full\":2000,\"cut\":500}}"),
            });
            var rr = Apply(c11, t);
            sb.AppendLine("⑪ 应用后购物车合计                " + before.ToString("0.00") + " → " + c11.Total.ToString("0.00")
                + "（应 30.00 → 25.00）" + ((c11.Total == 25m) ? " ✓" : " ✗"));
            sb.AppendLine("   本单促销说明：" + c11.PromoNote);

            /* ⑫ 无促销时行为必须与老版本完全一致（零回归） */
            PromoStore.ShotSeed(new List<PromoBill>());
            var c12 = MakeCart(3.5m, 2m);
            sb.AppendLine("⑫ 无促销时合计不变（零回归）      " + c12.Total.ToString("0.00") + "（应 7.00）" + (c12.Total == 7m ? " ✓" : " ✗"));

            /* ⑬ ★ 真实后台报文回归（2026-10-08 事故）★
               事故经过：后台把特价参数写成 rule.promo_price，而收银端读的是 rule.price（老契约键名）
               → 取到 0 → 整条促销被静默跳过。当时的自检用的是"人手写的样例"，
               样例里写的是 price（我们以为的样子），**不是后台真实吐出来的报文**，所以自检全绿、
               线上却不生效 —— 典型的"验收手段和被测机制不同层"。
               这里直接喂**一字不改的真实报文**（取自本地后台 api/promo.php?action=active 的真实返回），
               后台若再改坏键名，这一条会当场变红。
               注意 items[0].price = 0（用户只填了单头促销价、明细行留空）
               → 必须能回落到单头 rule.price 才不生效不了。 */
            const string realPayload =
                "{\"id\":7,\"no\":\"PR20261008-001\",\"name\":\"农夫山泉特价1.5\",\"mode\":\"price_item\"," +
                "\"type\":\"price\",\"scope\":\"product\",\"scope_ids\":\"1\",\"scope_skus\":[\"010001\"]," +
                "\"shop_ids\":\"\",\"priority\":0,\"start_date\":\"\",\"end_date\":\"\",\"week_days\":\"\"," +
                "\"start_time\":\"\",\"end_time\":\"\",\"rule\":{\"mode\":\"price_item\",\"kind\":\"price\",\"price\":150}," +
                "\"items\":[{\"sku\":\"010001\",\"barcode\":\"6921168509256\",\"name\":\"农夫山泉 550ml\"," +
                "\"unit\":\"瓶\",\"old\":200,\"price\":0,\"member\":0,\"limit\":0,\"gift\":0}]}";
            var c13 = MakeCart(2m, 3m);                    // 原价 2.00 × 3 = 6.00 → 特价 1.50 → 应省 1.50
            var s13 = Run(c13, realPayload);
            sb.AppendLine("⑬ 真实报文·特价 1.5（明细行未填价） 省 " + s13.ToString("0.00")
                + "（应 1.50）" + (s13 == 1.5m ? " ✓" : " ✗"));

            /* ⑭ ★★ 真机事故原样复现（2026-10-08 需求方那条单）★★
               「康师傅买2赠1」= 逢倍数特价：买 2 件，其中 1 件按**0 元**（第 2 件免费）。
               现场报文：{"mode":"price_multi","kind":"price","multiple":2,"price":0}
               旧代码把"促销价 0"当成"没设促销价"直接跳过 → 一分钱不减、还不报错。
               ⚠️ 0 元是**合法的**促销价，必须照算。 */
            var c14 = MakeCart(5m, 3m);
            var s14 = Run(c14, "{\"id\":14,\"no\":\"P14\",\"name\":\"买2赠1\",\"mode\":\"price_multi\"," +
                "\"scope\":\"product\",\"scope_skus\":[\"010001\"]," +
                "\"rule\":{\"mode\":\"price_multi\",\"kind\":\"price\",\"multiple\":2,\"price\":0}}");
            // 5.00 × 3 件，买 2 赠 1 → 命中 1 次 → 第 2 件全免 → 省 5.00
            sb.AppendLine("⑭ 买2赠1（特价 0 元 = 免费）×3 件自 省 " + s14.ToString("0.00")
                + "（应 5.00）" + (s14 == 5m ? " ✓" : " ✗"));

            /* ⑮ 指定商品特价填 0 元（整件免费）也一样要算 */
            var c15 = MakeCart(5m, 2m);
            var s15 = Run(c15, "{\"id\":15,\"no\":\"P15\",\"name\":\"免费2件\",\"mode\":\"price_item\"," +
                "\"scope\":\"product\",\"scope_skus\":[\"010001\"],\"rule\":{\"price\":0}}");
            sb.AppendLine("⑮ 指定特价 0 元（免费）×2 件      省 " + s15.ToString("0.00")
                + "（应 10.00）" + (s15 == 10m ? " ✓" : " ✗"));

            /* ⑯ 反向：两处都没设价 → 绝不能凭空打折（宁可不算，不可算错） */
            var c16 = MakeCart(5m, 2m);
            var s16 = Run(c16, "{\"id\":16,\"no\":\"P16\",\"name\":\"没填价\",\"mode\":\"price_item\"," +
                "\"scope\":\"product\",\"scope_skus\":[\"010001\"],\"rule\":{\"mode\":\"price_item\"}}");
            sb.AppendLine("⑯ 两处都没填价（不该打折）        省 " + s16.ToString("0.00")
                + "（应 0.00）" + (s16 == 0m ? " ✓" : " ✗"));

            /* ================= v1.0.69 买 N 件赠 M 件（赠品行单独成行）================= */
            const string buy21 = "{\"id\":21,\"no\":\"P21\",\"name\":\"买2赠1\",\"mode\":\"gift_buy\"," +
                "\"scope\":\"product\",\"scope_skus\":[\"010001\"]," +
                "\"rule\":{\"mode\":\"gift_buy\",\"kind\":\"gift\",\"buy_n\":2,\"free_m\":1}}";

            /* ⑰ 买 2 件 → 赠 1 件；★ 收的钱不变（不是免单，是额外送）*/
            var c17 = MakeCart(5m, 2m);
            PromoStore.ShotSeed(new List<PromoBill> { Bill(buy21) });
            var r17 = Calc(c17, t);
            var g17 = r17.Gifts.Count > 0 ? r17.Gifts[0] : null;
            sb.AppendLine("⑰ 买2赠1：赠品 " + r17.Gifts.Count + " 条 ×" + (g17 != null ? Num.Fmt(g17.Qty) : "0")
                + " 件 / 优惠额 " + r17.Saved.ToString("0.00") + "（应 1 条 ×1 件 / 0.00）"
                + ((r17.Gifts.Count == 1 && g17 != null && g17.Qty == 1m && r17.Saved == 0m) ? " ✓" : " ✗"));

            /* ⑱ 买 4 件（每 2 件送 1）→ 满 2 轮 → 赠 2 件 */
            var c18 = MakeCart(5m, 4m);
            PromoStore.ShotSeed(new List<PromoBill> { Bill(buy21) });
            var r18 = Calc(c18, t);
            sb.AppendLine("⑱ 买4件（满2轮）赠 " + (r18.Gifts.Count > 0 ? Num.Fmt(r18.Gifts[0].Qty) : "0")
                + " 件（应 2）" + ((r18.Gifts.Count == 1 && r18.Gifts[0].Qty == 2m) ? " ✓" : " ✗"));

            /* ⑲ 反向：买 1 件不到门槛 → 一件不送（宁可不算，不可算错）*/
            var c19 = MakeCart(5m, 1m);
            PromoStore.ShotSeed(new List<PromoBill> { Bill(buy21) });
            var r19 = Calc(c19, t);
            sb.AppendLine("⑲ 买1件不到门槛（不送）        赠 " + r19.Gifts.Count
                + " 条（应 0）" + (r19.Gifts.Count == 0 ? " ✓" : " ✗"));

            /* ⑳ ★ 端到端：Apply 之后购物车里真的多了一行赠品行，且合计不变 */
            var c20 = MakeCart(5m, 2m);
            PromoStore.ShotSeed(new List<PromoBill> { Bill(buy21) });
            Apply(c20, t);
            var gl = c20.Lines.FirstOrDefault(l => l.IsGift);
            sb.AppendLine("⑳ 应用后购物车赠品行：" + (gl != null ? gl.Name + " ×" + gl.QtyText + " 单价 " + gl.PriceText : "（无）")
                + " / 合计 " + c20.Total.ToString("0.00") + "（应 可口可乐 330ml ×1 单价 0.00 / 10.00）"
                + ((gl != null && gl.Price == 0m && c20.Total == 10m) ? " ✓" : " ✗"));

            /* ㉑ 赠品不计入件数 / 种数（卖 2 件就是 2 件，不能算成 3 件）*/
            sb.AppendLine("㉑ 赠品不计入统计：" + Num.Fmt(c20.TotalQty) + " 件 · " + c20.LineCount + " 种（应 2 件 · 1 种）"
                + ((c20.TotalQty == 2m && c20.LineCount == 1) ? " ✓" : " ✗"));

            /* ㉒ ★ 全量重算不累积：连算 3 遍，赠品行仍然只有 1 行 */
            Apply(c20, t); Apply(c20, t);
            sb.AppendLine("㉒ 连算 3 遍不累积：赠品行 " + c20.Lines.Count(l => l.IsGift) + " 行（应 1）"
                + (c20.Lines.Count(l => l.IsGift) == 1 ? " ✓" : " ✗"));

            /* ㉓ 反向：没促销时一件赠品都不许有 */
            PromoStore.ShotSeed(new List<PromoBill>());
            var c23 = MakeCart(5m, 2m);
            Apply(c23, t);
            sb.AppendLine("㉓ 无促销时无赠品：" + c23.Lines.Count(l => l.IsGift) + " 行（应 0）"
                + (c23.Lines.Count(l => l.IsGift) == 0 ? " ✓" : " ✗"));

            /* ㉔ 赠品行在列表里要显示「赠品」标记（收银员/顾客一眼能看出这不是正常商品）*/
            PromoStore.ShotSeed(new List<PromoBill> { Bill(buy21) });
            var c24 = MakeCart(5m, 2m);
            Apply(c24, t);
            var g24 = c24.Lines.FirstOrDefault(l => l.IsGift);
            sb.AppendLine("㉔ 赠品行标记：\"" + (g24 != null ? g24.FlagText : "（无）") + "\"（应 赠品）"
                + (g24 != null && g24.FlagText == "赠品" ? " ✓" : " ✗"));

            /* ============ 范围匹配（v1.0.70：按品牌 / 按供应商也真生效了） ============
               ⚠️ 事故背景：以前 ScopeLines 对 brand / sup 直接 `return new List<CartLine>()`
               —— 后台选了「按品牌」、审核通过、下发也对，收银台却一分钱不动，还不报错。
               现在后台把品牌名 / 供应商 id 都译成自编码 sku 塞进 scope_skus，
               收银端对 product / brand / sup 一视同仁按 sku 匹配。 */
            const string brand7 = "{\"id\":31,\"no\":\"P31\",\"name\":\"品牌7折\",\"mode\":\"disc_item\",\"scope\":\"brand\","
                + "\"scope_skus\":[\"010001\"],\"rule\":{\"mode\":\"disc_item\",\"kind\":\"discount\",\"rate\":70}}";

            /* ㉕ ★ 按品牌（命中）→ 真打折（以前这里是 0，就是这条事故） */
            var c25 = MakeCart(10m, 2m);
            var s25 = Run(c25, brand7);
            sb.AppendLine("㉕ 按品牌命中（小计 20，7折）       省 " + s25.ToString("0.00") + "（应 6.00）" + (s25 == 6m ? " ✓" : " ✗"));

            /* ㉖ 按品牌（多 sku，含命中的那条）→ 仍生效 */
            var c26 = MakeCart(10m, 2m);
            var s26 = Run(c26, "{\"id\":32,\"no\":\"P32\",\"name\":\"品牌7折\",\"mode\":\"disc_item\",\"scope\":\"brand\","
                + "\"scope_skus\":[\"099999\",\"010001\"],\"rule\":{\"mode\":\"disc_item\",\"kind\":\"discount\",\"rate\":70}}");
            sb.AppendLine("㉖ 按品牌多 sku（含命中）           省 " + s26.ToString("0.00") + "（应 6.00）" + (s26 == 6m ? " ✓" : " ✗"));

            /* ㉗ 反向：按品牌但 sku 不命中 → 绝不乱打折 */
            var c27 = MakeCart(10m, 2m);
            var s27 = Run(c27, "{\"id\":33,\"no\":\"P33\",\"name\":\"品牌7折\",\"mode\":\"disc_item\",\"scope\":\"brand\","
                + "\"scope_skus\":[\"099999\"],\"rule\":{\"mode\":\"disc_item\",\"kind\":\"discount\",\"rate\":70}}");
            sb.AppendLine("㉗ 反向：按品牌 sku 不命中          省 " + s27.ToString("0.00") + "（应 0.00）" + (s27 == 0m ? " ✓" : " ✗"));

            /* ㉘ 反向：按品牌但 scope_skus 空（旧数据 / 后台没译出来）→ 宁可不算，不可算错 */
            var c28 = MakeCart(10m, 2m);
            var s28 = Run(c28, "{\"id\":34,\"no\":\"P34\",\"name\":\"品牌7折\",\"mode\":\"disc_item\",\"scope\":\"brand\","
                + "\"scope_skus\":[],\"rule\":{\"mode\":\"disc_item\",\"kind\":\"discount\",\"rate\":70}}");
            sb.AppendLine("㉘ 反向：按品牌但没下发 sku         省 " + s28.ToString("0.00") + "（应 0.00）" + (s28 == 0m ? " ✓" : " ✗"));

            /* ㉙ 按供应商（命中）→ 真打折 */
            var c29 = MakeCart(10m, 2m);
            var s29 = Run(c29, "{\"id\":35,\"no\":\"P35\",\"name\":\"供应商7折\",\"mode\":\"disc_item\",\"scope\":\"sup\","
                + "\"scope_skus\":[\"010001\"],\"rule\":{\"mode\":\"disc_item\",\"kind\":\"discount\",\"rate\":70}}");
            sb.AppendLine("㉙ 按供应商命中（小计 20，7折）     省 " + s29.ToString("0.00") + "（应 6.00）" + (s29 == 6m ? " ✓" : " ✗"));

            /* ㉚ 回归：按类别仍按「行上的 CatId」匹配（别被这次改动弄坏） */
            var c30 = MakeCart(10m, 2m, "010001", 3);
            var s30 = Run(c30, "{\"id\":36,\"no\":\"P36\",\"name\":\"类别7折\",\"mode\":\"disc_item\",\"scope\":\"cat\","
                + "\"scope_ids\":\"3\",\"rule\":{\"mode\":\"disc_item\",\"kind\":\"discount\",\"rate\":70}}");
            sb.AppendLine("㉚ 回归：按类别命中（CatId=3）      省 " + s30.ToString("0.00") + "（应 6.00）" + (s30 == 6m ? " ✓" : " ✗"));

            /* ㉛ 回归：按类别但 CatId 不匹配 → 0 */
            var c31 = MakeCart(10m, 2m, "010001", 3);
            var s31 = Run(c31, "{\"id\":37,\"no\":\"P37\",\"name\":\"类别7折\",\"mode\":\"disc_item\",\"scope\":\"cat\","
                + "\"scope_ids\":\"9\",\"rule\":{\"mode\":\"disc_item\",\"kind\":\"discount\",\"rate\":70}}");
            sb.AppendLine("㉛ 回归：按类别不命中（CatId 3≠9）   省 " + s31.ToString("0.00") + "（应 0.00）" + (s31 == 0m ? " ✓" : " ✗"));

            /* ㉜ 反向：未知范围码 → 宁可不算，不可算错 */
            var c32 = MakeCart(10m, 2m);
            var s32 = Run(c32, "{\"id\":38,\"no\":\"P38\",\"name\":\"怪范围\",\"mode\":\"disc_item\",\"scope\":\"zone\","
                + "\"scope_skus\":[\"010001\"],\"rule\":{\"mode\":\"disc_item\",\"kind\":\"discount\",\"rate\":70}}");
            sb.AppendLine("㉜ 反向：未知范围码                 省 " + s32.ToString("0.00") + "（应 0.00）" + (s32 == 0m ? " ✓" : " ✗"));
        }
        catch (Exception ex)
        {
            sb.AppendLine("!! 自检异常：" + ex.GetType().Name + " " + ex.Message);
        }
        finally
        {
            PromoStore.ShotSeed(new List<PromoBill>());   // 自检不留痕迹
        }

        return sb.ToString();
    }
}
