using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 收银台登录校验（v76 新增，2026-12-26 改成只认后台）。
///
/// 策略：**只认后台**。账号一律由后台「门店与员工 → 收银员账号」维护，
///   好处是后台能远程改密码、能停用账号，也便于知道"哪台机、谁在用"。
///
/// ⚠️ 原来还有一条"官网连不上就回退本机账号"的兜底（出厂 1001/1001），已删除：
///   它让一台没连后台的机器也能进去收本机测试数据，装机的以为通了、老板以为在正经做生意。
///   现在连不上后台就明确报错，让操作员去查网络或点「服务器设置」——
///   宁可登录时卡住，也不要拿一份假数据开一整天张。
///
/// 账号密码不再落盘（appsettings.json 的 Login 段只剩 AuthCode）。
/// </summary>
public static class LoginService
{
    //★ v1.0.106 门店名取不到就显示错的根因之一：HttpClient 默认会读系统/环境代理
    //   （HTTP_PROXY、WinINET 代理设置）。收银台连的是门店内网后台，一旦被代理接管，
    //   请求根本到不了后台，代理却可能回一段缓存的 JSON——于是门店名变成了代理里的旧值。
    //   这里显式关掉代理，后台地址一律直连。
    private static readonly HttpClient Http = new(new HttpClientHandler { UseProxy = false })
    {
        Timeout = TimeSpan.FromSeconds(8)
    };

    /// <summary>登录结果。</summary>
    public sealed class Result
    {
        public bool Ok { get; init; }
        /// <summary>给用户看的提示（失败原因 / 成功欢迎语）。</summary>
        public string Message { get; init; } = "";
        /// <summary>本次是走官网还是走本机兜底（用于日志/排障）。</summary>
        public string Source { get; init; } = "";
        /// <summary>账号在后台的角色/门店名（官网返回时带上，界面上可显示）。</summary>
        public string DisplayName { get; init; } = "";

        // ---------------- v1.0.05：门店归属 ----------------

        /// <summary>后台认定的门店名（返回空表示后台没绑门店 / 老后台）。</summary>
        public string ShopName { get; init; } = "";

        /// <summary>门店编码（纯数字）。</summary>
        public string ShopCode { get; init; } = "";

        /// <summary>门店类型名（直营店 / 加盟店…）。</summary>
        public string ShopType { get; init; } = "";

        // ---------------- v79：工号 / 角色 / 权限 ----------------

        /// <summary>工号（官网返回；本机兜底时等于账号名）。</summary>
        public string Code { get; init; } = "";

        /// <summary>角色：admin 管理员 / cashier 收银员。
        /// ⚠️ 默认值是 admin —— 本机兜底账号是装机人员用的，按管理员处理。</summary>
        public string Role { get; init; } = "admin";

        /// <summary>角色中文名（状态栏显示用）。</summary>
        public string RoleName { get; init; } = "管理员";

        /// <summary>该角色的权限表（收银台按它控制按钮可用性）。</summary>
        public CashierPerms Perms { get; init; } = CashierPerms.Admin();
    }

