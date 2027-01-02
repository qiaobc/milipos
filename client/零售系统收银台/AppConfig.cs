using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.Json;

namespace MiLiCashier;

/// <summary>
/// 读取 appsettings.json 的支付配置。
/// 默认值即【真实巨彩付通道 + 文档测试凭证】，文件丢失/异常也不会再回退成 Mock 假成功。
/// 上线请把 appsettings.json 里的 MchNo/AppId/Key/ChannelNo 换成正式参数；
/// 网关地址不用填也填不了——程序按商户号自动取测试/正式域名（见 <see cref="FixedJuCaiGateway"/>）。
/// </summary>
public static class AppConfig
{
    // 注意：默认即为真实通道（false）。仅当 appsettings.json 显式写 "UseMock": true 才走模拟。
    public static bool UseMock { get; private set; } = false;
    public static JuCaiFuConfig JuCaiFu { get; private set; } = new();

    /// <summary>
    /// v1.0.19（需求方 2026-12-18）：微信 / 支付宝这两个**纯记账**收款方式的开关。
    ///
    /// 说清楚它们是什么：**不走任何支付通道**，只是收银员确认"顾客扫了店里的收款码/码牌，
    /// 钱到店里账上了"，然后在收银台记一笔。所以默认**关**，谁要用谁在
    /// 「设置 → 移动支付」里勾上 —— 不勾的话结算页根本不出这两格，避免误记成一笔收款。
    /// 真正走通道的只有「聚合收款」（巨彩付被扫），它不受这两个开关影响。
    /// </summary>
    public static RecordPayConfig RecordPay { get; private set; } = new();

    /// <summary>保存微信 / 支付宝记账开关（本机级，立即生效）。</summary>
    public static void SaveRecordPay(RecordPayConfig cfg)
    {
        if (cfg == null) return;
        RecordPay = new RecordPayConfig { WeChat = cfg.WeChat, AliPay = cfg.AliPay };
        MergeSave(new Dictionary<string, object?>
        {
            ["RecordPay"] = new Dictionary<string, object?>
            {
                ["WeChat"] = RecordPay.WeChat,
                ["AliPay"] = RecordPay.AliPay,
            }
        });
        try { PaymentChanged?.Invoke(); } catch { }
    }
    public static PaymentConfig Payment { get; private set; } = new(); // 直连（微信 V3 等）预留

    /// <summary>会员数据源："remote"=官网 PHP 接口（服务器为唯一数据源，默认）；"local"=本机 SQLite。</summary>
    public static string MemberSource { get; private set; } = "remote";

    /// <summary>官网后端（会员接口）配置。</summary>
    public static BackendConfig Backend { get; private set; } = new();

    /// <summary>登录相关配置（本机兜底账号）。</summary>
    public static LoginConfig Login { get; private set; } = new();

    /// <summary>升级偏好（用户在升级提示里点过「忽略此版本」）。</summary>
    public static UpdatePref Update { get; private set; } = new();

    /// <summary>升级提示里点了「忽略此版本」：这个版本不再弹窗、不再静默下载。</summary>
    public static void SaveIgnoredVersion(string version)
    {
        // ★ 只改 IgnoreVersion，AutoUpdate 必须留着 —— 早先整段 new UpdatePref 会把
        //   「以后自动升级」的勾选冲掉，表现是勾了下次又弹窗。
        Update = new UpdatePref
        {
            IgnoreVersion = (version ?? "").Trim(),
            AutoUpdate = (Update ?? new UpdatePref()).AutoUpdate,
        };
        MergeSave(new Dictionary<string, object?>
        {
            ["Update"] = new Dictionary<string, object?> { ["IgnoreVersion"] = Update.IgnoreVersion }
        });
    }

    /// <summary>
    /// v1.7.4：升级提示里勾了「以后有新版本自动升级，不再询问」。
    /// 打开后：下次启动发现有新版本就直接静默装好并自动拉起，不再弹窗。
    /// </summary>
    public static void SaveAutoUpdate(bool on)
    {
        var cur = Update ?? new UpdatePref();
        Update = new UpdatePref { IgnoreVersion = cur.IgnoreVersion, AutoUpdate = on };
        MergeSave(new Dictionary<string, object?>
        {
            ["Update"] = new Dictionary<string, object?> { ["AutoUpdate"] = Update.AutoUpdate }
        });
    }

    /// <summary>
    /* ==================================================================
     *  巨彩付网关地址固定（2026-12-27 老板定死，不再让门店填）
     *
     *  以前「设置 → 移动支付」里网关是个输入框，后台通道配置里也是输入框。
     *  实际用下来门店几乎必填错（多一个字母、少一个 s、https 写成 http），
     *  而填错的后果不是报错，是请求打到不存在的地址或测试网关：
     *  顾客那边扣了钱、系统这边一直「未支付」，最难查的一种现场。
     *
     *  巨彩付本来就只有两个域名，跟商户号一一对应：
     *    测试（文档测试商户号）→ https://dev.jucaishangfu.com
     *    正式（真实签约商户号）→ https://api.jucaishangfu.com
     *  所以这里按商户号自动判定，任何入口写进来的网关都会被纠正，
     *  界面上的网关框也改成只读展示。
     * ================================================================== */
    /// <summary>巨彩付测试网关（只有文档测试商户号才该用这个）。</summary>
    public const string JuCaiGatewayTest = "https://dev.jucaishangfu.com";
    /// <summary>巨彩付正式网关（真实商户号用这个）。</summary>
    public const string JuCaiGatewayProd = "https://api.jucaishangfu.com";

    /// <summary>
    /// 按商户号给出该用的网关：文档测试商户号（MCH_I293975931 开头）→ 测试网关，其余一律正式网关。
    ///
    /// 判定不依赖用户填的网关字段，也不依赖「模式」开关：门店可能只换了商户号忘了换网关，
    /// 以商户号为准才不会出现「正式商户号打测试网关」这种收不到钱的组合。
    /// </summary>
    public static string FixedJuCaiGateway(string? mchNo)
    {
        var test = (mchNo ?? "").Trim().StartsWith("MCH_I293975931", StringComparison.OrdinalIgnoreCase);
        return test ? JuCaiGatewayTest : JuCaiGatewayProd;
    }

