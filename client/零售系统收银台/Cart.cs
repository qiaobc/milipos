using System;
using System.Collections.Generic;
using System.Linq;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>本单商品列表里的一行。</summary>
public sealed class CartLine
{
    /// <summary>
    /// 本行在本单内的唯一行号（由 <see cref="Cart"/> 分配，只增不减）。
    ///
    /// 为什么行号必须唯一、不能拿自编码当行标识（v73 改）：
    /// 「改价只对这一次有效」之后，同一款商品可能同时存在**两行**
    /// （一行是收银员改过价的，一行是按档案原价的），自编码不再能唯一定位一行；
    /// 界面上的选中、改数量、改价、删除都必须按「行号」操作，否则会改错行。
    /// </summary>
    public int Id { get; internal set; }

    /// <summary>自编码；手动金额行用 <see cref="Cart.ManualSku"/>。</summary>
    public string Sku { get; init; } = "";
    public string Barcode { get; set; } = "";
    public string Name { get; set; } = "";
    public string Unit { get; set; } = "";

    /// <summary>档案价（录进来时的售价），用于显示"已改价"标记，也是"恢复原价"的依据。</summary>
    public decimal OrigPrice { get; set; }

    /// <summary>本行单价（可用「改价」覆盖）。</summary>
    public decimal Price { get; set; }

    /// <summary>数量（支持小数，如散装按斤 2.5）。</summary>
    public decimal Qty { get; set; }

    /// <summary>
    /// v1.3.1：这一行是不是称重商品（散装 / 按斤）。
    /// 称重模式下这些行的数量来自电子秤，收银员**不许手改**（数量列锁死）。
    /// </summary>
    public bool IsWeigh { get; init; }

    /// <summary>商品分类 id（后台券的「指定品类」要用；手动金额行为 0）。v1.0.32 加。</summary>
    public int CatId { get; set; }

    /// <summary>
    /// 本行单品折扣百分比：100 = 不打折，88 = 8.8 折。
    /// 与整单折扣是两套独立机制：单品折扣只压这一行的金额，整单折扣再压全部行合计。
    /// </summary>
    public decimal LineDiscountPercent { get; set; } = 100m;

    /// <summary>本行是否单独打过折（区别于整单折扣）。</summary>
    public bool HasLineDiscount => LineDiscountPercent < 100m;

    /// <summary>
    /// 本行被后台促销单减掉的钱（元，v1.0.67）。
    /// 由 <see cref="PromoEngine"/> 写入；0 = 本行没有促销（绝大多数单子都是 0）。
    ///
    /// ★ 为什么单开一个字段、不直接改 <see cref="Price"/>：
    ///   改 Price 会让这一行被标成「改价」—— 可它明明是促销自动算的，
    ///   事后复核会把正常单子当成收银员私改价的单子查（同 SetArchivePriceOf 讲的那个坑）。
    /// </summary>
    public decimal PromoCut { get; set; }

    /// <summary>促销标签（"特价" / "9折" / "满减"），空 = 无促销。</summary>
    public string PromoTag { get; set; } = "";

    /// <summary>
    /// 促销「印章」字（v1.0.129）：特价「特」、折扣「折」、减现「减」、赠送「赠」、
    /// 换购「换」、赠券「券」、抓堆「堆」，只享会员价的行「会」；空 = 不盖章。
    /// 由服务端试算结果回贴（<see cref="PromoStore"/> 的 stamp 字段），收银台只显示。
    /// </summary>
    public string StampChar { get; set; } = "";

    /// <summary>要不要在商品名右侧盖印章。</summary>
    public bool HasStamp => StampChar.Length > 0;