    /// <summary>
    /// 校验账号密码 —— **只认后台**（2026-12-26 需求方定规）。
    ///
    /// 以前这里有两级兜底：后台连不上就比对本机 appsettings.json 的 Login 段，
    /// 默认值还是 1001/1001。结果是一台什么都没配的机器，输 1001 就能进收银台，
    /// 收的全是本机测试数据 —— 装机的以为连上后台了，老板以为在正经做生意。
    /// 这条兜底已整体删除：
    ///   · 连不上后台 → 直接报错，并提示去「服务器设置」检查地址；
    ///   · 后台明确回「账号或密码不正确」→ 原样回给操作员，不再拿本机账号放行；
    ///   · 想开张，先把服务器地址/门店编号配好、账号在后台建好，缺一样都进不去。
    ///
    /// ⚠️ 收银台是门店的生产工具，宁可登录时卡住让人去修配置，
    ///    也不能让人对着一份"看起来能收钱、其实没连后台"的数据干一整天。
    /// </summary>
    public static async Task<Result> VerifyAsync(string user, string password)
    {
        user = (user ?? "").Trim();
        password = password ?? "";

        if (user.Length == 0 || password.Length == 0)
            return new Result { Ok = false, Message = "请输入账号和密码" };

        // 后台优先，也是唯一通道：能连上就以后台答复为准（含"账号密码错"的硬拦）
        var remote = await TryRemoteAsync(user, password).ConfigureAwait(false);
        if (remote != null)
            return remote;

        // 连不上后台：不给本机兜底，直接告诉操作员去修哪儿
        var url = (MiLiCashier.Data.BackendAuth.BaseUrl ?? "").Trim();
        return new Result
        {
            Ok = false,
            Source = "官网",
            Message = url.Length == 0
                ? "还没有配置服务器地址。\n请点下方「服务器设置」，填好服务器地址和门店编号，检测通过后再登录。"
                : "连不上服务器（" + url + "）。\n请检查网络、确认后台已启动；地址填错了就点下方「服务器设置」重填。"
        };
    }

