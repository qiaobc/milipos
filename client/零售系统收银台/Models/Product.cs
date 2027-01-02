namespace MiLiCashier.Models;

/// <summary>
/// 线下商品档案（后台「线下商品」维护 → api/products.php 下发 → 本机 SQLite 缓存）。
///
/// ★ 两个"码"的区别，改这里时别搞混：
///   Barcode 国际条码 —— 厂家印在包装上的 EAN/UPC，**允许重复**。
///                       扫到重码时收银台会弹选择框让收银员挑（上下键 / 触摸点击）。
///   Sku     自编码   —— 店内自己编的码，**唯一**，**纯数字**：类别码(2位) + 流水(4位)，
///                       如饮料类(01) 的第一个商品 = 010001。后台留空即自动生成。
///                       （v74 之前是 P100001 这种字母码，已废弃 —— 字母码打印条码、
///                        手输口报都别扭，不符合 ERP 惯例。）
///                       两个码收银台都认，且自编码精确匹配优先。
///
/// 金额：PriceSale / PriceCost 都是【元】（后台存的是分，下发时按分给，这边除 100）。
/// </summary>
public class Product
{
    /// <summary>自编码（唯一，对应 SupermarketERP 的 sku_code）。</summary>
    public string Sku { get; set; } = "";

    /// <summary>
    /// SupermarketERP 的商品主键（数字），结算上报 /api/pos/checkout 时按它定位商品。
    /// 同步商品档案时从 goods_sku.id 填进来；米粒本地自编码只作展示与本地检索用。
    /// </summary>
    public long SkuId { get; set; }

    /// <summary>国际条码（可为空，可重复）。</summary>
    public string Barcode { get; set; } = "";

    public string Name { get; set; } = "";

    /// <summary>售价（元），收银台录商品时自动引用它。</summary>
    public decimal PriceSale { get; set; }

    /// <summary>
    /// 会员价（元）。0 = 没设（收银按会员等级折扣算）。
    /// 后台一直有这字段（v1.0.14 前就有 member_price），v1.0.47 起下发接住，主要给价签打印用。
    /// </summary>
    public decimal PriceMember { get; set; }

    /// <summary>产地（v1.0.47：后台 v1.0.26 商品档案新字段），价签打印可选印。</summary>
    public string Origin { get; set; } = "";

    /// <summary>
    /// 商品简称（v1.0.48：后台 v1.0.27 新字段，留空 = 后台自动截名称前 8 字）。
    /// 收银购物车、交易小票默认显示它（空回退全名），价签可选简称或全名。
    /// </summary>
    public string ShortName { get; set; } = "";

    /// <summary>小票/购物车显示名：优先简称，空回退全名。</summary>
    public string DisplayName => string.IsNullOrWhiteSpace(ShortName) ? Name : ShortName;

    // ================= v1.0.52：照行业主流「商品档案」补齐的字段 =================
    // ★ 这一批**只做「录入 + 上传后台 + 主界面展示」**，一律不接行为门控：
    //   AllowDiscount 这类字段先老老实实传上去，收银台该打折还打折 ——
    //   拿一个刚加上、后台还没人维护过的字段去卡收银动作，只会让门店当场卖不出货。
    //   等后台把这批字段用起来、需求方确认规则后，再单独一版接行为。

    /// <summary>助记码（名称拼音首字母，如 椰树矿泉水 → yskqs）。主界面搜索认它。</summary>
    public string Mnemonic { get; set; } = "";

    /// <summary>英文名称。</summary>
    public string EnName { get; set; } = "";

    /// <summary>品牌。主界面商品块副行可显示。</summary>
    public string Brand { get; set; } = "";

    /// <summary>包装单位（整件单位，如 箱）。零卖仍按 <see cref="Unit"/> 算。</summary>
    public string PackUnit { get; set; } = "";

    /// <summary>批发价（元）。</summary>
    public decimal PriceWhole { get; set; }

    /// <summary>最低售价（元）。0 = 不限。仅上传留档，暂不拦改价。</summary>
    public decimal PriceMin { get; set; }

    /// <summary>采购因子（订货换算倍数，默认 1）。</summary>
    public decimal BuyFactor { get; set; } = 1m;

    /// <summary>经营方式：purchase 购销 / joint 联营 / consign 代销。</summary>
    public string BizMode { get; set; } = "purchase";

    /// <summary>计价方式：normal 普通 / weight 计量（称重）/ piece 计件。</summary>
    public string PriceMode { get; set; } = "normal";

    /// <summary>散装（称重）商品。</summary>
    public bool IsBulk { get; set; }

    /// <summary>生鲜标识。</summary>
    public bool IsFresh { get; set; }