    /// <summary>
    /// v1.0.18：在收银台「设置 → 移动支付」里改完参数后落盘 + 立即生效。
    ///
    /// 为什么要能在机器上改：巨彩的正式商户号/密钥是门店签约拿到的，装机的师傅不一定有；
    /// 以前只能手工编辑 appsettings.json（路径还藏在 %LOCALAPPDATA%），门店根本找不到。
    /// ★ 只写本机用户级配置（%LOCALAPPDATA%\MiLiCashier\appsettings.json），不碰安装目录。
    /// ★ 写完把 <see cref="PaymentChanged"/> 抛出去，主界面据此重建支付通道 —— 下一笔就生效。
    /// ★ 网关地址不再采用传入值，按商户号钉死（见 FixedJuCaiGateway）。
    /// </summary>
    public static void SaveJuCaiFu(JuCaiFuConfig cfg)
    {
        if (cfg == null) return;
        cfg.Gateway = FixedJuCaiGateway(cfg.MchNo);
        ApplyRemote(cfg);
        // v1.2.7（需求方 2026-12-20）：只有填了**正式**参数才算"这台机自己定的"。
        // 测试凭证（文档测试商户号 / dev 网关）不能钉住，否则后台配好正式参数下发过来永远被挡掉，
        // 现场就是"后台明明配了、收银台一直说未配置"。
        JuCaiFuPinnedLocal = !IsTestConfig(cfg);
        JuCaiFuUseLocal = true;   // v1.3.0：本机既然动手填了，就必须以本机为准（否则后台一同步就被盖掉）
        MergeSave(new Dictionary<string, object?>
        {
            ["JuCaiFuUseLocal"] = true,
            ["JuCaiFu"] = new Dictionary<string, object?>
            {
                ["MchNo"] = JuCaiFu.MchNo,
                ["AppId"] = JuCaiFu.AppId,
                ["TermId"] = JuCaiFu.TermId,
                ["Key"] = JuCaiFu.Key,
                ["Gateway"] = JuCaiFu.Gateway,
                ["ChannelNo"] = JuCaiFu.ChannelNo,
            }
        });
        try { PaymentChanged?.Invoke(); } catch { }
    }

    /// <summary>支付通道参数变了（本机改完 / 后台下发）—— 主界面收到后重建 PaymentService。</summary>
    public static event Action? PaymentChanged;

    /// <summary>
    /// v1.0.18：这台机的巨彩付参数是不是**门店自己填过**（本机 appsettings.json 里有非空商户号）。
    ///
    /// 为什么要有这个开关：门店规模小、签约是一次性的，塞给柜台的是"这台机就这几个参数"；
    /// 而后台「收银设置」里可能还留着别的门店的、或过期的测试参数。一旦同步就用后台覆盖本机，
    /// 柜台刚填好的正式参数会被悄悄冲掉 —— 收银员只会看到"支付失败"。
    /// 所以规则改成：**本机填过就以本机为准**；本机没填，才吃后台下发的。
    /// </summary>
    public static bool JuCaiFuPinnedLocal { get; private set; }

    /// <summary>
    /// v1.3.0（需求方 2026-12-21）：**「使用本机参数」开关** —— 支付参数的优先级规则。
    ///
    /// 新规则（和老版本相反，老版本是"本机填过就永远盖过后台"）：
    ///   · 后台「收银设置 → 付款方式」**填了**参数 → 一律用后台的，本机字段只读（改不了，避免两边不一致）；
    ///   · 后台**没填** → 才轮到本机自己配；而且必须先把「使用本机参数」这个开关打开才允许填；
    ///   · 开关受权限管控（pos:settings，即 <c>Session.Perms.Settings</c>），普通收银员看不到也打不开。
    ///
    /// 为什么要个开关而不是"填了就是本机优先"：门店装机时经常先填临时/测试参数，
    /// 后台后来配了正式商户号，柜台却一直用旧参数收款 → 收单不到账。开关是让这件事**显式**发生。
    /// </summary>
    public static bool JuCaiFuUseLocal { get; private set; }

    /// <summary>切换「使用本机参数」（会落盘）。打开后本机参数才参与、并盖过后台下发。</summary>
    public static void SetJuCaiFuUseLocal(bool on)
    {
        JuCaiFuUseLocal = on;
        MergeSave(new Dictionary<string, object?> { ["JuCaiFuUseLocal"] = on });
        try { PaymentChanged?.Invoke(); } catch { }
    }

    /// <summary>
    /// 用官网后台下发的参数覆盖巨彩付配置（后台「收银设置」改商户号/密钥/网关后，
    /// 收银台点一次「同步设置」即可生效，不必重新安装程序）。
    /// 只覆盖非空字段 —— 后台留空的项沿用本机 appsettings.json，避免把配置清空。
    /// fromRemote=true（后台下发）时，若本机已填过参数则不覆盖（见 <see cref="JuCaiFuPinnedLocal"/>）。
    /// </summary>
    public static void ApplyRemote(JuCaiFuConfig? cfg, bool fromRemote = false)
    {
        if (cfg == null) return;

        /* v1.3.0（需求方 2026-12-21）优先级改成**后台优先**：
           后台填了就用后台的；只有门店打开了「使用本机参数」开关，本机才盖过后台。
           （老逻辑是 JuCaiFuPinnedLocal 一钉就永远不听后台，现场表现就是"后台配了不生效"。） */
        if (fromRemote && JuCaiFuUseLocal) return;
        if (!string.IsNullOrWhiteSpace(cfg.MchNo))     JuCaiFu.MchNo = cfg.MchNo.Trim();
        if (!string.IsNullOrWhiteSpace(cfg.AppId))     JuCaiFu.AppId = cfg.AppId.Trim();
        if (!string.IsNullOrWhiteSpace(cfg.TermId))    JuCaiFu.TermId = cfg.TermId.Trim();
        if (!string.IsNullOrWhiteSpace(cfg.Key))       JuCaiFu.Key = cfg.Key.Trim();
        if (!string.IsNullOrWhiteSpace(cfg.ChannelNo)) JuCaiFu.ChannelNo = cfg.ChannelNo.Trim();

        // 网关不采用下发值：后台可能还留着历史错域名，按商户号钉死才稳（见 FixedJuCaiGateway）
        JuCaiFu.Gateway = FixedJuCaiGateway(JuCaiFu.MchNo);

        // NotifyUrl 允许后台显式清空（主扫回调地址），这里照搬
        JuCaiFu.NotifyUrl = (cfg.NotifyUrl ?? "").Trim();
    }