    /// <summary>官网校验（v2：走 SupermarketERP /api/auth/login 拿 JWT）。
    /// 返回 null = 连不上（需要走兜底）；返回 Result = 后台给了明确答复（含"账号或密码不正确"这类硬拦）。</summary>
    private static async Task<Result?> TryRemoteAsync(string user, string password)
    {
        try
        {
            var baseUrl = MiLiCashier.Data.BackendAuth.BaseUrl;
            if (baseUrl.Length == 0) return null;

            // ★ v1.0.13（装机向导改版）：**不能再要求"已有令牌"才去后台验账号**。
            //   新流程里向导只存「后台地址 + 门店编号」，令牌要等这次登录成功才拿到 ——
            //   若还按 BackendAuth.Configured（= 地址 + 令牌）判断，第一次登录会跳过后台、
            //   只对本机兜底账号，后台配的收银员根本进不来。
            //   只有用户明确选了「仅本机使用」才真的不连后台。
            if (AppConfig.Backend.Offline) return null;

            // ★ v1.0.130 多商户 SAAS：带上租户编码（留空 = 默认商户，老后台也会忽略这个字段）。
            //   服务端按它把令牌绑到对应商户，并校验商户状态/到期（欠费秒停）。
            var payload = JsonSerializer.Serialize(new
            {
                username = (user ?? "").Trim(),
                password = password ?? "",
                tenant_code = (AppConfig.Backend.TenantCode ?? "").Trim()
            });

            using var req = new HttpRequestMessage(HttpMethod.Post, baseUrl + "/api/auth/login");
            req.Content = new StringContent(payload, Encoding.UTF8, "application/json");

            var resp = await Http.SendAsync(req).ConfigureAwait(false);
            var txt = await resp.Content.ReadAsStringAsync().ConfigureAwait(false);

            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object ||
                !root.TryGetProperty("code", out var c) || c.GetInt32() != 0)
            {
                // 账号/密码错：ERP 返回 code!=0，msg 给出原因 → 硬拦（不让本机兜底放行，避免错账号也能进）
                var m = root.TryGetProperty("msg", out var mEl) && mEl.ValueKind == JsonValueKind.String
                    ? (mEl.GetString() ?? "") : "连接失败";
                return new Result
                {
                    Ok = false,
                    Message = m.Length > 0 ? m : "账号或密码不正确",
                    Source = "官网"
                };
            }

            var data = root.GetProperty("data");
            var token = data.TryGetProperty("token", out var t) && t.ValueKind == JsonValueKind.String
                ? (t.GetString() ?? "") : "";
            // 零售系统（jsh_pos）的登录返回：realName / roles 都在 data 顶层，
            // roles 是对象数组 [{code:"CASHIER",name:"收银员"}]，不是老 ERP 的字符串数组。
            string realName = data.TryGetProperty("user", out var u) && u.ValueKind == JsonValueKind.Object
                && u.TryGetProperty("realName", out var rn) && rn.ValueKind == JsonValueKind.String
                ? (rn.GetString() ?? "") : "";
            if (realName.Length == 0 && data.TryGetProperty("realName", out var rn2) && rn2.ValueKind == JsonValueKind.String)
                realName = rn2.GetString() ?? "";

            string role = "";
            if (data.TryGetProperty("roles", out var rolesEl) && rolesEl.ValueKind == JsonValueKind.Array && rolesEl.GetArrayLength() > 0)
            {
                var first = rolesEl[0];
                if (first.ValueKind == JsonValueKind.String)
                    role = first.GetString() ?? "";
                else if (first.ValueKind == JsonValueKind.Object && first.TryGetProperty("code", out var rc))
                    role = rc.GetString() ?? "";
            }
            bool isSuperUser = data.TryGetProperty("isSuper", out var isSup) && isSup.ValueKind == JsonValueKind.True;
            isSuperUser = isSuperUser || role == "ADMIN" || role == "SUPER_ADMIN";
            if (role.Length == 0)
                role = data.TryGetProperty("user", out var u2) && u2.ValueKind == JsonValueKind.Object
                    && u2.TryGetProperty("roles", out var rls) && rls.ValueKind == JsonValueKind.Array && rls.GetArrayLength() > 0
                    && rls[0].ValueKind == JsonValueKind.String ? (rls[0].GetString() ?? "CASHIER") : "CASHIER";

            if (token.Length == 0)
                return new Result { Ok = false, Message = "后台没有返回令牌，请确认 SupermarketERP 已正常启动", Source = "官网" };

            // 把网址 + 令牌存进本机配置（复用 SaveActivation，其它模块无需改动）
            // v1.0.105：连账号密码一起存 —— 令牌 12 小时就过期，收银台全天开机，
            // 收银员未必天天走官网登录这条路（常用本机账号直连放行），
            // 不存就没人能换新令牌，订单队列会永久卡住。
            AppConfig.Backend.Username = (user ?? "").Trim();
            AppConfig.Backend.Password = (password ?? "");

            //★ v1.0.106 修「顶栏门店名一直是系统管理员」：
            //   以前这里把 realName（登录人的真实姓名，如"超级管理员"）当门店名存进了
            //   AppConfig.Backend.ShopName，还落盘 —— 于是顶栏、副屏、小票、价签、日志上传
            //   全部显示成登录人姓名。现在门店名只认两个来源：本机激活时填的门店名、
            //   后台系统参数 shop.name（GET /api/shop/support），绝不再拿姓名冒充。
            var shopName = await ResolveShopNameAsync(AppConfig.Backend.ShopName, realName, (user ?? "").Trim(), baseUrl, token).ConfigureAwait(false);

            AppConfig.SaveActivation(baseUrl, token, shopName, BackendActivator.DeviceNo(), "", "");

            // v1.0.20：登录一成功就在后台按门店编码校正「门店主键 + 出货仓」，
            // 不等进收银台——否则用总部账号登录的那台机，先开的单还会记到总部 000。
            try { _ = System.Threading.Tasks.Task.Run(() => BackendActivator.HealStoreBinding()); } catch { }

            bool isAdmin = isSuperUser || role == "admin" || role == "ADMIN" || role == "super_admin";
            bool isManager = role == "STORE_MANAGER" || role == "MANAGER";
            return new Result
            {
                Ok = true,
                Message = "欢迎回来，" + (realName.Length > 0 ? realName : user),
                Source = "官网",
                DisplayName = realName,
                Code = (user ?? "").Trim(),
                Role = isAdmin ? "admin" : (isManager ? "manager" : "cashier"),
                RoleName = isAdmin ? "管理员" : (isManager ? "店长" : "收银员"),
                ShopName = shopName,
                Perms = isAdmin ? CashierPerms.Admin() : (isManager ? CashierPerms.Manager() : CashierPerms.Cashier())
            };
        }
        catch
        {
            // 网络失败 / 接口不存在 / 返回非 JSON —— 一律视为"连不上"，由调用方报错（不再有本机兜底）
            return null;
        }
    }

    /// <summary>SHA256 十六进制（小写）。</summary>
    /// <summary>
    /// 门店名到底该显示什么（v1.0.106）。
    ///
    /// 优先级：
    ///   ① 本机已存的门店名 —— 但如果它**等于登录人姓名或登录账号**，说明是被老bug 污染过的，
    ///      这时不能直接用（那正是"门店名显示成系统管理员"的由来）；
    ///   ② 后台系统参数 shop.name（<c>GET /api/shop/support</c>，ERP 的shop.ts 提供）；
    ///   ③ 都没有 → 返回空串。顶栏会退化成只显示「收银员（工号）」，
    ///      **宁可少显示，也不要显示错的名字**（错名字会印到小票、价签、副屏上）。
    /// </summary>
    public static async Task<string> ResolveShopNameAsync(string stored, string realName, string user, string baseUrl, string token)
    {
        var cur = (stored ?? "").Trim();
        bool polluted = cur.Length > 0
            && (cur.Equals((realName ?? "").Trim(), StringComparison.OrdinalIgnoreCase)
             || cur.Equals((user ?? "").Trim(), StringComparison.OrdinalIgnoreCase));

        if (cur.Length > 0 && !polluted) return cur;

        var fromServer = await FetchShopNameAsync(baseUrl, token).ConfigureAwait(false);
        if (fromServer.Length > 0) return fromServer;

        return string.Empty;
    }

    /// <summary>
    /// 读后台系统参数里的门店名（<c>GET /api/shop/support</c> → <c>data.shop_name</c>）。
    /// 读不到一律返回空串，绝不抛——门店名只是显示，挂了不该影响登录。
    /// </summary>
    public static async Task<string> FetchShopNameAsync(string baseUrl, string token)
    {
        try
        {
            var url = (baseUrl ?? "").Trim().TrimEnd('/');
            if (url.Length == 0) return "";

            using var req = new HttpRequestMessage(HttpMethod.Get, url + "/api/shop/support");
            if (!string.IsNullOrEmpty(token))
                req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);

            using var resp = await Http.SendAsync(req).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode) return "";

            var txt = await resp.Content.ReadAsStringAsync().ConfigureAwait(false);
            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return "";
            if (root.TryGetProperty("code", out var c) && c.ValueKind == JsonValueKind.Number && c.GetInt32() != 0) return "";
            if (!root.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Object) return "";

            return data.TryGetProperty("shop_name", out var sn) && sn.ValueKind == JsonValueKind.String
                ? (sn.GetString() ?? "").Trim()
                : "";
        }
        catch
        {
            return "";
        }
    }

    public static string Sha256Hex(string s)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(s ?? ""));
        var sb = new StringBuilder(bytes.Length * 2);
        foreach (var b in bytes) sb.Append(b.ToString("x2"));
        return sb.ToString();
    }

    // ---------------- 记住账号（只存账号，绝不存密码） ----------------
    private static string RememberPath =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "MiLiCashier", "login.json");

    public static string LoadRememberedUser()
    {
        try
        {
            if (!File.Exists(RememberPath)) return "";
            using var doc = JsonDocument.Parse(File.ReadAllText(RememberPath));
            return doc.RootElement.TryGetProperty("user", out var u) && u.ValueKind == JsonValueKind.String
                ? (u.GetString() ?? "") : "";
        }
        catch { return ""; }
    }

    public static void SaveRememberedUser(string user)
    {
        try
        {
            var dir = Path.GetDirectoryName(RememberPath)!;
            if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(RememberPath,
                JsonSerializer.Serialize(new { user = (user ?? "").Trim() }),
                Encoding.UTF8);
        }
        catch { /* 记住账号失败不影响使用 */ }
    }

    public static void ClearRememberedUser()
    {
        try { if (File.Exists(RememberPath)) File.Delete(RememberPath); } catch { }
    }

    // ---------------- 本机默认账号：已删除（2026-12-26） ----------------
    //  原来这里回显 appsettings.json 的 Login 段（出厂 1001/1001），既预填登录框又当默认提示，
    //  是「输 1001 就进收银台、收的是本机测试数据」的另一半原因。
    //  现在账号一律由后台「门店与员工 → 收银员账号」维护，登录页只回填上次用过的工号（不预填密码）。
}

