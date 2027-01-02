using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>建档时的商品类别（下拉用）。</summary>
public sealed class CatOption
{
    public int Id { get; set; }

    /// <summary>分类码（后台 2 位数字，自编码前缀）。老数据可能带不出来 → 空串。</summary>
    public string Code { get; set; } = "";

    /// <summary>
    /// 分类原名（与后台 bas_category.name 一模一样）。
    /// ★ 建档提交时按**这个名字**匹配后台分类，所以这里绝不能带层级前缀之类的装饰。
    /// </summary>
    public string Name { get; set; } = "";

    /// <summary>
    /// 层级显示路径（如「食品饮料 / 饮料」，v1.0.99 起 /pos/categories 带 parent_id 才拼得出来）。
    /// 老数据 / 商品推导兜底没有层级，为空 → 显示时退回 <see cref="Name"/>。
    /// </summary>
    public string Path { get; set; } = "";

    /// <summary>下拉里显示的文字。</summary>
    public string Text
    {
        get
        {
            var shown = (Path ?? "").Trim().Length > 0 ? (Path ?? "").Trim() : (Name ?? "");
            if (shown.Length == 0) return "（未命名类别）";
            // 分类码显示时取前 2 位（自编码前缀就是 2 位，如 010001 的 01）——
            // 后台 code 是 4 位层级码（0101），原样显示会让人以为前缀是 4 位。
            var c = ProductCreateRules.NormalizeCatCode(Code);
            return c != "00" ? shown + "（" + c + "）" : shown;
        }
    }

    /// <summary>
    /// WPF 的 ComboBox 不带 DisplayMemberPath 时就用 ToString() 显示 ——
    /// 少了这个重写，下拉框里会直接显示类名 <c>MiLiCashier.CatOption</c>（v100 截图抓到的）。
    /// </summary>
    public override string ToString() => Text;
}

/// <summary>
/// 建档表单里的原始输入。
///
/// ★ 全是字符串，不是 decimal —— 收银员敲进来什么样就存什么样。
///   一上来就转数字，用户输「4.」的瞬间就被吞成 4.0，界面上看着像"没反应"（金额框踩过这个坑）。
/// </summary>
public sealed class NewProductInput
{
    /// <summary>国际条码（必填）。扫到的码会自动带进来，也可以改。</summary>
    public string Barcode { get; set; } = "";

    /// <summary>商品名称（必填）。</summary>
    public string Name { get; set; } = "";

    /// <summary>类别 id（必填，必须 > 0）。</summary>
    public int CatId { get; set; }

    /// <summary>类别的分类码（用来算自编码前缀）。</summary>
    public string CatCode { get; set; } = "";

    public string CatName { get; set; } = "";

    /// <summary>零售价（必填，元）。</summary>
    public string PriceSale { get; set; } = "";

    /// <summary>进货价（选填，元）。</summary>
    public string PriceCost { get; set; } = "";

    /// <summary>单位（选填，默认「件」）。</summary>
    public string Unit { get; set; } = "";

    /// <summary>规格（选填）。</summary>
    public string Spec { get; set; } = "";

    /// <summary>自编码（选填，留空自动生成）。</summary>
    public string Sku { get; set; } = "";

    /// <summary>会员价（选填，元）。v1.0.47。</summary>
    public string PriceMember { get; set; } = "";

    /// <summary>产地（选填）。v1.0.47。</summary>
    public string Origin { get; set; } = "";

    /// <summary>商品简称（选填，留空自动截名称前 8 字）。v1.0.48。</summary>
    public string ShortName { get; set; } = "";

    // ================= v1.0.52：照行业主流「商品档案」补齐的录入项 =================
    // ★ 一律**选填**。收银台前面还排着队，多一个必填就多一次卡壳（v100 定的老规矩没变）。

    /// <summary>助记码（拼音首字母）。</summary>
    public string Mnemonic { get; set; } = "";

    /// <summary>英文名称。</summary>
    public string EnName { get; set; } = "";

    /// <summary>品牌。</summary>
    public string Brand { get; set; } = "";

    /// <summary>包装单位（整件单位，如 箱）。</summary>
    public string PackUnit { get; set; } = "";

    /// <summary>批发价（元）。</summary>
    public string PriceWhole { get; set; } = "";

