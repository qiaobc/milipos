using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using MiLiCashier.Data;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>
/// 扫码建档的录入窗（v100，需求方需求；v1.0.52 照行业主流「商品档案」重排）。
///
/// 从哪来：扫到的商品条码在本机档案里查不到 → 问一句「商品不存在，是否建档」→ 点「是」就开这个窗。
/// 干什么：把顾客手上这件货当场登记成商品档案。字段与后台「商品管理 → 商品档案」一一对应：
///         基本信息 / 价格信息 / 营业与采购 / 辅助信息 四组（照行业主流分组方式）。
/// 必填四项：**条码、商品名称、商品类别、零售价**（其余可以留空，以后到后台补）。
///
/// ★ 窗口自己不写库、不动本单：只把校验通过的 <see cref="Created"/> 交回给 MainWindow，
///   由它写本机档案、排上传队列、把这件货录进本单。这样这个窗能用样例数据单独截图验证。
///
/// ⚠️ 这个窗**故意不关输入法**（对比 PayDialog / NumInputDialog 都调了 Ime.Disable）：
///    商品名称基本是中文，关掉输入法就等于让收银员打不出名字。
/// </summary>
public partial class ProductCreateDialog : Window
{
    /// <summary>建档成功后交给调用方的商品（取消时为 null）。</summary>
    public Product? Created { get; private set; }

    /// <summary>有没有用后台商品库读到的名称（回到主界面后提示用）。</summary>
    public bool NameFromLibrary { get; private set; }

    private readonly string _barcode;
    private readonly List<CatOption> _cats;
    private readonly List<string> _existingSkus;

    /// <summary>截图/演示用：跳过"从商品库读取名称"这个网络动作。</summary>
    private bool _noLookup;

    /// <summary>截图/演示用：类别下拉建好后默认选中的类别名。</summary>
    private string _shotCatName = "";

    public ProductCreateDialog(string barcode, IEnumerable<CatOption> cats, IEnumerable<string> existingSkus)
    {
        InitializeComponent();

        _barcode = ProductLookup.Normalize(barcode);
        _cats = (cats ?? Enumerable.Empty<CatOption>()).ToList();
        _existingSkus = (existingSkus ?? Enumerable.Empty<string>()).ToList();

        BarcodeBox.Text = _barcode;
        UnitBox.Text = ProductCreateRules.DefaultUnit;
        BuyFactorBox.Text = "1";
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        // v1.0.52：窗口 740 高，在 768 的小屏上会顶到底、底部按钮看不见 ——
        // 限到工作区高度以内（表单区是 ScrollViewer，内容超高自己滚）。
        try
        {
            var wa = SystemParameters.WorkArea;
            if (wa.Height > 300 && Height > wa.Height - 30) Height = wa.Height - 30;
            if (wa.Width > 500 && Width > wa.Width - 30) Width = wa.Width - 30;
        }
        catch { /* 取不到工作区就按设计尺寸开 */ }

        // 维护记录（照行业主流后台内页底部那排）：新建时就是当前操作员 + 当前时间
        try
        {
            var who = (Session.Display ?? "").Trim();
            if (who.Length == 0) who = (Session.Name ?? "").Trim();
            if (who.Length == 0) who = "—";
            MetaText.Text = "建档人 " + who + " · 建档时间 " + DateTime.Now.ToString("yyyy-MM-dd HH:mm");
        }
        catch { MetaText.Text = ""; }

        UpdateMarginText();
        FillCats();
        RefreshSkuPreview();

        if (_noLookup)
        {
            // 截图/演示：联网那步跳过，提示文字由 ShotFillSample 摆好，别覆盖
            FocusName();
            return;
        }

        if (!ProductUploader.Configured)
        {
            NameHint.Text = "这台收银机没连后台，名称请手工填（中文直接打就行）。";
            FocusName();
            return;
        }

        NameHint.Text = "正在从商品库读取名称…";

        // 联网查一次：后台商品库里如果有这个条码，名称/价格/类别就都填好，收银员只核对一眼
        var code = _barcode;
        _ = Task.Run(() => ProductUploader.Lookup(code)).ContinueWith(t =>
        {
            var r = t.Result;
            Dispatcher.BeginInvoke(new Action(() => ApplyLookup(r)));
        });
    }

    private void FocusName()
    {
        // 条码已经填好了，焦点直接落到名称上 —— 收银员进来就能打字
        if ((NameBox.Text ?? "").Trim().Length == 0) NameBox.Focus();
    }