/// <summary>登录相关配置（appsettings.json 的 Login 段）。
/// 2026-12-26：本机兜底账号（Username / Password / PasswordHash）已整体删除 ——
/// 收银台登录只认后台，配置里再留一套"人人都能进的账号"就是安全漏洞。</summary>
public class LoginConfig
{
    /// <summary>「权限验证」弹窗（AuthDialog，v1.0.45）用的授权码：
    /// 收银员要做没权限的操作时，输入这个码等同管理员放行。
    /// 留空 = 不启用授权码（只能账号密码验证）。装机时可按店设一个。
    /// ⚠️ 别和登录密码设成同一个。</summary>
    public string AuthCode { get; set; } = "";
    /// <summary>客户端版本号，随登录请求上报（便于后台排查）。
    /// ⚠️ 取自 <see cref="BuildInfo.Version"/>，而 BuildInfo 由「版本配置.ini」经 _pack.py 生成
    /// —— 改版本号只改那一个 ini，别再手改这里（手改会和安装包文件名对不上）。</summary>
    public static string ClientVersion => BuildInfo.Version;
}

/// <summary>
/// 当前登录者可用的金额红线（后台「角色权限 → 收银限制」下发）。
/// 口径与后端 auth-context 完全一致：
///   · MaxDiscountRate   允许的最低折扣率(%)：90 = 最多打到 9 折；0 = 不限。
///   · MaxPriceChangeRate 允许的改价幅度(%)：10 = 最多上下浮动 10%；0 = 不允许改价。
///   · AllowBelowCost    允许低于成本价销售。
/// 超线不是直接拒绝，而是弹「权限验证」让店长授权（AuthDialog），授权后照样成交并落日志。
/// </summary>
public sealed class CashierLimits
{
    public decimal MaxDiscountRate { get; set; }
    public decimal MaxPriceChangeRate { get; set; }
    public bool AllowBelowCost { get; set; }