    /// <summary>巨彩付参数是否已齐（缺商户号/密钥就没法签名）。</summary>
    public static bool JuCaiFuReady =>
        !string.IsNullOrWhiteSpace(JuCaiFu.MchNo) && !string.IsNullOrWhiteSpace(JuCaiFu.Key);

    /// <summary>
    /// v1.0.18：当前巨彩付配置是不是**文档测试环境**（dev.jucaishangfu.com + 文档里的测试商户号）。
    ///
    /// 为什么要单独判：程序出厂默认带的是巨彩文档里的测试凭证，装到门店机器上不改的话，
    /// 界面看着"能用"，实际每一笔都会被平台拒掉，收银员还以为是网络问题。
    /// 收款弹窗据此在扫码前就把话说明白（见 PayDialog.FillChannelHint）。
    /// </summary>
    public static bool JuCaiFuIsTestGateway => IsTestConfig(JuCaiFu);

    /// <summary>
    /// v1.2.7：一份参数是不是**出厂测试凭证 / 测试网关**（"配置了不生效"的根源之一）。
    /// 判据和 <see cref="JuCaiFuIsTestGateway"/> 一致，抽出来给加载配置时判断"要不要钉住本机参数"。
    /// </summary>
    public static bool IsTestConfig(JuCaiFuConfig? c)
    {
        if (c == null) return true;
        var gw = (c.Gateway ?? "").ToLowerInvariant();
        if (gw.Length == 0) return true;
        return gw.Contains("dev.jucaishangfu.com") || gw.Contains("test") || gw.Contains("sandbox")
            || (c.MchNo ?? "").StartsWith("MCH_I293975931", StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>实际读到的配置文件（多个用分号隔开）。「同步诊断」排障时看它就知道程序吃了哪份配置。</summary>
    public static string LoadedFrom { get; private set; } = "";

    /* ==================================================================
     *  v83：初始化激活（后台网址 + 后台管理员账号 → 设备令牌）
     *
     *  以前每台收银机都要在 appsettings.json 里手工填后台网址和共享密钥，
     *  换机器、换域名都得装机的人去改文件（远程还说不清）。
     *  现在改成：首次启动弹「初始化」界面，填网址 + 后台管理员账号密码，
     *  激活后拿到只属于这台机的令牌，存到 **用户目录**（Program Files 不可写也能存）。
     *  换电脑 / 换服务器域名：在登录页「服务器设置」里重填一次即可，不用动代码。
     * ================================================================== */

    /// <summary>用户级配置目录（%LOCALAPPDATA%\MiLiCashier）——激活信息、升级包都放这里，一定有写权限。</summary>
    public static string UserConfigDirectory
    {
        get
        {
            var p = UserConfigPath;
            return p.Length > 0 ? Path.GetDirectoryName(p) ?? "" : "";
        }
    }

    /// <summary>用户级配置文件（%LOCALAPPDATA%\MiLiCashier\appsettings.json）——激活信息写这里，一定有写权限。</summary>
    public static string UserConfigPath
    {
        get
        {
            try
            {
                var dir = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                if (string.IsNullOrEmpty(dir)) return "";
                var d = Path.Combine(dir, "MiLiCashier");
                Directory.CreateDirectory(d);
                return Path.Combine(d, "appsettings.json");
            }
            catch { return ""; }
        }
    }

    /// <summary>
    /// 是否已经装过机（后台地址 + 门店编号录过一次）。没装过就弹装机向导。
    ///
    /// ★ v1.0.16（需求方 2026-12-18「启动并没有弹出填写后台地址和门店编码」）：
    ///   以前把「有令牌」也算装过机 —— 老机器的 appsettings.json 里本来就存着令牌，
    ///   一升级就把向导跳过去了，门店编号是旧格式（LX001）也只能靠人手动改文件。
    ///   现在只认 <see cref="Backend.SetupDone"/>（向导点「确定」时置位），与令牌/密钥无关。
    ///
    /// ★ 2026-12-26（需求方「没有配置就必须先初始化，不允许先登录」）：
    ///   ① 去掉「仅本机使用 / Offline」这条旁路 —— 它让一台什么都没配的机器也能登录进收银台，
    ///      收的还是本机测试数据，装机的和老板都以为已经连上后台了；
    ///   ② 光有 SetupDone 不够：地址或门店编号是空的（配置文件被清过、手工删过行）也算没配好，
    ///      照样弹向导。宁可多问一次，也不要带着半截配置去开张。
    /// </summary>
    public static bool Initialized =>
        Backend.SetupDone
        && (Backend.Url ?? "").Trim().Length > 0
        && (Backend.ShopCode ?? "").Trim().Length > 0;

    /// <summary>
    /// 装机向导（v1.0.13 需求方定的新流程）的结果落盘：**只记后台地址 + 门店编号**，
    /// 账号密码留到登录页输。
    ///
    /// 为什么拆成两步（装机师傅的原话："装完先要能确认连的是哪家店"）：
    ///   ① 向导只解决"这台机连哪个后台、归哪家店"——填错重填不影响账号；
    ///   ② 登录页解决"谁在用"——后台账号密码错了只提示重登，不用重新走装机。
    ///   以前把管理员账号密码塞在向导里，一旦密码错就卡在装机界面，装机的人不知道该改哪儿。
    ///
    /// 换后台地址时**顺手把旧令牌和旧账号清掉**：令牌是一机一码、绑在原服务器上的，
    /// 留着它去连新地址只会一路 401，宁可清空让登录页重新拿一把。
    /// </summary>
    public static void SaveSetup(string url, string shopCode, string shopName = "", string tenantCode = "",
        int storeId = 0, int warehouseId = 0)
    {
        var newUrl = (url ?? "").Trim().TrimEnd('/');
        var oldUrl = (Backend.Url ?? "").Trim().TrimEnd('/');
        var urlChanged = newUrl.Length > 0 && !string.Equals(newUrl, oldUrl, StringComparison.OrdinalIgnoreCase);

        Backend.Url = newUrl;
        if (urlChanged)
        {
            Backend.Token = "";
            Backend.Username = "";
            Backend.Password = "";
        }

        var code = (shopCode ?? "").Trim();
        if (code.Length > 0) Backend.ShopCode = code;

        var name = (shopName ?? "").Trim();
        if (name.Length > 0) Backend.ShopName = name;

        var tenant = (tenantCode ?? "").Trim();
        if (tenant.Length > 0) Backend.TenantCode = tenant;

        // v1.0.20：装机检测到的门店主键与门店仓 —— 订单归属和出库仓都靠它
        if (storeId > 0) Backend.StoreId = storeId;
        if (warehouseId > 0) Backend.WarehouseId = warehouseId;

        Backend.ApiKey = "";
        Backend.Offline = false;
        Backend.SetupDone = true;
        if (Backend.ActivatedAt.Length == 0) Backend.ActivatedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");

        MergeSave(new Dictionary<string, object?>
        {
            ["Backend"] = new Dictionary<string, object?>
            {
                ["Url"] = Backend.Url,
                ["ApiKey"] = "",
                ["Token"] = Backend.Token,
                ["Username"] = Backend.Username,
                ["Password"] = Backend.Password,
                ["ShopCode"] = Backend.ShopCode ?? "",
                ["ShopName"] = Backend.ShopName ?? "",
                ["DeviceNo"] = Backend.DeviceNo ?? "",
                ["TenantCode"] = Backend.TenantCode ?? "",
                ["StoreId"] = Backend.StoreId,
                ["WarehouseId"] = Backend.WarehouseId,
                ["Offline"] = false,
                ["SetupDone"] = true,
                ["ActivatedAt"] = Backend.ActivatedAt ?? "",
            }
        });
    }

    /// <summary>
    /// 保存激活结果（网址 + 令牌）到用户级配置，并同步更新内存。
    /// 激活成功后**不再使用共享密钥**，一律走这台机自己的令牌。
    /// </summary>
    public static void SaveActivation(string url, string token, string shopName = "", string deviceNo = "", string shopCode = "", string shopType = "", int storeId = 0)
    {
        Backend.Url = (url ?? "").Trim().TrimEnd('/');
        Backend.Token = (token ?? "").Trim();
        Backend.ApiKey = "";              // 有令牌就不用共享密钥了（令牌一机一码，吊销更方便）
        Backend.ShopName = shopName ?? "";
        Backend.DeviceNo = deviceNo ?? "";
        // 后台没回编码（老后台）时保留本机已有的，别把装机时填的编码抹掉
        var newCode = (shopCode ?? "").Trim();
        if (newCode.Length > 0) Backend.ShopCode = newCode;
        var newType = (shopType ?? "").Trim();
        if (newType.Length > 0 || newCode.Length > 0) Backend.ShopType = newType;
        Backend.Offline = false;
        Backend.ActivatedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");

        MergeSave(new Dictionary<string, object?>
        {
            ["Backend"] = new Dictionary<string, object?>
            {
                ["Url"] = Backend.Url,
                ["ApiKey"] = "",
                ["Token"] = Backend.Token,
                ["ShopName"] = Backend.ShopName,
                ["DeviceNo"] = Backend.DeviceNo,
                ["ShopCode"] = Backend.ShopCode,
                ["ShopType"] = Backend.ShopType,
                ["Offline"] = false,
                ["WarehouseId"] = Backend.WarehouseId,
                ["StoreId"] = Backend.StoreId,
                ["ActivatedAt"] = Backend.ActivatedAt,
                // v1.0.105：连账号密码一起存，令牌过期才能自动续期（否则 12 小时后全线 401）
                ["Username"] = Backend.Username,
                ["Password"] = Backend.Password,
                // v1.0.140：初始化界面填的商户号落盘，后续请求和令牌续期都要带上
                ["TenantCode"] = Backend.TenantCode ?? "",
            }
        });
    }

    /// <summary>
    /// 改密码后落盘续期凭据（v1.0.106，顶栏「功能菜单 → 修改密码」用）。
    /// 只写 Username / Password 两个键，别的激活信息一律不碰
    /// （MergeSave 是按键递归合并的，不会把 Url / Token 冲掉）。
    /// </summary>
    public static void SaveBackendCredential(string username, string password)
    {
        Backend.Username = (username ?? "").Trim();
        Backend.Password = password ?? "";

        MergeSave(new Dictionary<string, object?>
        {
            ["Backend"] = new Dictionary<string, object?>
            {
                ["Username"] = Backend.Username,
                ["Password"] = Backend.Password,
            }
        });
    }

    /// <summary>
    /// 只换令牌、其余一概不动（v1.0.105，令牌自动续期专用）。
    ///
    /// 为什么要单独一个方法：续期是**后台线程**在干，调用时刻与激活时隔了可能好几天。
    /// 若复用 <see cref="SaveActivation"/>，就必须把 shopName / deviceNo / shopCode
    /// 重新传一遍——而续期时手上只有令牌，任一参数传空都会把装机时配好的值抹掉
    /// （比如 WarehouseId 若被按缺省重写，多仓库门店的流水会记到错的仓库去）。
    /// 所以这里只动 Token 一个字段。
    /// </summary>
    public static void SaveToken(string token)
    {
        var t = (token ?? "").Trim();
        if (t.Length == 0) return;
        Backend.Token = t;
        MergeSave(new Dictionary<string, object?>
        {
            ["Backend"] = new Dictionary<string, object?> { ["Token"] = t }
        });
    }

    /// <summary>
    /// 只改「这台机归哪家店」（v1.0.05）。
    /// 场景：老板在后台新开了分店，收银台不用重新激活，在「门店绑定」里填一次编码就行。
    /// 门店名 / 类型由后台接口回填，这里负责存盘 + 更新内存。
    /// </summary>
    public static void SaveShopBinding(string shopCode, string shopName, string shopType = "")
    {
        var code = (shopCode ?? "").Trim();
        var name = (shopName ?? "").Trim();
        var type = (shopType ?? "").Trim();
        // 换了一家店 → 三项都以新店为准（新店「未分类」也要能清掉旧类型）；
        // 同一家店只更新后台这次真的带回来的字段，避免被空值覆盖。
        var switching = code.Length > 0 && !string.Equals(code, (Backend.ShopCode ?? "").Trim(), StringComparison.Ordinal);

        if (code.Length > 0)
        {
            Backend.ShopCode = code;
            if (switching || name.Length > 0) Backend.ShopName = name;
            if (switching || type.Length > 0) Backend.ShopType = type;
        }
        else if (name.Length > 0)
        {
            // 后台没回编码（老后台 / 还没绑）：保留本机已有的编码，只更新店名
            Backend.ShopName = name;
            if (type.Length > 0) Backend.ShopType = type;
        }

        MergeSave(new Dictionary<string, object?>
        {
            ["Backend"] = new Dictionary<string, object?>
            {
                ["Url"] = Backend.Url ?? "",
                ["ApiKey"] = Backend.ApiKey ?? "",
                ["Token"] = Backend.Token ?? "",
                ["ShopCode"] = Backend.ShopCode ?? "",
                ["ShopName"] = Backend.ShopName ?? "",
                ["ShopType"] = Backend.ShopType ?? "",
                ["DeviceNo"] = Backend.DeviceNo ?? "",
                ["Offline"] = Backend.Offline,
                ["ActivatedAt"] = Backend.ActivatedAt ?? "",
            }
        });
    }

    /* 2026-12-26 需求方定规：**没有配置就不许登录**。
       原来的 SaveOffline()（装机向导里的「暂不连接，仅本机使用」）已删除 ——
       它把 Offline 置位后，一台没连过后台的机器也能进登录页、用本机账号进去收银，
       收的全是本机测试数据，正是这次要清掉的东西。老配置里残留的 "Offline": true
       在启动时会被强制改回 false（见静态构造），所以老机器升级上来会老老实实走一次向导。 */

    /// <summary>
    /// 保存连锁式初始化（v1.2.1）的结果：商户号 + 门店编号 + POS机号 → 设备令牌。
    /// 同 <see cref="SaveActivation"/>，额外持久化 TenantNo / PosNo，
    /// 之后所有后台请求都会带商户号上下文（见 BackendAuth）。
    /// </summary>
    public static void SaveTenantActivation(string url, string token, string tenantNo, string posNo,
        string shopName = "", string deviceNo = "", string shopCode = "", string shopType = "")
    {
        Backend.Url = (url ?? "").Trim().TrimEnd('/');
        Backend.Token = (token ?? "").Trim();
        Backend.ApiKey = "";
        Backend.TenantNo = (tenantNo ?? "").Trim();
        Backend.PosNo = (posNo ?? "").Trim();
        Backend.ShopName = shopName ?? "";
        Backend.DeviceNo = deviceNo ?? "";
        var newCode = (shopCode ?? "").Trim();
        if (newCode.Length > 0) Backend.ShopCode = newCode;
        var newType = (shopType ?? "").Trim();
        if (newType.Length > 0 || newCode.Length > 0) Backend.ShopType = newType;
        Backend.Offline = false;
        Backend.ActivatedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");

        MergeSave(new Dictionary<string, object?>
        {
            ["Backend"] = new Dictionary<string, object?>
            {
                ["Url"] = Backend.Url,
                ["ApiKey"] = "",
                ["Token"] = Backend.Token,
                ["ShopName"] = Backend.ShopName,
                ["DeviceNo"] = Backend.DeviceNo,
                ["ShopCode"] = Backend.ShopCode,
                ["ShopType"] = Backend.ShopType,
                ["TenantNo"] = Backend.TenantNo,
                ["PosNo"] = Backend.PosNo,
                ["Offline"] = false,
                ["ActivatedAt"] = Backend.ActivatedAt,
            }
        });
    }

    /// <summary>把几项配置合并进用户级 appsettings.json（不动文件里其它内容）。</summary>
    private static void MergeSave(Dictionary<string, object?> patch)
    {
        try
        {
            var path = UserConfigPath;
            if (string.IsNullOrEmpty(path)) return;

            var root = new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase);
            if (File.Exists(path))
            {
                try
                {
                    var existing = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(File.ReadAllText(path));
                    if (existing != null)
                        foreach (var kv in existing) root[kv.Key] = kv.Value;
                }
                catch { /* 文件坏了就整体重写 */ }
            }

            foreach (var kv in patch) MergeInto(root, kv.Key, kv.Value);

            var text = JsonSerializer.Serialize(root, new JsonSerializerOptions
            {
                WriteIndented = true,
                Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
            });
            File.WriteAllText(path, text, Encoding.UTF8);
        }
        catch
        {
            // 存不下就算了：配置写不进去不该挡住开张（重启后会再弹一次初始化）
        }
    }

    /// <summary>
    /// 合并单个键；值是字典时<b>递归合并</b>，而不是整段替换。
    ///
    /// ★ 这是 2026-10-14 修令牌续期时踩出来的坑，务必记住：
    ///   原来的 MergeSave 只合并顶层，于是 <c>["Backend"] = new { Token = t }</c>
    ///   会把整个 Backend 段（Url / WarehouseId / ShopCode / Username…）**全部冲掉**。
    ///   表现是「续期成功后重启，后台地址和出货仓库全空了」——
    ///   比原来的令牌过期严重得多：多仓库门店的流水会记到错的仓库，收银机直接连不上后台。
    ///
    ///   老代码没暴露是因为所有调用点都恰好传了完整的 Backend 段，一段覆盖一段看着没问题；
    ///   一旦有人只想改其中一个字段（SaveToken 就是），立刻炸。
    ///   所以规则是：**patch 里字典值按键合并，标量值直接覆盖。**
    /// </summary>
    private static void MergeInto(Dictionary<string, object?> target, string key, object? value)
    {
        if (value is Dictionary<string, object?> sub && target.TryGetValue(key, out var exist))
        {
            // 原值可能是 JsonElement（从磁盘读来的），先拍平成普通字典再逐键合并
            var baseDict = AsDict(exist);
            foreach (var kv in sub) MergeInto(baseDict, kv.Key, kv.Value);
            target[key] = baseDict;
            return;
        }
        target[key] = value;
    }

    /// <summary>把 object（JsonElement / Dictionary）统一拍平成 Dictionary&lt;string, object?&gt;。</summary>
    private static Dictionary<string, object?> AsDict(object? v)
    {
        var d = new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase);
        if (v is Dictionary<string, object?> dd)
        {
            foreach (var kv in dd) d[kv.Key] = kv.Value;
            return d;
        }
        if (v is JsonElement je && je.ValueKind == JsonValueKind.Object)
        {
            // 注意 EnumerateObject() 给的是 JsonProperty（成员是 .Name），不是 KeyValuePair
            foreach (var prop in je.EnumerateObject())
                d[prop.Name] = prop.Value.ValueKind == JsonValueKind.Object
                                  || prop.Value.ValueKind == JsonValueKind.Array
                    ? (object?)prop.Value.Clone()
                    : (prop.Value.ValueKind == JsonValueKind.String
                        ? prop.Value.GetString()
                        : (object?)prop.Value);
            return d;
        }
        return d;
    }

