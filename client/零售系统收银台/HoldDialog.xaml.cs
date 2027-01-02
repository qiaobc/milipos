using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using MiLiCashier.Data;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>这个窗口被关掉时，收银员到底做了什么（调用方按它决定后续动作）。</summary>
public enum HoldAction
{
    /// <summary>啥也没干（直接关了，或只在里面删了几张 —— 删的看 <see cref="HoldDialog.Discarded"/>）。</summary>
    None,

    /// <summary>取一张挂单回来。</summary>
    Recall,
}

/// <summary>左侧单号列表的一行。</summary>
public sealed class HoldRow
{
    public HoldRow(HeldOrder o) { Order = o; }

    public HeldOrder Order { get; }

    /// <summary>主行就是单号 —— 取单时对着屏幕核单号，别的一概不抢戏。</summary>
    public string NoText => Order.HoldNo;

    /// <summary>副行：挂单时刻 + 件数金额 + 会员/隔夜提示。</summary>
    public string SubText
    {
        get
        {
            var s = Order.TimeText + " 挂的　·　" + Order.SummaryText;
            if (Order.IsYesterday) s += "　·　隔夜单";
            if (Order.MemberCard.Length > 0) s += "　·　" + Order.MemberText;
            return s;
        }
    }
}

/// <summary>右侧明细的一行（只给屏幕看的显示模型，不参与任何计算）。</summary>
public sealed class HoldLineView
{
    public string NameText { get; init; } = "";

    /// <summary>第二行小字：改价 / 单品折扣的痕迹。空 = 这一行没动过手脚。</summary>
    public string SubText { get; init; } = "";
    public bool HasSub => SubText.Length > 0;

    public string QtyText { get; init; } = "";
    public string PriceText { get; init; } = "";
    public string AmountText { get; init; } = "";
}

/// <summary>
/// 挂单列表窗（v98 重做）。
///
/// 左：本机挂着的单，一行一个单号（↑↓ 键挑选、可滚动）；
/// 右：选中那一张的完整明细 —— 商品、数量、单价、金额，改过价/打过折的单独标出来；
/// 底：取单 / 删除 / 关闭。
///
/// 什么时候开：**本单是空的时候**点底栏「挂单」（见 MainWindow.BarHoldBtn_Click）。
/// 本单有货时点「挂单」是直接挂掉、不弹窗 —— 所以这个窗口里没有"挂起当前单"那一块了，
/// 它只干一件事：挑一张挂单取回来，或者删掉不要的。
///
/// 为什么窗口不自己动账：
///   取单要还原购物车、要重新核会员余额、还要处理"挂单期间调过价"（v95）——
///   那些都得主界面才知道（购物车、本单状态、商品档案）。
///   这里只报出"收银员选中了哪张"（<see cref="Recalled"/>），
///   所以这个窗口能单独用样例数据打开截图/验收，一根汗毛都碰不到真实收银状态。
/// </summary>
public partial class HoldDialog : Window
{
    /// <summary>收银员做过的动作（默认 None = 只是关了窗口）。</summary>
    public HoldAction Action { get; private set; } = HoldAction.None;

    /// <summary>取单时选中的那张（Action == Recall 时非空）。</summary>
    public HeldOrder? Recalled { get; private set; }

    /// <summary>
    /// 在这个窗口里被删掉的挂单。
    ///
    /// 为什么由调用方（MainWindow）记日志：窗口只管"删没删成"，写日志要用当前收银员和设备号，
    /// 而且日志必须**删成功之后**才记 —— 删失败还记一条，事后查起来反而误导。
    /// </summary>
    public List<HeldOrder> Discarded { get; } = new List<HeldOrder>();

    private List<HoldRow> _rows = new();

