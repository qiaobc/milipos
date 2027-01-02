using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using MiLiCashier.Data;
using MiLiCashier.Models;

namespace MiLiCashier;

/// <summary>
/// 收银操作日志窗（v94）—— 收银员自己在店里就能查"我这一班动过什么"。
///
/// 与后台「收银日志」的区别（两边数据同源，各有各的用处）：
///   · 后台那份是**老板视角**：跨门店、跨收银员、按风险筛，防内耗；
///   · 本机这份是**收银台视角**：断网时也在（后台那份要联网才传得上去），
///     收银员自己核对"刚才那单我给谁改过价"，以及"还有多少条没传上去"。
///
/// 所以这一页顶栏特意放了「待传 N 条」和「立即上传」—— 网断了也能先把话说清楚。
/// </summary>
public partial class CashierLogWindow : Window
{
    private List<CashierLog> _rows = new();

    public CashierLogWindow()
    {
        InitializeComponent();

    }

    private void Window_Loaded(object sender, RoutedEventArgs e) => Reload();

    // ---------------- 查询 ----------------

    private string SinceOf()
    {
        var now = DateTime.Now;
        return RangeBox.SelectedIndex switch
        {
            0 => now.Date.ToString("yyyy-MM-dd HH:mm:ss"),
            1 => now.AddDays(-3).ToString("yyyy-MM-dd HH:mm:ss"),
            2 => now.AddDays(-7).ToString("yyyy-MM-dd HH:mm:ss"),
            _ => "",
        };
    }

    private void Reload()
    {
        // XAML 里设 SelectedIndex / IsChecked 会在构造期间触发一次事件，那时控件还没建好
        if (Grid == null || RangeBox == null || RiskOnlyBox == null) return;
        try
        {
            var since = SinceOf();
            var risk = RiskOnlyBox.IsChecked == true;
            var kw = (KwBox.Text ?? "").Trim();

            _rows = AppDb.LogQuery(since, risk, kw, 800);
            Grid.ItemsSource = null;
            Grid.ItemsSource = _rows;

            var st = AppDb.LogStats(LogPrefs.UploadFrom);

            // v96：把"上传开关是开还是关"直接写在标题上 —— 关着的时候收银员不该以为"日志已经传上去了"
            var mode = LogPrefs.UploadEnabled
                ? "自动上传：已开启" + (LogPrefs.UploadFrom.Length > 0 ? "（自 " + LogPrefs.UploadFrom + " 起）" : "")
                : "自动上传：已关闭（日志只存本机，安装目录 log 文件夹）";

            SumText.Text = $"共 {st.Total} 条（关注及以上 {st.Risk} 条）· 未上传 {st.Pending} 条 · "
                         + $"本页 {_rows.Count} 条　　{mode}";

            UploadBtn.IsEnabled = st.Pending > 0;
            UploadBtn.Opacity = st.Pending > 0 ? 1 : 0.5;

            if (_rows.Count > 0) Grid.SelectedIndex = 0;
            else DetailText.Text = "没有符合条件的日志。";
        }
        catch (Exception ex)
        {
            DetailText.Text = "读本机日志失败：" + ex.Message;
        }
    }

    private void Filter_Changed(object sender, RoutedEventArgs e) => Reload();

    private void Range_Changed(object sender, SelectionChangedEventArgs e) => Reload();