    static AppConfig()
    {
        var hit = new List<string>();
        foreach (var path in ConfigPaths())
        {
            try
            {
                if (!File.Exists(path)) continue;
                using var doc = JsonDocument.Parse(File.ReadAllText(path));
                Apply(doc.RootElement);
                hit.Add(path);
            }
            catch
            {
                // 单个文件坏了就跳过，继续吃下一份，别让配置问题挡住开张
            }
        }
        LoadedFrom = hit.Count > 0 ? string.Join(" ; ", hit) : "(没找到 appsettings.json，用的是内置默认值)";

        // 2026-12-26：老配置升级上来没有 SetupDone 这个键（是这次新加的），
        // 但人家机器上地址、门店、令牌、店名都齐 —— 那是**已经装好机**的店，
        // 不能因为少一个标记就把全店拦在初始化界面重填一遍。
        // 判据：地址 + 门店编号 + （令牌或门店名）三者齐 = 认它配过。
        if (!Backend.SetupDone
            && (Backend.Url ?? "").Trim().Length > 0
            && (Backend.ShopCode ?? "").Trim().Length > 0
            && ((Backend.Token ?? "").Trim().Length > 0 || (Backend.ShopName ?? "").Trim().Length > 0))
        {
            Backend.SetupDone = true;
            try { MergeSave(new Dictionary<string, object?> { ["Backend"] = new Dictionary<string, object?> { ["SetupDone"] = true } }); } catch { }
        }

        // 2026-12-26：老版本选了「仅本机使用」的机器，配置里留着 Offline=true。
        // 这条路已经关死（收银台必须连后台），这里统一改回 false ——
        // 配合 Initialized 的新判据，它下次启动会重新走一遍装机向导。
        if (Backend.Offline)
        {
            Backend.Offline = false;
            // 顺手把文件里那个 true 抹掉：否则每台机每次启动都要再纠正一遍，
            // 而且装机的人打开配置文件会以为「仅本机模式」还在。
            try { MergeSave(new Dictionary<string, object?> { ["Backend"] = new Dictionary<string, object?> { ["Offline"] = false } }); } catch { }
        }

        // 2026-12-26：老配置里还留着明文账号密码（当年断网兜底用的 1001/100100）。
        // 现在登录只认后台，这两项再也不读了 —— 留在盘上就是白送一个明文口令，直接清掉。
        if (((Backend.Username ?? "").Length > 0) || ((Backend.Password ?? "").Length > 0))
        {
            Backend.Username = "";
            Backend.Password = "";
            try { MergeSave(new Dictionary<string, object?> { ["Backend"] = new Dictionary<string, object?> { ["Username"] = "", ["Password"] = "" } }); } catch { }
        }
    }

