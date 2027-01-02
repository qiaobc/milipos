using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>搜索结果里的一行。</summary>
public sealed class GoodsRow
{
    public Product Product { get; init; } = new();
    public string Sku => Product.Sku;
    public string Name => Product.Name;
    public string BarcodeText => string.IsNullOrEmpty(Product.Barcode) ? "（无）" : Product.Barcode;
    public string CatName => string.IsNullOrEmpty(Product.CatName) ? "未分类" : Product.CatName;
    public string PriceText => "￥" + Product.PriceSale.ToString("0.00");
}

/// <summary>
/// 「F 商品」按钮点开的商品查找窗（需求方要求）：
///   · 顶部一个搜索框（也吃扫码枪，扫一下就直接命中）
///   · v1.0.105：中间那块虚拟键盘（数字 / 英文切换）已删除 —— 门店统一用第三方触屏键盘，输中文更好用。
///   · 最底一行一个「关闭」按钮
///
/// ★ 为什么要有这个窗口：商品区只能"点"，可收银机上的商品块排得很密，
///   几千个商品时翻页也难找；收银员手上又只有一个条码破损的商品 ——
///   这时候能"敲几个字就精确逮到那个商品"最省事。扫商品条码仍然是最快的路。
///
/// 选中（点一下那一行）即录入本单并关窗 —— 和「条码重码选择框」保持同一套手感。
/// </summary>
public partial class GoodsSearchDialog : Window
{
    /// <summary>收银员选中的商品（取消则为 null）。</summary>
    public Product? Picked { get; private set; }

    private readonly List<Product> _all;

    // v1.0.105：内嵌触摸键盘（数字 / 英文切换那一块）已整窗移除 ——
    //   门店统一装第三方触屏键盘，输中文更方便，不再自己铺一套。
    //   登录页那块**保留**：它固定在登录框右侧，专门用来点工号 / 会员号 / 密码。

    public GoodsSearchDialog(IEnumerable<Product> products)
    {
        InitializeComponent();
        _all = (products ?? Enumerable.Empty<Product>()).ToList();
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        SearchBox.Focus();
        Keyboard.Focus(SearchBox);
    }


    // ==================================================================
    //  搜索与结果
    // ==================================================================

    private void SearchBox_TextChanged(object sender, TextChangedEventArgs e)
    {
        Placeholder.Visibility = SearchBox.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
        RunSearch();
    }

    private void ClearBtn_Click(object sender, RoutedEventArgs e)
    {
        SearchBox.Text = "";
        SearchBox.Focus();
    }

    /// <summary>
    /// 边输边找：先按码精确匹配（自编码 / 国际条码，含 UPC↔EAN 等价写法），
    /// 再补上"前缀 / 包含"的模糊命中，让"只记得一半编码"或"只记得名字"也能找到。
    /// </summary>
    private void RunSearch()
    {
        var q = ProductLookup.Normalize(SearchBox.Text).Trim().ToLowerInvariant();

        if (q.Length == 0)
        {
            ResultList.ItemsSource = null;
            ResultHint.Visibility = Visibility.Visible;
            ResultHint.Text = "输入自编码 / 条码 / 商品名开始查找";
            BottomHint.Text = "提示：回车 = 录入列表里选中的那一条；Esc = 关闭。";
            return;
        }

        var hits = new List<Product>();
        hits.AddRange(ProductLookup.Match(q, _all));   // 精确：自编码优先，其次条码

        // 模糊：自编码前缀 → 条码包含 → 商品名包含
        foreach (var p in _all)
        {
            if (hits.Contains(p)) continue;
            if (p.Sku.StartsWith(q, StringComparison.OrdinalIgnoreCase))
                hits.Add(p);
        }
        // ★ v1.0.110 补齐：简称 / 品牌 / **拼音码**（以前只搜 自编码·条码·名称三项）。
        //   拼音码是收银员最快的检索方式（"康师傅红烧牛肉面"敲 ksf），
        //   主界面搜索框早就认 Mnemonic，唯独这个弹窗漏了 —— 同一套商品两套检索口径。
        //   顺序刻意把**拼音码前缀**排在名称包含之前：敲首字母的人要的就是"以它开头"的那几个。
        foreach (var p in _all)
        {
            if (hits.Contains(p)) continue;
            if ((p.Mnemonic ?? "").StartsWith(q, StringComparison.OrdinalIgnoreCase))
                hits.Add(p);
        }
        foreach (var p in _all)
        {
            if (hits.Contains(p)) continue;
            if ((p.ShortName ?? "").Contains(q, StringComparison.OrdinalIgnoreCase)) hits.Add(p);
        }
        foreach (var p in _all)
        {
            if (hits.Contains(p)) continue;
            if ((p.Name ?? "").Contains(q, StringComparison.OrdinalIgnoreCase)) hits.Add(p);
        }
        foreach (var p in _all)
        {
            if (hits.Contains(p)) continue;
            if ((p.Brand ?? "").Contains(q, StringComparison.OrdinalIgnoreCase)) hits.Add(p);
        }

        const int cap = 300;
        var rows = hits.Take(cap).Select(p => new GoodsRow { Product = p }).ToList();
        ResultList.ItemsSource = rows;

        if (rows.Count == 0)
        {
            ResultHint.Visibility = Visibility.Visible;
            ResultHint.Text = _all.Count == 0
                ? "本机还没有商品档案 —— 先到「W 工作台 → 同步商品」拉一次档案"
                : $"没有找到「{q}」\n\n换个写法试试：自编码（如 010001）/ 国际条码（13 位数字）/ 商品名关键字";
            BottomHint.Text = "提示：回车 = 录入列表里选中的那一条；Esc = 关闭。";
            return;
        }

        ResultHint.Visibility = Visibility.Collapsed;
        ResultList.SelectedIndex = 0;        // 默认选中第一条 → 直接回车就能录
        BottomHint.Text = hits.Count > cap
            ? $"找到 {hits.Count} 个（只列出前 {cap} 个，请再输几位缩小范围）　·　点中一行即录入本单"
            : $"找到 {hits.Count} 个　·　点中一行即录入本单（回车录第一条）";
    }

