using System;
using System.Collections.ObjectModel;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 「工作台 → 库存查询」弹窗（需求方需求）。
///
/// 两种模式，切换靠上面那两个按钮：
///   模式A 单条   —— 条码框里回车（或扫码枪直扫）→ 下面出一张大卡片：本店库存、预警线、全店合计、售价。
///   模式B 实时库存 —— 点「查询」出列表，滚到底自动加载下一页（一页 30 条）。
///
/// ★ 输入框**始终聚焦**：库存查询在收银台上就是"顺手扫一下"，所以不管点了哪（列表行、空白处），
///   焦点都会还给条码框 —— 扫码枪扫进来永远进的是这个框，不用先点一下。
///   （关窗瞬间不再抢焦点，免得和关闭按钮打架。）
///
/// ★ 库存是**后台实时数据**：本机商品档案不带库存（后台下发时 stock 恒为 0），
///   所以断网 / 后台没升级时给人话提示，绝不拿"0"冒充库存。
/// </summary>
public partial class StockQueryDialog : Window
{
    private const string ModeSingle = "single";
    private const string ModeList = "list";

    private string _mode = ModeSingle;
    private readonly ObservableCollection<StockRow> _rows = new();
    private int _offset;
    private bool _hasMore;
    private bool _loading;
    private bool _closing;

    public StockQueryDialog()
    {
        InitializeComponent();
        Grid.ItemsSource = _rows;
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        Ime.Disable(this);              // 这个框只吃码和数字，别让中文输入法把字符组成汉字
        SetMode(ModeSingle);
        FocusCode();

        if (!BackendAuth.Configured)
        {
            FootHint.Text = "这台收银机还没连接后台（登录页右下角「服务器设置」）：连上之后才能查实时库存。";
            QueryBtn.IsEnabled = false;
        }
        else
        {
            FootHint.Text = "扫一下或输个码回车，就查这一条的库存。";
        }
    }

    // ---------------- 模式切换 ----------------

    private void BtnSingle_Click(object sender, RoutedEventArgs e) => SetMode(ModeSingle);

    private void BtnList_Click(object sender, RoutedEventArgs e) => SetMode(ModeList);

    private void SetMode(string mode)
    {
        _mode = mode;
        var single = mode == ModeSingle;

        BtnSingle.Style = (Style)FindResource(single ? "BtnPrimary" : "BtnGhost");
        BtnList.Style = (Style)FindResource(single ? "BtnGhost" : "BtnPrimary");

        CardPanel.Visibility = single ? Visibility.Visible : Visibility.Collapsed;
        ListPanel.Visibility = single ? Visibility.Collapsed : Visibility.Visible;

        Placeholder.Text = single
            ? "扫商品条码 / 输自编码 / 商品名，回车查询"
            : "可按商品名筛（留空 = 全部），点「查询」出列表";

        // 切模式就是换一种看法，上一轮的结果不该留着
        _rows.Clear();
        _offset = 0;
        _hasMore = false;
        ClearCard();
        if (!single) FootHint.Text = "点「查询」看实时库存（往下滚自动接着加载）。";
        FocusCode();
    }

    // ---------------- 查询 ----------------

    private void QueryBtn_Click(object sender, RoutedEventArgs e) => RunQuery(true);

