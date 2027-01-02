using System.Windows;
using System.Windows.Input;

namespace MiLiCashier;

/// <summary>
/// 通用「问一句」弹窗（v100）。
///
/// 为什么不直接用 <c>MessageBox</c>：
///   · MessageBox 是系统窗口，**截图自渲染抓不到它**（RenderTargetBitmap 只画自己的 Visual 树），
///     交付截图里就看不到"商品不存在，是否建档"这一问 —— 而这恰恰是需求方需求里的关键一步；
///   · 系统样式在触摸屏上偏小、按钮文字不能改（要写「是，现在建档」这种明确的话）。
///
/// 键盘：Enter = 选「是」（这是收银员正在做的事，默认允许）；Esc = 选「否」（等于放弃）。
/// </summary>
public partial class ConfirmDialog : Window
{
    private bool _answered;

    public ConfirmDialog(string title, string body, string yesText, string noText, string hint)
    {
        InitializeComponent();

        Title = title;
        TitleText.Text = title;
        BodyText.Text = body;
        YesBtn.Content = yesText;
        NoBtn.Content = noText;
        HintText.Text = hint ?? "";
        if (HintText.Text.Length == 0) HintText.Visibility = Visibility.Collapsed;
    }

    /// <summary>
    /// 问一句，返回收银员选了「是」还是「否」。
    /// 窗口构造/显示出任何岔子一律返回 false（宁可不建档，也不能把收银卡住）。
    /// </summary>
    public static bool Ask(Window? owner, string title, string body,
                           string yesText = "是", string noText = "否", string hint = "")
    {
        try
        {
            var dlg = new ConfirmDialog(title, body, yesText, noText, hint);
            if (owner != null && !ReferenceEquals(owner, dlg)) dlg.Owner = owner;
            return dlg.ShowDialog() == true;
        }
        catch
        {
            return false;
        }
    }

    /// <summary>
    /// 只提示一句（单按钮「知道了」），外观与 <see cref="Ask"/> 的确认框完全同源。
    ///
    /// 用途（需求方 2026-09-23 要求"弹窗提示也换成同一样式"）：
    ///   把散落各处的系统 <c>MessageBox</c>（同步数据、升级提示…）收编成收银台自己的弹窗 ——
    ///   MessageBox 是系统窗口，样子和收银台其它弹窗两码事，触摸屏上也偏小。
    /// </summary>
    /// <param name="warn">true = 警示观感（红色感叹号）；false = 普通提示（品牌色问号）。</param>
    public static void Info(Window? owner, string title, string body, string hint = "", bool warn = false)
    {
        try
        {
            var dlg = new ConfirmDialog(title, body, "知道了", "", hint);
            dlg.NoBtn.Visibility = Visibility.Collapsed;   // 只提示，没有「否」
            if (warn)
            {
                dlg.IconBox.Background = (System.Windows.Media.Brush)
                    (Application.Current?.TryFindResource("Danger") ?? dlg.IconBox.Background);
                dlg.IconText.Text = "!";
            }
            if (owner != null && !ReferenceEquals(owner, dlg)) dlg.Owner = owner;
            dlg.ShowDialog();
        }
        catch { /* 弹窗出岔子绝不能把收银卡住：静默（状态栏已有文字反馈） */ }
    }

    private void YesBtn_Click(object sender, RoutedEventArgs e) => Answer(true);

    private void NoBtn_Click(object sender, RoutedEventArgs e) => Answer(false);

    /// <summary>幂等：连点两下按钮也不会二次设置 DialogResult（v74 那个闪退就是重复设它）。</summary>
    private void Answer(bool yes)
    {
        if (_answered) return;
        _answered = true;
        DialogResult = yes;
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.Key == Key.Escape) { Answer(false); e.Handled = true; }
        else if (e.Key == Key.Enter) { Answer(true); e.Handled = true; }
    }
}
