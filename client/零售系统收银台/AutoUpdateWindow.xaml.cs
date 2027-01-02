using System;
using System.Windows;

namespace MiLiCashier;

/// <summary>
/// 自动升级进度窗（v1.7.4）：只报进度，不给选择；下载/安装失败才亮「关闭」按钮。
/// </summary>
public partial class AutoUpdateWindow : Window
{
    private bool _failed;

    public AutoUpdateWindow(string version)
    {
        InitializeComponent();
        TitleText.Text = "正在自动升级到 " + version;
    }

    /// <summary>0~1 的进度，同时更新说明文字。</summary>
    public void SetProgress(double ratio, string text)
    {
        if (_failed) return;
        Bar.Value = Math.Max(0, Math.Min(1, ratio)) * 100;
        if (!string.IsNullOrWhiteSpace(text)) StatusText.Text = text;
    }

    /// <summary>失败：停住进度、亮红字和关闭按钮（不再自动往下走）。</summary>
    public void Fail(string message)
    {
        _failed = true;
        StatusText.Text = message + "\n可以稍后重新打开程序再试，或联系管理员手动安装。";
        StatusText.Foreground = (System.Windows.Media.Brush)FindResource("WarnText");
        Bar.Visibility = Visibility.Collapsed;
        BtnClose.Visibility = Visibility.Visible;
    }

    private void BtnClose_Click(object sender, RoutedEventArgs e) => Close();
}