    public static CashierLimits Unlimited() => new() { MaxDiscountRate = 0m, MaxPriceChangeRate = 100m, AllowBelowCost = true };

    /// <summary>折扣率 percent（100=原价，90=9折）是否被打穿下限。</summary>
    public bool DiscountExceeded(decimal percent) => MaxDiscountRate > 0m && percent < MaxDiscountRate;

    /// <summary>改价幅度是否超线。limitPercent=0 表示该角色根本不允许改价。</summary>
    public bool PriceChangeExceeded(decimal origPrice, decimal newPrice)
    {
        if (origPrice <= 0m) return false;
        if (MaxPriceChangeRate <= 0m) return newPrice != origPrice;   // 0 = 不允许改价
        var rate = Math.Abs(origPrice - newPrice) / origPrice * 100m;
        return rate > MaxPriceChangeRate;
    }
}

/// <summary>
/// 收银台权限（键与后台 sys_permission 的 pos:* 一一对应，2026-12-15 起 29 项全量对齐）。
///
/// 后台 /api/pos/perms 下发 perms 数组（button 级细项）+ can_* 布尔（老口径）+ limits（金额红线），
/// 这里逐项映射；**默认一律 false**（安全侧默认）—— 后台没下发 / 老后台不认这些键时，
/// 宁可少开功能，也不能把改价、退货这种会动账的权限误放给收银员。
/// </summary>
public sealed class CashierPerms
{
    // —— 开单 ——
    public bool OpenBill { get; set; } = true;          // pos:sell 开单收款（人人都有）

