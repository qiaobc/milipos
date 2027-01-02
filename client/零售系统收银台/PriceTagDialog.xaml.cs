using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Printing;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Media;
using MiLiCashier.Data;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>
/// 价签打印（v1.0.46 首发，v1.0.47/48 按需求方反馈两轮大改）：
///   · 模板预设（40×30 / 50×30 / 60×40）一键套用；宽高、整体字号自由改；
///   · 「打印内容」弹窗：内置字段全列出来勾选 + 自定义文字任意多条 + 品名选简称/全名；
///   · 预览字段按住拖动摆位、拖右下角 ▟ 调大小；
///   · 点选字段后预览上方工具栏单独改它的字体 / 字号 / 加粗；
///   · 简称：商品档案的「商品简称」（后台 v1.0.27 起，留空自动截名称前 8 字），
///     小票/购物车默认显示简称，价签可选简称或全名；
///   · 支持旋转 180° 出纸；条码 ZXing 编码 + 矢量绘制；打印走 Windows 驱动。
/// </summary>
public partial class PriceTagDialog : Window
{
    /// <summary>打印份数上限（一个商品一次最多 999 张，防手滑把 1 打成 1000）。</summary>
    private const int MaxQty = 999;

    /// <summary>mm → WPF 像素（1px = 1/96 英寸）。</summary>
    private const double PxPerMm = 96.0 / 25.4;

    /// <summary>字号倍数允许范围（整体和逐字段都是这个区间）。</summary>
    private const double FontMin = 0.5, FontMax = 3.0;

    /// <summary>内置字段 key（勾选弹窗与布局/样式序列化共用这套 key）。</summary>
    // ★ v1.0.50：条码拆成两块 —— "barcode" 是条形码图形，"barcode_no" 是底下那串数字，
    //   可以各自摆位、各自调字号（需求方：条码和数字要能分开调整）。
    private static readonly string[] FixedKeys = { "name", "price", "member", "barcode", "barcode_no", "unit", "origin", "shop", "date" };

    /// <summary>逐字段默认样式：name/price/member/自定义默认加粗，其余常规。</summary>
    private sealed class StyleDef
    {
        public string Family = "Microsoft YaHei";
        public double Scale = 1.0;
        public bool Bold;

        /// <summary>
        /// 条码图形专用：宽度 mm（0 = 自动：填满可用宽度，高度按条码比例跟）。v1.0.51
        /// </summary>
        public double BarW;

        /// <summary>
        /// 条码图形专用：高度 mm（0 = 自动）。v1.0.51
        /// </summary>
        public double BarH;
    }

    private static StyleDef DefStyle(string key) => new StyleDef
    {
        Bold = key is "name" or "price" or "member" or "barcode_no" || key.StartsWith("c"),
    };

    // ============================================================ 状态

    private readonly List<TagItem> _items = new();
    private readonly List<PriceTagFieldsDialog.CustomText> _customs = new();
    private readonly HashSet<string> _enabled = new();
    private Dictionary<string, Point> _layout = new();
    private Dictionary<string, StyleDef> _styles = new();
    private string _nameSource = "short";

    /// <summary>预览里当前选中的字段 key（null = 没选中）。</summary>
    private string? _selKey;

    // 拖动/缩放状态
    private enum DragMode { None, Move, Resize }
    private DragMode _drag = DragMode.None;
    private string? _dragKey;
    private Point _dragStart;
    private Point _dragOriginPos;
    private double _dragOriginScale;

    /// <summary>这一次按下有没有真的挪动过（不到 3px 算「点选」，不算拖动）。</summary>
    private bool _dragMoved;

    /// <summary>条码字段起拖时的高度 mm（拖手柄改的就是它）。v1.0.51</summary>
    private double _dragOriginBarH;

    /// <summary>预览提示的自动隐去计时器。</summary>
    private System.Windows.Threading.DispatcherTimer? _hintTimer;

    private bool _loadingUi;
    private bool _applyingTpl;
    private bool _closing;

    // ============================================================ 布局/样式 序列化

    /// <summary>自定义文字的 key："c0"、"c1"…（按下标，与 _customs 对应）。</summary>
    private static string CustomKey(int i) => "c" + i;

    private bool IsEnabledKey(string key) =>
        FixedKeys.Contains(key) || (key.StartsWith("c") && int.TryParse(key[1..], out var i)
            && i < _customs.Count && _customs[i].On && _customs[i].Text.Trim().Length > 0);

    /// <summary>字段的人话名（选中工具栏显示用）。</summary>
    private static string FieldLabel(string key) => key switch
    {
        "name" => "品名", "price" => "售价", "member" => "会员价",
        "barcode" => "条码图形", "barcode_no" => "条码数字",
        "unit" => "单位/规格", "origin" => "产地", "shop" => "门店名", "date" => "日期",
        _ when key.StartsWith("c") && int.TryParse(key[1..], out var i) => $"自定义{i + 1}",
        _ => key,
    };

    /// <summary>默认版面：40×30 开箱即顺眼，其它尺寸按比例也大致成样。</summary>
    private static Dictionary<string, Point> DefaultLayout(double w, double h, int customCount)
    {
        double rightX(double fieldW) => Math.Max(2, w - fieldW - 1.5);
        var lo = new Dictionary<string, Point>
        {
            ["name"]    = new(2, Math.Max(1, h * 0.05)),
            ["price"]   = new(2, h * 0.24),
            ["member"]  = new(rightX(16), h * 0.28),
            ["barcode"] = new(2, h * 0.42),
            ["barcode_no"] = new(2, h * 0.61),   // 紧贴条码下方（图形默认高约 h*0.17）
            ["unit"]    = new(rightX(18), h * 0.12),
            ["origin"]  = new(2, h * 0.72),
            ["shop"]    = new(2, h * 0.87),
            ["date"]    = new(rightX(20), h * 0.87),
        };
        for (int i = 0; i < customCount; i++)
            lo[CustomKey(i)] = new(2, Math.Min(h - 4, h * 0.62 + i * 6));
        return lo;
    }

    private static string LayoutToString(Dictionary<string, Point> lo, IEnumerable<string> keys) =>
        string.Join(";", keys.Where(lo.ContainsKey).Select(k => $"{k}={lo[k].X:0.##},{lo[k].Y:0.##}"));

    private Dictionary<string, Point> LayoutFromString(string? s, double w, double h)
    {
        var lo = DefaultLayout(w, h, _customs.Count);
        if (!string.IsNullOrWhiteSpace(s))
        {
            foreach (var part in s.Split(';', StringSplitOptions.RemoveEmptyEntries))
            {
                var kv = part.Split('=');
                if (kv.Length != 2) continue;
                // v1.0.47 老格式的 key 是枚举名（Name/Price/Custom…），统一转小写并迁移
                var key = kv[0].Trim().ToLowerInvariant();
                if (key == "custom") key = CustomKey(0);
                var xy = kv[1].Split(',');
                if (xy.Length != 2) continue;
                var okX = double.TryParse(xy[0], NumberStyles.Float, CultureInfo.InvariantCulture, out var x);
                var okY = double.TryParse(xy[1], NumberStyles.Float, CultureInfo.InvariantCulture, out var y);
                if (okX && okY) lo[key] = new Point(Clamp(x, 0, 200), Clamp(y, 0, 200));
            }
        }
        return lo;
    }

    private static string StylesToString(Dictionary<string, StyleDef> st, IEnumerable<string> keys) =>
        string.Join(";", keys.Where(st.ContainsKey).Select(k =>
        {
            var d = st[k];
            // 后两段（条码宽/高 mm）v1.0.51 追加；老配置只有前 3 段，解析时宽容处理
            return $"{k}={d.Family}|{d.Scale:0.##}|{(d.Bold ? 1 : 0)}|{d.BarW:0.##}|{d.BarH:0.##}";
        }));

    private static Dictionary<string, StyleDef> StylesFromString(string? s)
    {
        var st = new Dictionary<string, StyleDef>();
        if (string.IsNullOrWhiteSpace(s)) return st;
        foreach (var part in s.Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var kv = part.Split('=');
            if (kv.Length != 2) continue;
            var key = kv[0].Trim().ToLowerInvariant();
            var p = kv[1].Split('|');
            if (p.Length < 3) continue;   // 至少要有 字体|倍数|加粗
            st[key] = new StyleDef
            {
                Family = p[0].Trim(),
                Scale = double.TryParse(p[1], NumberStyles.Float, CultureInfo.InvariantCulture, out var sc)
                    ? Clamp(sc, FontMin, FontMax) : 1.0,
                Bold = p[2].Trim() == "1",
                BarW = p.Length > 3 && double.TryParse(p[3], NumberStyles.Float, CultureInfo.InvariantCulture, out var bw)
                    ? Clamp(bw, 0, 220) : 0,
                BarH = p.Length > 4 && double.TryParse(p[4], NumberStyles.Float, CultureInfo.InvariantCulture, out var bh)
                    ? Clamp(bh, 0, 220) : 0,
            };
        }
        return st;
    }

    private static double Clamp(double v, double min, double max) => v < min ? min : (v > max ? max : v);

    // ============================================================ 行模型

