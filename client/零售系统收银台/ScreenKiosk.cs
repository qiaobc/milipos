using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;

namespace MiLiCashier;

/// <summary>
/// 收银台「铺满整屏」支撑（v104，需求方 2026-09-22 需求）。
///
/// 需求方原话：「登录以后，默认最大化才对，最大化系统任务栏现在还是显示，应该不显示！」
/// 他选的做法：**收银台铺满整屏、连任务栏那条也盖住**；点右上角 ☐ 可还原成窗口，
/// 还原时任务栏立刻回来。
///
/// 为什么不用 <c>WindowState=Maximized</c>：
///   Windows 的「最大化」是**按工作区**算的（工作区 = 屏幕减去任务栏），
///   所以最大化后任务栏那一整条照样在屏幕上 —— 这正是需求方看到的问题。
///
/// 那为什么也不去把任务栏 SW_HIDE 掉：
///   那是改**系统状态**，程序万一被强杀，客户机器上就少了一条任务栏（远程支援噩梦）。
///   改成「把窗口撑到显示器整屏 + 置顶」，任务栏仍在、只是被盖住；
///   程序崩了顶多盖不住，不会把客户机器改坏。
///
/// 三个概念分清楚（别混）：
///   · 屏幕矩形 <see cref="ScreenBounds"/> —— 显示器整块，含任务栏那一条（Win32 GetMonitorInfo）；
///   · 工作区 —— 屏幕减任务栏，还原成窗口时按它摆正（见 MainWindow.FitToScreen）；
///   · 铺满 <see cref="Fill"/> —— 窗口 = 屏幕矩形 + Topmost。
/// </summary>
internal static class ScreenKiosk
{
    private const int MonitorDefaultToNearest = 2;

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeRect
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MonitorInfo
    {
        public int Size;          // = cbSize，必须先填
        public NativeRect Monitor;  // 显示器整块（我们要的就是它）
        public NativeRect Work;     // 工作区（减任务栏）
        public uint Flags;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);

