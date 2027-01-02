using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;

namespace MiLiCashier;

/// <summary>
/// 统一弹窗外壳（v101「界面统一」）。
///
/// 各弹窗把原来的系统标题栏换成这个控件：左侧品牌色竖条 + 标题，右侧最小化 / 最大化 / 关闭。
/// 拖动、双击最大化、关窗全部由本控件处理 —— **被引用的窗口不用写任何 code-behind**。
///
/// 用法见 DlgChrome.xaml 顶部注释（一行 DockPanel.Dock="Top" 即可）。
///
/// ★ 为什么不用系统标题栏：WPF 的系统标题栏配色跟不动主题（深色主题下永远是亮灰条），
///   一个深色软件点开一排亮色标题栏，就是需求方说的"太乱"。
/// </summary>
public partial class DlgChrome : UserControl
{
    public DlgChrome()
    {
        InitializeComponent();
    }

    // ============================ 标题 ============================

    public static readonly DependencyProperty TitleProperty = DependencyProperty.Register(
        nameof(Title), typeof(string), typeof(DlgChrome),
        new PropertyMetadata("", OnTitleChanged));

    /// <summary>标题栏文字（如「常用设置」）。</summary>
    public string Title
    {
        get => (string)GetValue(TitleProperty);
        set => SetValue(TitleProperty, value);
    }

    private static void OnTitleChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
    {
        if (d is DlgChrome c) c.TitleText.Text = e.NewValue as string ?? "";
    }

    // ============================ 副标题（可选） ============================

    public static readonly DependencyProperty SubtitleProperty = DependencyProperty.Register(
        nameof(Subtitle), typeof(string), typeof(DlgChrome),
        new PropertyMetadata("", OnSubtitleChanged));

    /// <summary>标题右侧的小字说明（可空；空则不占位）。</summary>
    public string Subtitle
    {
        get => (string)GetValue(SubtitleProperty);
        set => SetValue(SubtitleProperty, value);
    }

    private static void OnSubtitleChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
    {
        if (d is not DlgChrome c) return;
        var s = e.NewValue as string ?? "";
        c.SubText.Text = s;
        c.SubText.Visibility = s.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    // ============================ 三个窗口按钮的显隐 ============================

    public static readonly DependencyProperty ShowCloseProperty = DependencyProperty.Register(
        nameof(ShowClose), typeof(bool), typeof(DlgChrome),
        new PropertyMetadata(true, (d, e) => ApplyVis(d, c => c.CloseBtn, e)));

    /// <summary>显示关闭按钮（默认显示）。</summary>
    public bool ShowClose
    {
        get => (bool)GetValue(ShowCloseProperty);
        set => SetValue(ShowCloseProperty, value);
    }

    public static readonly DependencyProperty ShowMinimizeProperty = DependencyProperty.Register(
        nameof(ShowMinimize), typeof(bool), typeof(DlgChrome),
        new PropertyMetadata(false, (d, e) => ApplyVis(d, c => c.MinBtn, e)));

    /// <summary>显示最小化按钮（默认不显示：弹窗一般不需要）。</summary>
    public bool ShowMinimize
    {
        get => (bool)GetValue(ShowMinimizeProperty);
        set => SetValue(ShowMinimizeProperty, value);
    }

    public static readonly DependencyProperty ShowMaximizeProperty = DependencyProperty.Register(
        nameof(ShowMaximize), typeof(bool), typeof(DlgChrome),
        new PropertyMetadata(false, (d, e) => ApplyVis(d, c => c.MaxBtn, e)));

    /// <summary>显示最大化按钮（大窗口如设置 / 收款记录可以给它）。</summary>
    public bool ShowMaximize
    {
        get => (bool)GetValue(ShowMaximizeProperty);
        set => SetValue(ShowMaximizeProperty, value);
    }

    private static void ApplyVis(DependencyObject d, Func<DlgChrome, Button> pick, DependencyPropertyChangedEventArgs e)
    {
        if (d is not DlgChrome c) return;
        bool show = e.NewValue is true;
        pick(c).Visibility = show ? Visibility.Visible : Visibility.Collapsed;
    }

    // ============================ 加大号关闭钮（可选） ============================

    public static readonly DependencyProperty BigCloseProperty = DependencyProperty.Register(
        nameof(BigClose), typeof(bool), typeof(DlgChrome),
        new PropertyMetadata(false, OnBigCloseChanged));

    /// <summary>
    /// 把右上角 ✕ 放大一圈（54×36、字 18）。
    ///
    /// v103：确认收款窗删掉了底部「取消」按钮 —— 关窗只剩右上角这一个出口，
    /// 收银员在柜台前快速点关，目标必须够大。默认 false，不影响其它弹窗。
    /// </summary>
    public bool BigClose
    {
        get => (bool)GetValue(BigCloseProperty);
        set => SetValue(BigCloseProperty, value);
    }

    private static void OnBigCloseChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
    {
        if (d is not DlgChrome c) return;
        bool big = e.NewValue is true;
        c.CloseBtn.Width = big ? 54 : 38;
        c.CloseBtn.Height = big ? 36 : 30;
        c.CloseBtn.FontSize = big ? 18 : 12;
    }

    // ============================ 拖动 / 双击最大化 ============================

    private void Bar_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        var w = Window.GetWindow(this);
        if (w == null) return;

        // 双击标题栏 = 最大化 / 还原（只在给了最大化按钮的窗口上生效）
        if (e.ClickCount == 2 && ShowMaximize)
        {
            ToggleMaximize(w);
            return;
        }

        if (w.WindowState == WindowState.Maximized) return; // 最大化时拖动交给系统

        try
        {
            w.DragMove();
        }
        catch
        {
            // 窗口正在关闭 / 鼠标已松开时会抛，忽略即可，别让它把界面搞崩
        }
    }

    private static void ToggleMaximize(Window w)
    {
        w.WindowState = w.WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;
    }

    // ============================ 按钮 ============================

    private void MinBtn_Click(object sender, RoutedEventArgs e)
    {
        if (Window.GetWindow(this) is { } w) w.WindowState = WindowState.Minimized;
    }

    private void MaxBtn_Click(object sender, RoutedEventArgs e)
    {
        if (Window.GetWindow(this) is { } w) ToggleMaximize(w);
    }

    private void CloseBtn_Click(object sender, RoutedEventArgs e)
    {
        Window.GetWindow(this)?.Close();
    }
}