    /// <summary>
    /// 配置文件的查找顺序（后读的覆盖先读的）。
    ///
    /// 为什么不能只写 "appsettings.json"：那是相对【当前工作目录】的，
    /// 而快捷方式的「起始位置」一改（比如指到桌面），配置就读不到了 —— 表现是
    /// 后台地址/密钥神秘失效、订单只在本机攒着不上传，非常难查。
    /// 所以这里固定按绝对路径找，跟工作目录彻底脱钩。
    ///
    ///   1) exe 所在目录：随安装包自带的那份，日常改这个就够了
    ///   2) 当前工作目录：兼容老部署
    ///   3) %LOCALAPPDATA%\MiLiCashier\appsettings.json：程序装在 Program Files（不可写）时，
    ///      把需要改的几项丢在这里即可，不用动安装目录
    /// </summary>
    private static IEnumerable<string> ConfigPaths()
    {
        var list = new List<string>();
        try { list.Add(Path.Combine(AppContext.BaseDirectory, "appsettings.json")); } catch { }
        list.Add("appsettings.json");
        try
        {
            var dir = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (!string.IsNullOrEmpty(dir))
                list.Add(Path.Combine(dir, "MiLiCashier", "appsettings.json"));
        }
        catch { }
        return list;
    }

    /// <summary>把一份配置文档合并进当前配置（后面读到的同名项覆盖前面的）。</summary>
    private static void Apply(JsonElement doc)
    {
        if (doc.TryGetProperty("UseMock", out var m) && m.ValueKind != JsonValueKind.Null) UseMock = m.GetBoolean();
        if (doc.TryGetProperty("JuCaiFu", out var j) && j.ValueKind == JsonValueKind.Object)
        {
            JuCaiFu = JsonSerializer.Deserialize<JuCaiFuConfig>(j.GetRawText()) ?? JuCaiFu;
            // 老配置文件里可能写着错网关（历史版本网关是可手填的），读到就按商户号纠正，
            // 免得升级后还照旧打测试网关/错地址（见 FixedJuCaiGateway）。
            JuCaiFu.Gateway = FixedJuCaiGateway(JuCaiFu.MchNo);
            // 文件里写死了**正式**商户号 = 这台机由门店/装机师傅配过。
            // v1.2.7：出厂测试凭证不算（见 IsTestConfig）。
            // v1.3.0（需求方）：这个标记不再决定后台能不能覆盖 —— 改为看 「使用本机参数」开关（JuCaiFuUseLocal）。
            if (!string.IsNullOrWhiteSpace(JuCaiFu.MchNo) && !IsTestConfig(JuCaiFu)) JuCaiFuPinnedLocal = true;
        }
        if (doc.TryGetProperty("JuCaiFuUseLocal", out var jl) && jl.ValueKind != JsonValueKind.Null)
            JuCaiFuUseLocal = jl.GetBoolean();
        if (doc.TryGetProperty("RecordPay", out var rp) && rp.ValueKind == JsonValueKind.Object)
            RecordPay = JsonSerializer.Deserialize<RecordPayConfig>(rp.GetRawText()) ?? RecordPay;
        if (doc.TryGetProperty("Payment", out var p) && p.ValueKind == JsonValueKind.Object)
            Payment = JsonSerializer.Deserialize<PaymentConfig>(p.GetRawText()) ?? Payment;
        if (doc.TryGetProperty("MemberSource", out var ms) && ms.ValueKind == JsonValueKind.String)
            MemberSource = ms.GetString() ?? MemberSource;
        if (doc.TryGetProperty("Backend", out var b) && b.ValueKind == JsonValueKind.Object)
            Backend = JsonSerializer.Deserialize<BackendConfig>(b.GetRawText()) ?? Backend;
        if (doc.TryGetProperty("Login", out var lg) && lg.ValueKind == JsonValueKind.Object)
            Login = JsonSerializer.Deserialize<LoginConfig>(lg.GetRawText()) ?? Login;
        if (doc.TryGetProperty("Update", out var up) && up.ValueKind == JsonValueKind.Object)
            Update = JsonSerializer.Deserialize<UpdatePref>(up.GetRawText()) ?? Update;
    }
}