    /// <summary>印章描边/字色：按类型区分，赠品绿、折扣橙、会员价灰、其余红。</summary>
    public System.Windows.Media.Brush StampBrush
    {
        get
        {
            switch (StampChar)
            {
                case "赠": return new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(0x17, 0x86, 0x4B));
                case "折": return new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(0xE2, 0x57, 0x0C));
                case "减": return new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(0xB3, 0x22, 0x6B));
                case "换": return new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(0x1A, 0x5F, 0xB4));
                case "券": return new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(0x0D, 0x7C, 0x86));
                case "堆": return new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(0x7A, 0x52, 0x18));
                case "会": return new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(0x7B, 0x87, 0x94));
                default: return new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(0xD9, 0x2B, 0x2B));
            }
        }
    }

    /// <summary>
    /// 这一行是**促销赠送**的行（v1.0.69）：金额恒为 0、数量由促销算出来、
    /// 用户不能改价 / 改量 / 删除 / 打折（改了也没用，下次重算又会按促销重建）。
    ///
    /// ★ 为什么不把赠品并进所购行、非要单开一行：
    ///   顾客拿走的件数（含赠品）必须看得见 —— 小票 / 对账 / 库存都要按"实际出货"走；
    ///   并进原行（数量 2 → 3）会让人以为多卖了一件，账就说不清了。
    /// </summary>
    public bool IsGift { get; internal set; }

    /// <summary>
    /// 赠品来源类型（v1.0.102）：
    ///   null/空 = 促销自动赠送（source=gift，ERP 正常处理）
    ///   "manual" = 收银员手工赠送（source=gift+gift_kind=manual，需 pos/gift 权限）
    /// </summary>
    public string? GiftKind { get; internal set; }

    /// <summary>
    /// 手工赠送**前**的单价（元）—— 取消赠送时恢复它。
    ///
    /// ★ 为什么不用 <see cref="OrigPrice"/>（档案价）恢复：
    ///   收银员完全可能先把 8.00 改成 5.00、再按「赠」送出去；取消赠送必须回到 5.00。
    ///   回 8.00 等于替收银员改了一次价 —— 顾客按 5.00 谈好的价，屏幕却要收 8.00。
    /// </summary>
    public decimal PriceBeforeGift { get; internal set; }

    /// <summary>这一行是收银员手工赠送的（价格被清零、gift_kind=manual）。</summary>
    public bool IsManualGift => GiftKind == "manual";

    /// <summary>
    /// 这一行是**兑奖**的行（v1.0.117）：单价是按后台兑奖规则算出来的
    /// （买一赠一 0 元 / 第二瓶半价 / 加价购按配置额），不是收银员改的价。
    ///
    /// ★ 上报 ERP 必须带 source='prize'：0 元兑奖行（买一赠一）若不带标识，
    ///   后端按「price&lt;=0 就当没传价」回退零售价，本单凭空多出应收直接拒收 ——
    ///   和 2026-10-14 手工赠送撞的是同一个坑（0 元语义绝不能靠价格判断）。
    /// </summary>
    public bool IsPrize { get; internal set; }

    /// <summary>
    /// 是不是赠品行（促销自动赠送 or 收银员手工赠送）。
    ///
    /// 界面标记、小票「（赠）」、上报 source=gift 一律认这一个口径 ——
    /// 以前各处各写一遍 `IsGift || GiftKind == "manual"`，漏掉一处就漏一处账
    /// （2026-10-14 手工赠送行被上报成 sale，后端按零售价重算直接拒单）。
    /// </summary>
    public bool IsGiftRow => IsGift || IsManualGift;

    /// <summary>
    /// 界面上要不要打「改价」标。手工赠送行 Price 也被改过（→0），但那叫赠送不叫改价；
    /// 标错会让事后复核把正常赠送当成私改价的单子查（与 SetArchivePriceOf 讲的是同一个坑）。
    /// </summary>
    public bool ShowPriceChanged => PriceChanged && !IsManualGift;

    /// <summary>本行有没有促销优惠。</summary>
    public bool HasPromo => PromoCut > 0m;

    /// <summary>单品折扣显示文案（"8.8 折"）；不打折时为空串。</summary>
    public string LineDiscountText => !HasLineDiscount ? "" : (LineDiscountPercent / 10m).ToString("0.##") + " 折";

    /// <summary>
    /// 本行金额 = 单价 × 数量 × 单品折扣 − 促销优惠（四舍五入到分，不低于 0）。
    /// 注意：整单折扣与整单促销减现不在这里算，由 <see cref="Cart.Total"/> 在合计上再扣。
    /// </summary>
    public decimal Amount => Math.Max(0m,
        decimal.Round(Price * Qty * LineDiscountPercent / 100m - PromoCut, 2, MidpointRounding.AwayFromZero));

    /// <summary>单价被收银员改过（界面上标个「改」字，便于复核）。</summary>
    public bool PriceChanged => decimal.Round(Price, 2) != decimal.Round(OrigPrice, 2);

    public string PriceText => Price.ToString("0.00");
    public string AmountText => Amount.ToString("0.00");
    public string QtyText => Num.Fmt(Qty);

    /// <summary>v1.0.45：购物车「条码」列显示（无码商品留空，不占地方）。</summary>
    public string BarcodeText => Barcode ?? "";

    /// <summary>
    /// 购物车「商品」列富模板里的促销小标签文案（v1.0.77 对标竞品）：
    /// 如「特价 −0.7」「满20加1元换购 −2.5」；本行没有促销返回空串。
    /// 金额取 PromoCut（本行促销已省的钱），标签名取 PromoTag（可能为空 → 只显示金额）。
    /// </summary>
    public string PromoBadgeText => !HasPromo ? ""
        : (string.IsNullOrEmpty(PromoTag) ? "" : PromoTag + " ") + "−" + PromoCut.ToString("0.##");

    /// <summary>
    /// 列表「标记」列（窄，最多显示一类）：赠品行标「赠」；
    /// 其次是**促销标签**（顾客看得见的优惠，最要紧）；
    /// 再次是单品折扣标「X折」；最后是改价标「改价」。
    ///
    /// ★ 手工赠送必须标「赠」而不是「改价」（需求方 2026-10-14）：
    ///   它确实把单价改成了 0，但那不是收银员私改价，是明确送出去的一件货。
    ///   标成「改价」，收银员和顾客都会以为自己多付了钱。
    /// </summary>
    public string FlagText
    {
        get
        {
            if (IsManualGift) return "赠";
            if (IsGift) return "赠品";
            if (IsPrize) return "兑";      // 兑奖行：规则价不是改价，标「兑」让收银员/顾客都看得懂
            if (Sku == Cart.ManualSku) return "手动";
            if (HasPromo && !string.IsNullOrEmpty(PromoTag)) return PromoTag;
            if (HasLineDiscount) return LineDiscountText;
            if (PriceChanged) return "改价";
            // v1.3.1：称重行标个「秤」，收银员一眼看出这行的数量是秤给的、改不了
            if (IsWeigh) return "秤";
            return "";
        }
    }

    /// <summary>
    /// 本行在购物车里的行号（1 起）。
    /// 由 <see cref="Cart.Renumber"/> 在每次刷新时按当前顺序重排 —— 删掉中间一行之后，
    /// 后面的行号要跟着往前补，否则收银员看到「1 2 4 5」会以为漏了一行货。
    /// </summary>
    public int No { get; internal set; }

    /// <summary>购物车「序号」列显示文本；还没编号（No=0）时留空，不显示 0。</summary>
    public string NoText => No > 0 ? No.ToString() : "";
}

