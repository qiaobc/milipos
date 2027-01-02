using System;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 太米积分收款窗（v1.0.118，2026-12-18）。
///
/// 需求方口径：**1 元 = 1 分，只抵整分**。8.01 元的单只能抵 8 分（8.00 元），
/// 剩下 0.01 必须让顾客用现金 / 微信 / 支付宝补 —— 不能把整单当已付清。
///
/// 这里只负责两件事：
///   ① 问太米：这个手机号有多少积分（GET /api/taimi/member?phone=）；
///   ② 按「本笔待付」与「可用积分」取小的那个整分值，把抵扣金额带回结算窗记一笔。
/// 真正的扣分在后台结算事务里做（服务端按订单剩余应收权威折算、写台账、失败即整笔失败）。
/// </summary>
public partial class TaimiDialog : Window
{
    private readonly decimal _amount;         // 本笔剩余应付（元）
    private decimal _ratio = 1m;              // 1 元 = ratio 分（后台配，默认 1）
    private decimal _points;                  // 该会员可用积分
    private decimal _deduct;                  // 本次要抵的金额（元）
    private bool _ready;                      // 通道预检是否通过（未探过为 false，但不拦人）

    /// <summary>顾客手机号（确认后带回结算窗，随付款流水一起上报）。</summary>
    public string Phone { get; private set; } = "";

    /// <summary>本次抵扣金额（元，整分值）。</summary>
    public decimal DeductAmount => _deduct;

    public TaimiDialog(decimal amount)
    {
        InitializeComponent();
        Ime.Disable(this);
        _amount = amount < 0m ? 0m : amount;
        Title = "太米积分";
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        PhoneInput.Focus();
        // 截图 / 自检模式不联网（与 --shot= 的三条底线一致），状态由 ShotFill 摆
        if (UiSettings.ShotDefaults) return;
        // 收款前预检：一次搞清「启用了没有 / 登录了没有 / 太米连不连得上」。
        // 网络不通就把查询按钮禁掉并写明原因 —— 别让收银员输完手机号才发现用不了积分。
        Task.Run(async () =>
        {
            try
            {
                var d = await BackendAuth.GetAsync("taimi/pos/precheck");
                var enabled = d.TryGetProperty("enabled", out var en) && en.ValueKind == JsonValueKind.True;
                var logged = d.TryGetProperty("loggedIn", out var lg) && lg.ValueKind == JsonValueKind.True;
                var mode = d.TryGetProperty("mode", out var md) && md.ValueKind == JsonValueKind.String ? md.GetString() : "";
                var ratio = d.TryGetProperty("ratio", out var rt) && rt.ValueKind == JsonValueKind.Number ? rt.GetDecimal() : 1m;
                var ready = d.TryGetProperty("ready", out var rd) && rd.ValueKind == JsonValueKind.True;
                var online = d.TryGetProperty("online", out var on) && on.ValueKind == JsonValueKind.True;
                var msg = d.TryGetProperty("message", out var ms) && ms.ValueKind == JsonValueKind.String ? ms.GetString() : "";
                var latency = d.TryGetProperty("latencyMs", out var lt) && lt.ValueKind == JsonValueKind.Number ? lt.GetInt32() : -1;
                Dispatcher.Invoke(new Action(() =>
                {
                    if (ratio > 0m) _ratio = ratio;
                    if (!enabled) { ShowTip("太米积分通道未启用：请到后台「付款方式」里启用太米积分"); QueryBtn.IsEnabled = false; return; }
                    if (mode != "demo" && !logged) { ShowTip("太米后台未登录：请到后台「付款方式 → 太米积分」登录，再回来收款"); QueryBtn.IsEnabled = false; return; }
                    if (!ready)
                    {
                        ShowTip(online
                            ? "太米登录已失效，请重新登录后再用积分收款"
                            : "太米网络不可达" + (msg.Length > 0 ? "：" + msg : "") + "；积分收款暂时用不了，请改用现金/扫码");
                        QueryBtn.IsEnabled = false;
                        return;
                    }
                    _ready = true;
                    if (latency >= 0) SubTip.Text = "通道预检通过：太米在线（" + latency + "ms），输手机号查积分";
                    SubTip.Foreground = (System.Windows.Media.Brush)FindResource("Success");
                }));
            }
            catch { /* 预检本身失败不影响正常查询，查询时会给出具体原因 */ }
        });
    }

    private void ShowTip(string msg)
    {
        SubTip.Text = msg;
        SubTip.Foreground = (System.Windows.Media.Brush)FindResource("Danger");
    }

