using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using MiLiCashier.Data;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>
/// 调价弹窗（需求方需求 5：工作台「调价」）。
///
/// 选商品 → 显示当前零售价 → 输最新零售价 → 保存生效：
///   · 立刻改本机商品档案（AppDb.UpsertProduct），前台马上用新价；
///   · 排进上传队列（ProductUploader.Queue + FlushQuiet），联网后后台自动同步建档/改价。
/// 失败不拦用户：本机已经改价，队列会补传。
///
/// 数字输入框一律 NumPad；价格用 decimal，不用 double。
/// </summary>
public partial class RepriceDialog : Window
{
    private Product? _sel;
    private bool _changed;
    private bool _closed;

    /// <summary>真改了价才为 true（调用方据此弹提示）。</summary>
    public bool Changed
    {
        get => _changed;
        private set => _changed = value;
    }

    public RepriceDialog(Window? owner = null, string? preselectSku = null)
    {
        InitializeComponent();
        if (owner != null) Owner = owner;
        if (!string.IsNullOrWhiteSpace(preselectSku))
        {
            var p = AppDb.ProductGet(preselectSku!);
            if (p != null) SelectProduct(p);
        }
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        DoSearch();
    }

    // ---------------- 搜索 ----------------

    private void SearchBox_TextChanged(object sender, TextChangedEventArgs e) => DoSearch();

    private void SearchBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter)
        {
            if (ResultList.Items.Count > 0)
            {
                ResultList.SelectedIndex = 0;
                e.Handled = true;
            }
        }
    }

    private void DoSearch()
    {
        var kw = (SearchBox.Text ?? "").Trim();
        List<Product> list;
        if (kw.Length == 0)
        {
            list = AppDb.GetAllProducts();
        }
        else
        {
            // 先精确按自编码/条码，再按名称包含（忽略大小写）。
            var all = AppDb.GetAllProducts();
            var exact = all.FirstOrDefault(p =>
                string.Equals(p.Sku, kw, StringComparison.OrdinalIgnoreCase) ||
                (!string.IsNullOrEmpty(p.Barcode) && string.Equals(p.Barcode, kw, StringComparison.OrdinalIgnoreCase)));
            if (exact != null) { list = new List<Product> { exact }; }
            else
            {
                list = all.Where(p =>
                    (p.Name ?? "").Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                    (p.Sku ?? "").Contains(kw, StringComparison.OrdinalIgnoreCase) ||
                    (p.Barcode ?? "").Contains(kw, StringComparison.OrdinalIgnoreCase))
                    .Take(50).ToList();
            }
        }
        ResultList.ItemsSource = list;
    }

    private void ResultList_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (ResultList.SelectedItem is Product p) SelectProduct(p);
    }

    private void SelectProduct(Product p)
    {
        _sel = p;
        CurPanel.Visibility = Visibility.Visible;
        CurPriceText.Text = "¥" + p.PriceSale.ToString("0.00");
        NewPriceBox.Text = "";
        NewPriceBox.Focus();
    }

    // ---------------- 保存 ----------------

    private void CancelBtn_Click(object sender, RoutedEventArgs e) => CloseCancel();

    private void SaveBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_sel == null) { SetStatus("请先选择一个商品"); return; }
        if (!decimal.TryParse(NewPriceBox.Text, out var np) || np <= 0m)
        {
            SetStatus("请输入大于 0 的最新零售价");
            NewPriceBox.Focus();
            return;
        }
        if (np == _sel.PriceSale) { SetStatus("价格没变，无需保存"); return; }

        var prod = _sel;   // 已确证非空，取本地副本避免可空字段跨方法调用告警
        // ① 立刻改本机档案（前台即时生效）
        prod.PriceSale = np;
        AppDb.UpsertProduct(prod);

        // ② 排进上传队列，联网后后台同步（不抛异常）
        try { ProductUploader.Queue(prod); } catch { }
        ProductUploader.FlushQuiet();

        _changed = true;
        SetStatus("已在本机生效，联网后自动同步");
        CloseOk();
    }

    // ---------------- 关闭约定（v74：幂等，设 DialogResult 后不再调 Close） ----------------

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

    /// <summary>只填界面控件，绝不调用 BizStore / BizUploader / HTTP。</summary>
    internal void ShotFill()
    {
        var fake = new Product { Sku = "010001", Name = "测试可乐", PriceSale = 3.50m };
        SelectProduct(fake);
        NewPriceBox.Text = "4.00";
    }

    /// <summary>返回当前关键读数，供断言。</summary>
    internal string ShotRead() =>
        $"sel={( _sel?.Name ?? "") } sku={( _sel?.Sku ?? "") } cur={( _sel?.PriceSale ?? 0).ToString("0.00") } new={NewPriceBox.Text} changed={_changed}";
}
