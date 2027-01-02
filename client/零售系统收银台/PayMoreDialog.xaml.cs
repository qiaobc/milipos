using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using MiLiCashier.Data;
using MiLiCashier.Payments;

namespace MiLiCashier;

/// <summary>
/// 「更多付款方式」弹窗（需求方 v73 需求）。
///
/// 为什么要有：主界面付款区只留最常用的**现金 + 巨彩付**，界面干净、不误点；
/// 其余方式（微信 / 支付宝 / 银联云闪付 / 会员余额）收进来点一下就能用 ——
/// 以后付款方式变多了，也不至于把主界面塞满一排小按钮。
///
/// 只列**后台没关掉**的方式可用；关掉的显示成灰色并写明"后台已关闭"，
/// 比直接不显示更好：收银员看到灰按钮就知道"是后台关了"，不会以为程序坏了。
/// </summary>
public partial class PayMoreDialog : Window
{
    private readonly MethodSwitches _methods;
    private readonly Dictionary<Key, PayMethod> _hotkeys = new();

    /// <summary>是否已经选定过（防重复设 DialogResult，见 <see cref="Choose"/>）。</summary>
    private bool _chosen;

    /// <summary>收银员选中的付款方式（取消则为 null）。</summary>
    public PayMethod? Selected { get; private set; }

    public PayMoreDialog(MethodSwitches methods)
    {
        InitializeComponent();
        Ime.Disable(this);   // 这窗口只按数字键/点按钮，关掉中文输入法
        _methods = methods ?? new MethodSwitches();

        Setup(BtnWeChat,  PayMethod.WeChat,     "微信支付",     "1", Key.D1);
        Setup(BtnAliPay,  PayMethod.AliPay,     "支付宝",       "2", Key.D2);
        Setup(BtnUnion,   PayMethod.UnionPay,   "银联云闪付",   "3", Key.D3);
        Setup(BtnAgg,     PayMethod.Aggregate,  "巨彩付",       "4", Key.D4);
        Setup(BtnBalance, PayMethod.Balance,    "会员余额",     "5", Key.D5);
        Setup(BtnCash,    PayMethod.Cash,       "现金付款",     "6", Key.D6);
    }

    /// <summary>按后台开关准备一个按钮：可用 → 大按钮可点；关闭 → 灰掉并写明原因。</summary>
    private void Setup(Button b, PayMethod method, string label, string hotkey, Key key)
    {
        var on = _methods.IsOn(method);

        var title = new TextBlock
        {
            Text = label,
            FontSize = 19,
            FontWeight = FontWeights.Bold,
            HorizontalAlignment = HorizontalAlignment.Center,
            Foreground = Brushes.White,
        };
        var sub = new TextBlock
        {
            Text = on ? $"按 {hotkey}" : "后台已关闭",
            FontSize = 12,
            Margin = new Thickness(0, 4, 0, 0),
            HorizontalAlignment = HorizontalAlignment.Center,
            Foreground = on ? new SolidColorBrush(Color.FromArgb(0xCC, 0xFF, 0xFF, 0xFF)) : Brushes.White,
        };
        var sp = new StackPanel();
        sp.Children.Add(title);
        sp.Children.Add(sub);
        b.Content = sp;

        if (on)
        {
            var m = method;
            b.Click += (s, e) => Choose(m);
            _hotkeys[key] = method;
        }
        else
        {
            // 灰掉但仍看得见：告诉收银员"是后台关的"，不是程序缺了。
            //
            // ⚠️ 这里**不能用 IsEnabled = false**：WPF 的按钮模板在禁用态会拿自己的
            //    系统灰（#F4F4F4）覆盖我们设的背景色 —— 而本弹窗底色是 #F4F5F7，
            //    两者几乎同色，实测按钮**视觉上直接消失**，只剩一行白字飘着。
            //    改成：不接收点击（IsHitTestVisible=false）+ 自己的中灰，
            //    这样"灰按钮"一定看得见，收银员一眼知道是后台关了。
            b.IsHitTestVisible = false;
            b.Focusable        = false;
            b.Background       = new SolidColorBrush(Color.FromRgb(0x9A, 0xA3, 0xAF));
            b.ToolTip          = "该付款方式已在官网后台关闭（后台「收银设置」可开启）";
        }
    }

    /// <summary>
    /// 选定付款方式并关闭弹窗。
    ///
    /// ⚠️ 必须**幂等**（<see cref="_chosen"/> 挡第二次）：同一按键/点击可能走两条路进来
    /// （鼠标 Click + 键盘数字键，或历史上按钮被挂过两个 handler）。
    /// 第二次设 <c>DialogResult</c> 时窗口已不是对话框状态，会抛
    /// InvalidOperationException 把整个收银台带崩（v73 实机事故，WER 有记录）。
    /// </summary>
    private void Choose(PayMethod m)
    {
        if (_chosen) return;
        _chosen    = true;
        Selected   = m;
        DialogResult = true;   // 设它会自动关窗，不要再调 Close()
    }

    private void CancelBtn_Click(object sender, RoutedEventArgs e) => Close();

    private void Window_Loaded(object sender, RoutedEventArgs e) => Focus();

    /// <summary>键盘：1~6（含小键盘）快速选，Esc 取消。</summary>
    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);

        if (e.Key == Key.Escape) { Close(); e.Handled = true; return; }

        var key = e.Key;
        if (key >= Key.NumPad1 && key <= Key.NumPad6)
            key = (Key)((int)Key.D1 + (key - Key.NumPad1));   // 小键盘 1~6 折算成主键盘 D1~D6

        if (_hotkeys.TryGetValue(key, out var m)) { Choose(m); e.Handled = true; }
    }
}