    /// <summary>列表里的一行：一个商品 + 打几张。</summary>
    public class TagItem
    {
        public Product P { get; init; } = new();
        public int Qty { get; set; } = 1;

        /// <summary>输入框里的文本（可能中途是空的/非数字，解析时兜底）。</summary>
        public string QtyText
        {
            get => Qty.ToString();
            set => Qty = ParseQty(value, Qty);
        }

        public string CodeText => FirstNonEmpty(P.Barcode, P.Sku, "-");
        public string NameText => P.DisplayName;   // 列表也显示简称（空回退全名），跟收银一致
        public string PriceText => "¥" + P.PriceSale.ToString("0.##");
        public string MemberText => P.PriceMember > 0 ? "¥" + P.PriceMember.ToString("0.##") : "—";

        private static int ParseQty(string? s, int fallback)
        {
            s = (s ?? "").Trim();
            if (!int.TryParse(s, out var n) || n < 1) return fallback;
            return Math.Min(n, MaxQty);
        }

        private static string FirstNonEmpty(params string[] xs) =>
            xs.FirstOrDefault(x => !string.IsNullOrWhiteSpace(x)) ?? "-";
    }

    // ============================================================ 生命周期

    public PriceTagDialog()
    {
        InitializeComponent();
        // 字体下拉：常用中文字体 + 标签机常见的西文字体
        foreach (var (label, fam) in new[] {
            ("微软雅黑", "Microsoft YaHei"), ("黑体", "SimHei"), ("宋体", "SimSun"),
            ("楷体", "KaiTi"), ("Arial", "Arial"), ("Times", "Times New Roman"), ("等宽", "Courier New") })
        {
            SelFontBox.Items.Add(new ComboBoxItem { Content = label, Tag = fam, FontFamily = new FontFamily(fam) });
        }
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        LoadSettingsIntoUi();
        RefreshAll();
        CodeBox.Focus();
    }

    private void LoadSettingsIntoUi()
    {
        _loadingUi = true;
        var s = UiSettings.Load();

        // 字段启用集：新版 PriceTagFields 优先；空 = 老版本升级，从 Show* 布尔迁移
        _enabled.Clear();
        if (!string.IsNullOrWhiteSpace(s.PriceTagFields))
        {
            foreach (var k in s.PriceTagFields.Split(',', StringSplitOptions.RemoveEmptyEntries))
                _enabled.Add(k.Trim());
        }
        else
        {
            if (s.PriceTagShowName) _enabled.Add("name");
            if (s.PriceTagShowPrice) _enabled.Add("price");
            if (s.PriceTagShowMember) _enabled.Add("member");
            if (s.PriceTagShowBarcode) _enabled.Add("barcode");
            if (s.PriceTagShowUnit) _enabled.Add("unit");
            if (s.PriceTagShowOrigin) _enabled.Add("origin");
            if (s.PriceTagShowShop) _enabled.Add("shop");
            if (s.PriceTagShowDate) _enabled.Add("date");
        }

        // v1.0.50：条码拆成「图形 + 数字」两块。老配置里只有 barcode（那时候数字是跟着图形一起印的）
        // → 自动补上 barcode_no，升级后打出来跟升级前一模一样（位置由 _layout 的默认版面兼）。
        //   注意：用户手动取消过数字那块的话，PriceTagFields 里会明确不含它 —— 不会被硬塞回来。
        if (_enabled.Contains("barcode") &&
            (s.PriceTagFields ?? "").IndexOf("barcode_no", StringComparison.OrdinalIgnoreCase) < 0)
            _enabled.Add("barcode_no");

        // 自定义文字：新版 PriceTagCustomTexts 优先；空 = 老版本升级，从单条迁移
        _customs.Clear();
        if (!string.IsNullOrWhiteSpace(s.PriceTagCustomTexts))
        {
            foreach (var line in s.PriceTagCustomTexts.Split('\n', StringSplitOptions.RemoveEmptyEntries))
            {
                var p = line.Split('|', 2);
                _customs.Add(new PriceTagFieldsDialog.CustomText
                {
                    On = p[0].Trim() == "1",
                    Text = p.Length > 1 ? p[1] : "",
                });
            }
        }
        else if (s.PriceTagShowCustom && s.PriceTagCustomText.Trim().Length > 0)
        {
            _customs.Add(new PriceTagFieldsDialog.CustomText { On = true, Text = s.PriceTagCustomText.Trim() });
        }

        _nameSource = s.PriceTagNameSource;
        _styles = StylesFromString(s.PriceTagStyles);        _layout = LayoutFromString(s.PriceTagLayout, s.PriceTagW, s.PriceTagH);

        WBox.Text = s.PriceTagW.ToString("0.#", CultureInfo.InvariantCulture);
        HBox.Text = s.PriceTagH.ToString("0.#", CultureInfo.InvariantCulture);

        // 模板：按宽高匹配预设，匹配不上落「自定义」
        var preset = $"{s.PriceTagW:0}x{s.PriceTagH:0}";
        var idx = -1;
        for (int i = 0; i < TplBox.Items.Count - 1; i++)
            if (((ComboBoxItem)TplBox.Items[i]).Tag as string == preset) { idx = i; break; }
        TplBox.SelectedIndex = idx >= 0 ? idx : TplBox.Items.Count - 1;

        FontBox.Text = s.PriceTagFontScale.ToString("0.#", CultureInfo.InvariantCulture);
        FontPreset.SelectedIndex = -1;

        ChkRotate.IsChecked = s.PriceTagRotate180;
        _loadingUi = false;
    }

    private void SaveSettings()
    {
        var s = UiSettings.Load();
        s.PriceTagW = ParseMm(WBox.Text, 40);
        s.PriceTagH = ParseMm(HBox.Text, 30);
        s.PriceTagFontScale = FontScale();
        s.PriceTagRotate180 = ChkRotate.IsChecked == true;
        s.PriceTagFields = string.Join(",", FixedKeys.Where(_enabled.Contains));
        s.PriceTagNameSource = _nameSource;
        s.PriceTagCustomTexts = string.Join("\n", _customs.Select(c => $"{(c.On ? 1 : 0)}|{c.Text.Trim()}"));
        s.PriceTagLayout = LayoutToString(_layout, AllKeys());
        s.PriceTagStyles = StylesToString(_styles, AllKeys());
        s.Save();
    }

    /// <summary>当前所有在场字段的 key（内置勾选的 + 启用的自定义）。</summary>
    private IEnumerable<string> AllKeys() =>
        FixedKeys.Where(_enabled.Contains).Concat(_customs.Select((c, i) => c.On && c.Text.Trim().Length > 0 ? CustomKey(i) : ""));

    private void CloseBtn_Click(object sender, RoutedEventArgs e) => Close();

    protected override void OnClosing(System.ComponentModel.CancelEventArgs e)
    {
        _closing = true;
        SaveSettings();
        base.OnClosing(e);
    }

    // ============================================================ 打印内容弹窗

    private void FieldsBtn_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new PriceTagFieldsDialog { Owner = this };
        dlg.LoadFrom(FixedKeys.Where(_enabled.Contains), _nameSource, _customs);
        if (dlg.ShowDialog() != true) return;

        foreach (var kv in dlg.Fields)
        {
            if (kv.Value) _enabled.Add(kv.Key);
            else _enabled.Remove(kv.Key);
        }
        _nameSource = dlg.NameSource;
        _customs.Clear();
        _customs.AddRange(dlg.Customs.Select(c => new PriceTagFieldsDialog.CustomText { On = c.On, Text = c.Text }));

        // 自定义条数变了 → 布局里缺的 key 补默认位（已有位置保留）
        var def = DefaultLayout(ParseMm(WBox.Text, 40), ParseMm(HBox.Text, 30), _customs.Count);
        foreach (var kv in def) if (!_layout.ContainsKey(kv.Key)) _layout[kv.Key] = kv.Value;

        // 选中的字段被取消勾选就清掉选中态
        if (_selKey != null && !IsEnabledKey(_selKey)) SelectField(null);