/// <summary>
/// v1.0.19：微信 / 支付宝「记录收款码」开关（本机级）。
///
/// 这两个方式**不接支付通道**：顾客扫店里自己的收款码/码牌，钱直接进商家账户，
/// 收银台只负责把这笔钱记进账里。默认关 —— 不勾时结算页不出现这两格，
/// 想用必须在「设置 → 移动支付」里手动打开。
/// </summary>
public class RecordPayConfig
{
    public bool WeChat { get; set; }
    public bool AliPay { get; set; }
}

/// <summary>巨彩付聚合支付配置（微信/支付宝/银联统一经此通道）。字段名对齐真实 API。
/// 默认值预填文档公开测试凭证，作为文件缺失时的兜底——保证程序开箱即走真实通道。上线务必替换为正式参数。</summary>
public class JuCaiFuConfig
{
    public string MchNo { get; set; } = "MCH_I293975931";  // 商户号 mchNo（测试）
    public string AppId { get; set; } = "MCH_A698612520"; // 应用 id appId（测试）
    public string TermId { get; set; } = "88888888";      // 终端号 termId（无真实终端统一填 88888888）
    public string Key { get; set; } = "d0194c1024f180065d2434fa8b6a2f82"; // MD5 签名密钥 key（测试）
    /// <summary>
    /// 巨彩付网关。默认给测试网关（出厂带的是文档测试商户号，配套的只能是测试网关）；
    /// 一旦商户号换成真实签约的，加载/保存/后台下发三处都会按商户号把它纠正成正式网关，
    /// 界面也不再允许手填（见 <see cref="AppConfig.FixedJuCaiGateway"/>）。
    /// </summary>
    public string Gateway { get; set; } = AppConfig.JuCaiGatewayTest;
    public string NotifyUrl { get; set; } = "";           // 异步回调地址（主扫用；被扫无回调）
    public string ChannelNo { get; set; } = "A007";       // 渠道号 businessSource（联系对接人员获取）
}

