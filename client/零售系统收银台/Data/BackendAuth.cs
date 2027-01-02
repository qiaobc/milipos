using System;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace MiLiCashier.Data;

/// <summary>
/// 后台请求的统一鉴权与 HTTP 助手（v2：对接 SupermarketERP）。
///
/// 鉴权：SupermarketERP 用 JWT Bearer。收银台首次「初始化」填后台网址 + 管理员账号密码，
/// 走 /api/auth/login 拿到 token，存进 AppConfig.Backend.Token（复用原设备令牌字段），
/// 之后所有请求带 Authorization: Bearer &lt;token&gt;。
///
/// 所有要连后台的地方（登录、商品、会员、订单上报、配置拉取）都走这里，免得漏掉接口。
///
/// 接口地址拼接沿用旧语义：Api("pos/products") → "Url/api/pos/products"，调用方只把
/// 原来的 "products.php?action=sync" 换成 SupermarketERP 的路径即可，其它不用动。
///
/// ★ v1.0.105 令牌自动续期（本类新增的核心能力，务必先读）：
///
///   事故（2026-10-14 实测）：ERP 的 <c>JWT_EXPIRES=12h</c>，而收银台是**全天开机**的设备。
///   原实现里令牌只在「初始化」那一次拿，之后<b>永不刷新</b>；更糟的是收银员日常走的是
///   <b>本机账号直连放行</b>（LoginService.VerifyLocal，不联网），
///   于是 LoginService.TryRemoteAsync 里那条"顺手刷新令牌"的代码路径<b>永远不会被执行</b>。
///   表现：装机后约 12 小时，商品同步 / 订单上报 / 会员查询<b>全线401</b>，
///   UploadQueue 里的单越积越多且<b>永远不会自愈</b>（实测积压 4 单，最老一单重试 6 次）。
///
///   现在令牌生命周期由本类统一托管：
///     · <see cref="TokenExpired"/> —— 本地解 JWT 的 exp，<b>不联网</b>就能判过期，
///       提前 5 分钟视为过期（留出请求在路上耗掉的余量）；
///     · <see cref="EnsureFreshToken"/> —— 过期就拿保存的账号密码重登一次并落盘；
///     · <see cref="EnsureFreshTokenOn401"/> —— 兜底：本地判断不可靠时，
///       收到 401 就重登一次并<b>重放原请求</b>一次。
///
///   为什么能重登：激活时把账号密码一并存进 <see cref="AppConfig"/>（见 SaveActivation）
///   —— 这是收银机自己的配置文件、装机人员可控的凭据，与 ERP 的 sys_user 口令是同一个，
///   存明文可接受（就像浏览器保存邮箱密码一样）。不想存的可在配置里留空，
///   此时退化为「令牌过期后提示重新激活」，不会静默失败。
/// </summary>
public static class BackendAuth
{
    //★ v1.0.106 必须关代理：收银台连的是门店内网后台，被系统代理接管会出现
    //   「后台明明开着却连不上」或「读到代理缓存里的旧数据」。一律直连。
    private static readonly HttpClient Http = new(new HttpClientHandler { UseProxy = false })
    {
        Timeout = TimeSpan.FromSeconds(20)
    };

    /// <summary>续期互斥：多线程（定时器 / 收款触发 / 同步）同时发现过期时只让一个去重登。</summary>
    private static int _renewing;

    /// <summary>令牌到期前多少秒就算过期（留出请求在路上的余量）。</summary>
    private const int ExpirySkewSeconds = 300;

    /// <summary>后台地址（已去掉结尾斜杠）。空串 = 还没初始化。</summary>
    public static string BaseUrl => (AppConfig.Backend.Url ?? "").Trim().TrimEnd('/');

    /// <summary>能不能连后台：网址有了且 token 非空。</summary>
    public static bool Configured =>
        BaseUrl.Length > 0 && !string.IsNullOrWhiteSpace(AppConfig.Backend.Token);