    public HoldDialog()
    {
        InitializeComponent();
        ReloadList();   // ⚠️ 在构造函数里读库（截图演示靠 ShotFillSample 在 Show 之前覆盖它）
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        // 焦点直接落在单号列表上：收银员点开就想用 ↑↓ 挑，不该还要先摸一下鼠标
        if (_rows.Count > 0) { HoldList.SelectedIndex = 0; HoldList.Focus(); }
        else CloseBtn.Focus();
    }

    /// <summary>
    /// 窗口级快捷键（ListView 里按也要生效，所以用 Preview）。
    ///
    /// ↑↓ 在这里自己处理、不走 WPF 的焦点导航：焦点万一落在下面的按钮上，
    /// 默认行为会变成"在按钮之间跳"，收银员按了半天发现选的还是同一张单。
    /// </summary>
    protected override void OnPreviewKeyDown(KeyEventArgs e)
    {
        switch (e.Key)
        {
            case Key.Escape:
                DialogResult = false;
                Close();
                e.Handled = true;
                return;
            case Key.Up:
                Move(-1);
                e.Handled = true;
                return;
            case Key.Down:
                Move(1);
                e.Handled = true;
                return;
            case Key.Enter:
                TryTake();
                e.Handled = true;
                return;
            case Key.Delete:
                Discard();
                e.Handled = true;
                return;
        }
        base.OnPreviewKeyDown(e);
    }

    // ---------------- 列表 ----------------

    private HoldRow? Selected => HoldList.SelectedItem as HoldRow;

    private void ReloadList()
    {
        _rows = AppDb.HoldList().Select(o => new HoldRow(o)).ToList();
        HoldList.ItemsSource = null;
        HoldList.ItemsSource = _rows;

        ListTitle.Text = _rows.Count == 0 ? "挂单单号（空）" : $"挂单单号（{_rows.Count} 张）";
        EmptyHint.Visibility = _rows.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        HoldList.Visibility = _rows.Count == 0 ? Visibility.Collapsed : Visibility.Visible;

        if (_rows.Count > 0) HoldList.SelectedIndex = 0;
        ShowDetail(Selected);
        RefreshButtons();
    }

    /// <summary>↑↓ 换选中项；到头/到尾就停住（不循环 —— 循环会让人以为列表没头）。</summary>
    private void Move(int delta)
    {
        if (_rows.Count == 0) return;

        var i = HoldList.SelectedIndex;
        i = i < 0 ? 0 : Math.Clamp(i + delta, 0, _rows.Count - 1);
        HoldList.SelectedIndex = i;
        HoldList.ScrollIntoView(_rows[i]);
    }

