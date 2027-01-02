using System;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;

namespace MiLiCashier.Data;

/// <summary>
/// 初始化激活的网络逻辑（v83）。
///
/// ⚠️ 故意**不依赖 WPF**：这些是要被自动化测试台（_upldtest）直接调用的，
///    掺了窗口代码就没法在控制台里跑。界面只管摆控件，脏活都在这。
///    见 <see cref="SetupWindow"/>。
/// </summary>
public static class BackendActivator
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(12) };

    /// <summary>本机设备号（后台按它建档）。</summary>
    public static string DeviceNo()
    {
        try
        {
            var s = Environment.MachineName ?? "";
            return s.Length > 0 ? s : "POS";
        }
        catch { return "POS"; }
    }

    /// <summary>
    /// 把用户随手填的地址整理成能用的形式：
    ///   没写协议 → 补 https；结尾多写了 / 或 /api → 去掉，免得拼出 /api/api 这种怪地址。
    /// </summary>
    public static string NormalizeUrl(string raw)
    {
        var s = (raw ?? "").Trim();
        if (s.Length == 0) return "";

        if (!s.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
            !s.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            s = "https://" + s;

        s = s.TrimEnd('/');
        foreach (var tail in new[] { "/api", "/index.php", "/login.php", "/install.php" })
        {
            if (s.EndsWith(tail, StringComparison.OrdinalIgnoreCase))
            {
                s = s.Substring(0, s.Length - tail.Length).TrimEnd('/');
                break;
            }
        }
        return s;
    }

    /// <summary>探一下这个网址是否可达（「先测试连接」按钮 / 排障用，v2 对接 SupermarketERP）。
    /// SupermarketERP 没有 ping 接口；能拿到任意 HTTP 响应（含 401/404）即说明「服务器可达」，
    /// 真正的接口/账号校验交给 <see cref="ActivateWithLogin"/>（/api/auth/login）。</summary>
    public static (bool Ok, string Msg) Probe(string url)
    {
        url = NormalizeUrl(url);
        if (url.Length == 0) return (false, "还没填后台网址");

        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            using var resp = Http.Send(req);
            var status = (int)resp.StatusCode;
            // 2xx / 3xx / 401 / 404 都算「服务器在」；只有连不上（异常）才算失败
            return (true, "后台地址可达（HTTP " + status + "），请用账号密码激活进一步验证");
        }
        catch (Exception ex)
        {
            return (false, "连不上：" + ShortMsg(ex));
        }
    }

    /// <summary>装机检测结果（v1.0.13「检测连接」按钮用）。</summary>
    public sealed class SetupProbe
    {
        public bool Ok;
        public string Msg = "";
        public string ShopName = "";
        public string ShopCode = "";
        /// <summary>门店主键（后台 store.id）。上报订单时带上，订单才归到本店而不是"登录账号所在"门店。</summary>
        public int StoreId;
        /// <summary>本店出货仓库（后台 warehouse.id）。0 = 后台没返回，退回本机配置。</summary>
        public int WarehouseId;
        public string WarehouseName = "";
        /// <summary>true = 后台是老版本（没有 /api/pos/setup/probe），只确认了地址可达。</summary>
        public bool Legacy;
    }

    /// <summary>
    /// 装机向导的「检测连接」（v1.0.13）：一次把两件事都验了。
    ///
    ///   ① 后台地址通不通 —— 打 /api/pos/setup/probe；
    ///   ② 门店编号在不在 —— 后台按 store.code 查，查到了把门店名带回来。
    ///
    /// 为什么要验门店编号：装机最容易错的就是这一步（001 写成 01、写成门店 id）。
    /// 等收银员收了一天钱才发现流水记到了别家店，那已经晚了。
    ///
    /// 老后台没有这个接口（HTTP 404）时**不拦装机**：退回只测地址可达，
    /// 提示「门店编号先记在本机」。否则客户用旧后端，装机师傅会被卡在这一步。
    /// </summary>
    public static SetupProbe ProbeSetup(string rawUrl, string shopCode)
    {
        var url = NormalizeUrl(rawUrl);
        if (url.Length == 0) return new SetupProbe { Msg = "请先填后台地址" };

        var code = (shopCode ?? "").Trim();
        if (code.Length == 0) return new SetupProbe { Msg = "请填门店编号（后台「门店档案」里的编码，如 001）" };

        var full = url + "/api/pos/setup/probe?store_code=" + Uri.EscapeDataString(code);
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, full);
            using var resp = Http.Send(req);
            var status = (int)resp.StatusCode;
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            if (status == 404)
            {
                var (reach, msg) = Probe(url);
                return reach
                    ? new SetupProbe
                    {
                        Ok = true,
                        Legacy = true,
                        ShopCode = code,
                        Msg = "地址能连上，但后台版本较早（没有装机检测接口）：门店编号先记在本机，登录后由后台核对"
                    }
                    : new SetupProbe { Msg = msg };
            }
            if (status != 200)
                return new SetupProbe { Msg = "后台返回 HTTP " + status + "，请确认地址写对了（只写到域名，不要带 /api）" };

            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
                return new SetupProbe { Msg = "地址能打开，但返回的不是收银台后台接口" };

            var rc = root.TryGetProperty("code", out var c) && c.ValueKind == JsonValueKind.Number ? c.GetInt32() : -1;
            var rmsg = root.TryGetProperty("msg", out var m) && m.ValueKind == JsonValueKind.String ? (m.GetString() ?? "") : "";
            if (rc != 0)
                return new SetupProbe { Msg = rmsg.Length > 0 ? rmsg : "门店编号校验没通过" };

            if (!root.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Object)
                return new SetupProbe { Msg = "后台没有返回门店信息，请确认后台已升级" };

            string S(string k) => data.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? (v.GetString() ?? "") : "";
            int N(string k) => data.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt32() : 0;

            return new SetupProbe
            {
                Ok = true,
                ShopCode = S("store_code").Length > 0 ? S("store_code") : code,
                ShopName = S("store_name"),
                StoreId = N("store_id"),
                WarehouseId = N("warehouse_id"),
                WarehouseName = S("warehouse_name"),
                Msg = "连接成功"
            };
        }
        catch (JsonException)
        {
            return new SetupProbe { Msg = "地址能打开，但返回的不是收银台后台接口（看看是不是填成了网页后台首页）" };
        }
        catch (Exception ex)
        {
            return new SetupProbe { Msg = "连不上：" + ShortMsg(ex) };
        }
    }

    /// <summary>
    /// 启动时自愈「门店归属 + 出货仓库」（v1.0.20）。
    ///
    /// 老装机（1.0.19 及以前）只存了门店编码，没存 store.id，仓库还写死成 1（总部中心仓），
    /// 于是总部账号登录时订单全挂总部 000、门店库存不动。这里每次启动按门店编码问一次后台
    /// （/api/pos/setup/probe，免登录、只回门店名与仓库），值对不上就写回本机配置。
    /// 全程静默：网络不通/老后台无此接口，一律当没发生，不影响收银。
    /// </summary>
    public static void HealStoreBinding()
    {
        try
        {
            var code = (AppConfig.Backend.ShopCode ?? "").Trim();
            var url = (AppConfig.Backend.Url ?? "").Trim();
            if (code.Length == 0 || url.Length == 0 || AppConfig.Backend.Offline) return;

            var r = ProbeSetup(url, code);
            if (!r.Ok) return;

            var needStore = r.StoreId > 0 && r.StoreId != AppConfig.Backend.StoreId;
            var needWh = r.WarehouseId > 0 && r.WarehouseId != AppConfig.Backend.WarehouseId;
            if (!needStore && !needWh) return;

            AppConfig.SaveSetup(url, code, r.ShopName, "", r.StoreId, r.WarehouseId);
            FileLog.Device("门店归属", "已按后台校正：门店=" + r.ShopName + "(" + r.ShopCode + ") storeId="
                + r.StoreId + " 仓库=" + r.WarehouseId + (r.WarehouseName.Length > 0 ? "（" + r.WarehouseName + "）" : ""));
        }
        catch { }
    }

    /// <summary>激活结果。</summary>
    public sealed class Result
    {        public bool Ok;
        public string Msg = "";
        public string Token = "";
        public string ShopName = "";
        public string ShopCode = "";
        public string ShopType = "";
        public string DeviceNo = "";
    }

    /// <summary>
    /// 用「门店编码 + 门店密钥」换一台机的令牌（v1.0.11 起装机只填这两串，不用管理员账号密码）。
    /// 成功就把网址和令牌存进用户级配置（<see cref="AppConfig.SaveActivation"/>），
    /// 之后所有后台请求都会带上这把令牌（见 BackendAuth）。
    ///
    /// 编码决定这台机归哪家店：之后它的销售流水 / 交班记录都记到那家门店的账上。
    /// 门店密钥在后台「门店与员工 → 门店信息」里，复制粘贴过来即可（总部编码 000，其余 001~999）。
    /// </summary>
    public static Result Activate(string rawUrl, string shopCode, string shopSecret)
    {
        var url = NormalizeUrl(rawUrl);
        if (url.Length == 0) return new Result { Msg = "请先填后台网址" };
        if ((shopCode ?? "").Trim().Length == 0) return new Result { Msg = "请填门店编码" };
        if ((shopSecret ?? "").Trim().Length == 0) return new Result { Msg = "请填门店密钥" };

        var devNo = DeviceNo();
        try
        {
            var payload = JsonSerializer.Serialize(new
            {
                action = "activate",
                shop_code = (shopCode ?? "").Trim(),
                shop_secret = (shopSecret ?? "").Trim().ToUpperInvariant(),
                device_no = devNo,
                device_name = devNo,
                version = LoginConfig.ClientVersion
            });

            using var req = new HttpRequestMessage(HttpMethod.Post, url + "/api/activate.php");
            req.Content = new StringContent(payload, Encoding.UTF8, "application/json");

            using var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
                return new Result { Msg = "后台返回异常，请确认网址指向米粒掌柜收银台后台" };

            bool ok = root.TryGetProperty("ok", out var o) && o.ValueKind == JsonValueKind.True;
            string msg = root.TryGetProperty("msg", out var m) && m.ValueKind == JsonValueKind.String ? (m.GetString() ?? "") : "";
            if (!ok) return new Result { Msg = msg.Length > 0 ? msg : "激活失败" };

            string token = root.TryGetProperty("token", out var t) && t.ValueKind == JsonValueKind.String ? (t.GetString() ?? "") : "";
            string shop = root.TryGetProperty("shop_name", out var s) && s.ValueKind == JsonValueKind.String ? (s.GetString() ?? "") : "";
            string shCode = root.TryGetProperty("shop_code", out var sc) && sc.ValueKind == JsonValueKind.String ? (sc.GetString() ?? "") : "";
            string shType = root.TryGetProperty("shop_type", out var st) && st.ValueKind == JsonValueKind.String ? (st.GetString() ?? "") : "";
            if (token.Length == 0)
                return new Result { Msg = "后台没有返回令牌，请确认后台已升级到 v1.0.0 以上" };

            AppConfig.SaveActivation(url, token, shop, devNo, shCode, shType);
            return new Result { Ok = true, Msg = msg, Token = token, ShopName = shop, ShopCode = shCode, ShopType = shType, DeviceNo = devNo };
        }
        catch (JsonException)
        {
            return new Result { Msg = "网址能打开但返回的不是后台接口，请检查网址是否写到了后台所在目录" };
        }
        catch (Exception ex)
        {
            return new Result { Msg = "连不上后台：" + ShortMsg(ex) };
        }
    }

    /// <summary>
    /// 连锁式初始化（v1.2.1）：商户号 + 门店编号 + POS机号，无需门店密钥。
    ///
    /// 走后台 <c>api/activate.php?action=tenant</c>：
    ///   · 商户号（如 100000）→ 后台查 tenants 总表，决定切到哪个租户库；
    ///   · 门店编号（如 001）→ 租户内查 stores 表；
    ///   · POS机号（3位）→ 自动生成或手动填，后台拼成设备号 商户号-门店号-POS号 建档。
    /// 成功就把网址 / 令牌 / 商户号 / POS号 存进用户级配置
    /// （<see cref="AppConfig.SaveTenantActivation"/>）。
    /// </summary>
    public static Result ActivateTenant(string rawUrl, string tenantNo, string shopCode, string posNo, bool autoPos)
    {
        var url = NormalizeUrl(rawUrl);
        if (url.Length == 0) return new Result { Msg = "请先填后台网址" };
        tenantNo = DigitsOnly(tenantNo);
        shopCode = DigitsOnly(shopCode);
        posNo = DigitsOnly(posNo);
        if (tenantNo.Length < 6) return new Result { Msg = "商户号不对：请输入 6 位数字（如 100000）" };
        if (shopCode.Length == 0) return new Result { Msg = "请填门店编号（3 位数字，如 001）" };

        var devNo = DeviceNo();
        try
        {
            var payload = JsonSerializer.Serialize(new
            {
                action = "tenant",
                tenant_no = tenantNo,
                shop_code = shopCode,
                pos_no = posNo,
                auto_pos = autoPos || posNo.Length == 0,
                device_no = devNo,
                device_name = devNo,
                version = LoginConfig.ClientVersion
            });

            using var req = new HttpRequestMessage(HttpMethod.Post, url + "/api/activate.php");
            req.Content = new StringContent(payload, Encoding.UTF8, "application/json");

            using var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
                return new Result { Msg = "后台返回异常，请确认网址指向米粒掌柜收银台后台" };

            bool ok = root.TryGetProperty("ok", out var o) && o.ValueKind == JsonValueKind.True;
            string msg = root.TryGetProperty("msg", out var m) && m.ValueKind == JsonValueKind.String ? (m.GetString() ?? "") : "";
            if (!ok) return new Result { Msg = msg.Length > 0 ? msg : "初始化失败" };

            string token = root.TryGetProperty("token", out var t) && t.ValueKind == JsonValueKind.String ? (t.GetString() ?? "") : "";
            string ten = root.TryGetProperty("tenant_no", out var tn) && tn.ValueKind == JsonValueKind.String ? (tn.GetString() ?? "") : tenantNo;
            string pos = root.TryGetProperty("pos_no", out var pn) && pn.ValueKind == JsonValueKind.String ? (pn.GetString() ?? "") : posNo;
            string shop = root.TryGetProperty("shop_name", out var s) && s.ValueKind == JsonValueKind.String ? (s.GetString() ?? "") : "";
            string shCode = root.TryGetProperty("shop_code", out var sc) && sc.ValueKind == JsonValueKind.String ? (sc.GetString() ?? "") : shopCode;
            string shType = root.TryGetProperty("shop_type", out var st) && st.ValueKind == JsonValueKind.String ? (st.GetString() ?? "") : "";
            string fullDev = root.TryGetProperty("device_no", out var fd) && fd.ValueKind == JsonValueKind.String ? (fd.GetString() ?? "") : devNo;
            if (token.Length == 0)
                return new Result { Msg = "后台没有返回令牌，请确认后台已升级到 v1.2.1 以上" };

            AppConfig.SaveTenantActivation(url, token, ten, pos, shop, fullDev, shCode, shType);
            return new Result { Ok = true, Msg = msg, Token = token, ShopName = shop, ShopCode = shCode, ShopType = shType, DeviceNo = fullDev };
        }
        catch (JsonException)
        {
            return new Result { Msg = "网址能打开但返回的不是后台接口，请检查网址是否写到了后台所在目录" };
        }
        catch (Exception ex)
        {
            return new Result { Msg = "连不上后台：" + ShortMsg(ex) };
        }
    }

    /// <summary>只留数字（全角 ０-９ 转半角）——商户号/门店编号/POS机号都用数字。</summary>
    private static string DigitsOnly(string s)
    {
        var d = "";
        foreach (var c in (s ?? ""))
        {
            if (c >= '0' && c <= '9') d += c;
            else if (c >= '０' && c <= '９') d += (char)('0' + (c - '０'));
        }
        return d;
    }

    /// <summary>
    /// 门店绑定结果（v1.0.05）。
    /// </summary>
    public sealed class ShopResult
    {
        public bool Ok;
        public string Msg = "";
        public string ShopName = "";
        public string ShopCode = "";
        public string ShopType = "";
    }

    /// <summary>
    /// 把本机绑到某个「门店编码」上（收银台设置里的「门店绑定」用）。
    ///
    /// 走后端 <c>api/activate.php?action=shop</c>，用**设备令牌**鉴权 ——
    /// 已经激活过的机器才有令牌，所以不会被人随便改别人家的流水归属。
    /// 传空编码 = 只查当前绑在哪家店（不修改）。
    /// </summary>
    /// <summary>
    /// 门店绑定：SupermarketERP 没有「设备绑门店」概念 —— 这台收银机上报到哪个仓库，
    /// 由本机 <c>appsettings.json</c> 的 <c>Backend.WarehouseId</c> 决定（默认 1）。
    /// 所以这里不再打后台，直接给一句人话，免得收银员在设置里看到一个毫无意义的 404 报错。
    /// </summary>
    public static ShopResult BindShop(string shopCode)
    {
        var wid = AppConfig.Backend.WarehouseId;
        return new ShopResult
        {
            Ok = true,
            Msg = "SupermarketERP 模式下无需绑定门店：本机出货仓库为 WarehouseId=" + wid +
                  "（在 appsettings.json 的 Backend.WarehouseId 修改）。",
            ShopCode = "",
            ShopName = "",
            ShopType = ""
        };
    }

    /// <summary>
    /// 用「后台网址 + 管理员账号密码」连接 SupermarketERP（v2 激活入口）。
    ///
    /// 走 /api/auth/login 拿 JWT，成功就把网址和令牌存进用户级配置
    /// （AppConfig.SaveActivation，复用原设备令牌字段，其它模块无需改动）。
    /// 之后所有后台请求都带这把 Bearer token。
    /// </summary>
    public static Result ActivateWithLogin(string rawUrl, string username, string password, string? tenantCode = null)
    {
        var url = NormalizeUrl(rawUrl);
        if (url.Length == 0) return new Result { Msg = "请先填后台网址" };
        if ((username ?? "").Trim().Length == 0) return new Result { Msg = "请填账号" };
        if ((password ?? "").Trim().Length == 0) return new Result { Msg = "请填密码" };

        try
        {
            // ★ v1.0.130 多商户 SAAS：激活登录带租户编码（留空 = 默认商户）。
            //   v1.0.140：初始化界面直接填商户号，优先用它；没传才回落到配置文件里的值。
            var tenant = (tenantCode ?? "").Trim();
            if (tenant.Length == 0) tenant = (AppConfig.Backend.TenantCode ?? "").Trim();
            var payload = JsonSerializer.Serialize(new
            {
                username = (username ?? "").Trim(),
                password = password ?? "",
                tenant_code = tenant
            });
            using var req = new HttpRequestMessage(HttpMethod.Post, url + "/api/auth/login");
            req.Content = new StringContent(payload, Encoding.UTF8, "application/json");

            using var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object ||
                !root.TryGetProperty("code", out var c) || c.GetInt32() != 0)
            {
                var m = root.TryGetProperty("msg", out var mm) && mm.ValueKind == JsonValueKind.String
                    ? mm.GetString() : "连接失败";
                return new Result { Msg = m?.Length > 0 ? m : "连接失败" };
            }

            var data = root.GetProperty("data");
            var token = data.TryGetProperty("token", out var t) && t.ValueKind == JsonValueKind.String
                ? t.GetString() ?? "" : "";
            var uname = data.TryGetProperty("user", out var u) && u.ValueKind == JsonValueKind.Object
                && u.TryGetProperty("realName", out var rn) && rn.ValueKind == JsonValueKind.String
                ? rn.GetString() ?? "" : "";

            if (token.Length == 0)
                return new Result { Msg = "后台没有返回令牌，请确认 SupermarketERP 已正常启动" };

            // v1.0.105：连账号密码一起存盘 —— 令牌只有 12 小时有效期，
            // 收银台全天开机，必须能自己换新令牌（见 BackendAuth.EnsureFreshToken）。
            AppConfig.Backend.Username = (username ?? "").Trim();
            AppConfig.Backend.Password = password ?? "";
            AppConfig.Backend.TenantCode = tenant;

            //★ v1.0.106：门店名不能拿登录人姓名（uname = realName，如"超级管理员"）冒充 ——
            //   顶上、副屏、小票、价签、日志上传全都用AppConfig.Backend.ShopName，
            //   填错会一路印到顾客手里。这里只认：本机已存的门店名（若被污染则作废）→ 后台 shop.name。
            var shopName = LoginService.ResolveShopNameAsync(
                    AppConfig.Backend.ShopName, uname, (username ?? "").Trim(), url, token)
                .GetAwaiter().GetResult();

            AppConfig.SaveActivation(url, token, shopName, DeviceNo(), "", "");
            return new Result { Ok = true, Msg = "已连接后台", Token = token, ShopName = shopName, DeviceNo = DeviceNo() };
        }
        catch (JsonException)
        {
            return new Result { Msg = "网址能打开但返回的不是 SupermarketERP 接口，请检查网址" };
        }
        catch (Exception ex)
        {
            return new Result { Msg = "连不上后台：" + ShortMsg(ex) };
        }
    }

    /// <summary>异常信息压成一行短句（收银员/装机师傅看得懂就行）。</summary>
    public static string ShortMsg(Exception ex)
    {
        var s = ex.Message;
        if (ex.InnerException != null && ex.InnerException.Message.Length > 0) s += "（" + ex.InnerException.Message + "）";
        return s.Length > 120 ? s.Substring(0, 120) + "…" : s;
    }
}
