using System;
using System.Text;
using System.Windows;
using System.Windows.Input;

namespace MiLiCashier;

/// <summary>
/// 《使用协议》全文查看弹窗（v76）。
///
/// 正文从 Assets/Terms.txt 读（和安装包里的许可协议同源，改一处即可两边生效）。
/// 找不到资源时给一段兜底说明，绝不因为缺文件而崩。
/// </summary>
public partial class TermsDialog : Window
{
    public TermsDialog()
    {
        InitializeComponent();

        // v88：标题里的软件名取自 BuildInfo.AppName（= 版本配置.ini）
        try
        {
            var name = BuildInfo.AppName;
            if (string.IsNullOrWhiteSpace(name)) name = "聚财收银台";
            TermsTitleText.Text = name + " 软件许可及服务协议";
            Title = name + " 软件许可及服务协议";
        }
        catch { }
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        TermsText.Text = LoadTerms();
    }

    private static string LoadTerms()
    {
        // ★ 优先级：安装目录里的 Terms.txt（客户/实施人员可直接改，改完重启程序即生效）
        //   → 程序集内嵌的 Assets/Terms.txt（模板，占位符在下面 Fill 时替换）
        // 以前是内嵌优先，结果装完之后谁也改不动协议 —— 客户要加一条自己的条款只能重新打包。
        try
        {
            var local = System.IO.Path.Combine(AppContext.BaseDirectory, "Terms.txt");
            if (System.IO.File.Exists(local))
            {
                var txt = System.IO.File.ReadAllText(local, Encoding.UTF8);
                if (txt.Trim().Length > 0) return txt;
            }
        }
        catch { /* 落到下面的内嵌资源 */ }

        try
        {
            var uri = new Uri("pack://application:,,,/Assets/Terms.txt", UriKind.Absolute);
            var info = Application.GetResourceStream(uri);
            if (info != null)
            {
                using var sr = new System.IO.StreamReader(info.Stream, Encoding.UTF8);
                var txt = sr.ReadToEnd();
                if (txt.Trim().Length > 0) return Fill(txt);
            }
        }
        catch { /* 落到下面的兜底 */ }

        // v88：兜底文案里的公司名取 BuildInfo.Publisher，不再写死
        return "（未能加载协议正文，请联系" + BuildInfo.Publisher +
               "获取完整的《软件许可及服务协议》。）";
    }

    /// <summary>
    /// 把协议模板里的占位符换成真实值（来源「版本配置.ini」→ BuildInfo）。
    /// 只认 {APP} / {VER} / {DATE} / {PUBLISHER} 四个，其余原样保留。
    /// </summary>
    private static string Fill(string tpl)
    {
        string AppName()
        {
            var s = BuildInfo.AppName;
            return string.IsNullOrWhiteSpace(s) ? "收银台" : s;
        }
        string Pub()
        {
            var s = BuildInfo.Publisher;
            return string.IsNullOrWhiteSpace(s) ? "本公司" : s;
        }
        return tpl
            .Replace("{APP}", AppName())
            .Replace("{VER}", BuildInfo.Version)
            .Replace("{PUBLISHER}", Pub())
            .Replace("{DATE}", DateTime.Now.ToString("yyyy年MM月dd日"));
    }

    private void OkBtn_Click(object sender, RoutedEventArgs e) => Close();

    protected override void OnKeyDown(KeyEventArgs e)
    {
        if (e.Key == Key.Escape) { Close(); return; }
        base.OnKeyDown(e);
    }
}
