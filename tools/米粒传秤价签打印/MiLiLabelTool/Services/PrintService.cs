using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;

namespace MiLiLabelTool.Services
{
    public static class PrintService
    {
        /// <summary>发送到网口打印机 / 网口秤（9100、5002 等）</summary>
        public static async Task<(bool ok, string msg)> SendTcpAsync(string ip, int port, byte[] data, int timeoutMs = 4000)
        {
            try
            {
                using var client = new TcpClient();
                var task = client.ConnectAsync(ip, port);
                if (await Task.WhenAny(task, Task.Delay(timeoutMs)) != task)
                    return (false, $"连接 {ip}:{port} 超时");
                await task;
                using var ns = client.GetStream();
                await ns.WriteAsync(data, 0, data.Length);
                await ns.FlushAsync();
                return (true, $"已发送 {data.Length} 字节到 {ip}:{port}");
            }
            catch (Exception ex)
            {
                return (false, $"{ip}:{port} 发送失败：{ex.Message}");
            }
        }

        public static async Task<(bool ok, string msg)> SendTcpTextAsync(string ip, int port, string text)
            => await SendTcpAsync(ip, port, Render.Gb.GetBytes(text));

        public static void SavePrn(string path, byte[] data) => File.WriteAllBytes(path, data);

        /// <summary>输出目标列表：本机打印机 + 网口直发</summary>
        public static List<string> TargetList()
        {
            var list = new List<string>();
            foreach (var p in InstalledPrinters()) list.Add("本机打印机：" + p);
            var saved = Store.Get("label_target", "");
            var net = Store.Get("label_printer_net", "192.168.1.88:9100");
            var netLabel = "网口直发 " + net;
            if (!list.Contains(netLabel)) list.Add(netLabel);
            if (!string.IsNullOrEmpty(saved) && !list.Contains(saved)) list.Add(saved);
            return list;
        }

        public static async Task<(bool ok, string msg)> PrintBytesAsync(string target, byte[] bytes, int copies)
        {
            if (target.StartsWith("本机打印机："))
                return PrintRaw(target.Substring("本机打印机：".Length), bytes);

            if (target.StartsWith("网口直发"))
            {
                var hp = target.Substring("网口直发".Length).Trim();
                var parts = hp.Split(':');
                int port = parts.Length > 1 && int.TryParse(parts[1], out var p) ? p : 9100;
                return await SendTcpAsync(parts[0], port, bytes);
            }
            return (false, "未知的输出目标：" + target);
        }

        public static List<string> InstalledPrinters()
        {
            var list = new List<string>();
            try
            {
                var server = new System.Printing.LocalPrintServer();
                foreach (var q in server.GetPrintQueues(new[]
                         {
                             System.Printing.EnumeratedPrintQueueTypes.Local,
                             System.Printing.EnumeratedPrintQueueTypes.Connections
                         }))
                    list.Add(q.FullName);
            }
            catch { }
            return list;
        }

        // ---------------- Windows 驱动 RAW 打印（USB 标签机） ----------------
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private class DOCINFO
        {
            [MarshalAs(UnmanagedType.LPWStr)] public string pDocName = "MiLi Label";
            [MarshalAs(UnmanagedType.LPWStr)] public string? pOutputFile;
            [MarshalAs(UnmanagedType.LPWStr)] public string pDataType = "RAW";
        }

        [DllImport("winspool.drv", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);

        [DllImport("winspool.drv", SetLastError = true)]
        private static extern bool ClosePrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern int StartDocPrinter(IntPtr hPrinter, int level, [In] DOCINFO di);

        [DllImport("winspool.drv", SetLastError = true)]
        private static extern bool EndDocPrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", SetLastError = true)]
        private static extern bool StartPagePrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", SetLastError = true)]
        private static extern bool EndPagePrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", SetLastError = true)]
        private static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

        public static (bool ok, string msg) PrintRaw(string printerName, byte[] data)
        {
            IntPtr h = IntPtr.Zero;
            try
            {
                if (!OpenPrinter(printerName, out h, IntPtr.Zero))
                    return (false, $"打不开打印机 {printerName}（错误码 {Marshal.GetLastWin32Error()}）");
                var di = new DOCINFO { pDocName = "米粒价签" };
                if (StartDocPrinter(h, 1, di) == 0)
                    return (false, "创建打印任务失败");
                StartPagePrinter(h);
                IntPtr p = Marshal.AllocCoTaskMem(data.Length);
                try
                {
                    Marshal.Copy(data, 0, p, data.Length);
                    WritePrinter(h, p, data.Length, out var written);
                    return (true, $"已提交 {written} 字节到 {printerName}");
                }
                finally
                {
                    Marshal.FreeCoTaskMem(p);
                    EndPagePrinter(h);
                    EndDocPrinter(h);
                }
            }
            catch (Exception ex)
            {
                return (false, "打印失败：" + ex.Message);
            }
            finally
            {
                if (h != IntPtr.Zero) ClosePrinter(h);
            }
        }
    }
}