    // —— 单据行操作 ——
    public bool QtyChange { get; set; }                 // pos:qty 修改数量
    public bool RemoveItem { get; set; }                // pos:item:delete 删除商品行
    public bool CartClear { get; set; }                 // pos:cart:clear 清空购物车
    public bool PriceChange { get; set; }               // pos:price 改价
    public bool Discount { get; set; }                  // pos:discount 打折（总开关）
    public bool DiscountItem { get; set; }              // pos:discount:item 单品折扣
    public bool DiscountOrder { get; set; }             // pos:discount:order 整单折扣
    public bool Rounding { get; set; }                  // pos:rounding 抹零
    public bool Gift { get; set; }                      // pos:gift 赠品/手工赠送

    // —— 单据级 ——
    public bool Hold { get; set; }                      // pos:hold 挂单/取单
    public bool Void { get; set; }                      // pos:void 整单作废
    public bool Refund { get; set; }                    // pos:refund 退款
    public bool RefundAudit { get; set; }               // pos:refund:audit 审核退款
    public bool Points { get; set; }                    // pos:points 积分抵扣
    public bool PointsRedeem { get; set; }              // pos:points:redeem 积分抵现
    public bool Coupon { get; set; }                    // pos:coupon 优惠券核销
    public bool Records { get; set; }                   // pos:order:lookup 单据查询/查单
    public bool OrderRevoke { get; set; }               // pos:order:revoke 已收款撤销

    // —— 价格/成本 ——
    public bool BelowCost { get; set; }                 // pos:price:below-cost 低于成本价销售
    public bool CostView { get; set; }                  // pos:cost:view 查看成本毛利

    // —— 会员 ——
    public bool MemberQuery { get; set; }               // pos:member:query 会员识别查询
    public bool MemberRecharge { get; set; }            // pos:member:recharge 会员充值发卡

    // —— 班次/报表/档案 ——
    public bool ShiftReport { get; set; }               // pos:shift 交班/日结对账（false = 盲交）
    public bool Report { get; set; }                    // pos:report 营业报表
    public bool GoodsCreate { get; set; }               // pos:goods:create 收银台快速建档
    public bool Sync { get; set; }                      // pos:sync 商品/档案同步
    public bool Settings { get; set; }                  // pos:settings 收银设置
    public bool StockView { get; set; }                 // pos:stock:view 库存查询

    /// <summary>金额红线（改价幅度 / 折扣下限 / 低于成本），超线走店长授权。</summary>
    public CashierLimits Limits { get; set; } = new();

    /// <summary>清空挂单授权方式：code=输入授权码，account=输入账号密码，empty=无需授权。</summary>
    public string HoldClearAuthMode { get; set; } = "code";

    public static CashierPerms Admin() => new()
    {
        OpenBill = true,
        QtyChange = true,
        RemoveItem = true,
        CartClear = true,
        PriceChange = true,
        Discount = true,
        DiscountItem = true,
        DiscountOrder = true,
        Rounding = true,
        Gift = true,
        Hold = true,
        Void = true,
        Refund = true,
        RefundAudit = true,
        Points = true,
        PointsRedeem = true,
        Coupon = true,
        Records = true,
        OrderRevoke = true,
        BelowCost = true,
        CostView = true,
        MemberQuery = true,
        MemberRecharge = true,
        ShiftReport = true,
        Report = true,
        GoodsCreate = true,
        Sync = true,
        Settings = true,
        StockView = true,
        Limits = CashierLimits.Unlimited(),
        HoldClearAuthMode = "",
    };

    /// <summary>收银员默认：只能开单收款，其余一律不给（后台下发什么就用什么）。</summary>
    public static CashierPerms Cashier() => new() { OpenBill = true };

    /// <summary>店长：日常经营管理权限全开（与管理员同权，但后台改角色/改配置仍在总部后台做）。</summary>
    public static CashierPerms Manager() => Admin();