    /// <summary>把后台商品库读回来的内容填进表单（只填还空着的项，绝不覆盖收银员已经改过的）。</summary>
    private void ApplyLookup(ProductLookupResult r)
    {
        try
        {
            if (r.Found)
            {
                if (r.Name.Length > 0 && (NameBox.Text ?? "").Trim().Length == 0)
                {
                    NameBox.Text = r.Name;
                    NameFromLibrary = true;
                }

                if (r.PriceSale > 0m && (SaleBox.Text ?? "").Trim().Length == 0)
                    SaleBox.Text = Money(r.PriceSale);
                if (r.PriceCost > 0m && (CostBox.Text ?? "").Trim().Length == 0)
                    CostBox.Text = Money(r.PriceCost);
                if (r.PriceMember > 0m && (MemberBox.Text ?? "").Trim().Length == 0)
                    MemberBox.Text = Money(r.PriceMember);
                if (r.Unit.Length > 0) UnitBox.Text = r.Unit;
                if (r.Spec.Length > 0 && (SpecBox.Text ?? "").Trim().Length == 0) SpecBox.Text = r.Spec;

                // v1.0.52：后台档案里有的都替收银员填上（同样只填空着的）
                if (r.ShortName.Length > 0 && (ShortBox.Text ?? "").Trim().Length == 0) ShortBox.Text = r.ShortName;
                if (r.Brand.Length > 0 && (BrandBox.Text ?? "").Trim().Length == 0) BrandBox.Text = r.Brand;
                if (r.Mnemonic.Length > 0 && (MnemonicBox.Text ?? "").Trim().Length == 0) MnemonicBox.Text = r.Mnemonic;
                if (r.PackUnit.Length > 0 && (PackUnitBox.Text ?? "").Trim().Length == 0) PackUnitBox.Text = r.PackUnit;

                SelectCat(r.CatId);

                NameHint.Text = "名称、价格已按商品库里的档案填好（后台已有这件货）。核对无误就点「建档并录入本单」。";
            }
            else
            {
                NameHint.Text = "商品库里没查到，名称手工填一下（中文直接打就行）。";
                FocusName();
            }
        }
        catch
        {
            NameHint.Text = "名称请手工填。";
        }
    }

    private static string Money(decimal v) => v.ToString("0.##");

    /// <summary>类别下拉：只列真实的商品类别（建档必选）。本机一个类别都没有时说清怎么弄。</summary>
    private void FillCats()
    {
        CatCombo.Items.Clear();
        foreach (var c in _cats) CatCombo.Items.Add(c);

        if (_cats.Count == 0)
        {
            CatHint.Text = "本机还没有商品类别，没法建档：先到后台「商品管理 → 商品分类」建一个，"
                         + "回收银台点顶部「同步商品」；或者让这件货先在后台建档再同步下来。";
            SetError("");
            // v1.0.97：一个类别都没有时，建档**必然**过不了校验（类别是必填项）。
            // 以前是让收银员点「建档并录入本单」→ 校验失败 → 红字飘在滚动区最底部看不见 →
            // 现场反馈三个字「建档无效」。现在直接把保存键摁掉，原因写在光标提示里。
            OkBtn.IsEnabled = false;
            OkBtn.ToolTip = "本机还没有商品类别，没法建档：先到后台「商品管理 → 商品分类」建一个，"
                          + "再回收银台点顶部「同步商品」；或者让这件货先在后台建档再同步下来。";
        }
        else
        {
            CatHint.Text = "类别会影响自编码前缀（分类码 2 位 + 流水 4 位，如 010001）。";
            OkBtn.IsEnabled = true;
            OkBtn.ToolTip = null;
        }

        // 截图/演示：把默认选中的类别摆好，让「留空自动生成」的自编码预览也能出图
        if (_shotCatName.Length > 0) SelectCatByName(_shotCatName);
    }

    private void SelectCatByName(string name)
    {
        for (var i = 0; i < CatCombo.Items.Count; i++)
        {
            if (CatCombo.Items[i] is CatOption c && c.Name == name)
            {
                CatCombo.SelectedIndex = i;
                return;
            }
        }
    }

    private void SelectCat(int catId)
    {
        if (catId <= 0) return;
        for (var i = 0; i < CatCombo.Items.Count; i++)
        {
            if (CatCombo.Items[i] is CatOption c && c.Id == catId)
            {
                CatCombo.SelectedIndex = i;
                return;
            }
        }
    }