    private void KwBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) { Reload(); e.Handled = true; }
    }

    private void RefreshBtn_Click(object sender, RoutedEventArgs e) => Reload();

    private void UploadBtn_Click(object sender, RoutedEventArgs e)
    {
        // v96：开关关着时先问一句 —— "立即上传"和"上传日志包"是两件事，别让人点错
        if (!LogPrefs.UploadEnabled)
        {
            var ask = MessageBox.Show(this,
                "「收银日志自动上传」现在是关闭状态，日志只存在本机（安装目录 log 文件夹）。\n\n"
                + "· 只是要把本机日志交给技术看 → 请点「上传日志包」（关着也能用）\n"
                + "· 要让以后的新日志自动上传 → 到「设置 → 日志与诊断」把开关打开\n\n"
                + "仍要现在试着上传一次吗？",
                "日志上传", MessageBoxButton.YesNo, MessageBoxImage.Question);
            if (ask != MessageBoxResult.Yes) return;
        }

        try
        {
            var (ok, dup, fail, msg) = LogUploader.Flush();
            var text = fail == 0 && msg.Length == 0
                ? $"已上传 {ok} 条（其中后台已收过 {dup} 条）"
                : $"上传结果：成功 {ok}，失败 {fail}　{msg}";
            MessageBox.Show(this, text + "\n\n（失败的会留在本机，之后自动重试）", "日志上传",
                MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, "上传失败：" + ex.Message, "日志上传", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
        Reload();
    }

    /// <summary>
    /// v96「上传日志包」：把本机 log 文件夹里的全部日志（收银 / 设备 / 错误 / 上传记录 + 诊断摘要）
    /// 打成一个 zip 提交给后台，技术下下来就能看全过程。
    /// **与自动上传开关无关** —— 这是出问题时的人工通道，开关关着也能用。
    /// </summary>
    private async void BundleBtn_Click(object sender, RoutedEventArgs e)
    {
        BundleBtn.IsEnabled = false;
        BundleBtn.Content = "提交中…";
        try
        {
            var r = await System.Threading.Tasks.Task.Run(() => LogUploader.UploadBundle(0));
            MessageBox.Show(this,
                r.Msg + (r.Ok || r.PackPath.Length == 0 ? "" : "\n\n日志包还在本机：" + r.PackPath),
                r.Ok ? "日志已提交" : "日志提交未完成",
                MessageBoxButton.OK, r.Ok ? MessageBoxImage.Information : MessageBoxImage.Warning);
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, "提交出错：" + ex.Message, "日志上传", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
        finally
        {
            BundleBtn.Content = "上传日志包";
            BundleBtn.IsEnabled = true;
            Reload();
        }
    }

    private void Grid_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (Grid.SelectedItem is not CashierLog l)
        {
            DetailText.Text = "选中一行看详细记录";
            ExtraText.Text = "";
            return;
        }

        DetailText.Text = $"[{l.LogAt}] {l.CashierText}　{l.ActionName}（{l.Action}）　风险：{l.RiskText}\n"
                        + $"{l.Detail}"
                        + (l.TicketNo.Length > 0 ? $"\n小票号：{l.TicketNo}" : "")
                        + (l.Sku.Length > 0 ? $"　自编码：{l.Sku}" : "");

        ExtraText.Text = l.Extra.Length > 0
            ? "原始明细：" + (l.Extra.Length > 600 ? l.Extra.Substring(0, 600) + "…" : l.Extra)
            : "";
    }

    // ---------------- 截图演示用 ----------------

    /// <summary>
    /// 截图演示：塞几条样例日志并**直接绑到界面上**（不写数据库）。
    /// 与其它窗口的 ShotFillSample 口径一致：只动内存，需求方机器上的真实日志一条都不碰。
    /// </summary>
    internal void ShotFillSample()
    {
        _rows = new List<CashierLog>
        {
            Sample("10:22:41", LogAct.LinePrice, 2, "五花肉　单价 32.00 → 18.00（档案价 32.00）　数量 2　影响 少收 28.00 元",
                   "五花肉", 32m, 18m, 2m, 28m),
            Sample("10:23:07", LogAct.LineRemove, 1, "删除商品行：中华香烟（软）　单价 65.00 × 1 = 65.00 元",
                   "中华香烟（软）", 65m, 65m, 1m, 65m),
            Sample("10:24:15", LogAct.LineQty, 0, "雪花啤酒 数量 1 → 2（+1），本单合计 12.00 → 18.00",
                   "雪花啤酒", 6m, 6m, 2m, 0m),
            Sample("10:31:52", LogAct.HoldCreate, 0, "挂单 HG20260920103152：3 种商品 · 5 件 · 合计 86.50 元（未收款）",
                   "", 0m, 0m, 5m, 0m),
            Sample("10:36:20", LogAct.HoldRecall, 0, "取单 HG20260920103152（挂于 10:31:52）：3 种商品 · 5 件 · 合计 86.50 元（与挂单时金额一致）",
                   "", 0m, 0m, 5m, 0m),
            Sample("10:41:03", LogAct.BillClear, 2, "清空本单：4 种商品 · 7 件 · 合计 132.40 元（未收款）",
                   "", 0m, 0m, 7m, 132.4m),
        };

        // 时间统一挪到今天，方便按「今天」筛也看得到
        var today = DateTime.Now.ToString("yyyy-MM-dd");
        for (int i = 0; i < _rows.Count; i++)
            _rows[i].LogAt = today + " " + _rows[i].LogAt.Substring(11);

        Grid.ItemsSource = null;
        Grid.ItemsSource = _rows;
        SumText.Text = $"共 {_rows.Count} 条（关注及以上 3 条）· 未上传 2 条 · 本页 {_rows.Count} 条";
        UploadBtn.IsEnabled = true;
        if (_rows.Count > 0) Grid.SelectedIndex = 0;
        UpdateLayout();
    }

    /// <summary>
    /// 截图演示：把查询框填上 + 弹出数字键盘（配合 <see cref="ShotFillSample"/> 用）。
    /// 只动内存里的 _rows 与界面，不碰库、不写日志。
    /// </summary>
    internal void ShotShowQuery(string kw)
    {
        KwBox.Text = kw;
        var risk = _rows.Count(r => r.Risk >= 1);
        SumText.Text = $"共 {_rows.Count} 条（关注及以上 {risk} 条）· 未上传 2 条 · 本页 {_rows.Count} 条"
                     + $"　　已按「{kw}」筛选（小票号含这一段）";
        UpdateLayout();
    }

    private static CashierLog Sample(string at, string action, int risk, string detail,
        string goods, decimal priceBefore, decimal priceAfter, decimal qty, decimal diff)
        => new()
        {
            LogNo = "LGDEMO" + at.Replace(":", ""),
            CashierCode = Session.Code.Length > 0 ? Session.Code : "1001",
            CashierName = Session.Display.Length > 0 ? Session.Display : "王芳",
            DeviceNo = OrderUploader.DeviceNo,
            TicketNo = "MT20260920102241" + new Random().Next(1000, 9999),
            Type = LogAct.Type(action),
            Action = action,
            ActionName = LogAct.Name(action),
            Risk = risk,
            GoodsName = goods,
            Sku = goods.Length > 0 ? "6901234" : "",
            PriceBefore = priceBefore,
            PriceAfter = priceAfter,
            QtyBefore = qty,
            QtyAfter = action == LogAct.LineQty ? qty : 0m,
            TotalBefore = 0m,
            TotalAfter = 0m,
            Diff = diff,
            Detail = detail,
            LogAt = DateTime.Now.ToString("yyyy-MM-dd") + " " + at,
            Uploaded = 0,
            Tries = 0,
        };
}
