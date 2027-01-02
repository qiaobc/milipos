using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 消息通知窗（v111 新增）。
///
/// 需求方要的是「点开看下简介」—— 所以这里不做什么分页/筛选，就一屏列表：
/// 调价的通知把现价用琥珀色顶出来，新品用蓝色，一眼分得清是哪种。
///
/// ★ 「知道了」= 全部已读：关窗前写本机已读位点（NoticeStore.MarkAllRead），
///   铃铛上的红点随之消失。宁可"看过就清"，也不要让收银员天天对着一个消不掉的红点。
/// </summary>
public partial class NoticeWindow : Window
{
    private readonly UiSettings _ui;
    private bool _closed;

    public NoticeWindow(Window? owner, UiSettings? ui)
    {
        InitializeComponent();
        if (owner != null) Owner = owner;
        _ui = ui ?? new UiSettings();
    }

    /// <summary>
    /// 主界面铃铛的入口：先静默拉一次再开窗，开完标记已读。
    /// 之所以做成静态方法：调用方（MainWindow）不该关心"先刷新还是先开窗"这种次序。
    /// </summary>
    public static void Open(Window owner, UiSettings ui)
    {
        try
        {
            NoticeStore.RefreshQuiet();
            var w = new NoticeWindow(owner, ui);
            w.ShowDialog();
            NoticeStore.MarkAllRead();
        }
        catch (Exception ex)
        {
            FileLog.Device("打开通知失败", ex.Message);
        }
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        Render();
    }

    private void Render()
    {
        try
        {
            List.ItemsSource = null;
            List.ItemsSource = NoticeStore.Items;

            var n = NoticeStore.Items.Count;
            HeadText.Text = n == 0
                ? "后台下发的调价 / 新品通知"
                : $"后台下发的调价 / 新品通知　共 {n} 条（{NoticeStore.Unread} 条未读）";

            if (n == 0)
            {
                StatusText.Text = NoticeStore.LastMsg;
                StatusText.Visibility = Visibility.Visible;
            }
            else
            {
                StatusText.Visibility = Visibility.Collapsed;
            }
        }
        catch (Exception ex)
        {
            FileLog.Device("渲染通知失败", ex.Message);
        }
    }

    private void RefreshBtn_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            var r = NoticeStore.Refresh();
            Render();
            StatusText.Text = r.Msg;
            StatusText.Visibility = Visibility.Visible;
        }
        catch (Exception ex)
        {
            FileLog.Device("刷新通知失败", ex.Message);
        }
    }

    private void CloseBtn_Click(object sender, RoutedEventArgs e) => CloseOk();

    private void CloseOk()
    {
        if (_closed) return;
        _closed = true;
        DialogResult = true;
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.Key == Key.Escape) { CloseOk(); e.Handled = true; }
    }

    // ---------------- 截图自检钩子 ----------------

    /// <summary>摆拍：塞两条样例通知（只进内存，不落库、不发请求）。</summary>
    internal void ShotFill()
    {
        try
        {
            List.ItemsSource = new List<NoticeItem>
            {
                new NoticeItem { Id="N1", Type="price", Title="可口可乐 330ml 调价",
                                 Body="现价 5.50 元（原价 6.00 元）", Time="2026-09-22 15:30", Color="amber", Unread=true },
                new NoticeItem { Id="N2", Type="new", Title="新增商品 3 条",
                                 Body="农夫山泉 550ml 等，请注意查收", Time="2026-09-22 15:12", Color="blue", Unread=true },
            };
            HeadText.Text = "后台下发的调价 / 新品通知　共 2 条（2 条未读）";
        }
        catch { }
    }

    internal string ShotRead() => $"count={(List.ItemsSource as List<NoticeItem>)?.Count ?? 0} unread={NoticeStore.Unread}";
}