    /// <summary>最低售价（元）。</summary>
    public string PriceMin { get; set; } = "";

    /// <summary>进项税率（%，如 13.5）。</summary>
    public string TaxIn { get; set; } = "";

    /// <summary>采购因子（默认 1）。</summary>
    public string BuyFactor { get; set; } = "";

    /// <summary>经营方式：purchase 购销 / joint 联营 / consign 代销。</summary>
    public string BizMode { get; set; } = "purchase";

    /// <summary>计价方式：normal 普通 / weight 计量（称重）/ piece 计件。</summary>
    public string PriceMode { get; set; } = "normal";

    public bool IsBulk { get; set; }
    public bool IsFresh { get; set; }
    public bool IsHot { get; set; }
    public bool AllowDiscount { get; set; } = true;
    public bool AllowBargain { get; set; } = true;
    public bool AllowReturn { get; set; } = true;

    /// <summary>商品成分。</summary>
    public string Composition { get; set; } = "";
}

/// <summary>建档校验结果。</summary>
public sealed class CreateCheck
{
    /// <summary>通过为 true。</summary>
    public bool Ok { get; set; }

    /// <summary>不通过的原因（给收银员看的人话）；通过时为空串。</summary>
    public string Msg { get; set; } = "";

    /// <summary>通过时给出来的商品（可直接写本机档案 + 录入本单）。</summary>
    public Product? Item { get; set; }
}

/// <summary>
/// 扫码建档的规则（纯逻辑，不依赖 WPF / SQLite，可单独单测）。
///
/// 「建档」= 把顾客手上这件货当场登记成商品档案。字段与后台「商品管理 → 商品档案」一一对应，
/// 这样后台看起来才不会像另一套东西：
///   条码 barcode / 名称 name / 类别 cat_id / 零售价 price_sale / 进货价 price_cost
///   / 单位 unit / 规格 spec / 自编码 sku
///
/// ★ 必填只有四项：**条码、名称、类别、零售价**（需求方 v100 定的）。
///   进货价这类"以后能补"的先不拦 —— 收银台前面还排着队，多一个必填就多一次卡壳。
/// </summary>
public static class ProductCreateRules
{
    public const string DefaultUnit = "件";

    public const int MaxBarcodeLen = 40;
    public const int MaxNameLen = 80;
    public const int MaxUnitLen = 10;
    public const int MaxSpecLen = 40;
    public const int MaxSkuLen = 32;
    public const int MaxMnemonicLen = 20;      // v1.0.52
    public const int MaxEnNameLen = 80;        // v1.0.52
    public const int MaxBrandLen = 40;         // v1.0.52
    public const int MaxPackUnitLen = 10;      // v1.0.52
    public const int MaxCompositionLen = 255;  // v1.0.52

    /// <summary>单价上限（元）。与后台 money 字段的上限保持一致，免得后台存不下。</summary>
    public const decimal MaxMoney = 999999.99m;