    private void PhoneInput_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) { QueryBtn_Click(sender, e); e.Handled = true; }
    }

    private async void QueryBtn_Click(object sender, RoutedEventArgs e)
    {
        var phone = (PhoneInput.Text ?? "").Trim();
        if (!System.Text.RegularExpressions.Regex.IsMatch(phone, @"^1[3-9]\d{9}$"))
        {
            ResultName.Text = "手机号不对";
            ResultInfo.Text = "请输 11 位手机号（例：15092989577）";
            ConfirmBtn.IsEnabled = false;
            return;
        }

        QueryBtn.IsEnabled = false;
        ResultName.Text = "查询中…";
        ResultInfo.Text = "正在向太米查询该手机号的积分";
        ConfirmBtn.IsEnabled = false;
        try
        {
            var d = await Task.Run(() => BackendAuth.GetAsync("taimi/member?phone=" + phone));
            var name = d.TryGetProperty("name", out var nm) && nm.ValueKind == JsonValueKind.String ? nm.GetString() ?? "" : "";
            var pts = d.TryGetProperty("points", out var pt) && pt.ValueKind == JsonValueKind.Number ? pt.GetDecimal() : 0m;
            var ratio = d.TryGetProperty("ratio", out var rt) && rt.ValueKind == JsonValueKind.Number && rt.GetDecimal() > 0m
                ? rt.GetDecimal() : _ratio;
            var mode = d.TryGetProperty("mode", out var md) && md.ValueKind == JsonValueKind.String ? md.GetString() : "";

            _ratio = ratio;
            _points = pts;
            Phone = phone;

            // 只抵整分：8.01 元 → 抵 8 分 = 8.00 元；积分不够就按积分算
            var byAmount = Math.Floor(_amount * ratio);
            var byPoints = Math.Floor(pts);
            var usePoints = Math.Min(byAmount, byPoints);
            if (usePoints < 0m) usePoints = 0m;
            _deduct = Math.Round(usePoints / ratio, 2, MidpointRounding.AwayFromZero);
            if (_deduct > _amount) _deduct = _amount;

            var left = Math.Max(0m, _amount - _deduct);
            ResultName.Text = (name.Length > 0 ? name : "太米会员") + "  " + phone;
            ResultInfo.Text =
                $"太米积分 {pts:0.##} 分（1 元 = {ratio:0.##} 分）" + (mode == "demo" ? "｜演示模式" : "") + Environment.NewLine +
                $"本笔应收 ¥{_amount:0.00}，积分可抵 ¥{_deduct:0.00}" +
                (left > 0m ? $"，还需收款 ¥{left:0.00}" : "，正好抵完");

            WarnBox.Visibility = Visibility.Collapsed;
            if (usePoints <= 0m)
            {
                WarnText.Text = "该顾客太米积分不足 1 分，无法抵扣，请改用其他付款方式";
                WarnBox.Visibility = Visibility.Visible;
                ConfirmBtn.IsEnabled = false;
            }
            else
            {
                if (left > 0m)
                {
                    WarnText.Text = $"积分只能抵整分：本次抵 ¥{_deduct:0.00}，剩下 ¥{left:0.00} 请用现金 / 微信 / 支付宝补收";
                    WarnBox.Visibility = Visibility.Visible;
                }
                ConfirmBtn.IsEnabled = true;
                ConfirmBtn.Focus();
            }
        }
        catch (Exception ex)
        {
            _deduct = 0m;
            ResultName.Text = "查询失败";
            ResultInfo.Text = ex.Message;
            WarnBox.Visibility = Visibility.Collapsed;
            ConfirmBtn.IsEnabled = false;
        }
        finally
        {
            QueryBtn.IsEnabled = true;
        }
    }

    private void ConfirmBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_deduct <= 0m || Phone.Length == 0) return;
        DialogResult = true;
    }

    /// <summary>截图/自检：把查询结果摆进窗口（不联网、不扣分）。</summary>
    public void ShotFill(string phone, decimal points, decimal ratio, string name = "支付服务")
    {
        PhoneInput.Text = phone;
        _ratio = ratio > 0m ? ratio : 1m;
        _points = points;
        Phone = phone;

        var byAmount = Math.Floor(_amount * _ratio);
        var usePoints = Math.Min(byAmount, Math.Floor(points));
        _deduct = Math.Round(usePoints / _ratio, 2, MidpointRounding.AwayFromZero);
        if (_deduct > _amount) _deduct = _amount;
        var left = Math.Max(0m, _amount - _deduct);

        ResultName.Text = name + "  " + phone;
        ResultInfo.Text =
            $"太米积分 {points:0.##} 分（1 元 = {_ratio:0.##} 分）" + Environment.NewLine +
            $"本笔应收 ¥{_amount:0.00}，积分可抵 ¥{_deduct:0.00}" +
            (left > 0m ? $"，还需收款 ¥{left:0.00}" : "，正好抵完");
        if (left > 0m)
        {
            WarnText.Text = $"积分只能抵整分：本次抵 ¥{_deduct:0.00}，剩下 ¥{left:0.00} 请用现金 / 微信 / 支付宝补收";
            WarnBox.Visibility = Visibility.Visible;
        }
        ConfirmBtn.IsEnabled = _deduct > 0m;
    }

    private void CancelBtn_Click(object sender, RoutedEventArgs e) => DialogResult = false;
}
