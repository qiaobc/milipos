using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using MiLiLabelTool.Models;
using MiLiLabelTool.Views;

namespace MiLiLabelTool.Services
{
    /// <summary>
    /// 厂家通道：把任务交给 32 位桥进程（sdk\MiLiScaleBridge.exe），由桥调用厂家官方动态库 / 官方下载程序。
    /// 桥返回 OK / MSG，主程序据此给出每台秤的结果。
    /// </summary>
    public static class BridgeClient
    {
        public static string SdkDir => Path.Combine(AppContext.BaseDirectory, "sdk");
        public static string BridgePath => Path.Combine(SdkDir, "MiLiScaleBridge.exe");

        public static bool BridgeExists => File.Exists(BridgePath);

        /// <summary>该秤是否走厂家官方通道（托利多 TransferEth.dll / 大华 DhPluDownload.exe）</summary>
        public static bool IsVendorChannel(ScaleDevice d)
        {
            if (d == null || !d.Enabled) return false;
            if (d.Comm != "网口") return false;
            return d.Brand == "托利多" || d.Brand == "大华";
        }

        public static string ChannelName(ScaleDevice d) =>
            d.Brand == "托利多" ? "托利多官方 DLL" : d.Brand == "大华" ? "大华官方下载程序" : "内置报文";

        /// <summary>大华秤型：1=TMBZ 5 位单价 2=TMBZ 6 位单价 3=TMA_07 年新版</summary>
        private static int DhType(ScaleDevice d)
        {
            var m = (d.Model ?? "").ToUpperInvariant();
            if (m.Contains("TMBZ")) return m.Contains("6") ? 2 : 1;
            return 3;
        }

        public static async Task<(bool ok, string msg)> SendAsync(ScaleDevice d, List<ScaleRow> rows)
        {
            if (!BridgeExists)
                return (false, "缺少 sdk\\MiLiScaleBridge.exe，请重新下载完整工具包（v1.2.0 及以上）");

            string brandDir = Path.Combine(SdkDir, d.Brand == "托利多" ? "托利多" : "大华");
            if (!Directory.Exists(brandDir))
                return (false, $"缺少厂家通道目录 sdk\\{d.Brand}，请重新下载完整工具包");

            var sb = new StringBuilder();
            sb.AppendLine("BRAND=" + d.Brand);
            sb.AppendLine("NAME=" + (string.IsNullOrWhiteSpace(d.Name) ? "秤" : d.Name));
            sb.AppendLine("IP=" + d.Ip);
            sb.AppendLine("PORT=" + d.Port);
            sb.AppendLine("TYPE=" + DhType(d));
            sb.AppendLine("GROUP=1");
            sb.AppendLine("TIMEOUT=90");
            sb.AppendLine("SDK=" + brandDir);
            sb.AppendLine("[ITEMS]");
            foreach (var r in rows)
                sb.AppendLine(string.Join("\t", new[] { r.条码, r.名称, r.传秤价, r.会员价, r.计量 }));

            string task = Path.Combine(Path.GetTempPath(), "mililabel-task-" + Guid.NewGuid().ToString("N") + ".txt");
            string outp = Path.Combine(Path.GetTempPath(), "mililabel-out-" + Guid.NewGuid().ToString("N") + ".txt");
            try
            {
                await File.WriteAllTextAsync(task, sb.ToString(), new UTF8Encoding(false));
                var (ok, msg) = await RunBridgeAsync(task, outp);

                // 托利多首次使用缺 VC++2010 运行库：提示并一键安装后重试
                if (!ok && msg.Contains("vcredist", StringComparison.OrdinalIgnoreCase))
                {
                    var ask = MessageBox.Show(
                        "托利多官方 DLL 需要微软 VC++2010 运行库（随包附带）。\n\n是否现在安装？安装过程会弹出系统授权窗口，装完自动重试。",
                        "需要安装运行库", MessageBoxButton.YesNo, MessageBoxImage.Question);
                    if (ask == MessageBoxResult.Yes && TryInstallMtRuntime())
                    {
                        await Task.Delay(600);
                        return await RunBridgeAsync(task, outp);
                    }
                }
                return (ok, msg);
            }
            catch (Exception ex)
            {
                return (false, "厂家通道调用失败：" + ex.Message);
            }
            finally
            {
                try { File.Delete(task); } catch { }
                try { File.Delete(outp); } catch { }
            }
        }

        private static async Task<(bool ok, string msg)> RunBridgeAsync(string task, string outp)
        {
            var psi = new ProcessStartInfo(BridgePath)
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                WorkingDirectory = SdkDir
            };
            psi.ArgumentList.Add("--task"); psi.ArgumentList.Add(task);
            psi.ArgumentList.Add("--out"); psi.ArgumentList.Add(outp);

            using (var p = new Process { StartInfo = psi })
            {
                p.Start();
                using var cts = new System.Threading.CancellationTokenSource(TimeSpan.FromSeconds(180));
                try { await p.WaitForExitAsync(cts.Token); }
                catch (OperationCanceledException)
                {
                    try { p.Kill(true); } catch { }
                    return (false, "厂家通道超过 180 秒未返回，已中止（检查秤是否在线、IP 是否同网段）");
                }
            }

            if (!File.Exists(outp)) return (false, "厂家通道没有回写结果，请检查 sdk 目录是否完整");
            var lines = await File.ReadAllLinesAsync(outp);
            bool ok = lines.Any(x => x.Trim() == "OK=1");
            var msg = lines.FirstOrDefault(x => x.StartsWith("MSG="))?.Substring(4).Trim() ?? "";
            return (ok, msg);
        }

        /// <summary>静默安装随包附带的 VC++2010 运行库（需要管理员授权）</summary>
        public static bool TryInstallMtRuntime()
        {
            string exe = Path.Combine(SdkDir, "托利多", "vcredist_x86.exe");
            if (!File.Exists(exe)) return false;
            try
            {
                var psi = new ProcessStartInfo(exe) { UseShellExecute = true, Verb = "runas", Arguments = "/q /norestart" };
                using var p = Process.Start(psi);
                p?.WaitForExit(180000);
                return true;
            }
            catch
            {
                return false;
            }
        }
    }
}