    /// <summary>爆款（推荐到收银台前排）。</summary>
    public bool IsHot { get; set; }

    /// <summary>允许前台手工折扣。默认 true —— 老档案没有这列时行为不变。</summary>
    public bool AllowDiscount { get; set; } = true;

    /// <summary>允许前台手工议价。</summary>
    public bool AllowBargain { get; set; } = true;

    /// <summary>允许前台退换货。</summary>
    public bool AllowReturn { get; set; } = true;

    /// <summary>进项税率（单位 %，如 13.5）。</summary>
    public decimal TaxIn { get; set; }

    /// <summary>商品成分（照行业主流「辅助信息」）。</summary>
    public string Composition { get; set; } = "";

    /// <summary>进价（元），仅后台看毛利，收银台不显示。</summary>
    public decimal PriceCost { get; set; }

    // ================= SupermarketERP 已下发、但此前未接的字段（v3 补齐） =================
    // 这些字段 ERP /api/pos/products 已经返回，本地档案补齐后可用于库存展示与改价/舍零权限门控。

    /// <summary>当前仓库库存（ERP 按 warehouse_id join inv_stock 返回，展示用，不用于本地库存扣减）。</summary>
    public decimal StockQty { get; set; }

    /// <summary>是否允许前台改价（ERP 商品级开关 allow_price_edit）。</summary>
    public bool AllowPriceEdit { get; set; } = true;

    /// <summary>前台改价权限（ERP front_price_edit）。</summary>
    public bool FrontPriceEdit { get; set; } = true;

    /// <summary>是否允许舍零（ERP allow_rounding）。</summary>
    public bool AllowRounding { get; set; } = true;

    /// <summary>多条码数量（ERP 同一商品绑定的条码条数）。</summary>
    public int BarcodeCount { get; set; }

    public int CatId { get; set; }

    /// <summary>类别名（后台带下来，收银台左侧按它分组）。</summary>
    public string CatName { get; set; } = "";

    public string Supplier { get; set; } = "";

    /// <summary>单位（件 / 瓶 / 包 / 斤 …）。</summary>
    public string Unit { get; set; } = "件";

    public string Spec { get; set; } = "";

    public int Status { get; set; } = 1;

    /// <summary>
    /// 生命周期态（后台 v1.0.5 起下发）：draft 建档 / new 新品 / normal 正常 /
    /// retire 淘汰 / stopbuy 停购 / closed 停用。
    ///
    /// 空串 = 老版本后台没下发（一律按可售处理）。
    /// ★ 只有 retire 淘汰 和 closed 停用 是【禁售】：这两态的商品后台会照常下发下来，
    ///   但收银台不能录入 —— 目的是扫码时能告诉收银员"这货为什么不能卖"，
    ///   而不是干巴巴一句"档案里没有这个码"（需求方反馈那样不合理）。
    ///   stopbuy 停购只是不许进货，照常卖，所以不在禁售之列。
    /// </summary>
    public string Life { get; set; } = "";

    /// <summary>是否禁售（淘汰 / 停用）。</summary>
    public bool IsBlocked => Life == "retire" || Life == "closed";

    /// <summary>禁售原因（人话，扫码提示用）。</summary>
    public string BlockReason => Life == "retire" ? "该商品已淘汰" : (Life == "closed" ? "该商品已停用" : "");

    public string UpdatedAt { get; set; } = "";

    // ---- 兑奖字段（后台 v1.0.14 商品档案下发；需求方需求：商品档案加「兑奖商品」）----
    // 只新增、不改动任何已有字段，老档案这些默认就是「非兑奖」。

    /// <summary>是否兑奖商品（后台 is_prize：0/1）。</summary>
    public bool IsPrize { get; set; }

    /// <summary>
    /// 兑奖规则（后台 prize_rule）：空 = 未配置；bogo = 买一赠一；halfbuy = 第二瓶半价；plusbuy = 加价购。
    /// 规则为空但 <see cref="IsPrize"/>=true 时，兑奖窗按 0 元处理并提示未配置规则。
    /// </summary>
    public string PrizeRule { get; set; } = "";

    /// <summary>加价购时顾客要额外付的钱（元，后台 prize_param）。其它规则下忽略。</summary>
    public decimal PrizeParam { get; set; }

    /// <summary>左侧按钮上显示的一行小字：单位 + 规格。</summary>
    public string SubText
    {
        get
        {
            var u = (Unit ?? "").Trim();
            var s = (Spec ?? "").Trim();
            if (u.Length > 0 && s.Length > 0) return u + " · " + s;
            if (s.Length > 0) return s;
            return u;
        }
    }
}