/// <summary>直连支付（微信 V3 等）配置，预留。</summary>
public class PaymentConfig
{
    public string MerchantId { get; set; } = "";
    public string ApiKey { get; set; } = "";
    public string AppId { get; set; } = "";
    public string MchId { get; set; } = "";
    public string CertSerialNo { get; set; } = "";
    public string PrivateKeyPath { get; set; } = "";
    public string ApiV3Key { get; set; } = "";
    public string BaseUrl { get; set; } = "";
}

/// <summary>
/// 后台（米粒掌柜收银台后台）连接配置。
///
/// ⚠️ v83 起 Url / ApiKey **默认留空** —— 第一次启动会弹「初始化」界面，
///    由装机的人填网址和后台管理员账号激活，拿到设备令牌后写进用户级配置。
///    这样换电脑、换服务器域名都不用再改代码或配置文件。
///    留空是**故意的**：写了默认值就永远弹不出初始化界面，换域名时又会变成"得改文件"。
/// </summary>
public class BackendConfig
{
    /// <summary>后台地址。只写到域名（如 https://pos.你的域名.cn），也可以带子目录（https://域名/pos），不要带 /api。</summary>
    public string Url { get; set; } = "";

    /// <summary>共享接口密钥（旧方式，装后台时生成的那把）。有令牌时不用它。</summary>
    public string ApiKey { get; set; } = "";