    /// <summary>
    /// 校验并组装。
    /// </summary>
    /// <param name="f">表单输入。</param>
    /// <param name="existingSkus">本机已有的全部自编码（用来"留空自动生成"和"撞码拦截"）。</param>
    public static CreateCheck Validate(NewProductInput? f, IEnumerable<string>? existingSkus)
    {
        var r = new CreateCheck();
        if (f == null) { r.Msg = "没有拿到要建档的内容。"; return r; }

        var skus = (existingSkus ?? Array.Empty<string>())
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Select(s => s.Trim())
            .ToList();

        // ---- 条码（必填）----
        // 顺手做归一化：去零宽字符、全角转半角 —— 扫码枪/输入法带进来的脏字符会让
        // "同一个条码"变成两个不同的字符串，档案里就会出现两条一样的货。
        var barcode = ProductLookup.Normalize(f.Barcode);
        if (barcode.Length == 0) { r.Msg = "请填商品条码（扫码或手输都行）。"; return r; }
        if (barcode.Length > MaxBarcodeLen)
        {
            r.Msg = $"条码太长了（{barcode.Length} 位，最多 {MaxBarcodeLen} 位），请核对一下是不是扫串行了。";
            return r;
        }

        // ---- 名称（必填）----
        var name = (f.Name ?? "").Trim();
        if (name.Length == 0) { r.Msg = "请填商品名称。"; return r; }
        if (name.Length > MaxNameLen)
        {
            r.Msg = $"商品名称太长了（{name.Length} 个字，最多 {MaxNameLen} 个字）。";
            return r;
        }

        // ---- 类别（必填）----
        if (f.CatId <= 0)
        {
            r.Msg = "请选择商品类别。本机还没有类别时，先到后台「商品管理 → 商品分类」建好，再回收银台点一次「同步商品」。";
            return r;
        }

        // ---- 零售价（必填）----
        if (string.IsNullOrWhiteSpace(f.PriceSale)) { r.Msg = "请填零售价。"; return r; }
        if (!TryMoney(f.PriceSale, out var sale))
        {
            r.Msg = "零售价只能填数字，例如 4.5、12、19.90。";
            return r;
        }
        if (sale <= 0m) { r.Msg = "零售价要大于 0。"; return r; }
        if (sale > MaxMoney) { r.Msg = $"零售价太大了（上限 {MaxMoney:0.00} 元）。"; return r; }

        // ---- 进货价（选填）----
        var cost = 0m;
        if (!string.IsNullOrWhiteSpace(f.PriceCost))
        {
            if (!TryMoney(f.PriceCost, out cost))
            {
                r.Msg = "进货价只能填数字（不想填就留空），例如 3.2、8。";
                return r;
            }
            if (cost < 0m) { r.Msg = "进货价不能是负数。"; return r; }
            if (cost > MaxMoney) { r.Msg = $"进货价太大了（上限 {MaxMoney:0.00} 元）。"; return r; }
        }

        // ---- 单位 / 规格（选填）----
        var unit = (f.Unit ?? "").Trim();
        if (unit.Length == 0) unit = DefaultUnit;
        if (unit.Length > MaxUnitLen) { r.Msg = $"单位太长了（最多 {MaxUnitLen} 个字）。"; return r; }

        var spec = (f.Spec ?? "").Trim();
        if (spec.Length > MaxSpecLen) { r.Msg = $"规格太长了（最多 {MaxSpecLen} 个字）。"; return r; }

        // ---- 会员价（选填，v1.0.47）----
        var member = 0m;
        if (!string.IsNullOrWhiteSpace(f.PriceMember))
        {
            if (!TryMoney(f.PriceMember, out member))
            {
                r.Msg = "会员价只能填数字（不想填就留空），例如 3.2、8。";
                return r;
            }
            if (member < 0m) { r.Msg = "会员价不能是负数。"; return r; }
            if (member > MaxMoney) { r.Msg = $"会员价太大了（上限 {MaxMoney:0.00} 元）。"; return r; }
        }

        var origin = (f.Origin ?? "").Trim();

        // ---- v1.0.52：照行业主流「商品档案」补进来的那批（全部选填）----
        string mnemonic, enName, brand, packUnit, composition;
        if (!TryOptionalText(f.Mnemonic, MaxMnemonicLen, "助记码", out mnemonic, out var eMne)) { r.Msg = eMne; return r; }
        if (!TryOptionalText(f.EnName, MaxEnNameLen, "英文名称", out enName, out var eEn)) { r.Msg = eEn; return r; }
        if (!TryOptionalText(f.Brand, MaxBrandLen, "品牌", out brand, out var eBr)) { r.Msg = eBr; return r; }
        if (!TryOptionalText(f.PackUnit, MaxPackUnitLen, "包装单位", out packUnit, out var ePu)) { r.Msg = ePu; return r; }
        if (!TryOptionalText(f.Composition, MaxCompositionLen, "商品成分", out composition, out var eCo)) { r.Msg = eCo; return r; }

        if (!TryOptionalMoney(f.PriceWhole, "批发价", out var whole, out var eWh)) { r.Msg = eWh; return r; }
        if (!TryOptionalMoney(f.PriceMin, "最低售价", out var minPrice, out var eMn)) { r.Msg = eMn; return r; }
        if (!TryOptionalRate(f.TaxIn, "进项税率", 100m, out var taxIn, out var eTx)) { r.Msg = eTx; return r; }
        if (!TryOptionalRate(f.BuyFactor, "采购因子", 9999m, out var buyFactor, out var eBf)) { r.Msg = eBf; return r; }
        if (string.IsNullOrWhiteSpace(f.BuyFactor)) buyFactor = 1m;   // 与后台默认值一致
        if (buyFactor <= 0m) buyFactor = 1m;                          // 0 会让订货换算除零，收 1

        // 经营方式 / 计价方式：只认后台那套代码，别的值一律回默认 ——
        // 收银台传个后台认不得的串过去，crud 那边会存成脏值，两条主线就对不上了。
        var bizMode = (f.BizMode ?? "").Trim();
        if (bizMode != "joint" && bizMode != "consign") bizMode = "purchase";
        var priceMode = (f.PriceMode ?? "").Trim();
        if (priceMode != "weight" && priceMode != "piece") priceMode = "normal";

        // ---- 简称（选填，v1.0.48）：留空自动截名称前 8 字，与后台保存规则一致 ----
        var shortName = (f.ShortName ?? "").Trim();
        if (shortName.Length == 0) shortName = name.Length > 8 ? name.Substring(0, 8) : name;
        if (shortName.Length > 40) shortName = shortName.Substring(0, 40);

        // ---- 自编码：填了就按填的来（并拦撞码），留空自动生成 ----
        var given = OnlyDigits(f.Sku);
        string sku;
        if (given.Length > 0)
        {
            if (given.Length > MaxSkuLen) { r.Msg = $"自编码太长（最多 {MaxSkuLen} 位数字）。"; return r; }
            if (skus.Contains(given, StringComparer.OrdinalIgnoreCase))
            {
                r.Msg = $"自编码 {given} 这台机器上已经有了（别的商品在用），换一个或者留空让系统自动生成。";
                return r;
            }
            sku = given;
        }
        else
        {
            sku = NextSku(f.CatCode, skus);
        }

        var catName = (f.CatName ?? "").Trim();
        if (catName.Length == 0) catName = "未分类";

        r.Ok = true;
        r.Item = new Product
        {
            Sku = sku,
            Barcode = barcode,
            Name = name,
            PriceSale = sale,
            PriceCost = cost,
            PriceMember = member,
            Origin = origin,
            ShortName = shortName,
            CatId = f.CatId,
            CatName = catName,
            Unit = unit,
            Spec = spec,
            // v1.0.52：照行业主流商品档案补齐的那批
            Mnemonic = mnemonic,
            EnName = enName,
            Brand = brand,
            PackUnit = packUnit,
            PriceWhole = whole,
            PriceMin = minPrice,
            BuyFactor = buyFactor,
            BizMode = bizMode,
            PriceMode = priceMode,
            IsBulk = f.IsBulk,
            IsFresh = f.IsFresh,
            IsHot = f.IsHot,
            AllowDiscount = f.AllowDiscount,
            AllowBargain = f.AllowBargain,
            AllowReturn = f.AllowReturn,
            TaxIn = taxIn,
            Composition = composition,
            Status = 1,
            // 生命周期：与后台「商品档案」新建时的默认值一致（建档）。
            // 这件货卖出去以后，后台的流转规则会把它自动转成「新品」。
            Life = "draft",
            UpdatedAt = "",
        };
        return r;
    }