    [DllImport("user32.dll")]
    private static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);

    /// <summary>当前处于铺满状态的窗口（正常只有登录页或主界面一个）。</summary>
    private static readonly List<Window> Filled = new();

    /// <summary>铺满之前的窗口矩形 —— 还原时回到原位，不跳到屏幕角落。</summary>
    private static readonly Dictionary<Window, Rect> Before = new();

    /// <summary>顶层窗口被临时让位（叫出 osk 系统键盘时用，见 SuspendTop）。</summary>
    private static bool _topSuspended;

    public static bool IsFilled(Window? w) => w != null && Filled.Contains(w);

    /// <summary>
    /// 窗口所在显示器的**整屏**矩形（WPF 单位，含任务栏区域）。
    /// 取不到显示器信息时退回主屏尺寸 —— 收银机基本都是单屏，够用。
    /// </summary>
    public static Rect ScreenBounds(Window w)
    {
        try
        {
            var handle = new WindowInteropHelper(w).Handle;
            if (handle != IntPtr.Zero)
            {
                var monitor = MonitorFromWindow(handle, MonitorDefaultToNearest);
                if (monitor != IntPtr.Zero)
                {
                    var mi = new MonitorInfo { Size = Marshal.SizeOf<MonitorInfo>() };
                    if (GetMonitorInfo(monitor, ref mi))
                    {
                        // ⚠️ Win32 给的是**物理像素**，Window.Left/Top/Width/Height 是 DIP。
                        //    高 DPI 屏（125% / 150%）不除这个系数，窗口会比屏幕大一圈。
                        var dpi = VisualTreeHelper.GetDpi(w);
                        var sx = dpi.DpiScaleX > 0 ? dpi.DpiScaleX : 1.0;
                        var sy = dpi.DpiScaleY > 0 ? dpi.DpiScaleY : 1.0;

                        return new Rect(
                            mi.Monitor.Left / sx,
                            mi.Monitor.Top / sy,
                            (mi.Monitor.Right - mi.Monitor.Left) / sx,
                            (mi.Monitor.Bottom - mi.Monitor.Top) / sy);
                    }
                }
            }
        }
        catch
        {
            // 枚举显示器/换算坐标任何一步抛异常（多屏热插拔、远程桌面、驱动异常），都不往上报，
            // 直接走下面的兜底：退回主屏全屏区域，保证副屏窗口至少能显示出来，不至于结算时黑屏卡住。
        }

        return new Rect(0, 0, SystemParameters.PrimaryScreenWidth, SystemParameters.PrimaryScreenHeight);
    }

    /// <summary>
    /// 铺满整屏（含任务栏那条）+ 置顶。在 <c>SourceInitialized</c> 里调用 ——
    /// 那时窗口句柄已建好、还没显示，摆好位置再亮出来，不会先闪一下小窗口。
    /// </summary>
    public static void Fill(Window w)
    {
        if (w == null || IsFilled(w)) return;

        try
        {
            // 记住"变成全屏之前"的位置：☐ 还原时回到这里（居中、1400×860 那个样子）
            var back = w.WindowState == WindowState.Normal
                ? new Rect(w.Left, w.Top, w.Width, w.Height)
                : w.RestoreBounds;
            if (!(back.Width > 200) || double.IsNaN(back.Width))
                back = new Rect(double.NaN, double.NaN, 1400, 860);
            Before[w] = back;

            if (w.WindowState != WindowState.Normal) w.WindowState = WindowState.Normal;

            Filled.Add(w);

            Snap(w);   // 真正的"撑到整屏 + 置顶"在 Snap 里，Loaded 兜底也复用它
        }
        catch
        {
            // 摆不正就算了，绝不能因为窗口尺寸把程序搞崩
        }
    }

    /// <summary>
    /// 把已在铺满状态的窗口**再对一次**尺寸/位置/置顶。
    ///
    /// 为什么要留这一手：个别环境下 WPF 会在窗口显示之后又按
    /// <c>WindowStartupLocation</c> 重算一次 Left/Top，把我们 SourceInitialized 里
    /// 摆好的位置挪回去（登录页原来写的是 CenterScreen）。Loaded 里再 Snap 一次，
    /// 顺序上一定赢过它。
    /// </summary>
    public static void Snap(Window w)
    {
        if (w == null || !Filled.Contains(w)) return;

        try
        {
            var s = ScreenBounds(w);
            w.Left = s.Left;
            w.Top = s.Top;
            w.Width = s.Width;
            w.Height = s.Height;
            w.Topmost = !_topSuspended;   // 置顶才盖得住任务栏（任务栏本身是 topmost）
        }
        catch
        {
            // 同上
        }
    }

    /// <summary>还原成窗口（顺带撤掉置顶，任务栏立刻回来）。</summary>
    public static void Unfill(Window w)
    {
        if (w == null || !Filled.Contains(w)) return;

        try
        {
            Filled.Remove(w);
            w.Topmost = false;

            if (Before.TryGetValue(w, out var back))
            {
                if (!double.IsNaN(back.Width) && back.Width > 200) w.Width = back.Width;
                if (!double.IsNaN(back.Height) && back.Height > 200) w.Height = back.Height;
                if (!double.IsNaN(back.Left)) w.Left = back.Left;
                if (!double.IsNaN(back.Top)) w.Top = back.Top;
                Before.Remove(w);
            }
        }
        catch
        {
            // 同上
        }
    }

    /// <summary>窗口关了：松掉引用，别抱着已经销毁的窗口不放。</summary>
    public static void Forget(Window w)
    {
        if (w == null) return;
        Filled.Remove(w);
        Before.Remove(w);
    }

    /// <summary>
    /// 临时让出置顶 —— 叫系统屏幕键盘（osk.exe）前必须调它。
    ///
    /// 为什么：osk 是**别的进程**的窗口，收银台盖在最上面时它冒不出来，
    /// 触摸屏客户点了「屏幕键盘」却什么都看不见，等于按钮坏了。
    /// 用完（osk 关掉）再 <see cref="ResumeTop"/>。
    /// </summary>
    public static void SuspendTop()
    {
        // 还没有铺满的窗口（比如初始化窗口上就叫键盘）：不用让位，更不能把标记留下 ——
        // 留了的话后面登录页 Fill 时就会被判成"已让位"，Topmost 起不来，任务栏又露出来。
        if (Filled.Count == 0) return;

        _topSuspended = true;
        foreach (var w in Filled.ToArray())
        {
            try { w.Topmost = false; } catch { }
        }
    }

    /// <summary>恢复置顶（osk 关掉之后调）。</summary>
    public static void ResumeTop()
    {
        _topSuspended = false;
        foreach (var w in Filled.ToArray())
        {
            try { w.Topmost = true; } catch { }
        }
    }
}