/// <summary>数字显示小工具：去掉多余的小数尾零（3.00 → "3"，2.50 → "2.5"）。</summary>
public static class Num
{
    public static string Fmt(decimal v)
    {
        var r = decimal.Round(v, 3, MidpointRounding.AwayFromZero);
        return r == decimal.Truncate(r) ? r.ToString("0") : r.ToString("0.###");
    }
}

/// <summary>
/// 本单商品清单（纯逻辑，不依赖 WPF，可单独单测）。
///
/// 规则（需求方需求）：
///   · 扫到同款商品 → **数量叠加**（不新增一行），但必须同时满足两条：
///     ① 那一行没被改过价（v73）；② **那一行的单价跟这次要录入的价一样**（v1.0.53）。
///   · 单价：录进来时自动引用商品档案的售价；
///   · **「改价」只对那一次录入有效（v73 修）**：收银员把某行改成 2.50 之后，
///     再扫同款商品会**新开一行按档案原价**（3.50），而不是继续用改后的价。
///     原行保持改后价、数量金额都不动（收银员已经确认过的钱不能偷偷变）；
///     两行都带标记，对账/小票上一眼能看出哪一行是改过价的。
///     起因：以前合并进已改价的行 → 第二件也被按优惠价卖，直接少收钱。
///   · 「打折」是整单折扣（0~100%），合计 = 明细小计 × 折扣；
///   · 「手动金额」：没有商品、直接收一笔钱时用，固定一行，可反复改。
/// </summary>
public sealed class Cart
{
    /// <summary>手动金额行的固定 sku（不会和真实商品撞：自编码是 6 位纯数字；v74 前是字母+数字）。</summary>
    public const string ManualSku = "__MANUAL__";
    public const string ManualName = "手动输入金额（无商品）";

