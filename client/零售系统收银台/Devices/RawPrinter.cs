using System;
using System.Runtime.InteropServices;
using System.Text;

namespace MiLiCashier.Devices;

/// <summary>
/// 往 Windows 打印机发「原始字节」（RAW 直通）。
///
/// 为什么需要它：小票正文走 WPF 绘制 + 驱动打印（ReceiptPrinter），但
/// **钱箱脉冲、切纸、走纸、蜂鸣**这些是 ESC/POS 指令，驱动里没有对应接口，
/// 只能绕开驱动把字节直接塞给打印机端口。
/// </summary>
public static class RawPrinter
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private class DOCINFOA
    {
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocName = "MiLi RAW";
        [MarshalAs(UnmanagedType.LPWStr)] public string? pOutputFile = null;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDataType = "RAW";
    }

    [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);

    [DllImport("winspool.drv", EntryPoint = "ClosePrinter", SetLastError = true)]
    private static extern bool ClosePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);

    [DllImport("winspool.drv", EntryPoint = "EndDocPrinter", SetLastError = true)]
    private static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "StartPagePrinter", SetLastError = true)]
    private static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "EndPagePrinter", SetLastError = true)]
    private static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "WritePrinter", SetLastError = true)]
    private static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

    /// <summary>把字节直接发给指定打印机。printerName 为空则用系统默认打印机。</summary>
    public static (bool ok, string msg) Send(string printerName, byte[] data)
    {
        if (data == null || data.Length == 0) return (false, "没有要发送的内容");
        IntPtr h = IntPtr.Zero;
        try
        {
            if (!OpenPrinter(printerName ?? "", out h, IntPtr.Zero))
                return (false, $"打不开打印机「{(string.IsNullOrWhiteSpace(printerName) ? "系统默认" : printerName)}」（错误 {Marshal.GetLastWin32Error()}）");

            var di = new DOCINFOA();
            if (!StartDocPrinter(h, 1, di)) return (false, "StartDocPrinter 失败");
            if (!StartPagePrinter(h)) { EndDocPrinter(h); return (false, "StartPagePrinter 失败"); }

            IntPtr buf = Marshal.AllocCoTaskMem(data.Length);
            try
            {
                Marshal.Copy(data, 0, buf, data.Length);
                if (!WritePrinter(h, buf, data.Length, out var written))
                    return (false, "WritePrinter 失败（打印机可能离线）");
                EndPagePrinter(h);
                EndDocPrinter(h);
                return (true, $"已发送 {written} 字节");
            }
            finally { Marshal.FreeCoTaskMem(buf); }
        }
        catch (Exception ex) { return (false, ex.Message); }
        finally { if (h != IntPtr.Zero) ClosePrinter(h); }
    }

    /// <summary>发一段文本（GBK，收银小票机默认中文码页）。</summary>
    public static (bool ok, string msg) SendText(string printerName, string text)
    {
        var enc = Encoding.GetEncoding(936);
        return Send(printerName, enc.GetBytes(text));
    }
}
