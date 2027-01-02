using System;
using System.Collections.Generic;
using System.IO.Ports;
using System.Linq;
using System.Printing;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using MiLiCashier.Devices;

namespace MiLiCashier;

/// <summary>
/// 设置 → 硬件外设（v1.2.9）
///
/// 四块：小票打印机 / 钱箱、串口客显、电子秤取重、扫码枪 &amp; 读卡器自检。
/// 全部是"点一下立刻能看到结果"的自检，装新店时实施人员不用再装别的工具。
/// 保存走 HardwareConfig.Save（hardware.json），与算钱逻辑完全解耦。
/// </summary>
public partial class HardwarePanel : UserControl
{
    private readonly HardwareConfig _cfg;
    private DateTime _lastScanAt = DateTime.MinValue;

    public HardwarePanel()
    {
        InitializeComponent();
        _cfg = HardwareConfig.Current;
        FillPrinters();
        FillPorts();
        LoadFrom(_cfg);
        UpdateModeUI();
    }

    // ---------------------------------------------------------------- 载入
    private void FillPrinters()
    {
        CmbPrinter.Items.Clear();
        CmbPrinter.Items.Add(new ComboBoxItem { Content = "（系统默认打印机）", Tag = "" });
        try
        {
            using var srv = new LocalPrintServer();
            foreach (var q in srv.GetPrintQueues(new[] { EnumeratedPrintQueueTypes.Local, EnumeratedPrintQueueTypes.Connections }))
                CmbPrinter.Items.Add(new ComboBoxItem { Content = q.FullName, Tag = q.FullName });
        }
        catch { }
    }

    private const string NoPortHint = "（本机没检到串口）";

    private void FillPorts()
    {
        string[] ports;
        try { ports = SerialPort.GetPortNames().Distinct().OrderBy(x => x).ToArray(); }
        catch { ports = Array.Empty<string>(); }

        void Fill(ComboBox cb, string current)
        {
            cb.Items.Clear();
            foreach (var p in ports) cb.Items.Add(p);
            // 本机没插 USB 转串口时给个说明，别让下拉框空着让人以为是程序坏了
            if (ports.Length == 0) cb.Items.Add(NoPortHint);
            cb.Text = ports.Length == 0 ? NoPortHint : (current ?? "");
        }
        Fill(CmbDisplayPort, _cfg.DisplayPort);
        Fill(CmbScalePort, _cfg.ScalePort);

        CmbDrawerPort.Items.Clear();
        foreach (var p in ports) CmbDrawerPort.Items.Add(p);
        foreach (var u in new[] { "USB001", "USB002" }) CmbDrawerPort.Items.Add(u);
        CmbDrawerPort.Text = _cfg.DrawerPort;
    }

    private void LoadFrom(HardwareConfig c)
    {
        SelectTag(CmbPrinter, c.PrinterName ?? "");
        SelectTag(CmbPaper, c.PaperWidth.ToString());
        ChkDrawer.IsChecked = c.DrawerEnabled;
        SelectTag(CmbDrawerMode, c.DrawerMode);
        CmbDrawerPort.Text = c.DrawerPort;
        BoxOn.Text = c.DrawerOn.ToString();
        BoxOff.Text = c.DrawerOff.ToString();
        SelectTag(CmbPin, c.DrawerPin.ToString());

        ChkDisplay.IsChecked = c.DisplayEnabled;
        SelectTag(CmbDisplayKind, c.DisplayKind);
        CmbDisplayPort.Text = c.DisplayPort;
        SelectTag(CmbDisplayBaud, c.DisplayBaud.ToString());

        ChkScale.IsChecked = c.ScaleEnabled;
        SelectTag(CmbScaleBrand, c.ScaleBrand);
        SelectTag(CmbScaleComm, c.ScaleComm);
        CmbScalePort.Text = c.ScalePort;
        SelectTag(CmbScaleBaud, c.ScaleBaud.ToString());
        BoxScaleIp.Text = c.ScaleIp;
        BoxScaleTcpPort.Text = c.ScaleTcpPort.ToString();

        ChkScanBeep.IsChecked = c.ScanBeep;
    }

    private static void SelectTag(ComboBox cb, string tag)
    {
        foreach (var it in cb.Items.OfType<ComboBoxItem>())
        {
            if (string.Equals((it.Tag as string) ?? "", tag ?? "", StringComparison.OrdinalIgnoreCase))
            { cb.SelectedItem = it; return; }
        }
        if (cb.Items.Count > 0 && cb.SelectedItem == null) cb.SelectedIndex = 0;
    }