    private readonly List<CartLine> _lines = new();
    private int _nextId = 1;

    /// <summary>
    /// 收银员明确「顾客不参加」的促销赠品登记键（见 <see cref="GiftKey"/>）。
    ///
    /// ★ 为什么必须有这块状态：赠品行**不是**收银员加进来的，是
    ///   <see cref="SetGiftLines"/> 在每次刷新时按促销结果**整体重建**（先清后加）。
    ///   所以「取消赠送」光把那一行删掉毫无意义 —— 下一次 RefreshCart 它自己又回来了，
    ///   顾客说"不要赠品"、收银员点了取消、屏幕上一秒后又冒出来。
    ///   取消必须记在这里，重建时按它跳过。
    ///
    /// 生命周期：跟着本单走。清空本单 / 取单还原时一并清掉（那是新的一单了）。
    /// </summary>
    private readonly HashSet<string> _giftOptOut = new(StringComparer.Ordinal);

    /// <summary>
    /// 赠品「不参加」的登记键：优先自编码；ERP 赠品有时映射不到本地商品（自编码为空），
    /// 这时退回商品名 —— 否则那类赠品永远取消不掉（键为空 = 记不进去）。
    /// </summary>
    internal static string GiftKey(string? sku, string? name)
    {
        var s = (sku ?? "").Trim();
        if (s.Length > 0) return s;
        var n = (name ?? "").Trim();
        return n.Length > 0 ? "#" + n : "";
    }

    /// <summary>这件促销赠品是不是已被收银员取消（顾客不参加）。</summary>
    public bool IsGiftOptedOut(string? sku, string? name = null) => _giftOptOut.Contains(GiftKey(sku, name));

    /// <summary>取消一件促销赠品：记下来，之后重建赠品行时不再加回来。</summary>
    public void OptOutGift(string? sku, string? name = null)
    {
        var k = GiftKey(sku, name);
        if (k.Length > 0) _giftOptOut.Add(k);
    }

    /// <summary>撤销「取消赠送」登记（再点一次「赠」时用）。</summary>
    public void OptInGift(string? sku, string? name = null)
    {
        var k = GiftKey(sku, name);
        if (k.Length > 0) _giftOptOut.Remove(k);
    }

    /// <summary>本单所有被取消的赠品登记键（只读，日志/提示用）。</summary>
    public IReadOnlyCollection<string> GiftOptOutKeys => _giftOptOut;

    /// <summary>清掉全部「不参加赠送」登记（开始新的一单）。</summary>
    public void ClearGiftOptOut() => _giftOptOut.Clear();

    public IReadOnlyList<CartLine> Lines => _lines;

    /// <summary>
    /// v1.8.0（需求方 2026-12-28）：给本单每一行重排行号（1 起，按当前顺序）。
    ///
    /// 由界面唯一的刷新出口 <c>MainWindow.RefreshCart</c> 调 —— 加/删/改数量/取单/清空都过它，
    /// 挂在那里就绝不会漏。不挂在每个 Add/Remove 里，是因为赠品行重建（SetGiftLines）
    /// 也是先清后加，逐个挂钩反而容易漏掉中间某条路径。
    /// </summary>
    public void Renumber()
    {
        for (int i = 0; i < _lines.Count; i++) _lines[i].No = i + 1;
    }

    /// <summary>整单折扣百分比：100 = 不打折，88 = 8.8 折。</summary>
    public decimal DiscountPercent { get; private set; } = 100m;

    /// <summary>
    /// 整单促销减现（元，v1.0.67）。由 <see cref="PromoEngine"/> 写入；0 = 无（默认值，不影响任何现有行为）。
    /// 只用于「满额减现 / 满件减现 / 满额折扣」这类**作用于整单**的促销。
    /// </summary>
    public decimal PromoCut { get; private set; }

    /// <summary>整单促销说明（"满 500 减 50"），空 = 无。</summary>
    public string PromoNote { get; private set; } = "";

    /// <summary>本单有没有整单层面的促销优惠。</summary>
    public bool HasPromo => PromoCut > 0m;

    public decimal Subtotal => _lines.Sum(l => l.Amount);

