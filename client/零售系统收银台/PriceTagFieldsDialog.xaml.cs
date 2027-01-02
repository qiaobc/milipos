using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Linq;
using System.Windows;
using System.Windows.Controls;

namespace MiLiCashier;

/// <summary>
/// 「打印内容」设置弹窗（v1.0.48）：把价签上能印的东西全列出来勾选 ——
/// 内置字段（品名/售价/会员价/条码/单位规格/产地/门店名/日期）+ 任意多条自定义文字。
/// 品名可选简称（后台 v1.0.27 的商品简称，空回退全名）或全名。
/// </summary>
public partial class PriceTagFieldsDialog : Window
{
    /// <summary>自定义文字一行：勾选 + 内容。</summary>
    public class CustomText
    {
        public bool On { get; set; } = true;
        public string Text { get; set; } = "";
    }

    /// <summary>确定后给调用方读：勾选结果（true=确定 / false=取消）。</summary>
    public bool Confirmed { get; private set; }

    public readonly Dictionary<string, bool> Fields = new();
    public string NameSource { get; private set; } = "short";
    public readonly List<CustomText> Customs = new();

    public PriceTagFieldsDialog()
    {
        InitializeComponent();
    }

    /// <summary>打开前灌入当前设置。</summary>
    public void LoadFrom(IEnumerable<string> enabled, string nameSource, IReadOnlyList<CustomText> customs)
    {
        var set = new HashSet<string>(enabled);
        ChkName.IsChecked    = set.Contains("name");
        ChkPrice.IsChecked   = set.Contains("price");
        ChkMember.IsChecked  = set.Contains("member");
        ChkBarcode.IsChecked = set.Contains("barcode");
        ChkBarcodeNo.IsChecked = set.Contains("barcode_no");
        ChkUnit.IsChecked    = set.Contains("unit");
        ChkOrigin.IsChecked  = set.Contains("origin");
        ChkShop.IsChecked    = set.Contains("shop");
        ChkDate.IsChecked    = set.Contains("date");
        NameSourceBox.SelectedIndex = nameSource == "full" ? 1 : 0;
        Customs.Clear();
        Customs.AddRange(customs.Select(c => new CustomText { On = c.On, Text = c.Text }));
        CustomList.ItemsSource = null;
        CustomList.ItemsSource = Customs;
    }

    private void Ok_Click(object sender, RoutedEventArgs e)
    {
        Fields["name"]    = ChkName.IsChecked == true;
        Fields["price"]   = ChkPrice.IsChecked == true;
        Fields["member"]  = ChkMember.IsChecked == true;
        Fields["barcode"] = ChkBarcode.IsChecked == true;
        Fields["barcode_no"] = ChkBarcodeNo.IsChecked == true;
        Fields["unit"]    = ChkUnit.IsChecked == true;
        Fields["origin"]  = ChkOrigin.IsChecked == true;
        Fields["shop"]    = ChkShop.IsChecked == true;
        Fields["date"]    = ChkDate.IsChecked == true;
        var item = NameSourceBox.SelectedItem as ComboBoxItem;
        NameSource = item?.Tag as string == "full" ? "full" : "short";
        Confirmed = true;
        Close();
    }

    private void Cancel_Click(object sender, RoutedEventArgs e) => Close();

    private void AddCustom_Click(object sender, RoutedEventArgs e)
    {
        if (Customs.Count >= 8) return;   // 一张签塞八条促销语已经放不下了
        Customs.Add(new CustomText { On = true, Text = "" });
        CustomList.ItemsSource = null;
        CustomList.ItemsSource = Customs;
    }

    private void DelCustom_Click(object sender, RoutedEventArgs e)
    {
        if ((sender as FrameworkElement)?.DataContext is not CustomText it) return;
        Customs.Remove(it);
        CustomList.ItemsSource = null;
        CustomList.ItemsSource = Customs;
    }
}
