using System;
using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace MiLiCashier;

/// <summary>
/// 字段设置小窗（v1.0.50 起；v1.0.51 加条码宽高）：
/// 在价签预览里**双击某个字段**就弹它 —— 只改这一个字段，改动即时回写到预览（所见即所得），
/// 点「取消」还原成开窗前那样。
///   · 文字类字段（品名/售价/条码数字/自定义…）：字体、字号倍数、加粗。
///   · 条码图形：没有字体概念 → 换成「宽度 mm」「高度 mm」，各自可勾「自动」。
///     默认宽度自动填满可用宽度、高度按条码比例跟 —— 所以开箱就没有那圈大白边。
/// </summary>
public partial class PriceTagFieldDialog : Window
{
    private const double MinScale = 0.5, MaxScale = 3.0;
    private const double MinMm = 2.0, MaxMm = 200.0;

    /// <summary>文字类字段的即时回调：（字体族, 倍数, 加粗）。</summary>
    public Action<string, double, bool>? OnLiveText;

    /// <summary>条码图形的即时回调：（宽 mm, 高 mm）；0 = 自动。</summary>
    public Action<double, double>? OnLiveBar;

    private readonly bool _bar;
    private bool _loading = true;

    private double _barW, _barH;          // 0 = 自动
    private readonly double _actW, _actH; // 打开时实际渲染的 mm（自动状态下显示给人看）

    public PriceTagFieldDialog(string fieldLabel, bool barMode, string family, double scale, bool bold,
                               double barW, double barH, double actW, double actH)
    {
        InitializeComponent();
        _bar = barMode;
        _barW = barW;
        _barH = barH;
        _actW = actW;
        _actH = actH;

        TitleText.Text = fieldLabel;

        // 和主窗同一套常用字体
        foreach (var (label, fam) in new[] {
            ("微软雅黑", "Microsoft YaHei"), ("黑体", "SimHei"), ("宋体", "SimSun"),
            ("楷体", "KaiTi"), ("Arial", "Arial"), ("Times", "Times New Roman"), ("等宽", "Courier New") })
        {
            FontBox.Items.Add(new ComboBoxItem { Content = label, Tag = fam, FontFamily = new FontFamily(fam) });
        }

        // 认不出当前字体（老配置里的其它字体）就留空，不乱改
        int fi = -1;
        for (int i = 0; i < FontBox.Items.Count; i++)
            if ((FontBox.Items[i] as ComboBoxItem)?.Tag as string == family) { fi = i; break; }
        FontBox.SelectedIndex = fi;

        ScaleBox.Text = scale.ToString("0.##", CultureInfo.InvariantCulture);
        BoldChk.IsChecked = bold;

        if (barMode)
        {
            FontRow.Visibility = Visibility.Collapsed;
            ScaleRow.Visibility = Visibility.Collapsed;
            BoldChk.Visibility = Visibility.Collapsed;
            BarWRow.Visibility = Visibility.Visible;
            BarHRow.Visibility = Visibility.Visible;

            BarWAuto.IsChecked = barW <= 0;
            BarHAuto.IsChecked = barH <= 0;
            BarWBox.Text = (barW > 0 ? barW : actW).ToString("0.#", CultureInfo.InvariantCulture);
            BarHBox.Text = (barH > 0 ? barH : actH).ToString("0.#", CultureInfo.InvariantCulture);
            BarWBox.IsEnabled = barW > 0;
            BarHBox.IsEnabled = barH > 0;

            SizeNowText.Text = $"当前 {actW:0.#} × {actH:0.#} mm";
            TipText.Text = "条码的宽高比是固定的（压扁了就扫不出来），所以改一边、另一边会自动跟：" +
                           "填「宽度」高度跟着变，或者填「高度」宽度跟着变，两边都不勾「自动」才各按各的来。" +
                           "条码下面那串数字是独立的一块，单独双击它调它自己的字体和字号。";
        }
        else if (fieldLabel == "条码数字")
        {
            SizeNowText.Text = "";
            TipText.Text = "这是条码下面那串数字：位置、字体、字号、加粗都能单独调，和条码图形互不影响。" +
                           "改一下左边预览就跟着变，点「确定」才记住。";
        }

        _loading = false;
    }

    // ============================================================ 取值

    private static double ParseD(string? s, double fallback)
    {
        if (!double.TryParse((s ?? "").Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var v))
            return fallback;
        return v;
    }

    private double CurScale()
    {
        var v = ParseD(ScaleBox.Text, 1.0);
        return v < MinScale ? MinScale : (v > MaxScale ? MaxScale : v);
    }

