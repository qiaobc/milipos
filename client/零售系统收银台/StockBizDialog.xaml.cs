using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using MiLiCashier.Data;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>
/// 出入库 / 报损弹窗（需求方需求 5：工作台「出入库报损」）。
///
/// 铁律（需求方亲定）：
///   · 保存 = 存草稿（Status="draft"），**不动库存**；
///   · 审核 = Status="done"，才真正让后台增减库存（本机只管提交，库存数学由后台按 no 幂等处理）。
///
/// 方向：入库(+库存) / 出库(−库存)；业务类型下拉来自 DictStore.StockBiz()。
/// 录入商品：扫/输自编码或条码 → 查本机档案，命中入明细（默认数量 1）；查不到 → Voice.Deny() + 提示先建档。
/// 数字输入框一律 NumPad；金额/数量用 decimal。
/// </summary>
public partial class StockBizDialog : Window
{
    internal sealed class StockLineVM
    {
        public Product? Product;
        public decimal Qty { get; set; } = 1;   // ★ 必须是属性：WPF 绑定不认公有字段（字段时按钮永远空白）
        public decimal Price => Product?.PriceSale ?? 0;
        public decimal Subtotal => Qty * Price;
        public string Name => Product?.Name ?? "";
        public string Sku => Product?.Sku ?? "";
    }

    private readonly List<StockLineVM> _lines = new();
    private string _direction = "in";
    private string _bizType = "";
    private bool _closed;
    private StockBizDoc? _pending;

    /// <summary>保存或审核过的那张单；取消 = null。</summary>
    public StockBizDoc? Saved { get; private set; }

    public StockBizDialog(Window? owner = null, StockBizDoc? initial = null)
    {
        InitializeComponent();
        if (owner != null) Owner = owner;
        LineList.ItemsSource = _lines;
        _pending = initial;   // 真正的回填放在 Window_Loaded 之后（FindResource 需资源就绪）
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        var types = DictStore.StockBiz();
        BizTypeCombo.ItemsSource = types;
        if (types.Count > 0) { BizTypeCombo.SelectedIndex = 0; _bizType = types[0]; }

        _direction = _pending != null && _pending.Type == "out" ? "out" : "in";
        SetDirection(_direction);
        if (_pending != null) LoadInitial(_pending);
    }

    // ---------------- 方向 / 业务类型 ----------------

    private void BtnIn_Click(object sender, RoutedEventArgs e) => SetDirection("in");
    private void BtnOut_Click(object sender, RoutedEventArgs e) => SetDirection("out");

    private void SetDirection(string dir)
    {
        _direction = dir;
        BtnIn.Style = (Style)FindResource(dir == "in" ? "BtnPrimary" : "BtnGhost");
        BtnOut.Style = (Style)FindResource(dir == "out" ? "BtnPrimary" : "BtnGhost");

        var types = DictStore.StockBiz();
        // 出库默认切到「报损」附近（需求方口径：别过度聪明，仅改默认项）。
        string want = dir == "out" ? "报损" : "普通出入库";
        int idx = types.FindIndex(t => t == want);
        if (idx < 0) idx = 0;
        BizTypeCombo.SelectedIndex = idx;
        _bizType = types[idx];
        UpdatePrompt();
    }

