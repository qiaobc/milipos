using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Input;
using Microsoft.Web.WebView2.Core;

namespace MiLiCashier;

/// <summary>
/// 网页收银台（v1.0.111）：把 D:\20261202 的网页版收银系统内嵌进前台。
///
/// 为什么要虚拟域名（https://pos.mili.local/）而不是 file://：
///   网页版把商品、订单、会员都存在浏览器 localStorage 里，而 Chromium 内核在 file://
///   来源下是**禁用** localStorage 的（安全策略，不是我们代码的问题），一刷新数据就全没。
///   用 SetVirtualHostNameToFolderMapping 把页面目录挂到一个正式来源上，存储、会话、
///   深链（#/pos 之类）全都正常，而且不需要额外起一个 HTTP 服务。
///
/// 目录优先级：前台目录\WebPos\  →  appsettings.json 的 WebPos.Root  →  D:\20261202
/// 这样装机时把网页拷到安装目录的 WebPos 子目录里就是便携的；开发机上直接指向 D:\20261202。
/// </summary>
public partial class WebPosWindow : Window
{
    /// <summary>虚拟域名。改这里要连同 Navigate 的地址一起改。</summary>
    private const string VirtualHost = "pos.mili.local";

    private string? _root;
    private bool _fullScreen;
    private WindowState _prevState = WindowState.Normal;

    public WebPosWindow()
    {
        InitializeComponent();
        Loaded += (_, __) =>
        {
            // 收银机常用 1366×768 / 1440×900 这种"刚好铺满"的屏，窗口比工作区大就会把
            // 底部按钮顶到屏幕外（v1.0.111 实测：1440×900 的机器上窗口高了 20px）。
            // 默认是最大化，只有被改回普通尺寸时才需要收一收。
            try
            {
                if (WindowState == WindowState.Normal)
                {
                    var wa = SystemParameters.WorkArea;
                    if (Height > wa.Height) Height = wa.Height;
                    if (Width > wa.Width) Width = wa.Width;
                }
            }
            catch { }
            StartAsync();
        };
    }

    // ---------------------------------------------------------------- 启动

    private async void StartAsync()
    {
        ShowLoading("正在查找网页系统目录…");

        _root = ResolveRoot(out var tried);
        if (_root == null)
        {
            ShowError("没找到网页系统目录",
                "网页收银台需要一份网页版收银系统的文件（index.html、js 目录、assets 目录）。\n" +
                "把 D:\\20261202 整个目录拷到「前台安装目录\\WebPos\\」，或者在 appsettings.json 里加：\n" +
                "  \"WebPos\": { \"Root\": \"D:\\\\20261202\" }",
                tried);
            SubTitle.Text = "目录未找到";
            return;
        }

        ShowLoading("正在启动内嵌浏览器…");
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, UserDataDir());
            await Web.EnsureCoreWebView2Async(env);

            var core = Web.CoreWebView2;
            if (core == null)
            {
                ShowError("内嵌浏览器没起来", "WebView2 初始化返回空对象。", _root);
                return;
            }

            // 收银台不需要右键菜单和状态栏，省得收银员手滑点出「检查元素」
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsZoomControlEnabled = false;

            // 页面目录 → 正式来源
            core.SetVirtualHostNameToFolderMapping(VirtualHost, _root, CoreWebView2HostResourceAccessKind.Allow);

            // 网页里 target=_blank / window.open 一律交给系统浏览器，别在收银台里再开一个裸窗口
            core.NewWindowRequested += (_, ev) =>
            {
                ev.Handled = true;
                try { Process.Start(new ProcessStartInfo(ev.Uri) { UseShellExecute = true }); } catch { }
            };

            core.NavigationCompleted += (_, ev) =>
            {
                if (ev.IsSuccess)
                {
                    LoadingMask.Visibility = Visibility.Collapsed;
                    ErrorMask.Visibility = Visibility.Collapsed;
                    SubTitle.Text = "新系统 · " + _root;
                }
                else
                {
                    ShowError("页面没载入成功",
                        "内嵌浏览器报了错：" + (ev.WebErrorStatus.ToString()) + "\n" +
                        "常见原因：WebPos 目录被删/改名，或者 index.html 不在目录根上。",
                        _root);
                }
            };

            core.ProcessFailed += (_, ev) =>
            {
                ShowError("内嵌浏览器进程异常退出",
                    "错误类型：" + ev.ProcessFailedKind + "\n点「重试」会重新拉起。",
                    _root);
            };