    private static string TagOf(ComboBox cb, string def)
        => (cb.SelectedItem as ComboBoxItem)?.Tag as string ?? def;

    private static int IntOf(string text, int def) => int.TryParse(text, out var v) ? v : def;

    private void UpdateModeUI()
    {
        bool portMode = TagOf(CmbDrawerMode, "driver") == "port";
        CmbDrawerPort.IsEnabled = portMode;
        TxtPrinterHint.Text = portMode ? "钱箱走独立口，这里的打印机只影响小票打印" : "钱箱脉冲从这台打印机发出去";

        bool serial = TagOf(CmbDisplayKind, "serial") == "serial";
        CmbDisplayPort.IsEnabled = serial;
        CmbDisplayBaud.IsEnabled = serial;

        bool scaleSerial = TagOf(CmbScaleComm, "serial") == "serial";
        PnlScaleSerial.Visibility = scaleSerial ? Visibility.Visible : Visibility.Collapsed;
        PnlScaleNet.Visibility = scaleSerial ? Visibility.Collapsed : Visibility.Visible;
    }

    // ---------------------------------------------------------------- 保存
    /// <summary>由 SettingsDialog 点「保存并应用」时调用。</summary>
    public void Commit()
    {
        var c = HardwareConfig.Current;      // 保留没在界面上暴露的字段
        c.PrinterName = TagOf(CmbPrinter, "");
        c.PaperWidth = IntOf(TagOf(CmbPaper, "80"), 80);
        c.DrawerEnabled = ChkDrawer.IsChecked == true;
        c.DrawerMode = TagOf(CmbDrawerMode, "driver");
        c.DrawerPort = PortOf(CmbDrawerPort, c.DrawerPort);
        c.DrawerOn = IntOf(BoxOn.Text, 25);
        c.DrawerOff = IntOf(BoxOff.Text, 250);
        c.DrawerPin = IntOf(TagOf(CmbPin, "0"), 0);

        c.DisplayEnabled = ChkDisplay.IsChecked == true;
        c.DisplayKind = TagOf(CmbDisplayKind, "serial");
        c.DisplayPort = PortOf(CmbDisplayPort, c.DisplayPort);
        c.DisplayBaud = IntOf(TagOf(CmbDisplayBaud, "9600"), 9600);

        c.ScaleEnabled = ChkScale.IsChecked == true;
        c.ScaleBrand = TagOf(CmbScaleBrand, "大华");
        c.ScaleComm = TagOf(CmbScaleComm, "serial");
        c.ScalePort = PortOf(CmbScalePort, c.ScalePort);
        c.ScaleBaud = IntOf(TagOf(CmbScaleBaud, "9600"), 9600);
        c.ScaleIp = string.IsNullOrWhiteSpace(BoxScaleIp.Text) ? "192.168.1.201" : BoxScaleIp.Text.Trim();
        c.ScaleTcpPort = IntOf(BoxScaleTcpPort.Text, 5002);

        c.ScanBeep = ChkScanBeep.IsChecked == true;

        HardwareConfig.Save(c);
    }

    /// <summary>取端口下拉的值：占位提示不算配置，保留原值。</summary>
    private static string PortOf(ComboBox cb, string keep)
    {
        var s = (cb.Text ?? "").Trim();
        return s.Length == 0 || s.StartsWith("（") ? keep : s;
    }
    // ---------------------------------------------------------------- 事件
    private Brush StateBrush(bool ok) => (Brush)FindResource(ok ? "Success" : "Danger");

    private void CmbDrawerMode_Changed(object sender, SelectionChangedEventArgs e) => UpdateModeUI();
    private void CmbDisplayKind_Changed(object sender, SelectionChangedEventArgs e) => UpdateModeUI();
    private void CmbScaleComm_Changed(object sender, SelectionChangedEventArgs e) => UpdateModeUI();
    private void ChkDrawer_Changed(object sender, RoutedEventArgs e) { }
    private void ChkDisplay_Changed(object sender, RoutedEventArgs e) { }
    private void ChkScale_Changed(object sender, RoutedEventArgs e) { }

    private void BtnRefreshPrinter_Click(object sender, RoutedEventArgs e)
    {
        string cur = TagOf(CmbPrinter, "");
        FillPrinters();
        SelectTag(CmbPrinter, cur);
        TxtPrintState.Text = "已刷新";
    }