    private void BizTypeCombo_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (BizTypeCombo.SelectedItem is string s) { _bizType = s; UpdatePrompt(); }
    }

    // ---------------- 录入商品 ----------------

    private void InputBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) { AddProduct(); e.Handled = true; }
    }

    private void AddBtn_Click(object sender, RoutedEventArgs e) => AddProduct();

    private void AddProduct()
    {
        var code = (InputBox.Text ?? "").Trim();
        if (code.Length == 0) { SetStatus("请录入商品自编码或条码"); return; }

        var p = FindProduct(code);
        if (p == null)
        {
            Voice.Deny();
            SetStatus("本机档案里没有这个商品，请先到「商品建档」建档");
            InputBox.Focus();
            return;
        }

        _lines.Add(new StockLineVM { Product = p, Qty = 1 });
        InputBox.Text = "";
        LineList.Items.Refresh();
        UpdateTotals();
        InputBox.Focus();
    }

    private static Product? FindProduct(string code)
    {
        if (code.Length == 0) return null;
        var p = AppDb.ProductGet(code);
        if (p != null) return p;
        foreach (var x in AppDb.GetAllProducts())
        {
            if (string.Equals(x.Sku, code, StringComparison.OrdinalIgnoreCase)) return x;
            if (!string.IsNullOrEmpty(x.Barcode) &&
                string.Equals(x.Barcode, code, StringComparison.OrdinalIgnoreCase)) return x;
        }
        return null;
    }

    // ---------------- 明细行操作 ----------------

    private void Qty_Click(object sender, RoutedEventArgs e)
    {
        var vm = (sender as Button)?.DataContext as StockLineVM;
        if (vm == null) return;
        var d = new NumInputDialog(NumInputKind.Qty,
            $"{vm.Name}　档案价 ¥{vm.Price:0.00}", vm.Qty);
        d.Owner = this;
        if (d.ShowDialog() == true)
        {
            vm.Qty = d.Value;
            LineList.Items.Refresh();
            UpdateTotals();
        }
    }

    private void Del_Click(object sender, RoutedEventArgs e)
    {
        var vm = (sender as Button)?.DataContext as StockLineVM;
        if (vm == null) return;
        _lines.Remove(vm);
        LineList.Items.Refresh();
        UpdateTotals();
    }

    private void UpdatePrompt()
    {
        var total = _lines.Sum(l => l.Qty);
        if (_direction == "in")
        {
            PromptText.Text = total > 0 ? $"审核后：本店库存 +{total}" : "审核后：本店库存 +0";
            PromptText.Foreground = (Brush)FindResource("Success");
        }
        else
        {
            // 出库：减库存。本机档案无实时库存量，故不额外做"库存不够"拦截
            // （后台允许负库存、只回一句 warn，与后台口径一致）。
            PromptText.Text = total > 0 ? $"审核后：本店库存 −{total}" : "审核后：本店库存 −0";
            PromptText.Foreground = (Brush)FindResource("Warn");
        }
    }

    private void UpdateTotals()
    {
        var n = _lines.Count;
        var qty = _lines.Sum(l => l.Qty);
        var amt = _lines.Sum(l => l.Subtotal);
        SummaryText.Text = n == 0
            ? "尚未录入商品"
            : $"共 {n} 种　数量合计 {qty}　金额合计 ¥{amt:0.00}";
        UpdatePrompt();
    }

    // ---------------- 保存 / 审核 ----------------

    private void CancelBtn_Click(object sender, RoutedEventArgs e) => CloseCancel();

    private void SaveBtn_Click(object sender, RoutedEventArgs e) => Commit(false);
    private void AuditBtn_Click(object sender, RoutedEventArgs e) => Commit(true);

    private void Commit(bool audit)
    {
        if (_lines.Count == 0) { SetStatus("请先录入至少一件商品"); return; }
        foreach (var l in _lines)
            if (l.Qty <= 0) { SetStatus("每件商品的数量必须大于 0"); return; }

        var prefix = _direction == "in" ? "RK" : "CK";
        var doc = new StockBizDoc
        {
            No = BizStore.NewNo(prefix),
            Type = _direction,
            BizType = _bizType,
            Remark = RemarkBox.Text ?? "",
            Operator = Session.Display,
            Status = audit ? "done" : "draft",
            Lines = _lines.Select(l => new BizLine
            {
                Sku = l.Sku,
                Name = l.Name,
                Qty = l.Qty,
                Price = l.Price,
            }).ToList(),
            CreatedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
        };
        if (audit) doc.AuditedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");

        BizStore.SaveStock(doc);
        BizUploader.FlushQuiet();   // 不抛异常；草稿/审核都只是提交，库存数学交给后台
        Saved = doc;
        CloseOk();
    }

    // ---------------- initial 回填 ----------------

    private void LoadInitial(StockBizDoc d)
    {
        _direction = d.Type == "out" ? "out" : "in";
        var types = DictStore.StockBiz();
        int idx = types.FindIndex(t => t == d.BizType);
        if (idx < 0) idx = 0;
        BizTypeCombo.SelectedIndex = idx;
        _bizType = types[idx];
        RemarkBox.Text = d.Remark ?? "";

        foreach (var l in d.Lines)
        {
            var p = FindProduct(l.Sku) ?? new Product { Sku = l.Sku, Name = l.Name, PriceSale = l.Price };
            _lines.Add(new StockLineVM { Product = p, Qty = l.Qty });
        }
        LineList.Items.Refresh();
        UpdateTotals();

        // 按钮文案按状态调整：已入账则「审核」置灰且不再可点（不动用 IsEnabled，免得被系统灰吃掉底色）
        if (d.Status == "done")
        {
            AuditBtn.Content = "已入账";
            AuditBtn.IsHitTestVisible = false;
            AuditBtn.Focusable = false;
            AuditBtn.Background = (Brush)FindResource("BtnGhostBg");
            AuditBtn.Foreground = (Brush)FindResource("TxtOff");
            SaveBtn.Content = "另存为新单";
        }
    }

    // ---------------- 关闭约定（v74：幂等） ----------------

    private void CloseOk()
    {
        if (_closed) return;
        _closed = true;
        DialogResult = true;
    }

    private void CloseCancel()
    {
        if (_closed) return;
        _closed = true;
        DialogResult = false;
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.Key == Key.Escape) { CloseCancel(); e.Handled = true; }
    }

    private void SetStatus(string msg)
    {
        StatusText.Text = msg;
        StatusText.Visibility = Visibility.Visible;
    }

    // ---------------- 截图自检钩子（不落库、不发请求） ----------------

    internal void ShotFill()
    {
        _direction = "out";
        BtnOut.Style = (Style)FindResource("BtnPrimary");
        BtnIn.Style = (Style)FindResource("BtnGhost");
        var types = DictStore.StockBiz();
        int idx = types.FindIndex(t => t == "报损");
        if (idx < 0) idx = 0;
        BizTypeCombo.SelectedIndex = idx;
        _bizType = types[idx];

        _lines.Clear();
        _lines.Add(new StockLineVM { Product = new Product { Sku = "010001", Name = "测试可乐", PriceSale = 3.50m }, Qty = 1 });
        _lines.Add(new StockLineVM { Product = new Product { Sku = "010002", Name = "测试面包", PriceSale = 5.00m }, Qty = 2 });
        LineList.Items.Refresh();
        RemarkBox.Text = "截图自检";
        UpdateTotals();
    }

    internal string ShotRead() =>
        $"type={_direction} biz={_bizType} lines={_lines.Count} total={-_lines.Sum(l => l.Qty)}";
}
