using System;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 装机 / 初始化向导（v1.0.13 定流程，2026-12-26 改成强制）。
///
/// **只干一件事 —— 把这台机接到哪家后台、归哪家门店定下来。**
///
/// 流程（需求方原话：「第一次启动先填 IP 地址、端口号，门店信息填好才能登录」）：
///   ① 填 服务器地址（IP 或域名）+ 端口 + 门店编号；
///   ② 点「检测连接」—— 后台通不通、门店编号在不在，一次验完；
///   ③ 检测没通过，「确定」就是灰的，谁也跳不过去；
///   ④ 登录页输账号密码（账号在后台「门店与员工 → 收银员账号」建，本机不再有默认账号）。
///
/// ⚠️ 2026-12-26 需求方定规：**没有配置不许登录**。
///   原来这里有个「暂不连接，仅本机使用」的出口（AppConfig.SaveOffline），点一下就能进登录页、
///   用 1001/1001 进收银台收本机测试数据。这个出口已整个删除：
///     · 按钮没了；
///     · 后端 LoginService 的本机账号兜底也没了（连不上后台直接报错）；
///     · 老配置里残留的 Offline=true 在 AppConfig 启动时被强制改回 false。
///
/// 出口只剩两个：
///   · 确定 → 保存并 DialogResult=true（进登录页）
///   · 关窗口 / Esc → DialogResult=false（程序退出）
/// </summary>
public partial class SetupWindow : Window
{
    private bool _busy;

    /// <summary>上一次检测通过时用的「地址|门店编号」。输入一改就作废 —— 防止改了地址还拿着旧结果点确定。</summary>
    private string _verifiedKey = "";

    public SetupWindow()
    {
        InitializeComponent();
        Loaded += (_, _) =>
        {
            // 已配过的机器（服务器设置里点进来的）：把现有地址拆回「地址 + 端口」两格
            var cur = (AppConfig.Backend.Url ?? "").Trim();
            if (cur.Length > 0 && TrySplitUrl(cur, out var host, out var port))
            {
                UrlBox.Text = host;
                PortBox.Text = port;
            }
            else
            {
                PortBox.Text = DefaultPort;
            }

            var code = (AppConfig.Backend.ShopCode ?? "").Trim();
            // v1.0.16：旧配置里的 LX001 这类字母码直接归一成 001，别让装机的人再去删字母
            if (code.Length > 0) ShopCodeBox.Text = NormCode(code);

            FootText.Text = "本机设备号 " + BackendActivator.DeviceNo() + "　·　换服务器或换门店，随时可以回到这里重填";
            Revalidate();
            UrlBox.Focus();
        };
    }

    /// <summary>产品默认端口（后端直连端口，见后台 .env 的 PORT）。</summary>
    private const string DefaultPort = "54619";

    /// <summary>把保存下来的 URL 拆成「主机 + 端口」。</summary>
    private static bool TrySplitUrl(string raw, out string host, out string port)
    {
        host = "";
        port = "";

        var s = (raw ?? "").Trim();
        if (s.Length == 0) return false;

        var scheme = "";
        var i = s.IndexOf("://", StringComparison.Ordinal);
        if (i > 0)
        {
            scheme = s.Substring(0, i).ToLowerInvariant();
            s = s.Substring(i + 3);
        }
        s = s.TrimEnd('/');

        // 只认「主机:端口」这一种；IPv6 的方括号不处理（店里不会用）
        var j = s.LastIndexOf(':');
        if (j > 0 && s.IndexOf(':') == j)
        {
            port = s.Substring(j + 1);
            s = s.Substring(0, j);
        }

        host = s;
        if (port.Length == 0 && scheme.Length > 0) port = scheme == "https" ? "443" : "80";
        return host.Length > 0;
    }

    /// <summary>
    /// 把两格输入拼成后台地址。
    ///   端口 443 → https，其余 → http（店里内网/直连都是 http，只有挂了证书才走 443）；
    ///   端口 80 / 443 时地址里不写端口，避免拼出 https://x:443 这种多余写法。
    /// </summary>
    private string BuildUrl()
    {
        var host = (UrlBox.Text ?? "").Trim();
        var port = (PortBox.Text ?? "").Trim();

        // 有人习惯把 http://1.2.3.4:8080 整段粘进地址框 —— 这里拆开，不跟他较劲
        if (TrySplitUrl(host, out var h, out var p))
        {
            host = h;
            if (p.Length > 0) port = p;
        }
        host = host.Trim().TrimEnd('/');
        if (host.Length == 0) return "";

        var scheme = port == "443" ? "https" : "http";
        if (port.Length == 0) port = scheme == "https" ? "443" : "80";

        var url = scheme + "://" + host;
        if (!((scheme == "http" && port == "80") || (scheme == "https" && port == "443")))
            url += ":" + port;
        return url;
    }

    // ---------------- 交互 ----------------

    private void Input_Changed(object sender, RoutedEventArgs e) => Revalidate();