    /// <summary>能不能自动续期：有网址，且保存了账号密码（没有就只能等人工重新激活）。</summary>
    public static bool CanRenew =>
        BaseUrl.Length > 0
        && (AppConfig.Backend.Username ?? "").Trim().Length > 0
        && (AppConfig.Backend.Password ?? "").Length > 0;

    /// <summary>给请求挂上 JWT 凭证（SupermarketERP 只认 Bearer）。</summary>
    public static void Apply(HttpRequestMessage req)
    {
        var tok = (AppConfig.Backend.Token ?? "").Trim();
        if (tok.Length > 0)
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tok);

        // ★ 销售流水「来源」靠这个头区分通道：Windows 收银台 / 安卓收款机 / Web 收银台。
        //   不带的话后台只能按 UA 猜（.NET HttpClient 默认不发 UA），会落到默认值。
        req.Headers.TryAddWithoutValidation("X-Client-Source", "windows");
        // ★ 设备号（3 位）：后台拼纯数字单号时用它，多台收银机的单号才不会挤在一起
        req.Headers.TryAddWithoutValidation("X-Device-No", TicketNo.Device3);
    }

    /// <summary>拼后台接口地址（自动补 /api/）。调用方传 "pos/products" → "Url/api/pos/products"。</summary>
    public static string Api(string file) => BaseUrl + "/api/" + file.TrimStart('/');

    // ==================================================================
    //  令牌自动续期
    // ==================================================================

    /// <summary>
    /// 本地判断令牌是否已过期（或即将过期）——<b>不解密不联网</b>，只读 JWT 载荷的 exp。
    ///
    /// 为什么要本地先判：ERP 的鉴权失败返回 401，而令牌没过期时 401 也可能来自别的原因
    /// （账号被停用）。每收一笔单都去试一次登录既慢又可能被风控。
    /// 本地能判的绝大多数情况（就是过期）不必打扰后台。
    ///
    /// 读不出 exp（令牌不是标准三段式 / 被换过格式）时**保守返回 false**：
    /// 让它照常发请求，401 兜底路径（<see cref="EnsureFreshTokenOn401"/>）会接手。
    /// </summary>
    public static bool TokenExpired()
    {
        var t = (AppConfig.Backend.Token ?? "").Trim();
        if (t.Length == 0) return true;
        var exp = ReadJwtExp(t);
        if (exp <= 0) return false;          // 读不出 → 交给 401 兜底
        return DateTimeOffset.UtcNow.ToUnixTimeSeconds() >= (exp - ExpirySkewSeconds);
    }

    /// <summary>令牌到期时刻（本地时间）。读不出返回 null。</summary>
    public static DateTime? TokenExpiresAt()
    {
        var exp = ReadJwtExp((AppConfig.Backend.Token ?? "").Trim());
        return exp > 0 ? DateTimeOffset.FromUnixTimeSeconds(exp).LocalDateTime : (DateTime?)null;
    }

    /// <summary>从 JWT 载荷里取 exp（秒）。非标准三段式 / 无 exp → 0。</summary>
    private static long ReadJwtExp(string jwt)
    {
        var parts = jwt.Split('.');
        if (parts.Length < 2) return 0;
        try
        {
            // base64url → base64：补回被去掉的 '='，把 - _ 换回 + /
            var seg = parts[1].Replace('-', '+').Replace('_', '/');
            switch (seg.Length % 4)
            {
                case 2: seg += "=="; break;
                case 3: seg += "="; break;
                case 1: return 0;             // 长度不合法
            }
            var json = Encoding.UTF8.GetString(Convert.FromBase64String(seg));
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.TryGetProperty("exp", out var e)
                && e.ValueKind == JsonValueKind.Number
                ? e.GetInt64() : 0;
        }
        catch { return 0; }
    }

    /// <summary>
    /// 令牌快过期（or 已过期）就用保存的账号密码重登一次，落盘新令牌。
    /// 返回 true = 令牌可用。
    ///
    /// 并发安全：多路同时发现过期时，靠 <see cref="_renewing"/> 只让一个真去登录，
    /// 其他人等它跑完（最多 20s）后再看结果——避免一轮定时上传把后台打出一串重复登录。
    /// </summary>
    public static bool EnsureFreshToken()
    {
        if (Configured && !TokenExpired()) return true;   // 还新鲜，直接用
        return Renew();
    }

    /// <summary>401 兜底：强制重登一次并返回「是否拿到了新令牌」。</summary>
    public static bool EnsureFreshTokenOn401()
    {
        // 已经是刚续过的还 401 → 多半不是过期（账号停用 / 后端换了密钥），别再无谓重登
        if (!CanRenew) return false;
        return Renew(force: true);
    }

    /// <summary>真的去登录一次并把新令牌落盘。<paramref name="force"/>跳过「还很新鲜」的短路。</summary>
    private static bool Renew(bool force = false)
    {
        if (BaseUrl.Length == 0) return false;
        if (!CanRenew)
        {
            // 没有可用的账号密码：只能靠人工重新激活。如实说出来，别静默失败。
            FileLog.Device("令牌续期", "令牌已过期，但本机没有保存后台账号密码，无法自动续期；"
                + "请到「设置 → 后台连接」重新激活一次");
            return false;
        }
        if (Interlocked.CompareExchange(ref _renewing, 1, 0) != 0)
        {
            // 别的线程正在续：最多等 20 秒（与 Http 超时一致），超了按失败算，下轮再来
            var waited = 0;
            while (Interlocked.CompareExchange(ref _renewing, 0, 0) != 0 && waited < 200)
            {
                Thread.Sleep(100);
                waited += 100;
            }
            return Configured && !TokenExpired();
        }

        try
        {
            if (!force && Configured && !TokenExpired()) return true;

            var user = (AppConfig.Backend.Username ?? "").Trim();
            var pwd = AppConfig.Backend.Password ?? "";
            // ★ v1.0.130 多商户 SAAS：续期登录同样带租户编码（与 LoginService 同口径），
            //   否则续期会退回默认商户、后面所有请求都会 401/串数据。
            var tenantCode = (AppConfig.Backend.TenantCode ?? "").Trim();
            var payload = JsonSerializer.Serialize(new { username = user, password = pwd, tenant_code = tenantCode });

            using var req = new HttpRequestMessage(HttpMethod.Post, BaseUrl + "/api/auth/login");
            req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
            using var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object
                || !root.TryGetProperty("code", out var c) || c.GetInt32() != 0)
            {
                var m = root.TryGetProperty("msg", out var mm) && mm.ValueKind == JsonValueKind.String
                    ? (mm.GetString() ?? "") : "";
                FileLog.Device("令牌续期", "重新登录失败：" + (m.Length > 0 ? m : "后台返回异常"));
                return false;
            }

            var data = root.GetProperty("data");
            var token = data.TryGetProperty("token", out var t) && t.ValueKind == JsonValueKind.String
                ? (t.GetString() ?? "") : "";
            if (token.Length == 0)
            {
                FileLog.Device("令牌续期", "后台没返回新令牌");
                return false;
            }

            // 关键：把账号密码一并存回去（首次激活时已存，这里只是保持同步），
            // 并只换 Token —— 别动 WarehouseId / ShopCode，那些是装机时定的。
            AppConfig.SaveToken(token);
            FileLog.Device("令牌续期", "已自动续期，新令牌有效期至 " + TokenExpiresAt()?.ToString("yyyy-MM-dd HH:mm") ?? "未知");
            return true;
        }
        catch (Exception ex)
        {
            FileLog.Device("令牌续期", "续期异常：" + ex.Message);
            return false;
        }
        finally
        {
            Interlocked.Exchange(ref _renewing, 0);
        }
    }

    // ==================================================================
    //  统一响应解析：SupermarketERP 返回 { code:0, msg, data:{...} }
    // ==================================================================

    /// <summary>后台统一异常：msg 可直接提示用户，Raw 留作排障。</summary>
    public sealed class ApiException : Exception
    {
        public string Raw { get; }
        /// <summary>HTTP 状态码（0 = 没拿到响应，纯网络异常）。401 时调用方通常该续期。</summary>
        public int Status { get; }
        public ApiException(string msg, string raw = "", int status = 0) : base(msg)
        { Raw = raw; Status = status; }
    }

    /// <summary>GET 并解析 data（JsonElement）。非 200 / code!=0 抛 ApiException。</summary>
    public static async Task<JsonElement> GetAsync(string file)
    {
        // 发请求前先看一眼令牌：过期就地续掉，省得白跑一趟拿 401
        if (Configured) EnsureFreshToken();

        using var req = new HttpRequestMessage(HttpMethod.Get, Api(file));
        Apply(req);
        using var resp = await Http.SendAsync(req);
        if ((int)resp.StatusCode == 401 && EnsureFreshTokenOn401())
        {
            // 续期成功 → 原样重放一次（幂等接口，不怕重复）
            resp.Dispose();
            using var retry = new HttpRequestMessage(HttpMethod.Get, Api(file));
            Apply(retry);
            using var resp2 = await Http.SendAsync(retry);
            return await ReadResult(resp2);
        }
        return await ReadResult(resp);
    }

    /// <summary>POST 并解析 data（JsonElement）。</summary>
    public static async Task<JsonElement> PostAsync(string file, object body)
    {
        if (Configured) EnsureFreshToken();

        var json = JsonSerializer.Serialize(body);
        using var req = new HttpRequestMessage(HttpMethod.Post, Api(file));
        Apply(req);
        req.Content = new StringContent(json, Encoding.UTF8, "application/json");
        using var resp = await Http.SendAsync(req);
        if ((int)resp.StatusCode == 401 && EnsureFreshTokenOn401())
        {
            resp.Dispose();
            using var retry = new HttpRequestMessage(HttpMethod.Post, Api(file));
            Apply(retry);
            retry.Content = new StringContent(json, Encoding.UTF8, "application/json");
            using var resp2 = await Http.SendAsync(retry);
            return await ReadResult(resp2);
        }
        return await ReadResult(resp);
    }

    private static async Task<JsonElement> ReadResult(HttpResponseMessage resp)
    {
        var txt = await resp.Content.ReadAsStringAsync();
        var status = (int)resp.StatusCode;
        if (!resp.IsSuccessStatusCode)
            throw new ApiException(
                status == 401 ? "未登录或登录已过期" : "后台返回 " + status, txt, status);
        using var doc = JsonDocument.Parse(txt);
        var root = doc.RootElement;
        if (root.ValueKind != JsonValueKind.Object ||
            !root.TryGetProperty("code", out var c) || c.GetInt32() != 0)
        {
            var m = root.TryGetProperty("msg", out var mm) && mm.ValueKind == JsonValueKind.String
                ? mm.GetString() : "后台返回异常";
            throw new ApiException(m ?? "后台返回异常", txt, status);
        }
        // ★ 必须 Clone()（2026-10-14 修，别删）：
        //   JsonElement 只是指向 doc 内部 UTF-8 缓冲区的一个**视图**，
        //   而 doc 在方法返回时就被 using 释放了 —— 直接 return 出去的元素
        //   一旦被调用方访问就抛 ObjectDisposedException: 'JsonDocument'。
        //   Clone() 拿到的是自带副本、脱离原文档生命周期，才是能安全返回的。
        //   事故：促销试算 (PromoStore.FetchCalc) 拿到 data 后 MapCalc 一读就炸，
        //   异常被 catch 吞掉 → LastCalc 永远为 null → 购物车促销一分不减 →
        //   收银台按原价收款、ERP 按促销价重算，差额被记成「找零」，
        //   报表显示「实收 > 应收」（实测 438 单：收银台 75.50 / ERP 65.55）。
        return root.TryGetProperty("data", out var d) ? d.Clone() : default;
    }
}