    private string CurFamily() =>
        _bar ? "Microsoft YaHei" : ((FontBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "Microsoft YaHei");

    private void FireText()
    {
        if (_loading || _bar) return;
        OnLiveText?.Invoke(CurFamily(), CurScale(), BoldChk.IsChecked == true);
    }

    /// <summary>把两格的当前值换算成（显式宽, 显式高）；勾了「自动」的那个回 0。</summary>
    private void FireBar()
    {
        if (_loading || !_bar) return;
        _barW = BarWAuto.IsChecked == true ? 0 : Math.Round(ParseD(BarWBox.Text, _actW), 1);
        _barH = BarHAuto.IsChecked == true ? 0 : Math.Round(ParseD(BarHBox.Text, _actH), 1);
        if (_barW > 0) _barW = Math.Min(Math.Max(_barW, MinMm), MaxMm);
        if (_barH > 0) _barH = Math.Min(Math.Max(_barH, MinMm), MaxMm);
        OnLiveBar?.Invoke(_barW, _barH);
    }

    // ============================================================ 文字类交互

    private void Font_Changed(object sender, SelectionChangedEventArgs e) => FireText();

    private void Scale_TextChanged(object sender, TextChangedEventArgs e) => FireText();

    private void Scale_LostFocus(object sender, RoutedEventArgs e)
    {
        ScaleBox.Text = CurScale().ToString("0.##", CultureInfo.InvariantCulture);
        FireText();
    }

    private void ScaleBump_Click(object sender, RoutedEventArgs e)
    {
        double step = 0.1;
        double v = CurScale() + ((sender as FrameworkElement)?.Tag as string == "-" ? -step : step);
        v = v < MinScale ? MinScale : (v > MaxScale ? MaxScale : v);
        ScaleBox.Text = v.ToString("0.##", CultureInfo.InvariantCulture);
        FireText();
    }

    private void Preset_Changed(object sender, SelectionChangedEventArgs e)
    {
        if (_loading) return;
        var txt = (PresetBox.SelectedItem as ComboBoxItem)?.Content as string;
        if (string.IsNullOrWhiteSpace(txt)) return;
        ScaleBox.Text = txt;
        PresetBox.SelectedIndex = -1;   // 选完弹回，同一档下次还能再点
        FireText();
    }

    private void Bold_Changed(object sender, RoutedEventArgs e) => FireText();

    // ============================================================ 条码宽高交互

    private void Bar_TextChanged(object sender, TextChangedEventArgs e) => FireBar();

    private void Bar_LostFocus(object sender, RoutedEventArgs e)
    {
        // 弹回合法值，免得留个「-」或空串在框里
        if (BarWBox.IsEnabled) BarWBox.Text = Math.Min(Math.Max(ParseD(BarWBox.Text, _actW), MinMm), MaxMm).ToString("0.#", CultureInfo.InvariantCulture);
        if (BarHBox.IsEnabled) BarHBox.Text = Math.Min(Math.Max(ParseD(BarHBox.Text, _actH), MinMm), MaxMm).ToString("0.#", CultureInfo.InvariantCulture);
        FireBar();
    }

    private void BarAuto_Changed(object sender, RoutedEventArgs e)
    {
        if (_loading) return;
        BarWBox.IsEnabled = BarWAuto.IsChecked != true;
        BarHBox.IsEnabled = BarHAuto.IsChecked != true;
        // 从「自动」切成手填时，把当前实际值填进去当起点（不然框里是空的没法微调）
        if (BarWBox.IsEnabled && ParseD(BarWBox.Text, 0) <= 0)
            BarWBox.Text = _actW.ToString("0.#", CultureInfo.InvariantCulture);
        if (BarHBox.IsEnabled && ParseD(BarHBox.Text, 0) <= 0)
            BarHBox.Text = _actH.ToString("0.#", CultureInfo.InvariantCulture);
        FireBar();
    }

    private void BarBump_Click(object sender, RoutedEventArgs e)
    {
        var tag = (sender as FrameworkElement)?.Tag as string ?? "";
        bool isW = tag.StartsWith("W", StringComparison.Ordinal);
        bool plus = tag.EndsWith("+", StringComparison.Ordinal);
        var box = isW ? BarWBox : BarHBox;
        var auto = isW ? BarWAuto : BarHAuto;

        if (auto.IsChecked == true) auto.IsChecked = false;   // 手动微调 = 不再自动
        double step = isW ? 1.0 : 0.5;
        double v = ParseD(box.Text, isW ? _actW : _actH) + (plus ? step : -step);
        v = Math.Min(Math.Max(v, MinMm), MaxMm);
        box.Text = v.ToString("0.#", CultureInfo.InvariantCulture);   // TextChanged 会 FireBar
    }

    // ============================================================ 收尾

    private void Ok_Click(object sender, RoutedEventArgs e)
    {
        DialogResult = true;
        Close();
    }

    private void Cancel_Click(object sender, RoutedEventArgs e)
    {
        DialogResult = false;
        Close();
    }
}
