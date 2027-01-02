using System;
using System.Text;
using System.Windows;
using Microsoft.Win32;

namespace MiLiLabelTool;

public partial class App : Application
{
    public const string Version = "1.2.0";
    public static bool ShotMode;
    private bool _handling;

    /// <summary>后台按钮唤起时带过来的调价单号（如 PU20261221001）</summary>
    public static string PendingDoc { get; private set; } = "";
    /// <summary>唤起后落在哪一页：scale = 传秤，label = 价签打印</summary>
    public static string PendingMode { get; private set; } = "scale";

    private static Mutex? _single;

    /// <summary>第二个实例把参数写到这里，主实例轮询取走（后台连点两次不会开两个窗口）</summary>
    public static string HandoffFile => System.IO.Path.Combine(System.IO.Path.GetTempPath(), "mililabel-handoff.txt");

    /// <summary>主实例轮询：有接力参数就按它切页取数</summary>
    public static void ConsumeHandoff()
    {
        try
        {
            if (!System.IO.File.Exists(HandoffFile)) return;
            var text = System.IO.File.ReadAllText(HandoffFile);
            System.IO.File.Delete(HandoffFile);
            var args = text.Split('\n', StringSplitOptions.RemoveEmptyEntries);
            if (args.Length == 0) return;
            ParseArgs(args);
            if (!string.IsNullOrEmpty(PendingDoc)) MiLiLabelTool.MainWindow.Instance?.OpenDoc(PendingDoc, PendingMode);
        }
        catch
        {
            // 接力失败不影响当前窗口
        }
    }

    public App()
    {
        // 中文（GBK）代码页，用于打印机指令
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        DispatcherUnhandledException += (_, e) =>
        {
            if (_handling) return;
            _handling = true;
            try
            {
                if (ShotMode)
                {
                    System.IO.File.AppendAllText(System.IO.Path.Combine(System.IO.Path.GetTempPath(), "mililabel-shot-err.log"),
                        DateTime.Now.ToString("HH:mm:ss") + " " + e.Exception + Environment.NewLine);
                    e.Handled = true;
                    return;
                }
                MessageBox.Show("程序出现异常：" + e.Exception.Message, "错误", MessageBoxButton.OK, MessageBoxImage.Error);
                e.Handled = true;
            }
            finally { _handling = false; }
        };
    }

    protected override void OnStartup(StartupEventArgs e)
    {
        if (e.Args.Length >= 2 && e.Args[0] == "--shot")
        {
            ShotMode = true;
            ParseArgs(e.Args);   // 截图模式也认 --doc/--mode/--server/--token
            try { Shots.Run(e.Args[1], PendingDoc, PendingMode); }
            catch (Exception ex)
            {
                System.IO.File.AppendAllText(System.IO.Path.Combine(System.IO.Path.GetTempPath(), "mililabel-shot-err.log"), ex + Environment.NewLine);
            }
            Shutdown();
            return;
        }

        ParseArgs(e.Args);
        EnsureProtocolRegistered();

        // 单实例：第二次启动只把参数交给已经在跑的窗口，然后自己退出
        _single = new Mutex(true, "MiLiLabelTool_SingleInstance", out var created);
        if (!created)
        {
            try { System.IO.File.WriteAllText(HandoffFile, string.Join("\n", e.Args)); } catch { /* 写不进去就只开新窗口 */ }
            Shutdown();
            return;
        }

        base.OnStartup(e);
    }

    /// <summary>
    /// 两种入口都认：
    /// 1) 浏览器唤起 mililabel://doc/<单号>?mode=scale|label&server=http://...
    /// 2) 手动带参 米粒传秤价签打印.exe --doc <单号> --mode label --server http://...
    /// </summary>
    private static void ParseArgs(string[] args)
    {
        string? raw = null;
        for (int i = 0; i < args.Length; i++)
        {
            var a = args[i];
            if (a.StartsWith("mililabel:", StringComparison.OrdinalIgnoreCase)) { raw = a; continue; }
            if (a.Equals("--doc", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length) { PendingDoc = args[++i].Trim(); continue; }
            if (a.Equals("--mode", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length) { PendingMode = args[++i].Trim().ToLowerInvariant(); continue; }
            if (a.Equals("--server", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
            {
                var s = args[++i].Trim().TrimEnd('/');
                if (s.Length > 0) Services.Store.Set("server_url", s);
                continue;
            }
            if (a.Equals("--token", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length) { Services.ServerApi.Token = args[++i].Trim(); continue; }
            if (a.Equals("--store", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length) { Services.Store.Set("server_store_id", args[++i].Trim()); continue; }
        }
        if (raw == null) return;

        var body = raw.Substring("mililabel:".Length).TrimStart('/');
        var q = "";
        var qi = body.IndexOf('?');
        if (qi >= 0) { q = body.Substring(qi + 1); body = body.Substring(0, qi); }
        if (body.StartsWith("doc/", StringComparison.OrdinalIgnoreCase)) body = body.Substring(4);
        if (body.Length > 0) PendingDoc = Uri.UnescapeDataString(body.Trim('/'));
        foreach (var kv in q.Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var p = kv.Split('=', 2);
            var k = p[0].ToLowerInvariant();
            var v = p.Length > 1 ? Uri.UnescapeDataString(p[1]) : "";
            if (k == "mode" && v.Length > 0) PendingMode = v.ToLowerInvariant();
            else if (k == "server" && v.Length > 0) Services.Store.Set("server_url", v.TrimEnd('/'));
            else if (k == "token" && v.Length > 0) Services.ServerApi.Token = v;
            else if (k == "store" && v.Length > 0) Services.Store.Set("server_store_id", v);
        }
    }

    /// <summary>把 mililabel:// 协议挂到当前用户（免管理员），装过一次以后后台按钮就能直接唤起</summary>
    private static void EnsureProtocolRegistered()
    {
        try
        {
            var exe = Environment.ProcessPath;
            if (string.IsNullOrEmpty(exe)) return;
            using var root = Registry.CurrentUser.CreateSubKey(@"Software\Classes\mililabel");
            root?.SetValue("", "URL:MiLi Label Tool Protocol");
            root?.SetValue("URL Protocol", "");
            using var cmd = root?.CreateSubKey(@"shell\open\command");
            cmd?.SetValue("", "\"" + exe + "\" \"%1\"");
        }
        catch
        {
            // 注册表被策略锁死也不影响本机手动使用
        }
    }
}