    /// <summary>应收合计（已含整单折扣与整单促销减现）。</summary>
    public decimal Total => Math.Max(0m,
        decimal.Round(Subtotal * DiscountPercent / 100m - PromoCut, 2, MidpointRounding.AwayFromZero));

    /// <summary>本单件数（**不含赠品行** —— 赠品不算"卖出去的件数"，它在明细里单独一行显示）。</summary>
    /* 件数 = **销售口径**：促销赠送 / 手工赠送的行都不计入 ——
       赠品不是销售，把它算进件数会稀释"件单价 / 客单价"，销售报表就失真了。
       ⚠️ 赠品的实物出库与这里是两码事：出库按全部明细行走，不受本口径影响，
          （全赠单件数显示 0 是**对的**，货照出，可在「详情」里看到赠送明细）。
       ⚠️ 必须用 IsGiftRow 而不是 IsGift：手工赠送行 IsGift=false，
          只认 IsGift 会让它被算成销售件（白送的东西还挂着销售额）。
       ⚠️ 后端 total_qty 是同一个口径（见 services/sale.ts），改这边必须同步改那边。 */
    public decimal TotalQty => _lines.Where(l => !l.IsGiftRow).Sum(l => l.Qty);

    /// <summary>本单商品种数（行数口径，不含赠品行）。</summary>
    public int LineCount => _lines.Count(l => !l.IsGiftRow);

    public bool IsEmpty => _lines.Count == 0;
    public bool HasDiscount => DiscountPercent < 100m;

    /// <summary>折扣显示文案（"8.8 折"）；不打折时为空串。</summary>
    public string DiscountText => !HasDiscount ? "" : (DiscountPercent / 10m).ToString("0.##") + " 折";

    // ---------------- 定位一行 ----------------
    // 注意：改价之后同款可能有两行，所以界面上一切"改某一行"的操作
    // 都必须用行号（Id）定位，不能用自编码。

    public CartLine? FindById(int id) => _lines.FirstOrDefault(l => l.Id == id);

    /// <summary>该行在本单里的下标（-1 = 不在本单里）。</summary>
    public int IndexOf(CartLine? line) => line == null ? -1 : _lines.IndexOf(line);

    /// <summary>按自编码取（返回第一行；兼容旧调用与单测）。赠品行不算 —— 它只用于界面展示。</summary>
    public CartLine? Find(string sku) =>
        _lines.FirstOrDefault(l => !l.IsGift && string.Equals(l.Sku, sku, StringComparison.Ordinal));

    /// <summary>按下标取（越界返回 null）。</summary>
    public CartLine? At(int index) =>
        index >= 0 && index < _lines.Count ? _lines[index] : null;

    /// <summary>
    /// 同款里"还能继续叠加数量"的那一行：**单价一样**、没被改过价、也不是手动金额行。
    ///
    /// ★ v1.0.53：加了「单价必须一致」这一条。为什么必须加：
    ///   · 未定价商品（联营 / 不定价）每件的成交价是收银员当场报的，两次报的价常常不一样
    ///     （第一件 18、第二件 22）。原来只按自编码找行，第二件会被并进第一行按 18 算
    ///     —— 两件都按第一次那个价收，直接少收钱。
    ///   · 兑奖同理：买一赠一的赠品行是 0 元、第二件半价是半价，并进已有的原价行
    ///     等于把赠品/优惠也按原价收了 —— 变成多收顾客的钱。
    ///   单价不一致就**另开一行** —— 跟 v73「改过价的行不合并」是同一条道理：
    ///   同一件货卖了两个不同的价，就得看得见是两笔。
    ///
    /// ⚠️ 不能拿 `PriceChanged` 代替单价比较：它比的是"成交价 vs 档案价"，
    ///   而未定价商品档案价是 0、赠品行规则价也是 0，两种情况它都判不出来（都是 false）。
    /// </summary>
    private CartLine? MergeTarget(string sku, decimal price) =>
        _lines.FirstOrDefault(l =>
            string.Equals(l.Sku, sku, StringComparison.Ordinal) &&
            l.Sku != ManualSku &&
            !l.IsGift &&                                  // 赠品行不参与合并（它是促销产物，不是"又扫了一件"）
            !l.PriceChanged &&
            decimal.Round(l.Price, 2) == decimal.Round(price, 2));

