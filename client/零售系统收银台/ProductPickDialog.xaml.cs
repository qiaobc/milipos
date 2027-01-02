using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>候选行（列表绑定用）。</summary>
public sealed class PickRow
{
    public Product Product { get; init; } = new();
    public string Sku => Product.Sku;
    public string Name => Product.Name;
    public string BarcodeText => string.IsNullOrEmpty(Product.Barcode) ? "（无）" : Product.Barcode;
    public string CatName => string.IsNullOrEmpty(Product.CatName) ? "未分类" : Product.CatName;
    public string PriceText => "￥" + Product.PriceSale.ToString("0.00");
}

/// <summary>
/// 条码重复时的选择框。
///
/// 为什么会有这个：国际条码**允许重复**（同一商品不同批次可能重码，不同规格也可能共用一个码），
/// 所以扫到一个码可能命中多个商品，必须让收银员确认是哪一个，不能程序随便挑一个。
///
/// 键盘：↑ ↓ 移动选择、回车确认。
/// 触摸屏：**直接点那一行**即录入（不用先选中再点确定）—— 触摸屏上多点一次就是多一次误操作机会。
/// </summary>
public partial class ProductPickDialog : Window
{
    /// <summary>收银员选中的商品（取消则为 null）。</summary>
    public Product? Picked { get; private set; }

    public ProductPickDialog(string code, IEnumerable<Product> candidates)
    {
        InitializeComponent();

        var rows = candidates.Select(p => new PickRow { Product = p }).ToList();
        List.ItemsSource = rows;

        HintText.Text = $"扫到的码：{code}　·　共 {rows.Count} 个商品用这个条码。请选择要录入的那一个。";

        if (rows.Count > 0)
        {
            List.SelectedIndex = 0;
        }
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        List.Focus();
        if (List.SelectedIndex < 0 && List.Items.Count > 0) List.SelectedIndex = 0;
    }

    private void List_KeyDown(object sender, KeyEventArgs e)
    {
        switch (e.Key)
        {
            case Key.Enter:
                Confirm();
                e.Handled = true;
                break;
            case Key.Escape:
                Close();
                e.Handled = true;
                break;
            // ↑ ↓ 交给 ListView 自己处理（原生就是移动选中项），这里不拦
        }
    }

    /// <summary>触摸屏/鼠标：点哪一行就录哪一个。</summary>
    private void List_MouseLeftButtonUp(object sender, MouseButtonEventArgs e)
    {
        var item = FindAncestor<ListViewItem>(e.OriginalSource as DependencyObject);
        if (item == null) return;   // 点的是表头/滚动条/空白处，不当作确认

        List.SelectedItem = item.DataContext;
        Confirm();
    }

    private void OkBtn_Click(object sender, RoutedEventArgs e) => Confirm();

    private void CancelBtn_Click(object sender, RoutedEventArgs e) => Close();

    private void Confirm()
    {
        if (List.SelectedItem is not PickRow row)
        {
            return;   // 没选中任何行：不动（取消按钮/点空白处就是取消）
        }
        Picked = row.Product;
        DialogResult = true;
        Close();
    }

    /// <summary>从点击到的可视元素往上找指定类型的祖先（判断有没有点在某一行上）。</summary>
    private static T? FindAncestor<T>(DependencyObject? d) where T : DependencyObject
    {
        while (d != null)
        {
            if (d is T t) return t;
            d = VisualTreeHelper.GetParent(d);
        }
        return null;
    }
}