    /// <summary>
    /// 下一个自编码：分类码(2位) + 流水(4位)，如 010001。
    /// ★ 规则与后台 <c>pos_next_sku()</c> 完全一致 —— 两边各写一套迟早会撞码。
    ///   本机先算出来是为了断网也能建档；联网上传时后台若发现这个码被别的门店占了，
    ///   会换一个并回传（客户端跟着改）。
    /// </summary>
    public static string NextSku(string? catCode, IEnumerable<string>? existingSkus)
    {
        var code = NormalizeCatCode(catCode);
        var taken = new HashSet<string>(
            (existingSkus ?? Array.Empty<string>())
                .Where(s => !string.IsNullOrWhiteSpace(s))
                .Select(s => s.Trim()),
            StringComparer.OrdinalIgnoreCase);

        var seq = 0;
        foreach (var s in taken)
        {
            if (!s.StartsWith(code, StringComparison.Ordinal)) continue;
            var tail = s.Substring(code.Length);
            if (tail.Length < 4 || !ProductLookup.AllDigits(tail.Substring(0, 4))) continue;
            var n = int.Parse(tail.Substring(0, 4), CultureInfo.InvariantCulture);
            if (n > seq) seq = n;
        }

        // 撞了就往后顺延，最多试到 9999（4 位流水用满就是 9999 件，正常门店够用）
        for (var i = seq + 1; i <= 9999; i++)
        {
            var sku = code + i.ToString("D4", CultureInfo.InvariantCulture);
            if (!taken.Contains(sku)) return sku;
        }
        // 极端情况（该类别 1 万件用完）：退到"分类码 + 5 位流水"，仍然纯数字、仍然唯一
        return code + (seq + 1).ToString("D5", CultureInfo.InvariantCulture);
    }