    /// <summary>
    /// 购物车/单据上显示的商品名（v1.0.16）：全名优先，全名里没带规格的再补规格。
    /// 后台那种「简称一律写杏鲍菇、靠规格区分」的档案，也得让收银员一眼看出买的是哪一款。
    /// </summary>
    public static string CartDisplayName(Product p)
    {
        var n = (p.Name ?? "").Trim();
        if (n.Length == 0) n = (p.ShortName ?? "").Trim();
        if (n.Length == 0) return p.Sku ?? "";
        var spec = (p.Spec ?? "").Trim();
        if (spec.Length > 0 && !n.Contains(spec, StringComparison.Ordinal)) n = n + " " + spec;
        return n;
    }

    /// <summary>
    /// 录入商品：已有「同款 + 同价 + 未改价」的行 → 数量叠加；否则新增一行（单价取档案售价）。
    ///
    /// ★ 关键：**改过价的行、单价不同的行都不再被合并** —— 见类注释里 v73 / v1.0.53 的说明。
    /// </summary>
    public CartLine AddOrMerge(Product p, decimal qty = 1m)
    {
        if (qty <= 0m) qty = 1m;

        /* v1.3.1：称重商品**不合并**。同一颗白菜称两次是两次称重，两个重量、两笔钱，
           合成一行就分不清秤上到底称了哪几份（也让「数量=秤重」这个规则失效）。 */
        var isWeigh = p.IsBulk || p.PriceMode == "weight";
        var exist = isWeigh ? null : MergeTarget(p.Sku, p.PriceSale);
        if (exist != null)
        {
            exist.Qty += qty;
            return exist;
        }

        var line = new CartLine
        {
            Id = _nextId++,
            Sku = p.Sku,
            Barcode = p.Barcode ?? "",
            // v1.0.16（需求方 2026-12-18 截图）：购物车里 18 行全叫「杏鲍菇」，分不清买的是哪个。
            //   原因：这里原来优先用 ShortName，而后台 3000 个规格商品的简称都填成了「杏鲍菇」。
            //   现在改成：**全名优先**（全名本身就带规格，如「优选杏鲍菇 2.5kg」），
            //   全名为空才退回简称；规格字段若不是全名的一部分，再补在后面，保证一行能对上货。
            Name = CartDisplayName(p),
            Unit = p.Unit ?? "",
            OrigPrice = p.PriceSale,
            Price = p.PriceSale,
            Qty = qty,
            IsWeigh = isWeigh,
            CatId = p.CatId,
            // 兑奖身份必须跟着商品副本进来（AddPrizeToCart 造的是按规则价定价的副本）：
            //   上报 source='prize'、促销跳过、小票「兑」标、挂单快照，全靠这一位。
            IsPrize = p.IsPrize,
        };
        _lines.Add(line);
        return line;
    }

    /// <summary>手动金额（无商品直接收款）：固定一行，重复调用是改金额而不是加行。</summary>
    public CartLine SetManualAmount(decimal amount)
    {
        var line = Find(ManualSku);
        var v = decimal.Round(amount < 0m ? 0m : amount, 2, MidpointRounding.AwayFromZero);
        if (line == null)
        {
            line = new CartLine
            {
                Id = _nextId++,
                Sku = ManualSku,
                Name = ManualName,
                Unit = "",
                OrigPrice = v,
                Price = v,
                Qty = 1m,
            };
            _lines.Add(line);
        }
        else
        {
            line.OrigPrice = v;
            line.Price = v;
            line.Qty = 1m;
        }
        return line;
    }

    /// <summary>删掉指定的一行（按对象引用，改价后同款有两行时不会删错）。</summary>
    public bool RemoveLine(CartLine? line) => line != null && _lines.Remove(line);

    /// <summary>按自编码删（删第一行；兼容旧调用与单测）。</summary>
    public bool Remove(string sku)
    {
        var line = Find(sku);
        return line != null && _lines.Remove(line);
    }

    /// <summary>清空本单（同时把折扣、促销与「不参加赠送」登记复位，避免上一单的优惠带到下一单）。</summary>
    public void Clear()
    {
        _lines.Clear();
        DiscountPercent = 100m;
        PromoCut = 0m;
        PromoNote = "";
        _giftOptOut.Clear();
    }

