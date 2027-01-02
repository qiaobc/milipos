// ============================================================================
//  ⚠️ 本文件由 _pack.py 自动生成，请勿手改！
//
//  要改版本号 / 软件名称 / 公司 / 版权 —— 改根目录的「版本配置.ini」，
//  然后双击「生成安装包.bat」或「打包发布.bat」，这里会自动重写。
// ============================================================================

namespace MiLiCashier;

/// <summary>编译期常量：版本号、名称、公司、版权等（来源：版本配置.ini）</summary>
public static class BuildInfo
{
    /// <summary>客户端版本号，随登录/订单上报给后台。等于安装包文件名里的那个号。</summary>
    public const string Version = "1.7.11";

    /// <summary>构建号（YYYYMMDD.N，当天第 N 次发布），登录页底栏展示用。</summary>
    public const string BuildNo = "20261228.1";

    /// <summary>软件全名（安装向导 / 开始菜单 / 关于本机显示）。</summary>
    public const string AppName = "米粒掌柜收银台";

    /// <summary>主程序文件名。</summary>
    public const string ExeName = "米粒掌柜收银台.exe";

    /// <summary>公司全称（「程序和功能」发布者 / exe 属性里的公司）。</summary>
    public const string Publisher = "米粒互联网";

    /// <summary>公司官网 / 软件主页。</summary>
    public const string PublisherUrl = "https://pos.xp2018.cn";

    /// <summary>技术支持 / 帮助网址。</summary>
    public const string SupportUrl = "https://pos.xp2018.cn";

    /// <summary>版本更新说明网址。</summary>
    public const string UpdatesUrl = "https://pos.xp2018.cn";

    /// <summary>联系电话 / 联系邮箱。</summary>
    public const string Contact = "";

    /// <summary>版权行。</summary>
    public const string Copyright = "© 2026 米粒互联网 版权所有";

    /// <summary>客户端标识（上报后台用）。</summary>
    public const string ClientTag = "cashier";

    /// <summary>产品代号。</summary>
    public const string ProductCode = "MiLiCashier";

    /// <summary>公司 + 官网一行（「关于本机」展示用）。</summary>
    public static string PublisherLine =>
        PublisherUrl.Length > 0 ? Publisher + "　" + PublisherUrl : Publisher;
}