    /// <summary>按后台返回的权限字典构造（老 ERP can_* 字典口径）。</summary>
    public static CashierPerms FromDict(Dictionary<string, bool>? d, string? role)
    {
        // 角色是管理员但字典是空的（老后台不返回 perms）→ 按管理员给全权，
        // 否则升级后管理员反而被削权、连设置都进不去。
        if (role == "admin" && (d == null || d.Count == 0)) return Admin();

        var p = new CashierPerms { OpenBill = true };
        if (d == null) return p;

        bool G(string k) => d.TryGetValue(k, out var v) && v;
        p.PriceChange    = G("price_change");
        p.Discount       = G("discount");
        p.DiscountItem   = p.Discount;
        p.DiscountOrder  = p.Discount;
        p.RemoveItem     = G("remove_item");
        p.QtyChange      = G("qty_change");
        p.CartClear      = G("cart_clear");
        p.Refund         = G("refund");
        p.RefundAudit    = G("refund_audit");
        p.Rounding       = G("rounding");
        p.Points         = G("points");
        p.Hold           = G("hold");
        p.Void           = G("void");
        p.CostView       = G("cost_view");
        p.BelowCost      = G("below_cost");
        p.MemberQuery    = G("member_query");
        p.MemberRecharge = G("member_recharge");
        p.Coupon         = G("coupon");
        p.Records        = G("records");
        p.OrderRevoke    = G("order_revoke");
        p.Report         = G("report");
        p.GoodsCreate    = G("goods_create");
        p.Sync           = G("sync");
        p.Settings       = G("settings");
        p.StockView      = G("stock_view");
        // v1.0.78：交班对账。⚠️ 带一个兜底 —— 后台还没升到带 shift_report 的版本时，
        //   返回来的字典里根本没有这个键，管理员不能被这条缺键悄悄削权（一升级管理员反而变盲交）。
        p.ShiftReport    = (role == "admin" && !d.ContainsKey("shift_report")) || G("shift_report");
        return p;
    }

    /// <summary>
    /// 从 /api/pos/perms 响应构造权限对象（2026-12-15 与零售系统 29 项按钮权限全量对齐）。
    ///
    /// 后台下发两组键，两边都认：
    ///   · perms 数组：price_change / discount / discount_item / discount_order / remove_item /
    ///     qty_change / cart_clear / rounding / points / points_redeem / hold / void / refund /
    ///     refund_audit / cost_view / below_cost / gift / member_query / member_recharge /
    ///     coupon / records / order_revoke / shift_report / report / goods_create / sync /
    ///     settings / stock_view
    ///   · can_* 布尔（老 ERP 口径，兼容保留）
    ///   · limits { maxDiscountRate, maxPriceChangeRate, allowBelowCost }
    /// 缺哪个按无权限处理。
    /// </summary>
    public static CashierPerms FromErp(JsonElement el, string role)
    {
        bool F(HashSet<string> s, string k) => s.Contains(k);
        var perms = new HashSet<string>(StringComparer.Ordinal);
        if (el.TryGetProperty("perms", out var permsEl) && permsEl.ValueKind == JsonValueKind.Array)
        {
            foreach (var it in permsEl.EnumerateArray())
                if (it.ValueKind == JsonValueKind.String) perms.Add(it.GetString() ?? "");
        }
        bool B(string k) => el.TryGetProperty(k, out var v) && ((v.ValueKind == JsonValueKind.True) ||
                              (v.ValueKind == JsonValueKind.Number && v.GetInt32() != 0));

        CashierLimits limits;
        try { limits = ParseLimits(el); } catch { limits = new CashierLimits(); }

        // 管理员：接口没明确下发 false 的一律放行（否则升级后管理员反被削权）
        if (role == "admin")
        {
            var a = Admin();
            a.Gift = !el.TryGetProperty("can_gift", out var cg) || !(cg.ValueKind is JsonValueKind.False);
            a.Refund = a.Refund && (!el.TryGetProperty("can_return", out var cr) || !(cr.ValueKind is JsonValueKind.False));
            a.Records = !el.TryGetProperty("can_view_flow", out var cf) || !(cf.ValueKind is JsonValueKind.False);
            a.Limits = limits;
            return a;
        }

        var p = new CashierPerms { OpenBill = true, Limits = limits };
        p.PriceChange    = F(perms, "price_change")    || B("can_price_change");
        p.Discount       = F(perms, "discount")        || F(perms, "discount_item") || F(perms, "discount_order") || B("can_discount");
        p.DiscountItem   = F(perms, "discount_item")   || F(perms, "discount");
        p.DiscountOrder  = F(perms, "discount_order")  || F(perms, "discount");
        p.RemoveItem     = F(perms, "remove_item")     || B("can_remove_item");
        p.QtyChange      = F(perms, "qty_change")      || B("can_qty_change");
        p.CartClear      = F(perms, "cart_clear");
        p.Rounding       = F(perms, "rounding")        || B("can_rounding");
        p.Points         = F(perms, "points")          || B("can_points");
        p.PointsRedeem   = F(perms, "points_redeem")   || F(perms, "points");
        p.Hold           = F(perms, "hold");
        p.Void           = F(perms, "void")            || B("can_void");
        p.Refund         = F(perms, "refund")          || B("can_return");
        p.RefundAudit    = F(perms, "refund_audit");
        p.CostView       = F(perms, "cost_view")       || B("can_cost_view");
        p.BelowCost      = F(perms, "below_cost");
        p.Gift           = F(perms, "gift")            || F(perms, "can_gift") || B("can_gift");
        p.MemberQuery    = F(perms, "member_query");
        p.MemberRecharge = F(perms, "member_recharge") || B("can_member_recharge");
        p.Coupon         = F(perms, "coupon");
        p.Records        = F(perms, "records")         || B("can_view_flow");
        p.OrderRevoke    = F(perms, "order_revoke");
        p.ShiftReport    = F(perms, "shift_report");
        p.Report         = F(perms, "report")          || B("can_report");
        p.GoodsCreate    = F(perms, "goods_create");
        p.Sync           = F(perms, "sync")            || B("can_sync");
        p.Settings       = F(perms, "settings")        || B("can_settings");
        p.StockView      = F(perms, "stock_view");

        // holdClearAuthMode: "code"=授权码 "account"=账号密码 ""=无需授权
        if (el.TryGetProperty("holdClearAuthMode", out var hca) && hca.ValueKind == JsonValueKind.String)
            p.HoldClearAuthMode = hca.GetString() ?? "code";
        return p;
    }