    private void BtnTestPage_Click(object sender, RoutedEventArgs e)
    {
        Commit();
        var cfg = HardwareConfig.Current;
        string printer = cfg.PrinterName;
        int cols = cfg.PaperWidth >= 80 ? 48 : 32;
        var sep = new string('-', cols);

        var sb = new StringBuilder();
        sb.AppendLine();
        sb.AppendLine(Center("米粒掌柜收银台 · 打印测试", cols));
        sb.AppendLine(sep);
        sb.AppendLine("打印机：" + (string.IsNullOrWhiteSpace(printer) ? "系统默认" : printer));
        sb.AppendLine("纸宽　：" + cfg.PaperWidth + " 毫米 / 每行 " + cols + " 字");
        sb.AppendLine("时间　：" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
        sb.AppendLine(sep);
        sb.AppendLine("中文测试：山东富士苹果 一级 12.80 元/500g");
        sb.AppendLine("ASCII ：ABCDEFG 0123456789 !@#$%^&*()");
        sb.AppendLine("对齐　：左 中 右 三栏测试");
        sb.AppendLine(sep);
        sb.AppendLine(Center("— 本页由 RawPrinter 原始指令通道发出 —", cols));
        sb.AppendLine();
        sb.AppendLine();
        sb.AppendLine();

        var data = new List<byte>();
        data.AddRange(new byte[] { 0x1B, 0x40 });                 // 初始化
        data.AddRange(Encoding.GetEncoding(936).GetBytes(sb.ToString()));
        data.AddRange(new byte[] { 0x1B, 0x64, 0x03 });           // 走纸 3 行

        var r = RawPrinter.Send(printer, data.ToArray());
        TxtPrintState.Foreground = StateBrush(r.ok);
        TxtPrintState.Text = r.ok ? "已发出，看打印机出纸" : r.msg;
    }

    private static string Center(string s, int cols)
    {
        int w = s.Sum(ch => ch > 0x7F ? 2 : 1);
        int pad = Math.Max(0, (cols - w) / 2);
        return new string(' ', pad) + s;
    }

    private void BtnKick_Click(object sender, RoutedEventArgs e)
    {
        Commit();
        var r = CashDrawer.Kick();
        TxtDrawerState.Foreground = StateBrush(r.ok);
        TxtDrawerState.Text = r.ok ? "已发脉冲，听抽屉有没有「咔」" : r.msg;
    }

    private void BtnDisplayTest_Click(object sender, RoutedEventArgs e)
    {
        Commit();
        var cfg = HardwareConfig.Current;
        TxtDisplayState.Text = "发送中…";
        var r = CustomerDisplay.Test("米粒掌柜收银台 测试", "合计 88.80 找零 11.20");
        TxtDisplayState.Foreground = StateBrush(r.ok);
        TxtDisplayState.Text = r.ok ? "已发送，看客显" : r.msg;
    }

    private async void BtnScaleRead_Click(object sender, RoutedEventArgs e)
    {
        Commit();
        BtnScaleRead.IsEnabled = false;
        TxtScaleState.Text = "读取中…请把东西放秤上";
        try
        {
            var r = await ScaleReader.ReadOnceAsync(2500);
            if (r.Ok)
            {
                TxtScaleState.Foreground = (Brush)FindResource("TxtMain");
                TxtScaleState.Text = $"读数：{r.Text}　原始：{r.Raw.Trim()}";
            }
            else
            {
                TxtScaleState.Foreground = (Brush)FindResource("Danger");
                TxtScaleState.Text = r.Error;
            }
        }
        finally { BtnScaleRead.IsEnabled = true; }
    }

    // 扫码枪：键盘口设备会在几十毫秒内"打"完整个条码，据此判断是设备还是人手
    private void BoxScanTest_TextChanged(object sender, TextChangedEventArgs e)
    {
        if (string.IsNullOrEmpty(BoxScanTest.Text)) return;
        TxtScanState.Text = $"当前内容：{BoxScanTest.Text}（{BoxScanTest.Text.Length} 位）";
    }

    private void BoxScanTest_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Enter) return;
        var text = BoxScanTest.Text?.Trim() ?? "";
        if (text.Length == 0) return;

        var gap = (DateTime.Now - _lastScanAt).TotalMilliseconds;
        TxtScanState.Text = $"读到 {text.Length} 位：{text}　→ " +
                            (gap < 1200 ? "像是设备扫的（输入极快，键盘口设备正常）" : "像是手输的（字符间隔较大）");
        TxtScanState.Foreground = (Brush)FindResource("Success");
        if (ChkScanBeep.IsChecked == true) { try { Voice.AddOk(); } catch { } }
        _lastScanAt = DateTime.Now;
        BoxScanTest.Clear();
        e.Handled = true;
    }
}