    private CatOption? SelectedCat => CatCombo.SelectedItem as CatOption;

    private void CatCombo_SelectionChanged(object sender, SelectionChangedEventArgs e) => RefreshSkuPreview();

    private void Field_TextChanged(object sender, TextChangedEventArgs e)
    {
        RefreshSkuPreview();
        UpdateMarginText();
        SetError("");   // v1.0.97：一改字段就收起红字，别留着上一轮的责备
    }

    /// <summary>
    /// 显示/收起校验红字。v1.0.97：没话时 Collapsed（不是留空占位）——
    /// 这行现在固定在按钮上方，常驻会白占一行。
    /// </summary>
    private void SetError(string msg)
    {
        ErrorText.Text = msg ?? "";
        ErrorText.Visibility = string.IsNullOrEmpty(msg) ? Visibility.Collapsed : Visibility.Visible;
    }

    /// <summary>把下拉的选中项取成后台认的代码（purchase/joint/consign、normal/weight/piece）。</summary>
    private static string ComboTag(ComboBox c, string fallback)
    {
        var tag = (c.SelectedItem as ComboBoxItem)?.Tag as string;
        return string.IsNullOrWhiteSpace(tag) ? fallback : tag!;
    }

    /// <summary>按代码选中下拉项（编辑/回填时用）。</summary>
    private static void SelectComboTag(ComboBox c, string tag)
    {
        for (var i = 0; i < c.Items.Count; i++)
        {
            if (c.Items[i] is ComboBoxItem it && (it.Tag as string) == tag)
            {
                c.SelectedIndex = i;
                return;
            }
        }
    }

    /// <summary>
    /// 定价毛利率（照行业主流「价格信息」里那个只读项）：(零售 − 进价) ÷ 零售。
    /// ★ 用的是**零售价**做分母，不是进价 —— 行业和大多数门店的口径都是毛利率（不是加成率）。
    /// </summary>
    private void UpdateMarginText()
    {
        try
        {
            if (MarginText == null) return;
            var hasSale = ProductCreateRules.TryMoney(SaleBox.Text, out var sale);
            var hasCost = ProductCreateRules.TryMoney(CostBox.Text, out var cost);
            if (!hasSale || sale <= 0m)
            {
                MarginText.Text = "—";
                return;
            }
            if (!hasCost) cost = 0m;
            var rate = ProductCreateRules.MarginRate(sale, cost);
            MarginText.Text = rate.HasValue ? rate.Value.ToString("0.00") + " %" : "—";
        }
        catch
        {
            // 只读展示而已，算不出来不影响建档
        }
    }

    /// <summary>自编码提示：留空时预览"将会生成"的码，让收银员心里有数。</summary>
    private void RefreshSkuPreview()
    {
        try
        {
            if (SkuHint == null) return;

            var typed = ProductCreateRules.OnlyDigits(SkuBox.Text);
            if (typed.Length > 0)
            {
                SkuHint.Text = "手工指定的自编码（纯数字）。留空就是系统自动生成。";
                return;
            }

            var cat = SelectedCat;
            var code = cat?.Code ?? "";
            if (cat != null && code.Trim().Length == 0)
            {
                // 老数据/本机兜底类别没有分类码 —— 后台那边会重新算，这里给个诚实提示
                SkuHint.Text = "留空自动生成（这个类别本机没有分类码信息，后台建档时会按分类码正式生成）。";
                return;
            }

            SkuHint.Text = "留空自动生成：" + ProductCreateRules.NextSku(code, _existingSkus)
                         + "（分类码 " + ProductCreateRules.NormalizeCatCode(code) + " + 流水号）";
        }
        catch
        {
            // 预览而已，出错不影响建档
        }
    }