    private void Input_GotFocus(object sender, RoutedEventArgs e)
    {
        if (MsgText != null && MsgText.Text.StartsWith("请", StringComparison.Ordinal)) SetIdle();
    }

    /// <summary>输入框里敲回车 = 先检测（不能跳过检测直接保存）。</summary>
    private void Input_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter)
        {
            e.Handled = true;
            if (BtnActivate.IsEnabled) _ = DoActivateAsync();
            else _ = DoTestAsync();
        }
    }

    /// <summary>门店编码只收数字，最多 3 位（后台规则：000 总部，001–999 门店）。
    /// 字母、短横线一律挡掉；全角数字自动转半角。</summary>
    private void ShopCode_PreviewTextInput(object sender, TextCompositionEventArgs e)
    {
        var box = sender as TextBox;
        var have = box != null ? box.Text.Length : 0;
        var add = 0;

        foreach (var raw in e.Text)
        {
            var ch = raw;
            if (ch >= '０' && ch <= '９') ch = (char)('0' + (ch - '０'));

            if (ch < '0' || ch > '9')
            {
                e.Handled = true;
                return;
            }
            add++;
        }

        if (have + add > 3)
        {
            e.Handled = true;
            SetWarn("门店编码是 3 位数字：000 总部，001–999 门店。");
        }
    }

    private void Window_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape)
        {
            e.Handled = true;
            DialogResult = false;
            Close();
        }
    }

    private void TitleBar_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        if (e.ButtonState == MouseButtonState.Pressed) DragMove();
    }

    private void BtnClose_Click(object sender, RoutedEventArgs e)
    {
        DialogResult = false;
        Close();
    }

    /// <summary>端口只收数字，最多 5 位（1–65535 在 DoTest 里再校验）。</summary>
    private void Port_PreviewTextInput(object sender, TextCompositionEventArgs e)
    {
        foreach (var raw in e.Text)
        {
            var ch = raw;
            if (ch >= '０' && ch <= '９') ch = (char)('0' + (ch - '０'));
            if (ch < '0' || ch > '9')
            {
                e.Handled = true;
                return;
            }
        }
    }

    private void BtnTest_Click(object sender, RoutedEventArgs e) => _ = DoTestAsync();

    private void BtnActivate_Click(object sender, RoutedEventArgs e) => _ = DoActivateAsync();

    /// <summary>当前填的「地址|门店编号」—— 用来判断检测结果是否还对得上。</summary>
    private string CurrentKey => BuildUrl() + "|" + NormCode(ShopCodeBox.Text);

    /// <summary>输入变了：结果作废、「确定」变灰，避免"改了地址还点确定"。</summary>
    private void Revalidate()
    {
        if (BtnActivate == null) return;
        var same = _verifiedKey.Length > 0 && _verifiedKey == CurrentKey;
        BtnActivate.IsEnabled = same && !_busy;
        if (!same && _verifiedKey.Length > 0) SetIdle("地址、端口或门店编号改过了，请重新点「检测连接」。");
    }

    // ---------------- 检测连接 ----------------

    private async Task DoTestAsync()
    {
        if (_busy) return;

        var url = BuildUrl();
        var code = NormCode(ShopCodeBox.Text);
        var port = (PortBox.Text ?? "").Trim();

        if ((UrlBox.Text ?? "").Trim().Length == 0) { SetWarn("请填服务器地址：IP 或域名，如 192.168.1.10"); UrlBox.Focus(); return; }
        if (port.Length == 0) { SetWarn("请填端口：后台直连一般是 54619；走了 Nginx 就填 80 或 443"); PortBox.Focus(); return; }
        if (!int.TryParse(port, out var pnum) || pnum < 1 || pnum > 65535)
        {
            SetWarn("端口不对：填 1–65535 之间的数字（后台直连默认 54619）");
            PortBox.Focus();
            return;
        }
        if (code.Length == 0) { SetWarn("请填门店编码：3 位数字，000 总部，001–999 门店"); ShopCodeBox.Focus(); return; }

        SetBusy(true, "正在连接后台…");
        try
        {
            var r = await Task.Run(() => BackendActivator.ProbeSetup(url, code)).ConfigureAwait(true);

            if (!r.Ok)
            {
                _verifiedKey = "";
                BtnActivate.IsEnabled = false;
                SetWarn(r.Msg);
                return;
            }

            _verifiedKey = BuildUrl() + "|" + code;
            BtnActivate.IsEnabled = true;

            var shop = r.ShopName.Length > 0 ? "门店「" + r.ShopName + "」" : "门店编号 " + (r.ShopCode.Length > 0 ? r.ShopCode : code);
            var wh = r.WarehouseName.Length > 0 ? "　·　出货仓「" + r.WarehouseName + "」" : (r.WarehouseId > 0 ? "　·　出货仓 #" + r.WarehouseId : "");
            SetOk("连接成功：" + BuildUrl() + "　·　" + shop + wh + (r.Legacy ? "（老后台，编号先记本机）" : "") + "。点「确定」进入登录。");
            FootText.Text = "本机设备号 " + BackendActivator.DeviceNo() + "　·　已核对到 " + shop;
        }
        finally
        {
            SetBusy(false);
        }
    }

    /// <summary>检测通过后保存（地址 + 端口 + 门店编号），随后进登录页。</summary>
    private async Task DoActivateAsync()
    {
        if (_busy) return;

        if (!BtnActivate.IsEnabled || _verifiedKey.Length == 0 || _verifiedKey != CurrentKey)
        {
            SetWarn("请先点「检测连接」，确认连得上再点「确定」。");
            return;
        }

        var url = BuildUrl();
        var code = NormCode(ShopCodeBox.Text);
        var shopName = "";
        var storeId = 0;
        var warehouseId = 0;

        SetBusy(true, "正在保存…");
        try
        {
            // 再探一次拿门店名/门店主键/本店仓库（检测结果里没带回来时也能补上）；失败也不拦 —— 检测刚才已经过了
            var again = await Task.Run(() => BackendActivator.ProbeSetup(url, code)).ConfigureAwait(true);
            if (again.Ok)
            {
                shopName = again.ShopName;
                storeId = again.StoreId;
                warehouseId = again.WarehouseId;
            }

            AppConfig.SaveSetup(url, code, shopName, "", storeId, warehouseId);

            Data.FileLog.Device("装机向导", "后台=" + url + " 门店=" + code + (shopName.Length > 0 ? "（" + shopName + "）" : "")
                + " storeId=" + storeId + " 仓库=" + warehouseId);

            SetOk("已保存，正在进入登录页…");
            await Task.Delay(280).ConfigureAwait(true);

            DialogResult = true;
            Close();
        }
        finally
        {
            SetBusy(false);
        }
    }

    // ---------------- 小工具 ----------------

    /// <summary>门店编码规范化：去空格、全角转半角、只留数字；不足 3 位左补 0（1 → 001）。
    /// 后台规则：000 总部，001–999 门店。</summary>
    private static string NormCode(string s)
    {
        var t = (s ?? "").Trim();
        var sb = new System.Text.StringBuilder(3);
        foreach (var raw in t)
        {
            var c = raw;
            if (c >= '０' && c <= '９') c = (char)('0' + (c - '０'));
            if (c >= '0' && c <= '9') sb.Append(c);
        }
        var digits = sb.ToString();
        if (digits.Length == 0) return "";
        if (digits.Length > 3) digits = digits.Substring(0, 3);
        return digits.PadLeft(3, '0');
    }

    private void SetBusy(bool busy, string text = "")
    {
        _busy = busy;
        if (BusyMask == null) return;
        BusyMask.Visibility = busy ? Visibility.Visible : Visibility.Collapsed;
        if (busy && BusyText != null) BusyText.Text = text;
        if (BtnActivate != null) BtnActivate.IsEnabled = !busy && _verifiedKey.Length > 0 && _verifiedKey == CurrentKey;
        if (BtnTest != null) BtnTest.IsEnabled = !busy;
    }

    private void SetIdle(string msg = "还没检测。填好上面的两项，点「检测连接」。")
    {
        if (MsgText == null) return;
        MsgText.Foreground = (Brush)(TryFindResource("TxtDim") ?? Brushes.Gray);
        if (MsgDot != null) MsgDot.Fill = (Brush)(TryFindResource("TxtOff") ?? Brushes.Gray);
        MsgText.Text = msg;
    }

    private void SetWarn(string msg)
    {
        if (MsgText == null) return;
        MsgText.Foreground = (Brush)(TryFindResource("DangerText") ?? Brushes.IndianRed);
        if (MsgDot != null) MsgDot.Fill = (Brush)(TryFindResource("Danger") ?? Brushes.IndianRed);
        MsgText.Text = msg;
    }

    private void SetOk(string msg)
    {
        if (MsgText == null) return;
        MsgText.Foreground = (Brush)(TryFindResource("SuccessText") ?? Brushes.SeaGreen);
        if (MsgDot != null) MsgDot.Fill = (Brush)(TryFindResource("Success") ?? Brushes.SeaGreen);
        MsgText.Text = msg;
    }

    // ---------------- 屏幕键盘（触摸屏装机用） ----------------

    private System.Windows.Threading.DispatcherTimer? _oskWatch;

    private void BtnOsk_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            ScreenKiosk.SuspendTop();
            Process.Start(new ProcessStartInfo("osk.exe") { UseShellExecute = true });

            _oskWatch?.Stop();
            _oskWatch = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
            var deadline = DateTime.Now.AddMinutes(30);
            _oskWatch.Tick += (_, _) =>
            {
                if (OskRunning() && DateTime.Now < deadline) return;
                _oskWatch!.Stop();
                ScreenKiosk.ResumeTop();
            };
            _oskWatch.Start();
        }
        catch
        {
            ScreenKiosk.ResumeTop();
        }
    }

    private static bool OskRunning()
    {
        try
        {
            var ps = Process.GetProcessesByName("osk");
            var any = ps.Length > 0;
            foreach (var p in ps) p.Dispose();
            return any;
        }
        catch { return false; }
    }
}
