using System;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using System.Windows.Threading;

namespace MiLiCashier;

/// <summary>
/// 班中离机弹窗（v1.0.106，顶栏「功能菜单 → 班中离机」）。
///
/// 模态期间主界面点不动 = 机器被"锁住"；解锁必须过一遍
/// <see cref="LoginService.VerifyAsync"/>（与开机登录同一套校验）。
/// Esc **不解锁**（能Esc 走就等于没锁），只提示一句；想走就走「退出收银台」。
/// </summary>
public partial class LockDialog : Window
{
    private readonly Func<string, Task<bool>> _verify;
    private readonly Action _onExit;
    private bool _busy;

    /// <param name="who">显示用身份，例如「张三（1001）」。</param>
    /// <param name="verify">校验密码，返回 true = 放行。</param>
    /// <param name="onExit">点「退出收银台」时的动作（走正常的退出确认）。</param>
    public LockDialog(string who, Func<string, Task<bool>> verify, Action onExit)
    {
        InitializeComponent();

        WhoText.Text = $"已离机锁定，当前收银员：{who}。输入密码后才能回到收银界面。";
        _verify = verify;
        _onExit = onExit;
        Loaded += (_, __) => { PwdBox.Focus(); Keyboard.Focus(PwdBox); };
    }

    /// <summary>锁屏期间点最小化/关闭都不许躲开锁：只提示「这里不能关」。</summary>
    protected override void OnClosing(System.ComponentModel.CancelEventArgs e)
    {
        if (!_allowClose)
        {
            e.Cancel = true;
            ShowError("班中离机中，关不掉本窗口：输入密码继续收银，或点下面的「退出收银台」。");
        }
        base.OnClosing(e);
    }

    private bool _allowClose;

    private void UnlockBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_busy) return;

        var pwd = PwdBox.Password;
        if (string.IsNullOrEmpty(pwd))
        {
            ShowError("请输入密码。");
            return;
        }

        _busy = true;
        UnlockBtn.IsEnabled = false;
        ShowError("");

        // 校验走网络，别卡住界面
        Dispatcher.BeginInvoke(new Action(async () =>
        {
            bool ok = false;
            try
            {
                ok = _verify != null && await _verify(pwd);
            }
            catch (Exception ex)
            {
                ShowError("校验出错：" + ex.Message);
            }

            _busy = false;
            UnlockBtn.IsEnabled = true;

            if (ok)
            {
                _allowClose = true;
                DialogResult = true;
                Close();
            }
            else
            {
                ShowError("密码不对，再输一次（连输错会一直停在离机状态，别急）。");
                PwdBox.Clear();
                PwdBox.Focus();
            }
        }), DispatcherPriority.Background);
    }

    private void ExitBtn_Click(object sender, RoutedEventArgs e)
    {
        _allowClose = true;
        DialogResult = false;
        Close();
        try { _onExit?.Invoke(); } catch (Exception) { /* 退出动作自己兜 */ }
    }

    private void ShowError(string msg)
    {
        HintText.Text = msg ?? "";
        HintText.Visibility = string.IsNullOrEmpty(HintText.Text) ? Visibility.Collapsed : Visibility.Visible;
    }

    private void Window_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Escape) return;

        // Esc 不放行（离机锁的意义就在这）
        ShowError("离机中不能直接返回：输入密码继续收银，或点「退出收银台」。");
        PwdBox.Focus();
        e.Handled = true;
    }
}