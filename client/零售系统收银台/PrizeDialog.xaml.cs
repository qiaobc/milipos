using System;
using System.Linq;
using System.Windows;
using System.Windows.Input;
using MiLiCashier.Data;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>
/// 兑奖窗（需求方需求 3）。
///
/// 流程：扫/输条码 → 查本机档案 → 判断是不是兑奖商品 → 按后台配的规则算出应付 → 确认。
/// 不是兑奖商品**必须弹提示**（需求方明确要求），不能静默什么都不发生 —— 否则收银员
/// 会以为扫码枪坏了。
///
/// ★ 这里只负责"算出应付多少钱"，**不碰库存、不写账**：真正的出库与收款交给主界面
///   走正常销售通道（兑奖本质就是按规则定价的一笔销售），避免兑奖走出一条没人维护的旁路。
/// ★ 截图摆拍（UiSettings.ShotDefaults）时只填界面、不产生任何结果。
/// </summary>
public partial class PrizeDialog : Window
{
    private Product? _hit;
    private decimal _pay;
    private string _ruleText = "";
    private bool _closed;

    public PrizeDialog(Window? owner = null)
    {
        InitializeComponent();
        if (owner != null) Owner = owner;
    }

    /// <summary>确认兑奖后算出的结果；取消 = null。</summary>
    public PrizeResult? Result { get; private set; }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        CodeBox.Focus();
    }

    private void CodeBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter)
        {
            Query();
            e.Handled = true;
        }
    }

    private void QueryBtn_Click(object sender, RoutedEventArgs e) => Query();

    /// <summary>按输入的码查商品并算钱。</summary>
    private void Query()
    {
        try
        {
            var key = (CodeBox.Text ?? "").Trim();
            if (key.Length == 0) { SetStatus("请先扫描或输入商品条码"); CodeBox.Focus(); return; }

            var p = FindProduct(key);
            if (p == null)
            {
                Clear();
                SetStatus($"商品档案里没有这个码：{key}（可到后台「线下商品」补档）");
                return;
            }

            if (!p.IsPrize)
            {
                Clear();
                SetStatus($"{p.Name} 不是兑奖商品（到后台「商品档案」把它勾成兑奖商品并配规则才能兑）");
                return;
            }

            _hit = p;
            _pay = PrizeFlow.Calc(p, out var txt);
            _ruleText = txt;

            InfoPanel.Visibility = Visibility.Visible;
            NameText.Text = p.Name;
            SaleText.Text = "¥" + p.PriceSale.ToString("0.00");
            RuleText.Text = txt;
            PayText.Text = "¥" + _pay.ToString("0.00");
            StatusText.Visibility = Visibility.Collapsed;
            OkBtn.IsEnabled = true;
        }
        catch (Exception ex)
        {
            FileLog.Device("兑奖查询失败", ex.Message);
            SetStatus("查询出错：" + ex.Message);
        }
    }

    /// <summary>自编码精确优先，其次国际条码（与前台扫码的判定顺序保持一致）。</summary>
    private static Product? FindProduct(string key)
    {
        var list = AppDb.GetAllProducts();
        var k = (key ?? "").Trim();
        return list.FirstOrDefault(p => string.Equals((p.Sku ?? "").Trim(), k, StringComparison.Ordinal))
            ?? list.FirstOrDefault(p => string.Equals((p.Barcode ?? "").Trim(), k, StringComparison.Ordinal));
    }

    private void Clear()
    {
        _hit = null;
        _pay = 0m;
        _ruleText = "";
        InfoPanel.Visibility = Visibility.Collapsed;
        OkBtn.IsEnabled = false;
    }

    private void OkBtn_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            var p = _hit;
            if (p == null) return;

            // 摆拍护栏：只关窗，不产生业务结果
            if (UiSettings.ShotDefaults) { CloseOk(); return; }

            var bc = (p.Barcode ?? "").Trim();
            var sku = (p.Sku ?? "").Trim();
            Result = new PrizeResult
            {
                Barcode = bc.Length > 0 ? bc : sku,
                Name = p.Name,
                Price = _pay,
                Qty = 1,
                RuleText = _ruleText,
            };
            CloseOk();
        }
        catch (Exception ex)
        {
            FileLog.Device("兑奖确认失败", ex.Message);
            SetStatus("兑奖出错：" + ex.Message);
        }
    }

    private void CancelBtn_Click(object sender, RoutedEventArgs e) => CloseCancel();

    private void CloseOk()
    {
        if (_closed) return;
        _closed = true;
        DialogResult = true;
    }

    private void CloseCancel()
    {
        if (_closed) return;
        _closed = true;
        DialogResult = false;
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.Key == Key.Escape) { CloseCancel(); e.Handled = true; }
    }

    private void SetStatus(string msg)
    {
        StatusText.Text = msg;
        StatusText.Visibility = Visibility.Visible;
    }

    // ---------------- 截图自检钩子 ----------------

    /// <summary>摆拍：直接按一个假商品填界面（不查库、不落账）。</summary>
    internal void ShotFill(string barcode)
    {
        try
        {
            CodeBox.Text = barcode ?? "";
            InfoPanel.Visibility = Visibility.Visible;
            NameText.Text = "可口可乐 330ml（示例）";
            SaleText.Text = "¥6.00";
            RuleText.Text = "买一赠一　应付 0.00 元";
            PayText.Text = "¥0.00";
            OkBtn.IsEnabled = true;
        }
        catch { }
    }

    internal string ShotRead()
        => $"code={(CodeBox.Text ?? "").Trim()} name={NameText.Text} pay={PayText.Text} ok={OkBtn.IsEnabled}";
}
