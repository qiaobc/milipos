using System;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;

namespace MiLiCashier;

/// <summary>
/// 修改密码弹窗（v1.0.106，顶栏「功能菜单 → 修改密码」）。
///
/// 只负责收集三个密码框 + 两次输入是否一致；**真正的改密在窗口开着的时候做**
/// （回调由 MainWindow 给：要连后台 <c>POST /api/auth/password</c>，还要落本机续期凭据）。
/// 这样「原密码不对」是原地红字提示，不用关窗重开。
///
/// 键盘：Enter = 保存，Esc = 取消。
/// </summary>
public partial class PasswordDialog : Window
{
    /// <summary>提交回调：入参 (原密码, 新密码)，返回 null = 成功，返回文字 = 错误原因。</summary>
    private readonly Func<string, string, Task<string?>> _submit;

    public PasswordDialog(Func<string, string, Task<string?>> submit)
    {
        InitializeComponent();

        _submit = submit;
        Loaded += (_, __) => { OldBox.Focus(); Keyboard.Focus(OldBox); };
    }

    /// <summary>弹窗问一句。返回 true = 改密成功（调用方可以提示一句"密码已改"）。</summary>
    public static bool Ask(Window? owner, Func<string, string, Task<string?>> submit)
    {
        try
        {
            var dlg = new PasswordDialog(submit);
            if (owner != null && owner.IsLoaded) dlg.Owner = owner;
            return dlg.ShowDialog() == true;
        }
        catch (Exception)
        {
            // 弹窗都开不出来时，宁可当"没改"，也不能把收银卡在这儿
            return false;
        }
    }

    private void OkBtn_Click(object sender, RoutedEventArgs e)
    {
        var err = Validate();
        if (err != null) { ShowError(err); return; }

        var oldPwd = OldBox.Password;
        var newPwd = NewBox.Password;

        OkBtn.IsEnabled = false;
        ShowError("");
        HintText.Foreground = (System.Windows.Media.Brush)FindResource("TxtOff");
        HintText.Text = "正在提交…";
        HintText.Visibility = Visibility.Visible;

        // 提交要走网络，别卡住界面
        Dispatcher.BeginInvoke(new Action(async () =>
        {
            string? msg = null;
            try
            {
                msg = _submit == null ? "本机没提供改密功能，请到后台修改。" : await _submit(oldPwd, newPwd);
            }
            catch (Exception ex)
            {
                msg = "改密出错：" + ex.Message;
            }

            OkBtn.IsEnabled = true;

            if (string.IsNullOrEmpty(msg))
            {
                DialogResult = true;
                Close();
                return;
            }

            HintText.Foreground = (System.Windows.Media.Brush)FindResource("Danger");
            HintText.Text = msg ?? "";
            HintText.Visibility = Visibility.Visible;
        }), System.Windows.Threading.DispatcherPriority.Background);
    }

    private void CancelBtn_Click(object sender, RoutedEventArgs e)
    {
        DialogResult = false;
        Close();
    }

    /// <summary>本窗自己能做的校验；返回 null = 通过，否则是要显示的错话。</summary>
    private string? Validate()
    {
        if (string.IsNullOrEmpty(OldBox.Password)) return "请输入原密码。";
        if (string.IsNullOrEmpty(NewBox.Password)) return "请输入新密码。";
        if (NewBox.Password.Length < 4) return "新密码至少 4 位。";
        if (NewBox.Password != ConfirmBox.Password) return "两次输入的新密码不一致。";
        if (NewBox.Password == OldBox.Password) return "新密码不能和原密码一样。";
        return null;
    }

    private void ShowError(string msg)
    {
        HintText.Foreground = (System.Windows.Media.Brush)FindResource("Danger");
        HintText.Text = msg ?? "";
        HintText.Visibility = string.IsNullOrEmpty(HintText.Text) ? Visibility.Collapsed : Visibility.Visible;
    }

    private void Window_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape) { DialogResult = false; Close(); e.Handled = true; }
        else if (e.Key == Key.Enter && Keyboard.FocusedElement != ConfirmBox) { OkBtn_Click(this, e); e.Handled = true; }
    }
}