    private static CashierLimits ParseLimits(JsonElement el)
    {
        var l = new CashierLimits();
        if (!el.TryGetProperty("limits", out var lim) || lim.ValueKind != JsonValueKind.Object) return l;
        if (lim.TryGetProperty("maxDiscountRate", out var d) && d.ValueKind == JsonValueKind.Number)
            l.MaxDiscountRate = d.GetDecimal();
        if (lim.TryGetProperty("maxPriceChangeRate", out var pc) && pc.ValueKind == JsonValueKind.Number)
            l.MaxPriceChangeRate = pc.GetDecimal();
        if (lim.TryGetProperty("allowBelowCost", out var ab))
            l.AllowBelowCost = ab.ValueKind == JsonValueKind.True || (ab.ValueKind == JsonValueKind.Number && ab.GetInt32() != 0);
        return l;
    }
}

/// <summary>
/// 当前登录会话（工号 / 姓名 / 角色 / 权限）。
/// 登录成功后由 LoginWindow 写入，主界面读它决定哪些功能能点。
/// 一次运行只有一个登录者，用静态类即可，不必层层传参。
/// </summary>
public static class Session
{
    public static string Code { get; set; } = "";
    public static string Name { get; set; } = "";
    public static string Role { get; set; } = "admin";
    public static string RoleName { get; set; } = "管理员";
    public static string Source { get; set; } = "";
    public static CashierPerms Perms { get; set; } = CashierPerms.Admin();

    /// <summary>显示名（优先姓名，其次工号）。</summary>
    public static string Display => Name.Length > 0 ? Name : Code;

    /// <summary>清空（退出登录时用）。</summary>
    public static void Clear()
    {
        Code = "";
        Name = "";
        Role = "admin";
        RoleName = "管理员";
        Source = "";
        Perms = CashierPerms.Admin();
    }
}