    private void CodeBox_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter)
        {
            e.Handled = true;
            RunQuery(true);
            return;
        }
        if (e.Key == Key.Escape)
        {
            e.Handled = true;
            CloseQuietly();
        }
    }

    /// <summary>reset=true 从头查（新码 / 点查询）；false = 列表翻下一页。</summary>
    private async void RunQuery(bool reset)
    {
        if (_loading) return;
        var exact = _mode == ModeSingle;          // 单条走精确匹配，列表走模糊

        var code = (CodeBox.Text ?? "").Trim();
        if (reset)
        {
            _offset = 0;
            _hasMore = false;
            _rows.Clear();
            ClearCard();
            if (exact && code.Length == 0)
            {
                FootHint.Text = "先扫个码或输个自编码。";
                FocusCode();
                return;
            }
        }
        else
        {
            if (!_hasMore) return;
        }

        _loading = true;
        QueryBtn.IsEnabled = false;
        var ask = _offset;
        FootHint.Text = ask == 0 ? "查询中……" : ("加载中……（已显示 " + _rows.Count + " 条）");

        StockQueryResult r;
        try
        {
            r = await StockQuery.QueryAsync(code, exact, ask).ConfigureAwait(true);
        }
        catch (Exception ex)
        {
            FootHint.Text = "查询失败：" + ex.Message;
            _loading = false;
            QueryBtn.IsEnabled = BackendAuth.Configured;
            FocusCode();
            return;
        }

        _loading = false;
        QueryBtn.IsEnabled = BackendAuth.Configured;

        if (!r.Ok)
        {
            FootHint.Text = r.Msg;
            FocusCode();
            return;
        }

        if (r.ShopName.Length > 0)
            ShopText.Text = "门店：" + r.ShopName;

        if (exact)
        {
            // 单条：命中一条就出卡片；撞上重码（国际条码允许重复）就列出来让挑
            if (r.Rows.Count == 1)
            {
                ShowCard(r.Rows[0]);
                FootHint.Text = "查到 1 条。";
            }
            else if (r.Rows.Count == 0)
            {
                ClearCard();
                FootHint.Text = "库里没有这个码：" + code;
            }
            else
            {
                foreach (var x in r.Rows) _rows.Add(x);
                CardPanel.Visibility = Visibility.Collapsed;
                ListPanel.Visibility = Visibility.Visible;
                FootHint.Text = "这个条码有 " + r.Rows.Count + " 个商品（国际条码允许重复），挑一个看下面。";
            }
        }
        else
        {
            foreach (var x in r.Rows) _rows.Add(x);
            _offset = ask + r.Rows.Count;
            _hasMore = r.HasMore;
            FootHint.Text = _rows.Count == 0
                ? "没有符合条件的商品。"
                : ("已显示 " + _rows.Count + " / " + r.Total + " 条" + (_hasMore ? "，继续往下滚接着加载" : "（全部加载完）"));
        }

        FocusCode();
    }

    /// <summary>列表滚到底 → 自动加载下一页（懒加载）。</summary>
    private void Grid_ScrollChanged(object sender, ScrollChangedEventArgs e)
    {
        if (_mode != ModeList || !_hasMore || _loading) return;
        // 差 40 像素以内就提前取下一页，滚起来感觉不到停顿
        if (e.VerticalOffset >= e.ExtentHeight - e.ViewportHeight - 40 && e.ExtentHeight > e.ViewportHeight)
            RunQuery(false);
    }

    // ---------------- 卡片 ----------------

    private void ShowCard(StockRow r)
    {
        CardPanel.Visibility = Visibility.Visible;
        ListPanel.Visibility = Visibility.Collapsed;

        CardName.Text = r.Name;
        CardSub.Text = r.CatText + "　|　" + r.SubText;
        CardCodes.Text = "自编码 " + r.SkuText + "　|　条码 " + r.BarcodeText;
        CardStock.Text = r.StockText;
        CardWarn.Text = r.StockWarn > 0 ? ("预警线 " + r.WarnText + (r.IsLow ? "　⚠ 已到预警线，该补货了" : "")) : "未设预警线";
        CardTotal.Text = "全店合计 " + r.StockTotalText + " " + r.UnitText;
        CardPrice.Text = "售价 " + r.PriceText;
        CardUpd.Text = r.UpdatedAt.Length > 0 ? ("库存更新于 " + r.UpdatedAt) : "";
        CardLife.Text = r.LifeText;
        CardLife.Visibility = r.LifeText.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    private void ClearCard()
    {
        CardName.Text = "—";
        CardSub.Text = "";
        CardCodes.Text = "";
        CardStock.Text = "—";
        CardWarn.Text = "";
        CardTotal.Text = "";
        CardPrice.Text = "";
        CardUpd.Text = "";
        CardLife.Text = "";
        CardLife.Visibility = Visibility.Collapsed;
    }

    // ---------------- 输入框始终聚焦 ----------------

    private void FocusCode()
    {
        if (_closing) return;
        try
        {
            CodeBox.Focus();
            Keyboard.Focus(CodeBox);
            CodeBox.CaretIndex = CodeBox.Text.Length;
        }
        catch { }
    }

    private void CodeBox_LostFocus(object sender, RoutedEventArgs e)
    {
        if (_closing) return;
        // ★ 用户正点在某个按钮上（关闭 / 查询 / 模式切换）时**绝不能抢焦点**：
        //   鼠标按下 → 焦点离开 CodeBox → 这里异步抢回去（BeginInvoke 是 Normal 优先级，
        //   排在鼠标 Input 事件之前）→ 按钮丢掉鼠标捕获 → Click 永远不触发。
        //   （v1.0.44 首发版"关不掉、点查询没反应"就是这一个根子。）
        if (Mouse.DirectlyOver is ButtonBase) return;
        if (Keyboard.FocusedElement is ButtonBase) return;
        // 异步还回去：同步抢焦点会和按钮点击、列表滚动打架
        Dispatcher.BeginInvoke(new Action(FocusCode));
    }

    private void CodeBox_TextChanged(object sender, TextChangedEventArgs e)
    {
        Placeholder.Visibility = (CodeBox.Text ?? "").Length > 0 ? Visibility.Collapsed : Visibility.Visible;
    }

    private void ClearBtn_Click(object sender, RoutedEventArgs e)
    {
        CodeBox.Text = "";
        _rows.Clear();
        _offset = 0;
        _hasMore = false;
        ClearCard();
        FootHint.Text = "";
        FocusCode();
    }

    // ---------------- 截图摆拍（--shot 自检用，只进内存：不查后台、不写库、不动真实数据）----------------

    /// <summary>模式A 的演示卡片（Load 里那句"还没连接后台"会被这次摆拍盖掉，正是要的效果）。</summary>
    public void ShotFillSample()
    {
        SetMode(ModeSingle);
        ShowCard(new StockRow
        {
            Sku = "010001", Barcode = "6921168509256", Name = "农夫山泉 550ml",
            Cat = "饮料", Unit = "瓶", Spec = "550ml",
            SaleCents = 200, Stock = 18, StockWarn = 20, StockTotal = 356,
            UpdatedAt = "2026-09-24 00:05:54",
        });
        ShopText.Text = "门店：米粒便利店";
        FootHint.Text = "查到 1 条。";
        QueryBtn.IsEnabled = true;
    }

    /// <summary>模式B 的演示列表（含一条已到预警线的，验证整行标黄）。</summary>
    public void ShotShowListSample()
    {
        SetMode(ModeList);
        _rows.Clear();
        _rows.Add(new StockRow { Sku = "010001", Name = "农夫山泉 550ml", Cat = "饮料", Unit = "瓶", Spec = "550ml", SaleCents = 200, Stock = 18, StockWarn = 20, StockTotal = 356 });
        _rows.Add(new StockRow { Sku = "010003", Name = "东鹏特饮 250ml", Cat = "饮料", Unit = "瓶", Spec = "250ml", SaleCents = 500, Stock = 96, StockWarn = 20, StockTotal = 96 });
        _rows.Add(new StockRow { Sku = "020001", Name = "乐事薯片 原味", Cat = "零食", Unit = "袋", Spec = "70g", SaleCents = 650, Stock = 60, StockWarn = 20, StockTotal = 60 });
        _rows.Add(new StockRow { Sku = "030002", Name = "散装鸡蛋", Cat = "生鲜", Unit = "斤", Spec = "", SaleCents = 890, Stock = 3.5m, StockWarn = 5, StockTotal = 12 });
        _rows.Add(new StockRow { Sku = "040001", Name = "抽纸 三层", Cat = "日用百货", Unit = "提", Spec = "10包", SaleCents = 1290, Stock = 0, StockWarn = 0, StockTotal = 24 });
        ShopText.Text = "门店：米粒便利店";
        FootHint.Text = "已显示 5 / 21 条，继续往下滚接着加载";
        QueryBtn.IsEnabled = true;
    }

    // ---------------- 关闭约定 ----------------

    private void CloseBtn_Click(object sender, RoutedEventArgs e) => CloseQuietly();

    private void CloseQuietly()
    {
        _closing = true;
        DialogResult = false;
        Close();
    }
}