        RefreshAll();
        SaveSettings();
    }

    // ============================================================ 加商品

    private void CodeBox_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter)
        {
            e.Handled = true;
            AddByCode();
        }
    }

    /// <summary>输入框有字就藏占位提示。</summary>
    private void CodeBox_TextChanged(object sender, TextChangedEventArgs e)
    {
        if (CodePlaceholder == null) return;
        CodePlaceholder.Visibility = (CodeBox.Text ?? "").Length == 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    private void CodeBox_LostFocus(object sender, RoutedEventArgs e)
    {
        if (_closing) return;
        // ★ 与库存查询同款守护：用户正点按钮时绝不能抢焦点，
        //   否则按钮丢鼠标捕获、Click 永远不触发（v1.0.44 踩过的坑）。
        if (Mouse.DirectlyOver is ButtonBase) return;
        if (Keyboard.FocusedElement is ButtonBase) return;
        Dispatcher.BeginInvoke(new Action(() => { if (!_closing) CodeBox.Focus(); }));
    }

    private void AddBtn_Click(object sender, RoutedEventArgs e) => AddByCode();

    private void AddByCode()
    {
        var text = ProductLookup.Normalize(CodeBox.Text);
        if (text.Length == 0) { CodeBox.Focus(); return; }

        var all = AppDb.GetAllProducts();
        var hits = ProductLookup.Match(text, all);

        // 按码没中 → 按名称（含简称）模糊找
        if (hits.Count == 0 && !ProductLookup.AllDigits(text))
            hits = all.Where(p => p.Name.Contains(text, StringComparison.OrdinalIgnoreCase)
                               || p.ShortName.Contains(text, StringComparison.OrdinalIgnoreCase)).ToList();

        if (hits.Count == 0)
        {
            CodePlaceholder.Text = $"档案里没有「{text}」，换个码或名称试试";
            CodePlaceholder.Visibility = Visibility.Visible;
            CodeBox.SelectAll();
            CodeBox.Focus();
            return;
        }

        Product pick;
        if (hits.Count == 1)
        {
            pick = hits[0];
        }
        else
        {
            // 重码 / 名称搜出多条：让操作员自己挑（复用收银的选品窗）
            var dlg = new ProductPickDialog(text, hits) { Owner = this };
            if (dlg.ShowDialog() != true || dlg.Picked == null) { CodeBox.SelectAll(); CodeBox.Focus(); return; }
            pick = dlg.Picked;
        }

        CodePlaceholder.Text = "扫商品条码 / 输自编码或名称，回车加入（同码重复扫 = 份数 +1）";
        CodeBox.Clear();
        AddProduct(pick);
        CodeBox.Focus();
    }

    /// <summary>加一个商品（已有 → 份数 +1）；截图演示也走这里，不碰数据库。</summary>
    private void AddProduct(Product p)
    {
        var exist = _items.FirstOrDefault(it => string.Equals(it.P.Sku, p.Sku, StringComparison.OrdinalIgnoreCase));
        if (exist != null)
        {
            exist.Qty = Math.Min(exist.Qty + 1, MaxQty);
            ItemList.Items.Refresh();
        }
        else
        {
            _items.Add(new TagItem { P = p, Qty = 1 });
            ItemList.ItemsSource = null;
            ItemList.ItemsSource = _items;
        }
        RefreshAll();
        ListScroll.ScrollToEnd();
    }

    private void Qty_TextChanged(object sender, TextChangedEventArgs e)
    {
        if (sender is TextBox tb && tb.DataContext is TagItem it)
        {
            it.QtyText = tb.Text;
            UpdateSummary();
        }
    }

    private void Qty_LostFocus(object sender, RoutedEventArgs e)
    {
        // 失焦时把显示规范成解析后的数字（输错了弹回原值）
        ItemList.Items.Refresh();
    }

    private void RemoveBtn_Click(object sender, RoutedEventArgs e)
    {
        if ((sender as FrameworkElement)?.DataContext is not TagItem it) return;
        _items.Remove(it);
        ItemList.ItemsSource = null;
        ItemList.ItemsSource = _items;
        RefreshAll();
    }

    // ============================================================ 模板 / 尺寸 / 字号

    private void TplBox_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loadingUi || WBox == null) return;
        var tag = (TplBox.SelectedItem as ComboBoxItem)?.Tag as string;
        if (tag == "custom") return;

        var parts = (tag ?? "").Split('x');
        if (parts.Length != 2) return;
        double w = ParseMm(parts[0], 40), h = ParseMm(parts[1], 30);

        _applyingTpl = true;
        WBox.Text = w.ToString("0.#", CultureInfo.InvariantCulture);
        HBox.Text = h.ToString("0.#", CultureInfo.InvariantCulture);
        _applyingTpl = false;

        // 模板 = 纸张 + 推荐字段 + 默认摆位，一键成套
        _enabled.Clear();
        switch (tag)
        {
            case "40x30": // 超市价签：品名(简称) + 售价 + 条码图形/数字 + 单位 + 门店
                _enabled.UnionWith(new[] { "name", "price", "barcode", "barcode_no", "unit", "shop" });
                break;
            case "50x30": // 货架签：加会员价
                _enabled.UnionWith(new[] { "name", "price", "member", "barcode", "barcode_no", "unit", "shop" });
                break;
            case "60x40": // 大签：全字段
                _enabled.UnionWith(FixedKeys);
                break;
        }
        FontBox.Text = "1";
        FontPreset.SelectedIndex = -1;
        _layout = DefaultLayout(w, h, _customs.Count);
        RefreshAll();
        SaveSettings();
    }

    private void Size_TextChanged(object sender, TextChangedEventArgs e)
    {
        if (_loadingUi || _applyingTpl || TplBox == null) return;
        // 手改宽高 → 模板自动落「自定义」
        if ((TplBox.SelectedItem as ComboBoxItem)?.Tag as string != "custom")
        {
            _applyingTpl = true;
            TplBox.SelectedIndex = TplBox.Items.Count - 1;
            _applyingTpl = false;
        }
        RefreshAll();
    }

    private void Size_LostFocus(object sender, RoutedEventArgs e)
    {
        // 弹回合法值（空/非数字/超范围一律回 40×30 那个轴的兜底）
        WBox.Text = ParseMm(WBox.Text, 40).ToString("0.#", CultureInfo.InvariantCulture);
        HBox.Text = ParseMm(HBox.Text, 30).ToString("0.#", CultureInfo.InvariantCulture);
        RefreshAll();
    }

    private void FontBox_TextChanged(object sender, TextChangedEventArgs e) => RefreshAll();

    private void FontBox_LostFocus(object sender, RoutedEventArgs e)
    {
        // 输的不是数字/超范围 → 弹回最近的合法值
        FontBox.Text = FontScale().ToString("0.#", CultureInfo.InvariantCulture);
        RefreshAll();
    }

    private void FontPreset_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loadingUi) return;
        var txt = (FontPreset.SelectedItem as ComboBoxItem)?.Content as string;
        if (string.IsNullOrWhiteSpace(txt)) return;   // 清空选择不动输入框
        FontBox.Text = txt;
        FontPreset.SelectedIndex = -1;                // 选完弹回，下次同一项还能再选
        RefreshAll();
    }

    private void Option_Changed(object sender, RoutedEventArgs e) => RefreshAll();

    private static double ParseMm(string? s, double fallback)
    {
        if (!double.TryParse((s ?? "").Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var v)) return fallback;
        if (v < 20 || v > 210) return fallback;
        return v;
    }

    private double FontScale()
    {
        if (!double.TryParse((FontBox.Text ?? "").Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var v)) return 1.0;
        return Clamp(v, FontMin, FontMax);
    }

    private (double w, double h) TagMm() => (ParseMm(WBox.Text, 40), ParseMm(HBox.Text, 30));

    // ============================================================ 汇总与预览

    private void RefreshAll()
    {
        if (ItemList == null || PreviewHost == null) return;
        UpdateSummary();
        RefreshPreview();
    }

    private void UpdateSummary()
    {
        var n = _items.Count;
        var tags = _items.Sum(it => it.Qty);
        SummaryText.Text = n == 0
            ? "还没有商品：扫一下条码就开始"
            : $"共 {n} 个商品 · {tags} 张价签（打印机用 Windows 里装好驱动的那台，打印时可选）";
        PrintBtn.IsEnabled = n > 0;
    }

    private void RefreshPreview()
    {
        PreviewHost.Content = _items.Count == 0 ? null : BuildLabel(_items[0].P, interactive: true);
    }

    /// <summary>预览缩放比：Viewbox 只缩不放大，大标签会缩到框里 —— 拖动换算要用它。</summary>
    private double PreviewScale()
    {
        var (wMm, hMm) = TagMm();
        double wpx = wMm * PxPerMm, hpx = hMm * PxPerMm;
        double sx = PreviewBox.ActualWidth / wpx, sy = PreviewBox.ActualHeight / hpx;
        double s = Math.Min(Math.Min(sx, sy), 1.0);
        return s > 0.05 ? s : 1.0;
    }

    /// <summary>
    /// 工具栏右侧那格随字段变脸：普通字段显示「字号」（倍数），条码图形显示「高度」（mm）。
    /// v1.0.51：条码不参与倍数缩放，已改开宽/高 mm。
    /// </summary>
    private void SyncSelBar()
    {
        if (_selKey == null) return;
        bool bar = _selKey == "barcode";
        _loadingUi = true;
        SelScaleLabel.Text = bar ? "高度" : "字号";
        SelScaleBox.Text = bar
            ? BarSizeMm(StyleOf("barcode"), BarCode(), TagMm().w, TagMm().h).hMm.ToString("0.#", CultureInfo.InvariantCulture)
            : StyleOf(_selKey).Scale.ToString("0.#", CultureInfo.InvariantCulture);
        _loadingUi = false;
    }

    // ============================================================ 选中字段 + 工具栏

    private StyleDef StyleOf(string key)
    {
        if (!_styles.TryGetValue(key, out var st))
        {
            st = DefStyle(key);
            _styles[key] = st;
        }
        return st;
    }

    private void SelectField(string? key)
    {
        _selKey = key;
        if (_selKey == null)
        {
            // ★ 不用 IsEnabled 切换：实测「同帧启用+赋值」时 TextBox 文字不渲染（ComboBox 却正常），
            //   干脆常驻可用，没选中时清空值、事件里靠 _selKey 拦截。
            SelNameText.Text = "未选中字段";
            _loadingUi = true;
            SelFontBox.SelectedIndex = -1;
            SelScaleLabel.Text = "字号";
            SelScaleBox.Clear();
            SelBoldChk.IsChecked = false;
            _loadingUi = false;
            return;
        }
        var st = StyleOf(_selKey);
        SelNameText.Text = FieldLabel(_selKey);
        SyncSelBar();

        _loadingUi = true;
        var idx = -1;
        for (int i = 0; i < SelFontBox.Items.Count; i++)
            if ((SelFontBox.Items[i] as ComboBoxItem)?.Tag as string == st.Family) { idx = i; break; }
        SelFontBox.SelectedIndex = idx;             // 没匹配上落 -1（保持显示原字体不乱动）
        SelBoldChk.IsChecked = st.Bold;
        _loadingUi = false;
    }

    /// <summary>预览空白处点一下 = 取消选中。</summary>
    private void Canvas_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        SelectField(null);
        HighlightHosts(null);
    }

    /// <summary>只改高亮框和手柄，不重建预览 —— 重建会把正拖着鼠标的元素销毁，拖动就断了。</summary>
    private void HighlightHosts(string? key)
    {
        if (PreviewHost.Content is not Canvas c) return;
        var sel = new SolidColorBrush(Color.FromRgb(0x4C, 0x8D, 0xE0));
        foreach (var b in c.Children.OfType<Border>())
        {
            bool on = (string?)b.Tag == key;
            b.BorderBrush = on ? sel : null;
            b.BorderThickness = new Thickness(on ? 1 : 0);
            // 缩放手柄只跟着选中字段走：一眼看出当前在改哪个，画面也不至于满是小方块
            if (GripOf(b) is { } grip) grip.Visibility = on ? Visibility.Visible : Visibility.Collapsed;
        }
    }

    private void SelFont_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loadingUi || _selKey == null) return;
        if (SelFontBox.SelectedItem is not ComboBoxItem it || it.Tag is not string fam) return;
        StyleOf(_selKey).Family = fam;
        RefreshPreview();
        SaveSettings();
    }

    private void SelScale_TextChanged(object sender, TextChangedEventArgs e)
    {
        if (_loadingUi || _selKey == null) return;
        if (!double.TryParse((SelScaleBox.Text ?? "").Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var v)) return;
        if (_selKey == "barcode")
        {
            var st = StyleOf("barcode");
            if (v > 0) { st.BarH = Clamp(v, 2, 200); st.BarW = 0; }   // 宽度跟高度按比例自动
        }
        else
        {
            StyleOf(_selKey).Scale = Clamp(v, FontMin, FontMax);
        }
        RefreshPreview();
    }

    private void SelScale_LostFocus(object sender, RoutedEventArgs e)
    {
        if (_selKey == null) return;
        SyncSelBar();
        RefreshPreview();
        SaveSettings();
    }

    private void SelBold_Changed(object sender, RoutedEventArgs e)
    {
        if (_loadingUi || _selKey == null) return;
        StyleOf(_selKey).Bold = SelBoldChk.IsChecked == true;
        RefreshPreview();
        SaveSettings();
    }

    // ============================================================ 字段元素（预览与打印同源）

    /// <summary>品名取值：简称（空回退全名）或全名。</summary>
    private string NameOf(Product p) =>
        _nameSource == "full" ? p.Name : p.DisplayName;

    // ============================================================ 条码尺寸（v1.0.51）

    /// <summary>条码矩阵的宽高比缓存（同一串码只编一次；拖手柄时每帧都要用）。</summary>
    private static readonly Dictionary<string, double> BarRatioCache = new();

    /// <summary>条码本身的宽高比（宽 ÷ 高）。拿不到矩阵就按 EAN-13 出图时的 260:80 兜底。</summary>
    private static double BarcodeAspect(string code)
    {
        if (BarRatioCache.TryGetValue(code, out var r)) return r;
        double ratio = 3.25;
        try
        {
            var m = EncodeMatrix(code);
            if (m != null && m.Height > 0 && m.Width > 0) ratio = (double)m.Width / m.Height;
        }
        catch { /* 编不出来就用兜底比例 */ }
        if (ratio < 0.5 || ratio > 40) ratio = 3.25;
        BarRatioCache[code] = ratio;
        return ratio;
    }

    /// <summary>当前预览里那个商品的条码串（没商品时给空串）。</summary>
    private string BarCode() =>
        _items.Count > 0 ? FirstNonEmpty(_items[0].P.Barcode, _items[0].P.Sku) : "";

    /// <summary>
    /// 条码图形该占多大（mm）。**宽高比永远等于条码本身的比例**（非等比拉伸会把条宽压变形、
    /// 扫不出来，所以不提供「压扁」），只认一个方向的指定值、另一个按比例算：
    ///   宽高都指定 → 按定的来；只指定一个 → 另一个按比例；都没指定 → 宽度优先填满可用宽度，
    ///   太高就退成高度优先（默认既没白边、又能贴满）。
    /// ★ 这就是「边框很大、无法最大化」的根治：原来框固定占满一整条、条码缩在中间四周全白，
    ///   现在框本身就是条码。
    /// </summary>
    private static (double wMm, double hMm) BarSizeMm(StyleDef st, string code, double tagW, double tagH)
    {
        double ratio = BarcodeAspect(code);
        double availW = Math.Max(6, tagW - 6);      // 左右各留 3mm，免得压到标签边
        double availH = Math.Max(3, tagH * 0.32);   // 再高就把别的字段挤没了

        if (st.BarW > 0 && st.BarH > 0)
            return (Clamp(st.BarW, 3, tagW), Clamp(st.BarH, 2, tagH));
        if (st.BarW > 0)
        {
            var w0 = Clamp(st.BarW, 3, tagW);
            return (w0, Math.Min(w0 / ratio, tagH));
        }
        if (st.BarH > 0)
        {
            var h0 = Clamp(st.BarH, 2, tagH);
            return (Math.Min(h0 * ratio, tagW), h0);
        }

        var w1 = availW;
        var h1 = w1 / ratio;
        if (h1 > availH) { h1 = availH; w1 = h1 * ratio; }
        return (w1, h1);
    }

    /// <summary>建一个字段的元素（黑字白底，热敏标签只有黑和白）。返回 null = 这个字段这张签不印。</summary>
    private UIElement? BuildField(string key, Product p, double w, double h, double sc)
    {
        if (!IsEnabledKey(key)) return null;
        var st = StyleOf(key);
        var black = Brushes.Black;
        double scf = sc * st.Scale;   // 整体缩放 × 字段自己的缩放

        switch (key)
        {
            case "name":
                return new TextBlock
                {
                    Text = NameOf(p),
                    FontFamily = new FontFamily(st.Family),
                    FontSize = 11 * scf,
                    FontWeight = st.Bold ? FontWeights.Bold : FontWeights.Normal,
                    Foreground = black,
                    TextAlignment = TextAlignment.Center,
                    TextWrapping = TextWrapping.Wrap,
                    Width = Math.Max(10, w * PxPerMm - 4 * PxPerMm),
                    MaxHeight = h * PxPerMm * 0.30,
                    TextTrimming = TextTrimming.CharacterEllipsis,
                };

            case "price":
            {
                var sp = new StackPanel { Orientation = Orientation.Horizontal };
                sp.Children.Add(new TextBlock { Text = "¥", FontSize = 10 * scf, Foreground = black, FontFamily = new FontFamily(st.Family), VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(0, 0, 1, 1.5) });
                sp.Children.Add(new TextBlock { Text = p.PriceSale.ToString("0.##"), FontSize = 18 * scf, FontWeight = st.Bold ? FontWeights.Bold : FontWeights.Normal, Foreground = black, FontFamily = new FontFamily(st.Family), VerticalAlignment = VerticalAlignment.Center });
                return sp;
            }

            case "member":
                if (p.PriceMember <= 0) return null;   // 没设会员价的不印（避免一堆「会员 ¥0」）
                return new TextBlock
                {
                    Text = "会员 ¥" + p.PriceMember.ToString("0.##"),
                    FontSize = 9.5 * scf,
                    FontWeight = st.Bold ? FontWeights.Bold : FontWeights.Normal,
                    FontFamily = new FontFamily(st.Family),
                    Foreground = black,
                };

            // 条码图形：尺寸由 StyleDef.BarW/BarH（mm）决定，始终按条码自身比例取尺寸 ——
            // 非等比拉伸会把条宽压变形、扫不出来，所以这里不提供"压扁"选项。
            case "barcode":
            {
                var code = FirstNonEmpty(p.Barcode, p.Sku);
                var bar = BuildBarcodeVisual(code);
                var (bwMm, bhMm) = BarSizeMm(st, code, w, h);
                bar.Width = Math.Max(8, bwMm * PxPerMm);
                bar.Height = Math.Max(4, bhMm * PxPerMm);
                bar.HorizontalAlignment = HorizontalAlignment.Center;
                return bar;
            }

            // 条码数字：与条码同宽居中，默认小一号；双击它单独改字体/字号
            case "barcode_no":
                return new TextBlock
                {
                    Text = FirstNonEmpty(p.Barcode, p.Sku),
                    Width = Math.Max(10, (w - 6) * PxPerMm),
                    FontSize = 7.5 * scf,
                    FontWeight = st.Bold ? FontWeights.Bold : FontWeights.Normal,
                    Foreground = black,
                    FontFamily = new FontFamily(st.Family),
                    TextAlignment = TextAlignment.Center,
                };

            case "unit":
            {
                var tail = string.Join(" / ", new[] { p.Unit, p.Spec }.Where(x => !string.IsNullOrWhiteSpace(x)));
                if (tail.Length == 0) return null;
                return new TextBlock
                {
                    Text = tail,
                    FontSize = 8.5 * scf,
                    FontFamily = new FontFamily(st.Family),
                    FontWeight = st.Bold ? FontWeights.Bold : FontWeights.Normal,
                    Foreground = black,
                };
            }

            case "origin":
                if (string.IsNullOrWhiteSpace(p.Origin)) return null;
                return new TextBlock
                {
                    Text = "产地：" + p.Origin,
                    FontSize = 7.5 * scf,
                    FontFamily = new FontFamily(st.Family),
                    Foreground = black,
                };

            case "shop":
            {
                var name = (AppConfig.Backend.ShopName ?? "").Trim();
                if (name.Length == 0) return null;
                return new TextBlock { Text = name, FontSize = 7 * scf, FontFamily = new FontFamily(st.Family), Foreground = black };
            }

            case "date":
                return new TextBlock
                {
                    Text = DateTime.Now.ToString("yyyy-MM-dd"),
                    FontSize = 7 * scf,
                    FontFamily = new FontFamily(st.Family),
                    Foreground = black,
                };

            default:
                // 自定义文字 c0…cN（弹窗里加的多条）
                if (key.StartsWith("c") && int.TryParse(key[1..], out var ci) && ci < _customs.Count)
                {
                    var txt = _customs[ci].Text.Trim();
                    if (txt.Length == 0) return null;
                    return new TextBlock
                    {
                        Text = txt,
                        FontSize = 9 * scf,
                        FontWeight = st.Bold ? FontWeights.Bold : FontWeights.Normal,
                        FontFamily = new FontFamily(st.Family),
                        Foreground = black,
                    };
                }
                return null;
        }
    }

    /// <summary>
    /// 整张标签：Canvas 自由布局（每个字段一个透明衬底的容器，可拖动/缩放）。
    /// interactive=true 时加缩放手柄和选中高亮（预览用）；打印传 false，手上那点 UI 不上纸。
    /// 预览与打印共用一套布局/样式 —— 拖成什么样，打出来就是什么样。
    /// </summary>
    private FrameworkElement BuildLabel(Product p, bool interactive)
    {
        var (wMm, hMm) = TagMm();
        double w = Math.Round(wMm * PxPerMm), h = Math.Round(hMm * PxPerMm);
        double sc = FontScale();

        // 布局里越界的坐标拉回标签内（改了纸张尺寸后旧位置也能兜住）
        foreach (var kv in _layout.ToList())
            _layout[kv.Key] = new Point(Clamp(kv.Value.X, 0, wMm - 2), Clamp(kv.Value.Y, 0, hMm - 1.5));

        var canvas = new Canvas { Width = w, Height = h, Background = Brushes.White };
        if (interactive) canvas.MouseLeftButtonDown += Canvas_MouseLeftButtonDown;

        foreach (var key in AllKeys().ToList())
        {
            var el = BuildField(key, p, wMm, hMm, sc);
            if (el == null) continue;

            // 透明衬底：让整块可命中（TextBlock 空白处默认不接鼠标）
            var host = new Border
            {
                Child = el,
                Background = Brushes.Transparent,
                Padding = new Thickness(1),
                Cursor = Cursors.Hand,
                Tag = key,
                ToolTip = interactive ? "按住拖动摆位；双击单独改这个字段的字体 / 大小" : null,
            };
            if (interactive)
            {
                host.MouseLeftButtonDown += Field_MouseLeftButtonDown;
                host.MouseMove += Field_MouseMove;
                host.MouseLeftButtonUp += Field_MouseLeftButtonUp;
                host.LostMouseCapture += Field_LostMouseCapture;

                // 右下角缩放手柄（仅预览、且只在选中时露出来；绝不上纸）
                var grip = new Border
                {
                    Width = 11, Height = 11,
                    Visibility = key == _selKey ? Visibility.Visible : Visibility.Collapsed,
                    Background = new SolidColorBrush(Color.FromRgb(0x60, 0x60, 0x68)),
                    CornerRadius = new CornerRadius(0, 0, 3, 0),
                    Cursor = Cursors.SizeNWSE,
                    Tag = key,
                    ToolTip = "按住拖动调大小",
                    HorizontalAlignment = HorizontalAlignment.Right,
                    VerticalAlignment = VerticalAlignment.Bottom,
                };
                grip.MouseLeftButtonDown += Grip_MouseLeftButtonDown;
                grip.MouseMove += Field_MouseMove;
                grip.MouseLeftButtonUp += Field_MouseLeftButtonUp;
                grip.LostMouseCapture += Field_LostMouseCapture;
                host.Child = new Grid();
                ((Grid)host.Child).Children.Add(el);
                ((Grid)host.Child).Children.Add(grip);
                Grid.SetZIndex(grip, 10);
                if (key == _selKey)
                {
                    host.BorderBrush = new SolidColorBrush(Color.FromRgb(0x4C, 0x8D, 0xE0));
                    host.BorderThickness = new Thickness(1);
                }
            }

            Canvas.SetLeft(host, _layout.TryGetValue(key, out var pt) ? pt.X * PxPerMm : 2 * PxPerMm);
            Canvas.SetTop(host, _layout.TryGetValue(key, out var pt2) ? pt2.Y * PxPerMm : 2 * PxPerMm);
            canvas.Children.Add(host);
        }

        // 旋转 180°：绕中心转，占位不变（预览、打印同一套）
        if (ChkRotate.IsChecked == true)
            canvas.RenderTransform = new RotateTransform(180, w / 2, h / 2);

        return canvas;
    }

    // ============================================================ 拖动 / 缩放

    /// <summary>取字段衬底右下角那个缩放手柄（Border &gt; Grid &gt; [内容, grip]）。</summary>
    private static Border? GripOf(Border host) =>
        host.Child is Grid g && g.Children.Count > 1 ? g.Children[1] as Border : null;

    private void Field_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        if (sender is not Border host || host.Tag is not string key) return;
        // 双击 = 单独设置这个字段（字体/大小），不开拖动
        if (e.ClickCount >= 2)
        {
            if (_drag != DragMode.None) EndDrag(host, false);
            e.Handled = true;
            OpenFieldSettings(key);
            return;
        }
        BeginDrag(host, key, DragMode.Move, e.GetPosition(PreviewHost));
        e.Handled = true;
    }

    private void Grip_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        if (sender is not Border grip || grip.Tag is not string key) return;
        if (e.ClickCount >= 2)
        {
            if (_drag != DragMode.None) EndDrag(grip, false);
            e.Handled = true;
            OpenFieldSettings(key);
            return;
        }
        BeginDrag(grip, key, DragMode.Resize, e.GetPosition(PreviewHost));
        e.Handled = true;
    }

    /// <summary>
    /// 双击字段 → 弹出这个字段自己的设置窗。
    /// 文字字段：字体/字号/加粗；条码图形：宽度/高度（mm，各自可勾自动）。
    /// 边改边回写到预览（所见即所得）；点「取消」把样式还原回开窗前的样子。
    /// </summary>
    private void OpenFieldSettings(string key)
    {
        if (key != _selKey) { SelectField(key); HighlightHosts(key); }
        var st = StyleOf(key);
        var bak = (st.Family, st.Scale, st.Bold, st.BarW, st.BarH);
        bool isBar = key == "barcode";
        var (wMm, hMm) = TagMm();
        var (actW, actH) = isBar ? BarSizeMm(st, BarCode(), wMm, hMm) : (0.0, 0.0);

        var dlg = new PriceTagFieldDialog(FieldLabel(key), isBar, st.Family, st.Scale, st.Bold,
                                          st.BarW, st.BarH, actW, actH) { Owner = this };
        dlg.OnLiveText = (fam, sc, bold) =>
        {
            st.Family = fam; st.Scale = sc; st.Bold = bold;
            UpdateFieldSize(key);   // 只重排这一个字段，不重建整张签
            SelectField(key);       // 预览上方的工具栏跟着同步
        };
        dlg.OnLiveBar = (bwmm, bhmm) =>
        {
            st.BarW = bwmm; st.BarH = bhmm;
            UpdateFieldSize("barcode");
            SelectField("barcode");
        };

        if (dlg.ShowDialog() == true)
        {
            UpdateFieldSize(key);
            SaveSettings();
            if (isBar)
            {
                var (bw2, bh2) = BarSizeMm(st, BarCode(), wMm, hMm);
                SetHint($"✓ 条码 {bw2:0.#}×{bh2:0.#}mm 已保存");
            }
            else SetHint($"✓ {FieldLabel(key)} 字体/大小已保存");
        }
        else
        {
            (st.Family, st.Scale, st.Bold, st.BarW, st.BarH) = bak;
            UpdateFieldSize(key);
            SelectField(key);
        }
    }

    /// <summary>起拖（鼠标按下的公共部分；位置由调用方给，方便自检直接灌坐标）。</summary>
    private void BeginDrag(Border el, string key, DragMode mode, Point start)
    {
        // ★ 保险：万一有元素还攥着鼠标捕获（上一次拖完没放开），先清干净，
        //   否则这次点击根本进不来、进来的也是旧字段。
        if (Mouse.Captured != null && !ReferenceEquals(Mouse.Captured, el)) Mouse.Capture(null);
        _drag = mode;
        _dragKey = key;
        _dragMoved = false;
        _dragStart = start;
        _dragOriginPos = _layout.TryGetValue(key, out var pt) ? pt : new Point(2, 2);
        _dragOriginScale = StyleOf(key).Scale;
        if (key == "barcode")
        {
            var (w0, h0) = TagMm();
            _dragOriginBarH = BarSizeMm(StyleOf(key), BarCode(), w0, h0).hMm;
        }
        if (key != _selKey) { SelectField(key); HighlightHosts(key); }
        el.CaptureMouse();
        if (mode == DragMode.Move) el.Cursor = Cursors.SizeAll;
    }

    /// <summary>
    /// 鼠标移动 → 摆位 / 调字号。
    /// ★ 点一下不算拖动：位移不到 3px 直接返回，免得「点选下一个字段」时把上一个蹭歪。
    /// </summary>
    private void Field_MouseMove(object sender, MouseEventArgs e)
    {
        if (_drag == DragMode.None || _dragKey == null || sender is not FrameworkElement fe || !fe.IsMouseCaptured) return;
        ApplyDrag(e.GetPosition(PreviewHost));
        e.Handled = true;
    }

    /// <summary>按当前鼠标位置落地一次拖动（返回是否真的动了）。</summary>
    private bool ApplyDrag(Point pos)
    {
        if (_drag == DragMode.None || _dragKey == null) return false;
        if (!_dragMoved)
        {
            if (Math.Abs(pos.X - _dragStart.X) < 3 && Math.Abs(pos.Y - _dragStart.Y) < 3) return false;
            _dragMoved = true;
        }

        double k = PxPerMm * PreviewScale();   // 屏幕像素 → mm
        var (wMm, hMm) = TagMm();

        if (_drag == DragMode.Move)
        {
            double x = Clamp(_dragOriginPos.X + (pos.X - _dragStart.X) / k, 0, wMm - 2);
            double y = Clamp(_dragOriginPos.Y + (pos.Y - _dragStart.Y) / k, 0, hMm - 1.5);
            _layout[_dragKey] = new Point(x, y);

            // 拖的可能是衬底 Border，也可能是 grip（它的爹是 Grid）—— 按 key 从画布上找衬底最稳
            var host = (PreviewHost.Content as Canvas)?.Children
                       .OfType<Border>().FirstOrDefault(b => (string?)b.Tag == _dragKey);
            if (host != null)
            {
                Canvas.SetLeft(host, x * PxPerMm);
                Canvas.SetTop(host, y * PxPerMm);
            }
        }
        else // Resize：往右下拖 = 变大，往左上 = 变小
        {
            var st = StyleOf(_dragKey);
            if (_dragKey == "barcode")
            {
                // 条码：拖手柄改的是**高度 mm**（宽度按条码比例自动跟）——
                // 倍数缩放会同时改宽高，和「宽高分开调」的诉求打架。
                double dMm = ((pos.X - _dragStart.X) + (pos.Y - _dragStart.Y)) / k * 0.5;
                st.BarH = Math.Round(Clamp(_dragOriginBarH + dMm, 2, hMm * 0.95), 1);
                st.BarW = 0;   // 宽度回「自动」，跟着高度按比例走
            }
            else
            {
                double d = ((pos.X - _dragStart.X) + (pos.Y - _dragStart.Y)) / (15 * k);
                st.Scale = Clamp(_dragOriginScale + d, FontMin, FontMax);
            }
            if (_dragKey == _selKey) SyncSelBar();
            // ★ 缩放中绝不能 RefreshPreview()：整张重建会把正被拖的 grip 从视觉树上摘掉，
            //   鼠标捕获一丢 LostMouseCapture 立刻触发，拖动只动一格就断。原地换内容才对。
            UpdateFieldSize(_dragKey);
        }
        return true;
    }

    /// <summary>原地把某个字段重新渲染（字号变了要重排版），不重建整张标签、不碰鼠标捕获。</summary>
    private void UpdateFieldSize(string key)
    {
        if (_items.Count == 0) return;
        if (PreviewHost.Content is not Canvas c) return;
        var host = c.Children.OfType<Border>().FirstOrDefault(b => (string?)b.Tag == key);
        if (host?.Child is not Grid g || g.Children.Count == 0) return;
        var (wMm, hMm) = TagMm();
        var el = BuildField(key, _items[0].P, wMm, hMm, FontScale());
        if (el == null) return;
        g.Children.RemoveAt(0);
        g.Children.Insert(0, el);       // 手柄还在原位（index 1），捕获不断
    }

    private void Field_MouseLeftButtonUp(object sender, MouseButtonEventArgs e)
    {
        EndDrag(sender, true);
        e.Handled = true;
    }

    private void Field_LostMouseCapture(object sender, MouseEventArgs e) => EndDrag(sender, true);

    /// <summary>
    /// 收尾：★ 必须放开鼠标捕获 ★。
    /// 不放开的话捕获会一直挂在那个字段上，之后所有鼠标事件全被它吃掉 ——
    /// 点别的字段选不中（还是旧字段在动）、点「打印内容 / 打印 / 关闭」也没反应，
    /// 就是「无法选择下一个 / 无法确认」的根因（v1.0.49 修）。
    /// </summary>
    private void EndDrag(object sender, bool save)
    {
        if (_drag == DragMode.None) return;
        var mode = _drag;
        var key = _dragKey;
        _drag = DragMode.None;
        _dragKey = null;

        if (sender is UIElement ue && ue.IsMouseCaptured) ue.ReleaseMouseCapture();
        else if (Mouse.Captured != null) Mouse.Capture(null);
        if (sender is Border hb) hb.Cursor = Cursors.Hand;

        if (!_dragMoved) return;        // 只是点了一下：位置没动，不提示也不存
        if (save) SaveSettings();
        if (key != null) ShowPosHint(key, mode);
    }

    /// <summary>拖完给句明话，别让人猜有没有生效。</summary>
    private void ShowPosHint(string key, DragMode mode)
    {
        if (mode == DragMode.Resize)
            SetHint($"✓ {FieldLabel(key)} 字号 {StyleOf(key).Scale:0.##} 倍已记住");
        else if (_layout.TryGetValue(key, out var pt))
            SetHint($"✓ {FieldLabel(key)} 位置 {pt.X:0.#},{pt.Y:0.#}mm 已记住");
    }

    /// <summary>预览右上角的提示，亮 6 秒自动隐去。</summary>
    private void SetHint(string text)
    {
        if (HintText == null) return;
        HintText.Text = text;
        _hintTimer ??= new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(6) };
        _hintTimer.Stop();
        _hintTimer.Tick -= HintTick;
        _hintTimer.Tick += HintTick;
        _hintTimer.Start();
    }

    private void HintTick(object? sender, EventArgs e)
    {
        _hintTimer?.Stop();
        if (HintText != null) HintText.Text = "";
    }

    /// <summary>手拖乱了：位置回默认版面（印哪些内容、字体字号一律不动）。</summary>
    private void ResetLayoutBtn_Click(object sender, RoutedEventArgs e)
    {
        var (w, h) = TagMm();
        _layout = DefaultLayout(w, h, _customs.Count);
        RefreshPreview();
        SaveSettings();
        SetHint("✓ 已恢复默认版面");
    }

    // ============================================================ 条码（ZXing 编码 → 矢量绘制）

    /// <summary>
    /// 条码图形：先按码制编（EAN-13/EAN-8/CODE-128），拿到点阵后把每行黑段画成矢量矩形。
    /// 矢量在热敏打印机的真实分辨率下重新采样，比位图糊不了。
    /// 编不出（如 EAN-13 校验位不对）自动退 CODE-128，扫码枪都认。
    /// </summary>
    internal static FrameworkElement BuildBarcodeVisual(string code)
    {
        var matrix = EncodeMatrix(code);
        if (matrix == null)
            return new TextBlock { Text = code, FontSize = 10, Foreground = Brushes.Black };

        var dv = new DrawingVisual();
        using (var dc = dv.RenderOpen())
        {
            for (int y = 0; y < matrix.Height; y++)
            {
                int x = 0;
                while (x < matrix.Width)
                {
                    if (!matrix[x, y]) { x++; continue; }
                    int run = 0;
                    while (x + run < matrix.Width && matrix[x + run, y]) run++;
                    dc.DrawRectangle(Brushes.Black, null, new Rect(x, y, run, 1));
                    x += run;
                }
            }
        }
        return new System.Windows.Shapes.Rectangle
        {
            Fill = new VisualBrush(dv)
            {
                Stretch = Stretch.Uniform,
                ViewboxUnits = BrushMappingMode.Absolute,
                Viewbox = new Rect(0, 0, matrix.Width, matrix.Height),
            },
        };
    }

    internal static ZXing.Common.BitMatrix? EncodeMatrix(string code)
    {
        code = (code ?? "").Trim();
        if (code.Length == 0) return null;
        var writer = new ZXing.MultiFormatWriter();
        var hints = new Dictionary<ZXing.EncodeHintType, object>
        {
            [ZXing.EncodeHintType.PURE_BARCODE] = true,
        };

        // 码制：13 位纯数字 → EAN-13；8 位 → EAN-8；其余 → CODE-128。编不动统一退 CODE-128。
        var primary = ProductLookup.AllDigits(code) && code.Length == 13 ? ZXing.BarcodeFormat.EAN_13
                    : ProductLookup.AllDigits(code) && code.Length == 8 ? ZXing.BarcodeFormat.EAN_8
                    : ZXing.BarcodeFormat.CODE_128;

        foreach (var fmt in new[] { primary, ZXing.BarcodeFormat.CODE_128 })
        {
            try
            {
                var m = writer.encode(code, fmt, 260, 80, hints);
                if (m != null) return m;
            }
            catch { /* 换下一个码制再试 */ }
        }
        return null;
    }

    private static string FirstNonEmpty(params string[] xs) =>
        xs.FirstOrDefault(x => !string.IsNullOrWhiteSpace(x)) ?? "";

    // ============================================================ 打印

    private void PrintBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_items.Count == 0) return;
        var (wMm, hMm) = TagMm();
        double wpx = Math.Round(wMm * PxPerMm), hpx = Math.Round(hMm * PxPerMm);

        var doc = new FixedDocument { DocumentPaginator = { PageSize = new Size(wpx, hpx) } };
        foreach (var it in _items)
        {
            for (int i = 0; i < it.Qty; i++)
            {
                var fp = new FixedPage { Width = wpx, Height = hpx };
                var label = BuildLabel(it.P, interactive: false);   // 手柄/选中框不上纸
                FixedPage.SetLeft(label, 0);
                FixedPage.SetTop(label, 0);
                fp.Children.Add(label);
                var pc = new PageContent();
                pc.Child = fp;
                doc.Pages.Add(pc);
            }
        }

        var pd = new PrintDialog();

        // 上次用的打印机优先，省得每次重选
        try
        {
            var last = UiSettings.Load().PriceTagPrinter;
            if (last.Length > 0)
            {
                var q = new LocalPrintServer().GetPrintQueues().FirstOrDefault(x => x.FullName == last);
                if (q != null) pd.PrintQueue = q;
            }
        }
        catch { /* 打印机列表拿不到就用默认的 */ }

        // 把驱动里的纸型对到标签尺寸（驱动不支持就随它去，打出来照样是那格纸）
        try { pd.PrintTicket.PageMediaSize = new PageMediaSize(wpx, hpx); } catch { }

        if (pd.ShowDialog() != true) return;

        try
        {
            var total = _items.Sum(x => x.Qty);
            pd.PrintDocument(doc.DocumentPaginator, "米粒价签");

            SaveSettings();
            var s = UiSettings.Load();
            try { s.PriceTagPrinter = pd.PrintQueue?.FullName ?? ""; } catch { }
            s.Save();

            SummaryText.Text = $"已送打印机 {total} 张价签 ✓";
        }
        catch (Exception ex)
        {
            SummaryText.Text = "打印没送出去：" + ex.Message;
        }
    }

    // ============================================================ 截图自检（不碰真实数据）

    /// <summary>演示数据：只进内存，不查库不写库。App.xaml.cs --shot 流程调用。</summary>
    public void ShotFillSample()
    {
        _items.Clear();
        _items.Add(new TagItem
        {
            P = new Product
            {
                Sku = "010001", Barcode = "6921168509256", Name = "可口可乐 330ml", ShortName = "可口可乐",
                PriceSale = 3.50m, PriceMember = 3.00m, Origin = "山东临沂", Unit = "瓶", Spec = "330ml",
            },
            Qty = 3,
        });
        _items.Add(new TagItem
        {
            P = new Product { Sku = "020001", Barcode = "6902345678901", Name = "康师傅红烧牛肉面 桶装", PriceSale = 4.50m, Unit = "桶" },
            Qty = 1,
        });
        _items.Add(new TagItem
        {
            P = new Product { Sku = "030001", Barcode = "6903456789012", Name = "散装鸡蛋（临沂本地产 土鸡蛋）", PriceSale = 6.80m, Origin = "本地", Unit = "斤" },
            Qty = 2,
        });
        ItemList.ItemsSource = null;
        ItemList.ItemsSource = _items;
        // 截图要看得见本次改动：确保条码「图形 + 数字」两块都在场（只动内存，不写配置）
        _enabled.Add("barcode");
        _enabled.Add("barcode_no");
        RefreshAll();
    }

    /// <summary>截图自检用：把选中字段工具栏的内部状态掏出去看。</summary>
    internal string DebugSelKey => _selKey ?? "";
    internal string DebugSelScaleText => SelScaleBox?.Text ?? "";
    internal bool DebugSelScaleVisible => SelScaleBox != null && SelScaleBox.Text.Length > 0;

    /// <summary>把字号框自身渲染成小图（诊断渲染问题用）。</summary>
    internal void DebugDumpScaleBox(string path)
    {
        if (SelScaleBox == null) return;
        SelScaleBox.UpdateLayout();
        int w = (int)Math.Ceiling(SelScaleBox.ActualWidth);
        int h = (int)Math.Ceiling(SelScaleBox.ActualHeight);
        if (w <= 0 || h <= 0) { System.IO.File.WriteAllText(path, $"size={w}x{h}"); return; }
        var rtb = new System.Windows.Media.Imaging.RenderTargetBitmap(w, h, 96, 96, System.Windows.Media.PixelFormats.Pbgra32);
        rtb.Render(SelScaleBox);
        var enc = new System.Windows.Media.Imaging.PngBitmapEncoder();
        enc.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(rtb));
        using var fs = System.IO.File.Create(path);
        enc.Save(fs);
    }

    /// <summary>截图用：选中一个字段（工具栏点亮）+ 一条自定义文字拖到右下角，验证选中/缩放/多自定义链路。</summary>
    public void ShotDragSample()
    {
        _customs.Add(new PriceTagFieldsDialog.CustomText { On = true, Text = "买一送一" });
        _layout[CustomKey(0)] = new Point(22, 25);
        RefreshAll();
        SelectField("price");   // 工具栏显示「售价」+ 字体/字号/加粗
        RefreshPreview();
        ShowPosHint("price", DragMode.Move);   // v1.0.49：拍出「已记住」那行提示
    }

    // ============================================================ 自检：拖动 → 确认 → 选下一个（v1.0.49）

    /// <summary>
    /// 复现需求方报的 bug：「可以拖动，但是无法确认，还不能选择下一个」。
    /// 根因是拖完没放开鼠标捕获 —— 捕获一直挂在那个字段上，之后所有鼠标事件都被它吃掉：
    /// 点别的字段选不中（还是旧字段在跟手）、点「打印内容 / 打印 / 关闭」也没反应。
    /// 这里逐条断言（纯内存，不落盘、不碰库、不碰打印机）：
    ///   1. 拖完 Mouse.Captured 必须为空 —— 修复的充要条件；
    ///   2. 紧接着能选中另一个字段；
    ///   3. 只点不拖（位移 1px）不动位置；
    ///   4. 缩放手柄拖动全程是同一张 canvas（重建会摘掉 grip，捕获一丢就只能动一格）。
    /// </summary>
    internal string DebugDragSelfTest()
    {
        if (PreviewHost.Content is not Canvas c0) return "无预览：先塞演示数据";
        var hosts = c0.Children.OfType<Border>().ToList();
        var bName = hosts.FirstOrDefault(b => (string?)b.Tag == "name");
        var bPrice = hosts.FirstOrDefault(b => (string?)b.Tag == "price");
        if (bName == null || bPrice == null) return "预览里缺 name/price 字段";

        // ★ 拖动起点必须用真实鼠标位置：CaptureMouse 会被系统同步派发一次 MouseMove，
        //   起点喂假坐标的话那一次就成了"大位移"，判定全乱（自检自己踩过）。
        Point Now() => Mouse.GetPosition(PreviewHost);

        // 1) 按住「品名」拖 24px 后松手
        SelectField(null);
        var s1 = Now();
        BeginDrag(bName, "name", DragMode.Move, s1);
        ApplyDrag(new Point(s1.X + 24, s1.Y + 12));
        var nameMovedTo = _layout.TryGetValue("name", out var p1) ? p1 : new Point(-1, -1);
        EndDrag(bName, true);
        bool capReleased = Mouse.Captured == null;
        bool nameMoved = nameMovedTo.X > 2.5;      // 默认位在 x=2mm，拖完必须右移

        // 2) 紧接着点「售价」—— 修复前这里选不动（事件还在被品名的捕获吃）
        var s2 = Now();
        BeginDrag(bPrice, "price", DragMode.Move, s2);
        string selNext = _selKey ?? "";
        EndDrag(bPrice, true);
        bool canPickNext = selNext == "price";

        // 3) 只点不拖（位移 1px）：位置一个字都不许动
        var before = _layout.TryGetValue("name", out var p2) ? p2 : new Point(-1, -1);
        var s3 = Now();
        BeginDrag(bName, "name", DragMode.Move, s3);
        bool applied1px = ApplyDrag(new Point(s3.X + 1, s3.Y));
        EndDrag(bName, true);
        var after = _layout.TryGetValue("name", out var p3) ? p3 : new Point(-1, -1);
        bool clickKeepsPos = before == after && !applied1px;

        // 4) 缩放拖动：每一帧都必须是同一张 canvas
        double sc0 = StyleOf("name").Scale;
        bool canvasSame = true;
        var s4 = Now();
        BeginDrag(bName, "name", DragMode.Resize, s4);
        for (int i = 1; i <= 4; i++)
        {
            ApplyDrag(new Point(s4.X + i * 12, s4.Y + i * 6));
            if (!ReferenceEquals(PreviewHost.Content, c0)) canvasSame = false;
        }
        double sc1 = StyleOf("name").Scale;
        bool scaleGrew = sc1 > sc0 + 0.3;
        string gripVisible = GripOf(bName)?.Visibility.ToString() ?? "无手柄";
        EndDrag(bName, true);

        return $"1 拖完捕获已释放 = {capReleased}（必须 True）\n" +
               $"2 拖完能选中下一个 = {canPickNext}（SelKey='{selNext}'，期望 price）\n" +
               $"3 只点不拖位置不变 = {clickKeepsPos}（前 ({before.X:0.####},{before.Y:0.####}) 后 ({after.X:0.####},{after.Y:0.####})）\n" +
               $"4 缩放全程同一张画布 = {canvasSame}，倍数 {sc0:0.##}→{sc1:0.##}（变大={scaleGrew}）\n" +
               $"5 选中字段手柄可见 = {gripVisible}；品名拖后落位 ({nameMovedTo.X:0.#},{nameMovedTo.Y:0.#})mm（动了={nameMoved}）\n";
    }

    // ============================================================ 自检：条码图形 / 数字分开调（v1.0.50）

    /// <summary>
    /// 验证「条码图形」和「条码数字」真的是两块独立字段（需求方：条码和数字要能分开调整）。
    /// 纯内存操作：只动 _enabled / _layout / _styles 再建预览，不落盘、不碰库、不打印，跑完还原。
    /// </summary>
    internal string DebugSplitSelfTest()
    {
        if (_items.Count == 0) return "无演示数据";
        var (wMm, hMm) = TagMm();

        _enabled.Add("barcode");
        _enabled.Add("barcode_no");
        RefreshPreview();

        Border? Host(string k) => (PreviewHost.Content as Canvas)?.Children
            .OfType<Border>().FirstOrDefault(b => (string?)b.Tag == k);

        var hb = Host("barcode");
        var hn = Host("barcode_no");
        bool bothHost = hb != null && hn != null;

        // 图形块里不该再夹着数字文本（老实现是一个 StackPanel 装着图 + 数字）
        bool barPure = hb?.Child is Grid gb && gb.Children[0] is not StackPanel && gb.Children[0] is not TextBlock;
        bool noHasText = hn?.Child is Grid gn && gn.Children[0] is TextBlock tbn && tbn.Text.Length > 0;

        // 各摆各位：把数字挪到 7.5,21.5mm，图形坐标一个字不许动
        double barL0 = hb != null ? Canvas.GetLeft(hb) : -1;
        _layout["barcode_no"] = new Point(7.5, 21.5);
        RefreshPreview();
        var hb2 = Host("barcode");
        var hn2 = Host("barcode_no");
        bool barStill = hb2 != null && Math.Abs(Canvas.GetLeft(hb2) - barL0) < 0.6;
        bool noMoved = hn2 != null && Math.Abs(Canvas.GetTop(hn2) - 21.5 * PxPerMm) < 1.0;

        // 各调各的字号：只把数字调到 1.8 倍，图形的高度倍数不许跟着变
        double barSc0 = StyleOf("barcode").Scale;
        StyleOf("barcode_no").Scale = 1.8;
        RefreshPreview();
        double barSc1 = StyleOf("barcode").Scale;
        bool scaleIndep = Math.Abs(barSc1 - barSc0) < 1e-9 && Math.Abs(StyleOf("barcode_no").Scale - 1.8) < 1e-9;

        // 想只印数字不印图案：取消「条码图形」，数字那块还必须在
        _enabled.Remove("barcode");
        RefreshPreview();
        bool onlyNo = Host("barcode_no") != null && Host("barcode") == null;

        // 还原演示状态，别把改动带出去
        _enabled.Add("barcode");
        StyleOf("barcode_no").Scale = 1.0;
        RefreshPreview();

        return $"1 图形/数字两块都在 = {bothHost}（图形={hb != null} 数字={hn != null}）\n" +
               $"2 图形块里不再夹数字 = {barPure}；数字块自己有内容 = {noHasText}\n" +
               $"3 数字挪到 7.5,21.5mm：图形不动 = {barStill}，数字到位 = {noMoved}\n" +
               $"4 只改数字字号，图形倍数不变 = {scaleIndep}（图形 {barSc0:0.##}→{barSc1:0.##}）\n" +
               $"5 取消「条码图形」后数字仍在 = {onlyNo}\n" +
               $"   （签尺寸 {wMm:0.#}×{hMm:0.#}mm）\n";
    }

    // ============================================================ 自检：条码宽高可调（v1.0.51）

    /// <summary>
    /// 验证「条码宽度高度能调」，且**宽高比永远等于条码本身的比例**
    /// （比例不对就出白边＝需求方说的"边框很大"，硬拉伸又会扫不出来）。
    /// 纯计算 + 一次内存重建，不落盘、不碰库、不打印，跑完还原。
    /// </summary>
    internal string DebugBarSizeSelfTest()
    {
        var (wMm, hMm) = TagMm();
        var code = BarCode();
        if (code.Length == 0) return "无演示商品";

        double ratio = BarcodeAspect(code);
        var st = StyleOf("barcode");
        var bak = (st.BarW, st.BarH);

        // 1) 默认（都自动）：比例对得上，且宽度尽量填满、不超可用高度
        st.BarW = 0; st.BarH = 0;
        var (w0, h0) = BarSizeMm(st, code, wMm, hMm);
        bool ratio0 = h0 > 0 && Math.Abs(w0 / h0 - ratio) < 0.02;
        bool fills = w0 > (wMm - 6) * 0.9 || Math.Abs(h0 - hMm * 0.32) < 0.05;

        // 2) 只定宽 20mm → 高度按比例跟
        st.BarW = 20; st.BarH = 0;
        var (w1, h1) = BarSizeMm(st, code, wMm, hMm);
        bool byW = Math.Abs(w1 - 20) < 0.05 && Math.Abs(h1 - 20 / ratio) < 0.05;

        // 3) 只定高 8mm → 宽度按比例跟
        st.BarW = 0; st.BarH = 8;
        var (w2, h2) = BarSizeMm(st, code, wMm, hMm);
        bool byH = Math.Abs(h2 - 8) < 0.05 && Math.Abs(w2 - 8 * ratio) < 0.05;

        // 4) 宽高都定 → 各按各的
        st.BarW = 25; st.BarH = 6;
        var (w3, h3) = BarSizeMm(st, code, wMm, hMm);
        bool both = Math.Abs(w3 - 25) < 0.05 && Math.Abs(h3 - 6) < 0.05;

        // 5) 真渲染出来那块：矩形本身的宽高比 == 条码比例（Uniform 才铺满、不留白边）
        _enabled.Add("barcode");
        _enabled.Add("barcode_no");
        st.BarW = 0; st.BarH = 7;
        RefreshPreview();
        var host = (PreviewHost.Content as Canvas)?.Children.OfType<Border>()
                   .FirstOrDefault(b => (string?)b.Tag == "barcode");
        var rect = (host?.Child as Grid)?.Children[0] as System.Windows.Shapes.Rectangle;
        bool rendered = rect != null && rect.Height > 0 && Math.Abs(rect.Width / rect.Height - ratio) < 0.06;

        // 还原演示状态
        st.BarW = bak.BarW; st.BarH = bak.BarH;
        RefreshPreview();

        return $"1 默认自动：比例贴合 = {ratio0}，尽量填满 = {fills}（{w0:0.#}×{h0:0.#}mm，条码比例 {ratio:0.###}）\n" +
               $"2 只定宽 20mm → 高自动 = {byW}（得 {w1:0.#}×{h1:0.#}mm）\n" +
               $"3 只定高 8mm → 宽自动 = {byH}（得 {w2:0.#}×{h2:0.#}mm）\n" +
               $"4 宽高都定 25×6 → 各按各的 = {both}（得 {w3:0.#}×{h3:0.#}mm）\n" +
               $"5 实际渲染块比例贴合 = {rendered}（矩形 {(rect?.Width ?? 0):0.#}×{(rect?.Height ?? 0):0.#}px）\n" +
               $"   （签尺寸 {wMm:0.#}×{hMm:0.#}mm）\n";
    }
}