    /// <summary>
    /// 一次性把促销计算结果写到本单上（<see cref="PromoEngine.Apply"/> 调它）。
    ///
    /// ★ **每行都会先清零再按参数重设** —— 促销是"全量重算"而不是"增量叠加"：
    ///   收银员删了一行、改了个数量，上次算出的行优惠必须跟着消失，
    ///   否则会留下一笔没人能解释的优惠（钱少了但找不出为什么）。
    /// </summary>
    public void SetPromoCuts(IDictionary<int, decimal>? lineCuts, IDictionary<int, string>? lineTags, decimal orderCut, string note, IDictionary<int, string>? lineStamps = null)
    {
        foreach (var l in _lines)
        {
            // 赠品行（促销自动 / 手工赠送）与兑奖行价格恒为规则价，不打折也不参与促销 ——
            //   赠品认 IsGiftRow；兑奖行认 IsPrize：它的单价是兑奖规则算出来的
            //   （+1 元换购就是 1 元），再叠促销等于把活动价改掉了，账就对不上。
            if (l.IsGiftRow || l.IsPrize) { l.PromoCut = 0m; l.PromoTag = ""; l.StampChar = ""; continue; }
            decimal c = 0m;
            if (lineCuts != null && lineCuts.TryGetValue(l.Id, out var v)) c = v;
            l.PromoCut = c > 0m ? decimal.Round(c, 2, MidpointRounding.AwayFromZero) : 0m;

            string t = "";
            if (lineTags != null && lineTags.TryGetValue(l.Id, out var s)) t = s ?? "";
            l.PromoTag = l.PromoCut > 0m ? t : "";      // 没优惠就别留标签

            // 印章：服务端算好类型，照盖；没促销也没会员价就清掉（全量重算，不留旧章）
            l.StampChar = lineStamps != null && lineStamps.TryGetValue(l.Id, out var st) ? (st ?? "") : "";
        }

        PromoCut  = orderCut > 0m ? decimal.Round(orderCut, 2, MidpointRounding.AwayFromZero) : 0m;
        PromoNote = note ?? "";
    }

    /// <summary>撤掉本单所有赠品行（促销全量重算前先清，免得上一次的赠品残留、或被当成商品再算一遍）。</summary>
    public void ClearGifts() => _lines.RemoveAll(l => l.IsGift);

    /// <summary>
    /// 按促销算出的赠品清单**整体重设**本单赠品行（先清后加，全量不增量）——
    /// <see cref="PromoEngine"/> 每次重算都会调它，所以赠品行永远跟当前促销一致，不会越积越多。
    /// </summary>
    public void SetGiftLines(IEnumerable<PromoGift>? gifts)
    {
        ClearGifts();
        if (gifts == null) return;

        foreach (var g in gifts)
        {
            if (g == null || g.Qty <= 0m) continue;
            if (string.IsNullOrWhiteSpace(g.Sku)) continue;

            // ★ 顾客明确不要这件赠品（收银员点过「赠」取消）→ 不再加回来。
            //   赠品行每次刷新都是"先清后加"，只有在这里拦一道，取消才真的算数。
            if (IsGiftOptedOut(g.Sku, g.Name)) continue;

            _lines.Add(new CartLine
            {
                Id = _nextId++,
                Sku = g.Sku,
                Barcode = g.Barcode ?? "",
                Name = g.Name ?? "",
                Unit = g.Unit ?? "",
                OrigPrice = 0m,          // 赠品没有"档案价"这一说：0 元不是改价，它本来就 0 元
                Price = 0m,
                Qty = decimal.Round(g.Qty, 3, MidpointRounding.AwayFromZero),
                CatId = g.CatId,
                IsGift = true,
            });
        }
    }

    /// <summary>
    /// 取单还原（挂单回来）：把快照里的行**原样**塞回本单 —— 含改过的价、单品折扣、数量，
    /// **不合并、不按档案原价重算**。挂单前收银员看到的金额，取单后必须一模一样。
    ///
    /// 行号（Id）在这里重新发：挂单是本机库里的一条独立记录，回来时不能沿用旧行号，
    /// 否则会和 _nextId 撞上（两行同 Id → 界面上"改选中那一行"会改错行）。
    /// </summary>
    public void Restore(IEnumerable<CartLine> lines, decimal discountPercent)
    {
        _lines.Clear();
        foreach (var l in lines)
        {
            l.Id = _nextId++;
            l.PromoCut = 0m;      // 快照里没有促销（促销要按"当下"重算）
            l.PromoTag = "";
            _lines.Add(l);
        }

        if (discountPercent < 0m) discountPercent = 0m;
        if (discountPercent > 100m) discountPercent = 100m;
        DiscountPercent = decimal.Round(discountPercent, 2, MidpointRounding.AwayFromZero);

        PromoCut  = 0m;
        PromoNote = "";
        _giftOptOut.Clear();   // 取回来的是另一单，上一单"不要哪个赠品"不能带过来
    }