    /// <summary>设备令牌：一机一码，初始化激活时后台下发。日常装机都用这个。</summary>
    public string Token { get; set; } = "";

    /// <summary>激活时后台返回的门店名（界面上可显示）。</summary>
    public string ShopName { get; set; } = "";

    /// <summary>
    /// 门店编码（v1.0.05）：收银台上填的、或在激活时一起提交的那个编码（纯数字）。
    /// 后台按它把这台机的销售流水 / 交班记录归到对应门店。
    /// 每次登录都会带上去，所以在后台改了归属也能自己纠回来。
    /// </summary>
    public string ShopCode { get; set; } = "";

    /// <summary>门店类型名（直营店 / 加盟店…），后台回填，仅用于界面展示。</summary>
    public string ShopType { get; set; } = "";

    /// <summary>激活时上报的设备号（默认机器名）。</summary>
    public string DeviceNo { get; set; } = "";

    /// <summary>商户号（v1.2.1 连锁式初始化）：总部下发，形如 100000。第一步初始化时绑定。</summary>
    public string TenantNo { get; set; } = "";

    /// <summary>POS 机号（v1.2.1）：3 位数字，自动生成或手动填写，同一门店下唯一。</summary>
    public string PosNo { get; set; } = "";

    /// <summary>用户选了「仅本机使用」：不连后台（订单暂不上报，之后再激活）。</summary>
    public bool Offline { get; set; }

    /// <summary>
    /// 装机向导走过了（v1.0.13）。
    ///
    /// 新流程里向导只填「后台地址 + 门店编号」，这一刻还**没有令牌**（令牌要等登录页用账号密码换）。
    /// 若仍按「有令牌才算初始化过」来判断，下次开机又会弹一遍向导 —— 装机师傅会以为没保存。
    /// 所以单独记一个 SetupDone：向导一确认就置位，之后开机直接进登录页。
    /// </summary>
    public bool SetupDone { get; set; }

    /// <summary>
    /// 出货仓库 id（SupermarketERP 结算 /api/pos/checkout 必填）。
    /// ERP 的仓库概念在米粒后台没有对应，这里单独存一份，默认 1；
    /// 多仓库门店请在激活后于本机 appsettings.json 的 Backend.WarehouseId 改成实际仓库 id。
    /// </summary>
    public int WarehouseId { get; set; } = 1;

    /// <summary>
    /// 本机所属门店主键（后台 store.id，v1.0.20 新增）。
    ///
    /// 为什么必须有：订单上报时若不指定门店，后台按「登录账号所在门店」记账 ——
    /// 用总部账号（admin）登录收银台，整天的门店销售会全挂到「总部 000」上，
    /// 门店账号在后台"前台销售流水"里按本店过滤，一笔都看不到（2026-12-18 实测）。
    /// 装机检测（/api/pos/setup/probe）按门店编码返回 store_id，落在这里，随每单上报。
    /// </summary>
    public int StoreId { get; set; }

    /// <summary>激活时间（排障用）。</summary>
    public string ActivatedAt { get; set; } = "";

    /// <summary>
    /// 激活时填的后台账号（v1.0.105 新增）：<b>仅用于令牌自动续期</b>。
    /// ERP 的令牌只有 12 小时有效期，收银台又是全天开机的，必须能自己换新令牌，
    /// 否则装机第二天起商品同步 / 订单上报全线401 且不会自愈。
    /// </summary>
    public string Username { get; set; } = "";

    /// <summary>
    /// 激活时填的后台密码（v1.0.105 新增），明文存本机配置文件，只用于自动续期。
    ///
    /// 为什么可以明文：这是<b>装机人员自己配的收银机配置文件</b>，与 ERP 里sys_user 的口令
    /// 本来就是同一个东西，机器上还有本地兜底账号也是明文（Login.Password）。
    /// 不想留的话把它清空即可 —— 续期会退化为「提示重新激活」，不会静默失败。
    /// </summary>
    public string Password { get; set; } = "";

    /// <summary>
    /// 多商户 SAAS 租户编码（v1.0.130，ERP 迁移 127 起生效）：
    /// 登录 /api/auth/login 时作为 tenant_code 带上，令牌即绑定该商户
    /// （服务端 auth 钩子按它回填租户上下文、校验状态与到期，欠费秒停）。
    ///
    /// 留空 = 默认商户 —— 单店部署 / 升级窗口期的老后台，行为与从前完全一致。
    /// 多商户部署时在 appsettings.json 的 Backend.TenantCode 填平台给的编码
    /// （与 Backend.WarehouseId 一样是装机级配置，改完重启生效）。
    ///
    /// ⚠️ 与 <see cref="TenantNo"/> 不是一回事：TenantNo 是连锁总部分发的
    ///    商户号（v1.2.1 的老概念），TenantCode 是 SAAS 租户的登录编码，两套体系。
    /// </summary>
    public string TenantCode { get; set; } = "";

}

/// <summary>在线升级的用户偏好（v85）。IgnoreVersion = 点过「忽略此版本」的那个版本号，之后该版本不再提示。</summary>
public class UpdatePref
{
    public string IgnoreVersion { get; set; } = "";

    /// <summary>v1.7.4：勾了「以后有新版本自动升级，不再询问」→ 启动时直接静默装，不弹窗。</summary>
    public bool AutoUpdate { get; set; }
}
