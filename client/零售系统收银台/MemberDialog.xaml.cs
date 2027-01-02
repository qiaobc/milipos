using System;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;
using MiLiCashier.Data;
using MiLiCashier.Devices;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>
/// 会员识别 / 查询弹窗：主界面不再常驻卡号输入框，改为点左下角「M 会员」卡弹出本窗。
/// 窗口打开即聚焦输入框，扫码枪可直接扫；查到后点「确认为该会员」返回。
///
/// ★ 2026-09-21 补的一环（Linyi 要求：「查不到提示不存在，允许新增，点击新增弹出新增页面，
///   保存以后自动录入购物车」）：
///     卡号查不到时，除了说清「会员不存在」，还会**当场出现一个「新增会员」按钮** ——
///     点它弹建档窗，保存完自动把新会员带回主界面绑到本单
///     （收银员不用"先去别的地方建档，再回来重扫一次"）。
/// </summary>
public partial class MemberDialog : Window
{
    /// <summary>确认使用的会员；未确认为 null。</summary>
    public Member? Found { get; private set; }

    /// <summary>刚建完档：查到 / 建完就自动返回，不用再点一下「确认为该会员」。</summary>
    private bool _autoConfirm;

    public MemberDialog()
    {
        InitializeComponent();
        Ime.Disable(this);   // 这窗口只输码/数字，关掉中文输入法（否则字母数字会被 IME 组成汉字）
    }

    private void Window_Loaded(object sender, RoutedEventArgs e) => CardInput.Focus();