    /// <summary>改数量（≤0 视为删除该行）。</summary>
    public bool SetQtyOf(CartLine? line, decimal qty)
    {
        if (line == null || !_lines.Contains(line)) return false;
        if (qty <= 0m) { _lines.Remove(line); return true; }

        line.Qty = decimal.Round(qty, 3, MidpointRounding.AwayFromZero);
        return true;
    }

    /// <summary>按自编码改数量（兼容旧调用与单测）。</summary>
    public bool SetQty(string sku, decimal qty) => SetQtyOf(Find(sku), qty);

    /// <summary>改单价（负数忽略，0 允许：赠品）。不动 OrigPrice，便于显示"已改价"。</summary>
    public bool SetPriceOf(CartLine? line, decimal price)
    {
        if (line == null || !_lines.Contains(line) || price < 0m) return false;

        line.Price = decimal.Round(price, 2, MidpointRounding.AwayFromZero);
        if (line.Sku == ManualSku) line.OrigPrice = line.Price;   // 手动行没有"档案原价"这一说
        return true;
    }

    /// <summary>按自编码改单价（兼容旧调用与单测）。</summary>
    public bool SetPrice(string sku, decimal price) => SetPriceOf(Find(sku), price);

    /// <summary>把某一行恢复成档案原价（取消这一行的改价）。</summary>
    public bool ResetPriceOf(CartLine? line)
    {
        if (line == null || !_lines.Contains(line) || line.Sku == ManualSku) return false;
        line.Price = decimal.Round(line.OrigPrice, 2, MidpointRounding.AwayFromZero);
        return true;
    }

    /// <summary>
    /// 取单时「按当前最新价结算」用：把某一行的档案价换成新价，成交价跟着一起换
    /// （数量、单品折扣不动）。
    ///
    /// 为什么 OrigPrice 也要改（而不是只改 Price）：
    ///   界面上"改价"标记的判据是 `Price != OrigPrice`。如果只改 Price，
    ///   这一行会被标成「改价」—— 可它明明是**按档案价卖的**，不是收银员私下改的价。
    ///   标记错了，事后复核就会把正常单子当成可疑单子查。
    /// </summary>
    public bool SetArchivePriceOf(CartLine? line, decimal price)
    {
        if (line == null || !_lines.Contains(line) || price < 0m) return false;

        var v = decimal.Round(price, 2, MidpointRounding.AwayFromZero);
        if (line.Sku == ManualSku)
        {
            line.Price = v;
            line.OrigPrice = v;
            return true;
        }
        line.OrigPrice = v;
        line.Price = v;
        return true;
    }

    /// <summary>整单打折（百分比 0~100）。传 100 即取消折扣。</summary>
    public bool SetDiscountPercent(decimal percent)
    {
        if (percent < 0m) percent = 0m;
        if (percent > 100m) percent = 100m;
        DiscountPercent = decimal.Round(percent, 2, MidpointRounding.AwayFromZero);
        return true;
    }

    /// <summary>对某一行单独打折（百分比 0~100；传 100 即取消这一行的折扣）。</summary>
    public bool SetLineDiscountPercent(CartLine? line, decimal percent)
    {
        if (line == null || !_lines.Contains(line)) return false;
        if (percent < 0m) percent = 0m;
        if (percent > 100m) percent = 100m;
        line.LineDiscountPercent = decimal.Round(percent, 2, MidpointRounding.AwayFromZero);
        return true;
    }

    /// <summary>对本单实际打过折的行数（含手动行；只用于状态栏提示）。</summary>
    public int ChangedLineCount => _lines.Count(l => l.PriceChanged);

    /// <summary>对账/落库用的一行摘要（如「可口可乐 330ml ×2 7.00」）。</summary>
    public static string Describe(CartLine l) =>
        $"{l.Name} ×{Num.Fmt(l.Qty)} {l.AmountText}";
}