    private void OkBtn_Click(object sender, RoutedEventArgs e)
    {
        var input = new NewProductInput
        {
            Barcode = BarcodeBox.Text ?? "",
            Name = NameBox.Text ?? "",
            CatId = SelectedCat?.Id ?? 0,
            CatCode = SelectedCat?.Code ?? "",
            CatName = SelectedCat?.Name ?? "",
            PriceSale = SaleBox.Text ?? "",
            PriceCost = CostBox.Text ?? "",
            PriceMember = MemberBox.Text ?? "",
            Origin = OriginBox.Text ?? "",
            ShortName = ShortBox.Text ?? "",
            Unit = UnitBox.Text ?? "",
            Spec = SpecBox.Text ?? "",
            Sku = SkuBox.Text ?? "",
            // v1.0.52：照行业主流商品档案补的那批
            Mnemonic = MnemonicBox.Text ?? "",
            EnName = EnNameBox.Text ?? "",
            Brand = BrandBox.Text ?? "",
            PackUnit = PackUnitBox.Text ?? "",
            PriceWhole = WholeBox.Text ?? "",
            PriceMin = MinBox.Text ?? "",
            TaxIn = TaxBox.Text ?? "",
            BuyFactor = BuyFactorBox.Text ?? "",
            BizMode = ComboTag(BizModeCombo, "purchase"),
            PriceMode = ComboTag(PriceModeCombo, "normal"),
            IsBulk = ChkBulk.IsChecked == true,
            IsFresh = ChkFresh.IsChecked == true,
            IsHot = ChkHot.IsChecked == true,
            AllowDiscount = ChkDiscount.IsChecked == true,
            AllowBargain = ChkBargain.IsChecked == true,
            AllowReturn = ChkReturn.IsChecked == true,
            Composition = CompositionBox.Text ?? "",
        };

        var chk = ProductCreateRules.Validate(input, _existingSkus);
        if (!chk.Ok || chk.Item == null)
        {
            SetError(chk.Msg);
            // v1.0.97：焦点送到第一个没填对的字段 —— 红字说原因、光标指位置，
            // 收银员不用自己满表单找是哪一项。
            if ((BarcodeBox.Text ?? "").Trim().Length == 0) BarcodeBox.Focus();
            else if ((NameBox.Text ?? "").Trim().Length == 0) NameBox.Focus();
            else if (SelectedCat == null) CatCombo.Focus();
            else SaleBox.Focus();
            return;
        }

        Created = chk.Item;
        DialogResult = true;
    }

    private void CancelBtn_Click(object sender, RoutedEventArgs e) => Close();

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.Key == Key.Escape) { Close(); e.Handled = true; }
    }

    // ---------------- 截图模式 ----------------

    /// <summary>
    /// 截图用：摆一份像样的输入（不联网、不写库）。
    /// ⚠️ 在 <c>Show()</c> **之前**调 —— Loaded 里才不会去查后台。
    /// </summary>
    internal void ShotFillSample()
    {
        _noLookup = true;

        BarcodeBox.Text = "6901234567890";
        NameBox.Text = "康师傅红烧牛肉面 桶装";
        ShortBox.Text = "红烧牛肉面";
        UnitBox.Text = "桶";
        SpecBox.Text = "108g×12";
        SaleBox.Text = "21.74";
        CostBox.Text = "19.8";
        MemberBox.Text = "19.9";
        OriginBox.Text = "山东临沂";
        SkuBox.Text = "";
        MnemonicBox.Text = "ksfhlnrm";
        BrandBox.Text = "康师傅";
        EnNameBox.Text = "Master Kong Beef Noodle";
        PackUnitBox.Text = "箱";
        WholeBox.Text = "20.50";
        MinBox.Text = "19.00";
        TaxBox.Text = "13.5";
        BuyFactorBox.Text = "1";
        CompositionBox.Text = "小麦粉、饮用水、牛肉、食用盐";
        ChkBulk.IsChecked = false;
        ChkFresh.IsChecked = false;
        ChkHot.IsChecked = true;
        ChkDiscount.IsChecked = true;
        ChkBargain.IsChecked = true;
        ChkReturn.IsChecked = true;

        NameHint.Text = "名称、价格已按商品库里的档案填好（后台已有这件货）。核对无误就点「建档并录入本单」。";
    }

    /// <summary>截图用：把类别下拉填上样例并选中第一个。</summary>
    internal void ShotFillCats()
    {
        _cats.Clear();
        _cats.Add(new CatOption { Id = 1, Code = "01", Name = "饮料" });
        _cats.Add(new CatOption { Id = 2, Code = "02", Name = "方便食品" });
        _cats.Add(new CatOption { Id = 3, Code = "03", Name = "日用百货" });
    }

    /// <summary>截图用：类别下拉建好后选中这一项（在 <c>Show()</c> 之前调）。</summary>
    internal void ShotPickCat(string name) => _shotCatName = name ?? "";
}