    private void SearchBox_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        switch (e.Key)
        {
            case Key.Enter:
                Confirm();
                e.Handled = true;
                break;

            case Key.Escape:
                DialogResult = false;
                Close();
                e.Handled = true;
                break;

            // ↑↓ 在输入框里直接挪列表选中，不用把手离开键盘
            case Key.Down:
                MoveSelection(1);
                e.Handled = true;
                break;

            case Key.Up:
                MoveSelection(-1);
                e.Handled = true;
                break;
        }
    }

    private void MoveSelection(int delta)
    {
        var n = ResultList.Items.Count;
        if (n == 0) return;
        var i = ResultList.SelectedIndex + delta;
        if (i < 0) i = 0;
        if (i >= n) i = n - 1;
        ResultList.SelectedIndex = i;
        ResultList.ScrollIntoView(ResultList.SelectedItem);
    }

    private void ResultList_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) { Confirm(); e.Handled = true; }
        else if (e.Key == Key.Escape) { DialogResult = false; Close(); e.Handled = true; }
        else if (e.Key == Key.Up) { MoveSelection(-1); e.Handled = true; }
        else if (e.Key == Key.Down) { MoveSelection(1); e.Handled = true; }
    }

    /// <summary>触摸屏 / 鼠标：点哪一行就录哪一个（不用先选中再点确定）。</summary>
    private void ResultList_MouseLeftButtonUp(object sender, MouseButtonEventArgs e)
    {
        var item = FindAncestor<ListViewItem>(e.OriginalSource as DependencyObject);
        if (item == null) return;                    // 点的是表头/滚动条/空白处 → 不算录入

        ResultList.SelectedItem = item.DataContext;
        Confirm();
    }

    private void Confirm()
    {
        if (ResultList.SelectedItem is not GoodsRow row) return;
        Picked = row.Product;
        DialogResult = true;
        Close();
    }

    private void CloseBtn_Click(object sender, RoutedEventArgs e)
    {
        DialogResult = false;
        Close();
    }

    private static T? FindAncestor<T>(DependencyObject? d) where T : DependencyObject
    {
        while (d != null)
        {
            if (d is T t) return t;
            d = VisualTreeHelper.GetParent(d);
        }
        return null;
    }

    // ==================================================================
    //  截图演示用
    // ==================================================================

    /// <summary>
    /// 截图演示：把搜索框填上一个演示用的码并跑一次真实查找。
    /// ★ 只读 _all（内存里那份商品档案），不写库、不改任何真实状态。
    /// </summary>
    internal void ShotTypeSample(string text, bool alpha)
    {
        SearchBox.Text = text;
        UpdateLayout();
    }
}