    /// <summary>分类码归一化：只留数字，取前 2 位，补足 2 位；没有就 00（与后台一致）。</summary>
    public static string NormalizeCatCode(string? code)
    {
        var d = OnlyDigits(code);
        if (d.Length == 0) return "00";
        if (d.Length > 2) d = d.Substring(0, 2);
        return d.PadLeft(2, '0');
    }

    /// <summary>只留阿拉伯数字（全角数字先折半角）。后台的自编码规则就是这个。</summary>
    public static string OnlyDigits(string? s)
    {
        var n = ProductLookup.Normalize(s);
        var sb = new StringBuilder(n.Length);
        foreach (var ch in n)
        {
            if (ch >= '0' && ch <= '9') sb.Append(ch);
        }
        return sb.ToString();
    }

    /// <summary>
    /// 定价毛利率（照行业主流「价格信息」里那个只读项）：(零售价 − 进货价) ÷ 零售价。
    ///
    /// ★ 分母是**零售价**（毛利率），不是进货价（加成率）—— 门店口径统一用毛利率。
    ///   零售价 ≤ 0 时返回 null（界面上显示「—」）。
    /// </summary>
    public static decimal? MarginRate(decimal sale, decimal cost)
    {
        if (sale <= 0m) return null;
        return (sale - cost) / sale * 100m;
    }

    /// <summary>
    /// 选填文本 + 长度上限校验（v1.0.52）。留空合法。
    /// </summary>
    private static bool TryOptionalText(string? text, int maxLen, string label, out string value, out string err)
    {
        value = (text ?? "").Trim();
        err = "";
        if (value.Length > maxLen) { err = $"{label}太长了（{value.Length} 个字，最多 {maxLen} 个）。"; return false; }
        return true;
    }

    /// <summary>选填金额（v1.0.52）：留空 = 0；填了必须是非负数字且不超上限。</summary>
    private static bool TryOptionalMoney(string? text, string label, out decimal value, out string err)
    {
        value = 0m;
        err = "";
        if (string.IsNullOrWhiteSpace(text)) return true;
        if (!TryMoney(text, out value)) { err = label + "只能填数字（不想填就留空），例如 3.2、8。"; return false; }
        if (value < 0m) { err = label + "不能是负数。"; return false; }
        if (value > MaxMoney) { err = label + $"太大了（上限 {MaxMoney:0.00} 元）。"; return false; }
        return true;
    }

    /// <summary>选填数值（税率 / 因子，v1.0.52）：留空 = <paramref name="dflt"/>。</summary>
    private static bool TryOptionalRate(string? text, string label, decimal max, out decimal value, out string err)
    {
        value = 0m;
        err = "";
        if (string.IsNullOrWhiteSpace(text)) return true;
        if (!TryMoney(text, out value)) { err = label + "只能填数字（不想填就留空），例如 13、1.5。"; return false; }
        if (value < 0m) { err = label + "不能是负数。"; return false; }
        if (value > max) { err = label + $"太大了（上限 {max:0.##}）。"; return false; }
        return true;
    }

    /// <summary>把一个金额文本转成元。容忍全角数字、中文句号、千分位逗号。</summary>
    public static bool TryMoney(string? text, out decimal value)
    {
        value = 0m;
        var s = ProductLookup.Normalize(text)
            .Replace("，", ".").Replace(",", "")
            .Replace("。", ".").Replace("．", ".").Replace("·", ".");
        if (s.Length == 0) return false;
        return decimal.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out value);
    }
}