    private void HoldList_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        ShowDetail(Selected);
        RefreshButtons();
    }

    /// <summary>双击一行 = 取单（触摸屏连点两下，比"先选中再点按钮"少一步）。</summary>
    private void HoldList_MouseDoubleClick(object sender, MouseButtonEventArgs e)
    {
        if (Selected != null) TryTake();
    }

    private void RefreshButtons()
    {
        var has = Selected != null;
        TakeBtn.IsEnabled = has;
        DelBtn.IsEnabled = has;
    }

    // ---------------- 右侧明细 ----------------

    private void ShowDetail(HoldRow? row)
    {
        if (row == null)
        {
            DetNo.Text = "—";
            DetMeta.Text = "";
            ShowHint(_rows.Count == 0
                ? "本机现在没有挂着的单。"
                : "左边选一张挂单，这里显示它的商品明细。");
            DetTotal.Text = "";
            return;
        }

        var o = row.Order;
        DetNo.Text = o.HoldNo;
        DetMeta.Text = "挂单时间 " + o.CreatedAt
                     + (o.IsYesterday ? "（隔夜单，取单前请先核对）" : "")
                     + "　·　" + o.MemberText
                     + (o.TicketNo.Length > 0 ? "　·　票号 " + o.TicketNo : "");

        var snap = HoldStore.Decode(o.Payload);
        if (snap == null || snap.Lines.Count == 0)
        {
            ShowHint("这张挂单的商品明细读不出来（本机数据可能已损坏）。\n"
                     + "取单会失败，建议删除后让顾客重新过一遍商品。");
            DetTotal.Text = $"合计 ￥{o.Total:0.00}（{Num.Fmt(o.ItemCount)} 件）";
            return;
        }

        LineList.ItemsSource = snap.Lines.Select(ToView).ToList();
        LineList.Visibility = Visibility.Visible;
        DetHint.Visibility = Visibility.Collapsed;

        // 合计一律用挂单时存的金额，**不在这里重算** ——
        // 重算万一和主界面取回来的金额对不上，就成了"列表显示的和实际收的不一样"，
        // 那是收银员最不能接受的一种不一致。
        var disc = snap.DiscountPercent < 100m
            ? $"　·　整单 {(snap.DiscountPercent / 10m):0.##} 折"
            : "";
        DetTotal.Text = $"{snap.Lines.Count} 种商品　·　{Num.Fmt(o.ItemCount)} 件　·　合计 ￥{o.Total:0.00}{disc}";
    }

    private void ShowHint(string text)
    {
        LineList.ItemsSource = null;
        LineList.Visibility = Visibility.Collapsed;
        DetHint.Text = text;
        DetHint.Visibility = Visibility.Visible;
    }

    /// <summary>快照里的一行 → 屏幕上的四列（金额按 Cart 同一套规则算：单价×数量×单品折扣，四舍五入到分）。</summary>
    private static HoldLineView ToView(HoldLine l)
    {
        var pct = l.LineDiscountPercent <= 0m ? 100m : l.LineDiscountPercent;
        var amount = decimal.Round(l.Price * l.Qty * pct / 100m, 2, MidpointRounding.AwayFromZero);

        var flags = new List<string>();
        if (l.OrigPrice > 0m && decimal.Round(l.Price, 2) != decimal.Round(l.OrigPrice, 2))
            flags.Add($"改过价：{l.OrigPrice:0.00} → {l.Price:0.00}");
        if (pct < 100m)
            flags.Add($"单品 {pct / 10m:0.##} 折");

        return new HoldLineView
        {
            NameText = l.Unit.Length > 0 ? $"{l.Name}（{l.Unit}）" : l.Name,
            SubText = string.Join("　·　", flags),
            QtyText = Num.Fmt(l.Qty),
            PriceText = l.Price.ToString("0.00"),
            AmountText = amount.ToString("0.00"),
        };
    }

    // ---------------- 动作 ----------------

    private void TakeBtn_Click(object sender, RoutedEventArgs e) => TryTake();

    /// <summary>
    /// 取单：只报出选中了哪张，真正取回来由主界面做。
    ///
    /// 价格有没有变过（v95）也由主界面查 —— 那要用商品档案，这个窗口手里没有，也不该有。
    /// </summary>
    private void TryTake()
    {
        var sel = Selected;
        if (sel == null) return;

        Recalled = sel.Order;
        Action = HoldAction.Recall;
        DialogResult = true;
        Close();
    }

    private void DelBtn_Click(object sender, RoutedEventArgs e) => Discard();

    /// <summary>删除一张挂单（真删；挂单没收过钱，删掉不影响账）。</summary>
    private void Discard()
    {
        var sel = Selected;
        if (sel == null) return;

        var o = sel.Order;
        var ans = MessageBox.Show(this,
            $"删除这张挂单？\n\n{o.HoldNo}（{o.TimeText} 挂的）\n{o.SummaryText}\n\n"
            + "删掉之后这一单的商品明细就找不回来了（它没收过钱，收款记录里本来也没有）。",
            "删除挂单", MessageBoxButton.YesNo, MessageBoxImage.Warning);
        if (ans != MessageBoxResult.Yes) return;

        if (!AppDb.HoldDelete(o.HoldNo))
        {
            MessageBox.Show(this, "删不掉：本机数据库暂时写不进去（挂单没变，可以稍后再试）。",
                "删除挂单", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }
        Discarded.Add(o);   // 删成了才记下来（由主界面写日志，见 Discarded 注释）
        ReloadList();
    }

    private void CloseBtn_Click(object sender, RoutedEventArgs e)
    {
        DialogResult = false;
        Close();
    }

    // ---------------- 截图演示用 ----------------

    /// <summary>
    /// 截图演示：塞几条演示挂单（含明细），让这个窗口在没有真实数据时也能出图。
    /// ★ 只填进内存里的 _rows 并绑定显示，**不写数据库** —— 需求方机器上的真实挂单一根汗毛都碰不到。
    /// </summary>
    internal void ShotFillSample()
    {
        var now = DateTime.Now;

        _rows = new List<HoldRow>
        {
            new(new HeldOrder
            {
                HoldNo = "HG20260921103152015", ItemCount = 5m, Total = 15.05m,
                CreatedAt = now.ToString("yyyy-MM-dd HH:mm:ss"),
                MemberCard = "8801", MemberName = "王女士", Remark = "3 种商品",
                Payload = SamplePayload(100m, new List<HoldLine>
                {
                    new() { Sku = "010001", Barcode = "6901234567890", Name = "可口可乐 330ml", Unit = "瓶",
                            OrigPrice = 3.00m, Price = 3.50m, Qty = 2m },
                    new() { Sku = "010002", Barcode = "6901234567891", Name = "农夫山泉 550ml", Unit = "瓶",
                            OrigPrice = 2.00m, Price = 2.00m, Qty = 2m },
                    new() { Sku = "020001", Barcode = "6902345678901", Name = "康师傅红烧牛肉面 桶装", Unit = "桶",
                            OrigPrice = 4.50m, Price = 4.50m, Qty = 1m, LineDiscountPercent = 90m },
                }),
            }),
            new(new HeldOrder
            {
                HoldNo = "HG20260921100933072", ItemCount = 12m, Total = 50.83m,
                CreatedAt = now.AddMinutes(-26).ToString("yyyy-MM-dd HH:mm:ss"),
                Remark = "2 种商品", TicketNo = "202609210033",
                Payload = SamplePayload(85m, new List<HoldLine>
                {
                    new() { Sku = "030001", Barcode = "6903456789012", Name = "散装鸡蛋", Unit = "斤",
                            OrigPrice = 4.60m, Price = 4.20m, Qty = 10m },
                    new() { Sku = "040001", Barcode = "6904567890123", Name = "洗洁精 1.5L", Unit = "瓶",
                            OrigPrice = 8.90m, Price = 8.90m, Qty = 2m },
                }),
            }),
            new(new HeldOrder
            {
                HoldNo = "HG20260920183011046", ItemCount = 1m, Total = 39.90m,
                CreatedAt = now.AddDays(-1).ToString("yyyy-MM-dd HH:mm:ss"),
                Remark = "1 种商品",
                Payload = SamplePayload(100m, new List<HoldLine>
                {
                    new() { Sku = "050001", Barcode = "6905678901234", Name = "东北大米 5kg", Unit = "袋",
                            OrigPrice = 39.90m, Price = 39.90m, Qty = 1m },
                }),
            }),
        };

        HoldList.ItemsSource = null;
        HoldList.ItemsSource = _rows;
        HoldList.Visibility = Visibility.Visible;
        EmptyHint.Visibility = Visibility.Collapsed;
        ListTitle.Text = $"挂单单号（{_rows.Count} 张）";
        HoldList.SelectedIndex = 0;
        ShowDetail(_rows[0]);
        RefreshButtons();
        UpdateLayout();
    }

    private static string SamplePayload(decimal discountPercent, List<HoldLine> lines)
        => HoldStore.Encode(new HoldSnapshot { DiscountPercent = discountPercent, Lines = lines });
}