            SubTitle.Text = "载入中 · " + _root;
            core.Navigate("https://" + VirtualHost + "/index.html");
        }
        catch (Exception ex)
        {
            ShowError("内嵌浏览器启动失败",
                ex.Message + "\n\n本机需要 WebView2 运行时（Win10/11 一般自带，随 Edge 一起装）。",
                _root);
        }
    }

    /// <summary>找网页系统目录：前台目录\WebPos → appsettings.json 的 WebPos.Root → D:\20261202。</summary>
    private static string? ResolveRoot(out string tried)
    {
        var list = new List<string>();
        tried = "";
        var baseDir = AppContext.BaseDirectory;
        if (!string.IsNullOrWhiteSpace(baseDir))
            list.Add(Path.Combine(baseDir, "WebPos"));

        var cfgRoot = ReadWebPosRootFromSettings(baseDir);
        if (!string.IsNullOrWhiteSpace(cfgRoot))
            list.Add(cfgRoot!);

        list.Add(@"D:\20261202");

        var triedList = new List<string>();
        foreach (var dir in list)
        {
            if (string.IsNullOrWhiteSpace(dir)) continue;
            triedList.Add(dir);
            try
            {
                if (File.Exists(Path.Combine(dir, "index.html")))
                    return Path.GetFullPath(dir);
            }
            catch { }
        }

        tried = "找过这些位置：\n" + string.Join("\n", triedList.ConvertAll(d => "  · " + d));
        return null;
    }

    /// <summary>读 appsettings.json 里的 WebPos.Root（没有就返回 null，不报错）。</summary>
    private static string? ReadWebPosRootFromSettings(string? baseDir)
    {
        try
        {
            var candidates = new List<string>();
            if (!string.IsNullOrWhiteSpace(baseDir))
                candidates.Add(Path.Combine(baseDir!, "appsettings.json"));
            candidates.Add(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "appsettings.json"));

            foreach (var f in candidates)
            {
                if (!File.Exists(f)) continue;
                using var doc = JsonDocument.Parse(File.ReadAllText(f));
                if (doc.RootElement.TryGetProperty("WebPos", out var wp) &&
                    wp.TryGetProperty("Root", out var root))
                {
                    var v = (root.GetString() ?? "").Trim();
                    if (v.Length > 0) return v;
                }
            }
        }
        catch { }
        return null;
    }

    /// <summary>WebView2 的缓存/存储目录：放用户目录，别写安装目录（Program Files 没写权限）。</summary>
    private static string UserDataDir()
    {
        var dir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "MiLiCashier", "WebView2");
        try { Directory.CreateDirectory(dir); } catch { }
        return dir;
    }

    // ---------------------------------------------------------------- 界面状态

    private void ShowLoading(string text)
    {
        LoadingMask.Visibility = Visibility.Visible;
        ErrorMask.Visibility = Visibility.Collapsed;
        LoadingPath.Text = text;
    }

    private void ShowError(string title, string msg, string? path)
    {
        LoadingMask.Visibility = Visibility.Collapsed;
        ErrorMask.Visibility = Visibility.Visible;
        ErrTitle.Text = title;
        ErrMsg.Text = msg;
        ErrPath.Text = path == null ? "" : "当前目录：" + path;
    }

    // ---------------------------------------------------------------- 按钮

    private void ReloadBtn_Click(object sender, RoutedEventArgs e) => Reload();

    private void Reload()
    {
        if (Web.CoreWebView2 == null)
        {
            StartAsync();
            return;
        }
        ShowLoading("重新载入…");
        Web.CoreWebView2.Navigate("https://" + VirtualHost + "/index.html");
    }

    private void FullBtn_Click(object sender, RoutedEventArgs e) => ToggleFullScreen();

    private void ToggleFullScreen()
    {
        _fullScreen = !_fullScreen;
        if (_fullScreen)
        {
            _prevState = WindowState;
            WindowStyle = WindowStyle.None;
            WindowState = WindowState.Normal;   // 先退回 Normal，否则部分显卡驱动下样式切换不生效
            WindowState = WindowState.Maximized;
            FullBtn.Content = "还原";
        }
        else
        {
            WindowStyle = WindowStyle.SingleBorderWindow;
            WindowState = _prevState == WindowState.Maximized ? WindowState.Maximized : WindowState.Normal;
            FullBtn.Content = "全屏";
        }
    }

    private void CloseBtn_Click(object sender, RoutedEventArgs e) => Close();

    private void RetryBtn_Click(object sender, RoutedEventArgs e) => StartAsync();

    private void OpenDirBtn_Click(object sender, RoutedEventArgs e)
    {
        var dir = _root;
        if (string.IsNullOrEmpty(dir))
        {
            try { dir = Path.Combine(AppContext.BaseDirectory, "WebPos"); } catch { }
        }
        try
        {
            if (!string.IsNullOrEmpty(dir) && Directory.Exists(dir))
                Process.Start(new ProcessStartInfo("explorer.exe", "\"" + dir + "\"") { UseShellExecute = true });
            else
                MessageBox.Show("目录还不存在。\n\n要放的位置：" + (dir ?? "前台安装目录\\WebPos"),
                    "网页收银台", MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            MessageBox.Show("打不开目录：" + ex.Message, "网页收银台");
        }
    }

    // ---------------------------------------------------------------- 快捷键

    private void Window_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.F5) { Reload(); e.Handled = true; return; }
        if (e.Key == Key.F11) { ToggleFullScreen(); e.Handled = true; return; }
        if (e.Key == Key.Escape) { Close(); e.Handled = true; }
    }
}
