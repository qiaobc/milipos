using System;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;

namespace MiLiCashier;

/// <summary>
/// 「权限验证」弹窗（需求方 2026-09-24：无权限操作时弹它，验证通过**自动继续执行**原操作）。
///
/// 两种通过方式：
///   1. 账号 + 密码 —— 走 <see cref="LoginService.VerifyAsync"/>（官网优先、本机兜底，和登录页同一套），
///      再按 need 判定该账号的权限（不传 need = 管理员角色即可）。
///   2. 授权码 —— appsettings.json Login 段的 AuthCode（装机时设，默认不启用）。
///      填了授权码就不看账号密码；码 = 设备主授权，等同管理员。
///
/// 用法：
///   <code>
///   if (Session.Perms.RemoveItem) DoClear();
///   else if (AuthDialog.Request(this, "清空购物车", p => p.RemoveItem)) DoClear();
///   </code>
/// </summary>
public partial class AuthDialog : Window
{
    private readonly Func<CashierPerms, bool> _need;
    private bool _busy;

    private AuthDialog(string action, Func<CashierPerms, bool>? need)
    {
        InitializeComponent();
        ActionText.Text = string.IsNullOrWhiteSpace(action) ? "需要权限验证的操作" : action;
        _need = need ?? (p => p.PriceChange || p.RemoveItem || p.Refund || p.MemberRecharge || p.Settings || p.Sync);
    }

    /// <summary>弹权限验证。返回 true = 验证通过（调用方随即执行原操作）。</summary>
    public static bool Request(Window? owner, string action, Func<CashierPerms, bool>? need = null)
    {
        try
        {
            var dlg = new AuthDialog(action, need);
            if (owner != null && !ReferenceEquals(owner, dlg) && owner.IsLoaded) dlg.Owner = owner;
            return dlg.ShowDialog() == true;
        }
        catch
        {
            return false;   // 验证窗出岔子 = 没通过，宁可不放行
        }
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        UserBox.Focus();
    }

    private void OkBtn_Click(object sender, RoutedEventArgs e) => RunVerify();

    private void UserBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) { e.Handled = true; PwdBox.Focus(); }
    }

    private void PwdBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) { e.Handled = true; RunVerify(); }
    }

    private void CodeBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) { e.Handled = true; RunVerify(); }
    }

    private void CancelBtn_Click(object sender, RoutedEventArgs e)
    {
        DialogResult = false;
        Close();
    }

    private async void RunVerify()
    {
        if (_busy) return;
        ErrText.Text = "";

        var code = CodeBox.Password ?? "";
        var user = (UserBox.Text ?? "").Trim();
        var pwd = PwdBox.Password ?? "";

        // ---- 路线一：授权码（填了就不看账号密码） ----
        var authCode = (AppConfig.Login.AuthCode ?? "").Trim();
        if (code.Length > 0)
        {
            if (authCode.Length > 0 && string.Equals(code.Trim(), authCode, StringComparison.Ordinal))
            {
                DialogResult = true;
                Close();
                return;
            }
            ErrText.Text = "授权码不对。没设授权码的话请用账号密码验证。";
            CodeBox.SelectAll();
            CodeBox.Focus();
            return;
        }

        // ---- 路线二：账号密码 ----
        if (user.Length == 0 || pwd.Length == 0)
        {
            ErrText.Text = "请输入账号和密码（或直接填授权码）。";
            return;
        }

        _busy = true;
        OkBtn.IsEnabled = false;
        BusyText.Text = "验证中……";
        BusyText.Visibility = Visibility.Visible;

        bool pass = false;
        string msg = "";
        try
        {
            var r = await LoginService.VerifyAsync(user, pwd).ConfigureAwait(true);
            if (r.Ok)
            {
                pass = _need(r.Perms);
                if (!pass) msg = "账号「" + user + "」的权限不够，请换有权限的账号。";
            }
            else
            {
                msg = string.IsNullOrEmpty(r.Message) ? "账号或密码不正确。" : r.Message;
            }
        }
        catch (Exception ex)
        {
            msg = "验证失败：" + ex.Message;
        }

        _busy = false;
        OkBtn.IsEnabled = true;
        BusyText.Visibility = Visibility.Collapsed;

        if (pass)
        {
            DialogResult = true;
            Close();
            return;
        }

        ErrText.Text = msg;
        PwdBox.Clear();
        PwdBox.Focus();
    }
}
