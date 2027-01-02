using System;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;

namespace MiLiCashier;

/// <summary>
/// v105：收银台最小化后，留在桌面上的那个可拖动悬浮图标（需求方 2026-09-22 需求）。
///
/// 它只干一件事：让收银员一眼看见"收银台还在跑"，点一下就原样叫回来。
/// 所有业务动作（显示主界面 / 退出）都回调给 <see cref="MainWindow"/>，这里不碰任何数据。
///
/// ⚠️ 为什么不用 NotifyIcon 顶替它：托盘图标藏在系统托盘那块小角落里，
///   收银员看不见就会以为程序关了、再双击一次 exe（那样会起第二个实例）。
///   托盘图标仍然保留（右键退出那条路还在），这个浮块是"看得见"的那一层。
///
/// 位置：默认屏幕右下角工作区内侧；挪过之后记住（UiSettings.FloatX / FloatY），
///       下次最小化还摆在老地方。
/// </summary>
public partial class FloatIconWindow : Window
{
    /// <summary>点一下浮块（不是拖动）→ 叫回主界面。</summary>
    public Action? OnRestore;

    /// <summary>右键菜单「退出收银台」→ 交给主界面走完整的退出确认。</summary>
    public Action? OnExit;

    /// <summary>拖完松手：把新位置交给主界面存进设置。</summary>
    public Action<double, double>? OnMoved;

    // ---- 拖动状态 ----
    private bool _down;
    private bool _dragging;
    private Point _startScreen;      // 按下时的屏幕坐标（物理像素）
    private double _startLeft, _startTop;
    private double _dpiX = 1, _dpiY = 1;

    /// <summary>拖动判定阈值（DIP）：小于这个距离算"单击"，不是"拖歪了"。</summary>
    private const double DragThreshold = 4;

    public FloatIconWindow()
    {
        InitializeComponent();
        Loaded += (_, _) => PlaceFirstTime();
    }

    /// <summary>浮球上的提示（比如"本单还有 3 件"）——v1.2.6 起圆形里只放米粒字标，文案走悬停浮字。</summary>
    public void SetSubText(string text)
    {
        var t = string.IsNullOrWhiteSpace(text) ? "点一下叫回来" : text;
        try { SubText.Text = t; } catch { /* 文案显示不出来不影响叫回主界面 */ }
        try { ToolTip = "收银台运行中 · " + t; } catch { }
    }

    /// <summary>
    /// 第一次摆位：读设置里记过的位置；没记过 / 记的位置已经不在屏幕上（换了显示器、
    /// 拔了外接屏）就回落到屏幕右下角工作区内侧。
    /// </summary>
    private void PlaceFirstTime()
    {
        try
        {
            var dpi = VisualTreeHelper.GetDpi(this);
            _dpiX = dpi.DpiScaleX <= 0 ? 1 : dpi.DpiScaleX;
            _dpiY = dpi.DpiScaleY <= 0 ? 1 : dpi.DpiScaleY;

            var ui = UiSettings.Load();
            if (ui.FloatX is double fx && ui.FloatY is double fy && IsOnScreen(fx, fy))
            {
                Left = fx;
                Top = fy;
                return;
            }
        }
        catch { /* 读不到就按默认右下角 */ }

        var wa = SystemParameters.WorkArea;
        Left = wa.Right - Width - 24;
        Top = wa.Bottom - Height - 24;
    }

    /// <summary>记过的位置是否还落在虚拟屏幕范围内（至少露出标题那一块，别拖没了找不回来）。</summary>
    private static bool IsOnScreen(double x, double y)
    {
        double l = SystemParameters.VirtualScreenLeft;
        double t = SystemParameters.VirtualScreenTop;
        double r = l + SystemParameters.VirtualScreenWidth;
        double b = t + SystemParameters.VirtualScreenHeight;

        // 要求整块都在虚拟屏幕里 —— 拖到屏幕外的位置一律当"没记过"（v1.2.6：浮球 104×104）
        return x >= l - 4 && y >= t - 4 && x + 108 <= r && y + 108 <= b;
    }

    // ---------------- 拖动 + 单击 ----------------
    //
    // ⚠️ 这里刻意**不用 DragMove()**：DragMove 会把整个鼠标捕获期吃掉，
    //   松手后分不出"刚才那下是单击还是拖动"，点一下叫不回来（浮块就废了）。
    //   自己按阈值分：动过 4 个像素以上才算拖，否则算单击。

    private void Root_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        _down = true;
        _dragging = false;
        _startScreen = PointToScreen(e.GetPosition(this));
        _startLeft = Left;
        _startTop = Top;

        try { Root.CaptureMouse(); } catch { }
        e.Handled = true;
    }

    private void Root_MouseMove(object sender, MouseEventArgs e)
    {
        if (!_down) return;

        var p = PointToScreen(e.GetPosition(this));

        // PointToScreen 给的是**物理像素**，Left/Top 是 DIP —— 高 DPI 屏不换算会拖不动/拖飞
        double dx = (p.X - _startScreen.X) / _dpiX;
        double dy = (p.Y - _startScreen.Y) / _dpiY;

        if (!_dragging && (Math.Abs(dx) > DragThreshold || Math.Abs(dy) > DragThreshold))
            _dragging = true;

        if (!_dragging) return;

        Left = _startLeft + dx;
        Top = _startTop + dy;
    }

    private void Root_MouseLeftButtonUp(object sender, MouseButtonEventArgs e)
    {
        if (!_down) return;
        _down = false;
        try { Root.ReleaseMouseCapture(); } catch { }
        e.Handled = true;

        if (_dragging)
        {
            // 拖到屏幕外就拉回来（只保证左上角还在可视范围内，别把浮块拖没了）
            ClampIntoScreen();
            try { OnMoved?.Invoke(Left, Top); } catch { }
            return;
        }

        try { OnRestore?.Invoke(); } catch { }
    }

    /// <summary>把浮块夹回虚拟屏幕内（拖出边界时用）。</summary>
    private void ClampIntoScreen()
    {
        double l = SystemParameters.VirtualScreenLeft;
        double t = SystemParameters.VirtualScreenTop;
        double r = l + SystemParameters.VirtualScreenWidth;
        double b = t + SystemParameters.VirtualScreenHeight;

        if (Left < l) Left = l;
        if (Top < t) Top = t;
        if (Left + Width > r) Left = r - Width;
        if (Top + Height > b) Top = b - Height;
    }

    private void MenuShow_Click(object sender, RoutedEventArgs e)
    {
        try { OnRestore?.Invoke(); } catch { }
    }

    private void MenuExit_Click(object sender, RoutedEventArgs e)
    {
        try { OnExit?.Invoke(); } catch { }
    }
}
