using System;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;
using MiLiCashier.Data;
using MiLiCashier.Devices;

namespace MiLiCashier;

/// <summary>新增会员弹窗：扫/输卡号 + 可选姓名手机 → 写入会员数据源（服务器或本机）。</summary>
public partial class NewMemberDialog : Window
{
    /// <summary>创建成功的卡号（供调用方随后自动识别）。</summary>
    public string CreatedCardNo { get; private set; } = "";

    /// <summary>创建时填的姓名 / 手机。供调用方在建档后接口仍查不到时兜底显示。</summary>
    public string CreatedName { get; private set; } = "";
    public string CreatedPhone { get; private set; } = "";

    /// <summary>
    /// <paramref name="prefillCard"/>：把会员查询窗里输过的卡号带进来，
    /// 收银员不用再扫一次（2026-09-21 新增「查不到就当场建档」那条流程要用）。
    /// </summary>
    public NewMemberDialog(string prefillCard = "")
    {
        InitializeComponent();
        if (prefillCard.Length > 0) CardInput.Text = prefillCard;
    }

    private void Window_Loaded(object sender, RoutedEventArgs e) => CardInput.Focus();

    private void Field_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) { Save(); e.Handled = true; }
    }

    private void CancelBtn_Click(object sender, RoutedEventArgs e) => Close();

    private void SaveBtn_Click(object sender, RoutedEventArgs e) => Save();

    private void Save()
    {
        var card = BarcodeCardReader.Normalize(CardInput.Text);
        if (card.Length == 0)
        {
            SetStatus("请扫描或输入会员卡号", false);
            CardInput.Focus();
            return;
        }

        SaveBtn.IsEnabled = false;
        SetStatus("正在提交…", true);

        var r = MemberStore.Current.Create(card, NameInput.Text.Trim(), PhoneInput.Text.Trim());

        SaveBtn.IsEnabled = true;
        if (r.Ok)
        {
            CreatedCardNo = card;
            CreatedName   = NameInput.Text.Trim();
            CreatedPhone  = PhoneInput.Text.Trim();
            DialogResult = true;
            Close();
        }
        else
        {
            SetStatus(r.Message, false);
            CardInput.Focus();
        }
    }

    private void SetStatus(string msg, bool ok)
    {
        StatusText.Text = msg;
        // 走主题资源：原来写死 #22AA22 / #E60012，白色主题下深红压在浅底上没问题，
        // 暗色主题下就糊了（v102 统一整改的一部分）。
        StatusText.SetResourceReference(System.Windows.Controls.Control.ForegroundProperty,
            ok ? "Success" : "Danger");
    }
}