    private void CardInput_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Enter) return;
        // 回车：已查到就确认，否则先查询（扫码枪扫完自动带回车，一步到位）
        if (Found != null) DialogResult = true;
        else _ = QueryAsync();
        e.Handled = true;
    }

    private void QueryBtn_Click(object sender, RoutedEventArgs e) => _ = QueryAsync();

    /// <summary>查一次会员。overrideCode 非空时用它查（"刚建完档再拉一次"用）。</summary>
    private async Task QueryAsync(string? overrideCode = null)
    {
        var code = overrideCode ?? BarcodeCardReader.Normalize(CardInput.Text);
        if (code.Length == 0)
        {
            Show("请输入或扫描会员条码卡", "", false);
            CardInput.Focus();
            return;
        }

        QueryBtn.IsEnabled = false;
        ConfirmBtn.IsEnabled = false;
        NewMemberBtn.Visibility = Visibility.Collapsed;
        PwdResetBtn.Visibility = Visibility.Collapsed;
        Found = null;
        Show("查询中…", "", true);

        var store = MemberStore.Current;
        MemberGetResult r;
        try
        {
            r = await Task.Run(() => store.Get(code));   // 远程查询放后台，避免界面卡住
        }
        catch (Exception ex)
        {
            QueryBtn.IsEnabled = true;
            Show("查询失败", ex.Message, false);
            CardInput.Focus();
            return;
        }
        QueryBtn.IsEnabled = true;

        if (r.Ok && r.Found && r.Member != null)
        {
            Found = r.Member;
            var name = string.IsNullOrEmpty(r.Member.Name) ? code : r.Member.Name;
            Show(name, $"卡号 {r.Member.CardNo}　｜　手机号 {PhoneText(r.Member.Phone)}　｜　"
                     + $"余额 {r.Member.Balance:C}　｜　积分 {r.Member.Points}", true);
            ConfirmBtn.IsEnabled = true;
            PwdResetBtn.Visibility = Visibility.Visible;
            PwdResetBtn.IsEnabled = true;

            // 「新增会员」保存完回来 → 直接替收银员点掉「确认」
            if (_autoConfirm) { _autoConfirm = false; DialogResult = true; return; }

            ConfirmBtn.Focus();          // 焦点给确认键，回车即用
        }
        else if (r.Ok)
        {
            /* 查不到 —— 这就是"会员不存在"，但别让收银员白跑一趟：
               当场给建档入口，建完自动绑到本单。 */
            NewMemberBtn.Visibility = Visibility.Visible;

            // 刚建完档却还是查不到（服务器慢半拍 / 本机库没写进去）：
            // 用建档时填的信息先把会员绑上，别把顾客晾在柜台前。
            if (_autoConfirm)
            {
                _autoConfirm = false;
                Found = new Member { CardNo = code, Name = _pendingName, Phone = _pendingPhone, Balance = 0m, Points = 0 };
                DialogResult = true;
                return;
            }

            Show("会员不存在",
                 $"卡号 {code} 在会员库里查不到。点「新增会员」当场建档，保存后自动绑到本单。", false);
            CardInput.SelectAll();
            CardInput.Focus();
        }
        else
        {
            Show("查询失败", r.Message, false);
            CardInput.Focus();
        }
    }

    /// <summary>建档时填的姓名 / 手机（万一建完查不到，先用它绑上，至少名字显示得出来）。</summary>
    private string _pendingName = "";
    private string _pendingPhone = "";

    /// <summary>「新增会员」：弹建档窗（卡号带过去）→ 保存成功后自动回来绑到本单。</summary>
    private async void NewMemberBtn_Click(object sender, RoutedEventArgs e)
    {
        var code = BarcodeCardReader.Normalize(CardInput.Text);

        var dlg = new NewMemberDialog(code) { Owner = this };
        if (dlg.ShowDialog() != true || dlg.CreatedCardNo.Length == 0)
        {
            CardInput.Focus();
            return;
        }

        _pendingName  = dlg.CreatedName;
        _pendingPhone = dlg.CreatedPhone;
        _autoConfirm  = true;                    // 保存后自动绑到本单，不用再点一次「确认」
        await QueryAsync(dlg.CreatedCardNo);
    }

    private void ConfirmBtn_Click(object sender, RoutedEventArgs e)
    {
        if (Found == null) return;
        DialogResult = true;
    }

    /// <summary>
    /// 「重置手机端密码」：顾客忘记 H5 会员中心密码，柜台一键重置成 123456。
    /// 不给顾客在柜台上自己设密码 —— 收银台只有数字小键盘，也没有全键盘可用。
    /// </summary>
    private async void PwdResetBtn_Click(object sender, RoutedEventArgs e)
    {
        if (Found == null) return;
        var who = string.IsNullOrEmpty(Found.Name) ? Found.CardNo : Found.Name;
        var ok = ConfirmDialog.Ask(this, "重置手机端密码",
            $"把会员「{who}」的顾客手机端登录密码重置成 123456？\n\n顾客下次登录后必须先改成自己的 6 位数字密码。",
            "重置", "取消", "柜台只有数字小键盘，所以统一重置成 6 位初始密码");
        if (!ok) return;

        PwdResetBtn.IsEnabled = false;
        var store = MemberStore.Current;
        MemberOpResult r;
        try
        {
            r = await Task.Run(() => store.ResetMobilePwd(Found.ErpId));
        }
        catch (Exception ex)
        {
            PwdResetBtn.IsEnabled = true;
            ConfirmDialog.Info(this, "重置失败", ex.Message, "", true);
            return;
        }
        PwdResetBtn.IsEnabled = true;

        if (r.Ok)
        {
            ConfirmDialog.Info(this, "已重置",
                $"{who} 的手机端密码已重置为 123456。\n\n请顾客用会员号 / 手机号 + 123456 登录，登录后按提示改成自己的 6 位数字密码。",
                "密码只收 6 位数字，收银台和手机的数字键盘都能直接输入");
        }
        else
        {
            ConfirmDialog.Info(this, "重置失败", r.Message, "", true);
        }
    }

    private void CancelBtn_Click(object sender, RoutedEventArgs e) => Close();

    /// <summary>
    /// 截图演示用：直接摆出「查不到」那一屏（不联网、不查库）——
    /// 重点是把那颗**「新增会员」按钮**拍下来：它平时藏着，只有真查不到才现身。
    /// </summary>
    internal void ShotShowNotFound(string cardNo)
    {
        CardInput.Text = cardNo;
        NewMemberBtn.Visibility = Visibility.Visible;
        Show("会员不存在",
             $"卡号 {cardNo} 在会员库里查不到。点「新增会员」当场建档，保存后自动绑到本单。", false);
        UpdateLayout();
    }

    /// <summary>手机号中间四位打星（弹窗里也不整串亮着）。</summary>
    private static string PhoneText(string phone) => MainWindow.MaskPhone(phone);

    private void Show(string title, string info, bool ok)
    {
        ResultName.Text = title;
        // 走主题资源（暗色主题下深红字会糊在深蓝底上，两套主题各给一组）
        ResultName.SetResourceReference(System.Windows.Controls.Control.ForegroundProperty,
            ok ? "TxtMain" : "Danger");
        ResultInfo.Text = info;
    }
}
