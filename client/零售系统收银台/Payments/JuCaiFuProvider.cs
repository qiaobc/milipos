using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;

namespace MiLiCashier.Payments;

/// <summary>
/// 巨彩付（巨彩商服，山东巨彩金融软件服务有限公司）聚合支付真实通道。
///
/// 收银台离线场景主用【被扫 / 条码支付】：商户用扫码枪扫顾客微信/支付宝/银联的付款码（authCode）
/// 调 1.1 商户扫用户统一下单接口，再轮询 1.5 订单查询接口确认结果。
/// 注意：条码支付【没有异步回调】，结果以查为主，回调为辅（见 pay_notify 文档）。
///
/// 接口要点（取自 ShowDoc 文档 https://www.showdoc.com.cn/jucaishangfu/9965957407914240）：
///  - 通讯：HTTPS + POST + JSON
///  - 签名：MD5。除 sign 与空字段外，其余字段按 key 字典序（忽略大小写）拼成 k=v&amp;... 后追加 &amp;key=商户密钥，再 MD5（小写 hex）。
///  - 金额：单位【分】，整数。
///  - mchOrderNo：全局唯一，8–32 位，仅含字母/数字/下划线/短横线，区分大小写。
///  - 测试环境网关 https://dev.jucaishangfu.com；生产网关由巨彩分配。
///
/// 联调：appsettings.json 把 UseMock 改为 false，并填好 MchNo/AppId/Key/Gateway/ChannelNo 即可走真实通道。
/// （代码内已预置文档中的测试凭证与测试网关，方便直接验证；上线请替换为正式参数。）
///
/// 退款关键（两条，都是实测踩出来的）：
///  1) 退款接口必须带 wayCode 才能定位原订单所属通道（被扫下单省略 wayCode 是按付款码自动识别，
///     退款时无付款码可识别）。故退款前先调查询接口拿到原订单真实 wayCode，再发起退款。
///  2) **字段名与直觉相反**：mchOrderNo = 本次退款单号（新生成），refundOrderNo = 原交易订单号。
///     文档里的退款示例把这两个写反了（其参数表才是对的），照示例实现会报 30016「原订单不存在」。
///
/// v99（2026-09-21）两处改动，都是为了"顾客看到的"和"收银员等的"：
///  1) **subject/body 用本单商品**（<see cref="PaySubject"/>），不再写死软件名 ——
///     顾客账单上看到的就是自己买的东西；
///  2) **提速**：轮询节奏改阶梯（<see cref="PayPolling"/>，首查 0.6 秒而非 5 秒）、
///     clientIp 走缓存（不再每笔都做一次本机主机名反查）、HttpClient 连接池调优 + <see cref="WarmUp"/> 预热。
/// </summary>
public class JuCaiFuProvider : IPaymentProvider
{
    public string Name => "JuCaiFu";

    /// <summary>
    /// 通道专用 HttpClient，全程复用（连接池 + TLS 会话都在里面）。
    /// ★ 千万别改成每次 new —— 那等于每笔收款都重做一遍 DNS + TCP + TLS 握手，
    ///   单笔白多花 0.3~0.8 秒（2026-09-21 提速时特意保留成 static）。
    /// </summary>
    private static readonly HttpClient _http = CreateHttpClient();

    private static HttpClient CreateHttpClient()
    {
        var handler = new SocketsHttpHandler
        {
            // 连不上就快点失败，别让收银员干等（默认可能要等到系统级超时）
            ConnectTimeout = TimeSpan.FromSeconds(5),
            // 连接最长复用 5 分钟：避免长期空闲后那条"半死连接"拖慢下一笔
            PooledConnectionLifetime = TimeSpan.FromMinutes(5),
            PooledConnectionIdleTimeout = TimeSpan.FromMinutes(2),
            MaxConnectionsPerServer = 8,
            AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate,
        };
        // 单次请求上限 15 秒：只为防"卡住不动"，兜底超时交给轮询次数（见 PayPolling）
        return new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(15) };
    }

    /// <summary>
    /// 预热通道：提前把「域名解析 + TCP + TLS 握手」这套固定开销做掉，让第一笔收款不必吃它。
    /// 主界面启动时后台调一次即可；失败无所谓（真要收款时照样会自动重连）。
    /// 为什么要它：不做预热的话，程序开了一上午没收款，第一条连接早就被服务端回收，
    /// 顾客正好这时候扫码 —— 那 0.5 秒左右的握手就全算在"收银台很慢"头上。
    /// </summary>
    public static void WarmUp()
    {
        try
        {
            var cfg = AppConfig.JuCaiFu;
            if (AppConfig.UseMock || string.IsNullOrEmpty(cfg.Gateway)) return;

            var url = cfg.Gateway.TrimEnd('/') + "/";
            _ = Task.Run(async () =>
            {
                try
                {
                    // 只读响应头就撤，不下载正文；目的只是把连接建起来放进池子
                    using var r = await _http
                        .GetAsync(url, HttpCompletionOption.ResponseHeadersRead)
                        .ConfigureAwait(false);
                }
                catch { }
            });
        }
        catch { }
    }

    // 轮询节奏见 PayPolling（首查 0.6 秒，阶梯涨到 4 秒封顶，总兜底约 91 秒）。
    // ⚠️ 老代码是「先硬等 5 秒再每 5 秒查一次」，那是"支付很慢"的最大元凶，别改回去。

    /// <summary>
    /// v1.0.18：设置页「测试连通」用 —— **只发一次查询**（查一个不存在的单号），用来判断
    /// ① 收银机到巨彩付网关通不通 ② 商户号/密钥签名对不对。
    /// 刻意不建单、不扣款：联调时点一下就能确认，不会在账上留下假交易。
    ///
    /// 判据：网关返回 code=200 说明请求被受理（订单不存在是预期的），即通；
    ///       code!=200 且提示签名/商户相关 → 参数不对；抛异常 → 网络不通。
    /// </summary>
    public static (bool Ok, string Message) Probe(MiLiCashier.JuCaiFuConfig cfg)
    {
        if (cfg == null || string.IsNullOrWhiteSpace(cfg.MchNo) || string.IsNullOrWhiteSpace(cfg.Key) ||
            string.IsNullOrWhiteSpace(cfg.Gateway))
            return (false, "商户号 / 签名密钥 / 网关地址 还没填全");

        try
        {
            var f = new Dictionary<string, object>
            {
                ["version"] = "1.0",
                ["mchNo"] = cfg.MchNo,
                ["appId"] = cfg.AppId ?? "",
                ["termId"] = string.IsNullOrEmpty(cfg.TermId) ? "88888888" : cfg.TermId,
                ["mchOrderNo"] = "PROBE" + DateTime.Now.ToString("yyMMddHHmmss"),
                ["businessSource"] = cfg.ChannelNo ?? ""
            };
            var sign = Sign(f, cfg.Key);
            var json = BuildJson(f, sign);
            var url = cfg.Gateway.TrimEnd('/') + "/pay/api/1.0/queryOrder";

            var resp = PostJsonAsync(url, json).GetAwaiter().GetResult();
            var (code, msg, _) = Unpack(resp);
            var m = (msg ?? "").Trim();

            // 实测（2026-12-18，dev 网关 + 文档测试凭证）：查一个不存在的单号返回
            //   {"msg":"订单不存在","code":30008}
            // 这条 **不是** 配置错 —— 恰恰说明签名被网关认可、请求已进到业务层。所以判为通。
            if (code == 200 || code == 30008 || m.Contains("订单不存在"))
                return (true, "网关连通、签名校验通过（查单能进业务层）。这台机能正常扫码收款。");

            if (m.Contains("sign") || m.Contains("签名"))
                return (false, "能连上网关，但签名不对：" + m + "（多半是签名密钥填错）");
            if (m.Contains("mch") || m.Contains("商户") || m.Contains("appId") || m.Contains("参数缺失"))
                return (false, "能连上网关，但商户号 / 应用 ID 不被认可：" + m);
            return (false, $"网关有响应但拒绝了请求（code={code}）：{m}");
        }
        catch (Exception ex)
        {
            return (false, "连不上支付网关：" + ex.Message + "。检查这台机的网络 / 网关地址 / 防火墙。");
        }
    }

    public PayResult Pay(PayRequest req) => PayAsync(req).GetAwaiter().GetResult();    public PayResult Query(string outTradeNo) => QueryAsync(outTradeNo).GetAwaiter().GetResult();
    public PayResult Refund(string outTradeNo, decimal amount, PayMethod method = PayMethod.Aggregate, decimal orderAmount = 0)
        => RefundAsync(outTradeNo, amount, method, orderAmount).GetAwaiter().GetResult();

    private async Task<PayResult> PayAsync(PayRequest req)
    {
        var cfg = AppConfig.JuCaiFu;
        if (string.IsNullOrEmpty(cfg.MchNo) || string.IsNullOrEmpty(cfg.AppId) ||
            string.IsNullOrEmpty(cfg.Key) || string.IsNullOrEmpty(cfg.Gateway))
            return Fail("支付通道未配置，请联系管理员检查巨彩付参数");

        if (req.Amount <= 0)
            return Fail("收款金额无效，请重新输入");

        // 被扫必须带顾客付款码
        var authCode = req.AuthCode?.Trim() ?? "";
        if (authCode.Length == 0)
            return Fail("请先扫描顾客付款码（微信/支付宝/银联）");

        // 优先用调用方传入的订单号，保证"本地记录订单号 = 发给网关的订单号 = 退款用的订单号"三者一致。
        var orderNo = string.IsNullOrEmpty(req.OutTradeNo) ? NewOrderNo() : req.OutTradeNo;
        var cents = (int)Math.Round(req.Amount * 100m, MidpointRounding.AwayFromZero);

        // clientIp 必须走缓存版（见 LocalIp 注释）：老写法每次都做一次本机主机名反查，
        // 在 DNS/NetBIOS 慢的网络里要卡 1~5 秒，而它就挡在下单请求前面。
        var clientIp = LocalIp();

        // 商品名称 = 本单商品（顾客账单上看到的就是它）。
        // 调用方没给（老调用点 / 直接调通道）时退回兜底文案，绝不写软件名。
        var subject = string.IsNullOrWhiteSpace(req.Subject) ? PaySubject.Fallback : req.Subject.Trim();

        // 1.1 商户扫用户统一下单（被扫）。被扫场景下省略 wayCode，由平台按付款码自动识别通道。
        var orderFields = new Dictionary<string, object>
        {
            ["version"] = "1.0",
            ["mchNo"] = cfg.MchNo,
            ["appId"] = cfg.AppId,
            ["termId"] = string.IsNullOrEmpty(cfg.TermId) ? "88888888" : cfg.TermId,
            ["mchOrderNo"] = orderNo,
            ["amount"] = cents,
            ["clientIp"] = clientIp,
            ["subject"] = subject,
            ["body"] = subject,
            ["authCode"] = authCode,
            ["scene"] = "1",
            ["businessSource"] = cfg.ChannelNo
        };
        var sign = Sign(orderFields, cfg.Key);
        var orderJson = BuildJson(orderFields, sign);
        var orderUrl = cfg.Gateway.TrimEnd('/') + "/pay/api/1.0/b2cUnifiedOrder";

        JsonElement order;
        try
        {
            order = await PostJsonAsync(orderUrl, orderJson).ConfigureAwait(false);
        }
        catch (Exception)
        {
            return Fail("网络异常，无法连接支付服务器，请检查网络后重试");
        }

        var (orderCode, orderMsg, orderData) = Unpack(order);

        // 下单阶段判定（关键修复）：
        // 文档【条码支付应答码表】明确——30010=支付中/退款中、10001/10002/9999/2001/2002=结果未知需发查询。
        // 这些码既可能出现在 root code，也可能出现在 data.returnCode。
        // 只要命中"待轮询"集合，就必须进入下面的查询循环等待顾客输完密码，绝不能当成失败直接弹窗。
        var pendingTop = new HashSet<string> { "30010", "10001", "10002", "9999", "2001", "2002" };
        var pendingReturn = new HashSet<string> { "000000", "30010", "10002", "9999", "10001", "2001", "2002", "1010" };

        bool shouldPoll = orderCode == 200
            ? pendingReturn.Contains(Prop(orderData, "returnCode"))
            : pendingTop.Contains(orderCode.ToString());

        if (!shouldPoll)
            return Fail($"支付未受理：{orderMsg}");

        /* 2. 轮询订单查询确认最终结果（被扫无异步回调，结果以查为准）。
           ★ 节奏由 PayPolling 决定：首查 0.6 秒，之后每档 +0.3 秒、4 秒封顶，总兜底约 91 秒。
           老写法是「下单后先硬等 5 秒，再每 5 秒查一次」—— 顾客秒付也要 5 秒后才出结果，
           收银员看到的就是"扫完码界面卡着不动"。这次把它砍成 0.6 秒起步。 */
        req.OnProgress?.Invoke("已提交收款，请顾客在手机上确认支付…");
        for (var i = 0; i < PayPolling.MaxAttempts; i++)
        {
            await Task.Delay(PayPolling.DelayMs(i)).ConfigureAwait(false);

            var q = await QueryRawAsync(orderNo, cfg).ConfigureAwait(false);
            var stat = Prop(q.Data, "transStat");

            if (q.Code == 200)
            {
                switch (stat)
                {
                    case "SUCCESS":
                        return new PayResult
                        {
                            Success = true,
                            Message = "收款成功",
                            TransactionId = Prop(q.Data, "transactionId")
                        };
                    case "PAYERROR":
                    case "CLOSED":
                    case "REVOKED":
                    case "REFUND":
                        return Fail("支付未成功，订单已关闭或失败，请重新收款");
                    default:
                        // USERPAYING / NOTPAY / REFUNDING / 空 → 继续轮询
                        req.OnProgress?.Invoke("顾客正在支付中，请稍候确认…");
                        continue;
                }
            }
            // q.Code != 200：9999(系统错误需继续查)、1010(找不到交易，订单刚创建尚未同步时常见)、网络异常等，
            // 一律按"结果未知"继续轮询，由最大次数兜底超时，避免把中间态误判为失败。
            req.OnProgress?.Invoke("正在确认支付结果（网络重试中）…");
        }

        return Fail($"支付确认超时（已等 {PayPolling.TotalTimeoutMs() / 1000} 秒），请在“收款记录”中查看该笔订单，或让顾客重新支付");
    }

    private async Task<PayResult> QueryAsync(string outTradeNo)
    {
        var cfg = AppConfig.JuCaiFu;
        if (string.IsNullOrEmpty(cfg.MchNo) || string.IsNullOrEmpty(cfg.AppId) || string.IsNullOrEmpty(cfg.Key) || string.IsNullOrEmpty(cfg.Gateway))
            return Fail("支付通道未配置，请联系管理员检查巨彩付参数");

        var q = await QueryRawAsync(outTradeNo, cfg).ConfigureAwait(false);
        var stat = Prop(q.Data, "transStat");
        if (q.Code == 200 && stat == "SUCCESS")
            return new PayResult { Success = true, Message = "已支付", TransactionId = Prop(q.Data, "transactionId") };
        return new PayResult { Success = false, Message = $"订单状态：{stat}", TransactionId = Prop(q.Data, "transactionId") };
    }

    private async Task<PayResult> RefundAsync(string outTradeNo, decimal amount, PayMethod method, decimal orderAmount)
    {
        var cfg = AppConfig.JuCaiFu;
        if (string.IsNullOrEmpty(cfg.MchNo) || string.IsNullOrEmpty(cfg.AppId) || string.IsNullOrEmpty(cfg.Key) || string.IsNullOrEmpty(cfg.Gateway))
            return Fail("支付通道未配置，请联系管理员检查巨彩付参数");

        if (amount <= 0)
            return Fail("退款金额不能为零或负数");

        // 1) 退款前先查原订单：查询接口不依赖 wayCode，能查到原交易；
        //    同时校验原订单确实存在且支付成功，并取回真实 wayCode（退款必须带，否则平台报"原订单不存在"）。
        var q = await QueryRawAsync(outTradeNo, cfg).ConfigureAwait(false);
        var qReturnCode = Prop(q.Data, "returnCode");
        var qStat = Prop(q.Data, "transStat");
        if (q.Code != 200 || qReturnCode != "000000" || string.IsNullOrEmpty(qStat))
            return Fail("该订单在支付平台查无成功记录（多见于模拟测试阶段产生的记录，巨彩无此单），无法退款");
        if (qStat != "SUCCESS")
            return Fail($"原订单未支付成功（状态：{qStat}），无法退款");

        // 优先用原订单真实 wayCode；查不到则用当前支付方式兜底（聚合记录无法回溯具体通道）。
        var way = Prop(q.Data, "wayCode");
        if (string.IsNullOrEmpty(way)) way = WayCodeOf(method);

        var refundNo = NewOrderNo();
        var refundCents = (int)Math.Round(amount * 100m, MidpointRounding.AwayFromZero);
        var orderCents = orderAmount > 0 ? (int)Math.Round(orderAmount * 100m, MidpointRounding.AwayFromZero) : refundCents;

        var f = new Dictionary<string, object>
        {
            ["version"] = "1.0",
            ["mchNo"] = cfg.MchNo,
            ["appId"] = cfg.AppId,
            ["termId"] = string.IsNullOrEmpty(cfg.TermId) ? "88888888" : cfg.TermId,
            // 【关键·实测】巨彩 refund 接口字段命名与直觉相反，以其"请求参数表"为准（文档里的示例是错的）：
            //   mchOrderNo    = 本次退款单号（新生成、唯一）
            //   refundOrderNo = 原交易订单号（要退的那一笔）
            // 二者传反 → 平台拿"新退款单号"去查原单 → 报 30016「原订单不存在」。
            ["mchOrderNo"] = refundNo,        // 本次退款单号（新，唯一）
            ["refundOrderNo"] = outTradeNo,   // 原交易订单号
            ["amount"] = orderCents,          // 原订单总金额（分）
            ["refundAmt"] = refundCents,      // 退款金额（分）
            ["businessSource"] = cfg.ChannelNo
        };
        if (!string.IsNullOrEmpty(way)) f["wayCode"] = way;

        var sign = Sign(f, cfg.Key);
        var json = BuildJson(f, sign);
        var url = cfg.Gateway.TrimEnd('/') + "/pay/api/1.0/refund";

        JsonElement resp;
        try
        {
            resp = await PostJsonAsync(url, json).ConfigureAwait(false);
        }
        catch (Exception)
        {
            return Fail("网络异常，退款请求未送达，请检查网络后重试");
        }

        var (code, msg, data) = Unpack(resp);
        if (code != 200)
            return Fail($"退款未成功：{msg}");

        var returnCode = Prop(data, "returnCode");
        var returnMsg = Prop(data, "returnMsg");
        if (returnCode != "000000")
            return Fail($"退款未受理：{returnMsg}");

        return new PayResult
        {
            Success = true,
            Message = $"退款成功 {amount:C}",
            TransactionId = Prop(data, "refundId")
        };
    }

    // ---- 请求/响应辅助 ----

    /// <summary>查询订单原始结果。返回 root code（200=受理层成功；9999/1010/网络异常等需继续轮询），由调用方决定成败。</summary>
    private async Task<(int Code, string Msg, JsonElement Data)> QueryRawAsync(string orderNo, MiLiCashier.JuCaiFuConfig cfg)
    {
        var f = new Dictionary<string, object>
        {
            ["version"] = "1.0",
            ["mchNo"] = cfg.MchNo,
            ["appId"] = cfg.AppId,
            ["termId"] = string.IsNullOrEmpty(cfg.TermId) ? "88888888" : cfg.TermId,
            ["mchOrderNo"] = orderNo,
            ["businessSource"] = cfg.ChannelNo
        };
        var sign = Sign(f, cfg.Key);
        var json = BuildJson(f, sign);
        var url = cfg.Gateway.TrimEnd('/') + "/pay/api/1.0/queryOrder";

        JsonElement resp;
        try
        {
            resp = await PostJsonAsync(url, json).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            return (-1, $"查询请求失败：{ex.Message}", default);
        }

        var (code, msg, data) = Unpack(resp);
        return (code, msg, data);
    }

    private static async Task<JsonElement> PostJsonAsync(string url, string json)
    {
        using var content = new StringContent(json, Encoding.UTF8, "application/json");
        var resp = await _http.PostAsync(url, content).ConfigureAwait(false);
        var txt = await resp.Content.ReadAsStringAsync().ConfigureAwait(false);
        return JsonDocument.Parse(txt).RootElement;
    }

    /// <summary>组装 JSON：所有字段原样输出（金额字段由调用方以 int 放入，序列化为 JSON 数字；其余为字符串）。</summary>
    private static string BuildJson(Dictionary<string, object> fields, string sign)
    {
        fields["sign"] = sign;
        return JsonSerializer.Serialize(fields);
    }

    /// <summary>MD5 签名：除 sign 与空值外，按 key 字典序（忽略大小写）拼 k=v&amp;... 后追加 &amp;key=密钥，小写 hex。</summary>
    private static string Sign(Dictionary<string, object> fields, string key)
    {
        var parts = fields
            .Where(kv => kv.Key != "sign" && kv.Value != null &&
                         !(kv.Value is string s && string.IsNullOrEmpty(s)))
            .OrderBy(kv => kv.Key, StringComparer.OrdinalIgnoreCase)
            .Select(kv => $"{kv.Key}={kv.Value}");
        var raw = string.Join("&", parts) + "&key=" + key;
        using var md5 = MD5.Create();
        var bytes = md5.ComputeHash(Encoding.UTF8.GetBytes(raw));
        var sb = new StringBuilder(bytes.Length * 2);
        foreach (var b in bytes) sb.Append(b.ToString("x2"));
        return sb.ToString();
    }

    /// <summary>支付方式 → 巨彩 wayCode。聚合（无具体通道）返回空，由平台自行查询。</summary>
    private static string? WayCodeOf(PayMethod m) => m switch
    {
        PayMethod.WeChat => "WECHAT",
        PayMethod.AliPay => "ALIPAY",
        PayMethod.UnionPay => "UNIONPAY",
        _ => null
    };

    private static (int code, string msg, JsonElement data) Unpack(JsonElement root)
    {
        var code = root.TryGetProperty("code", out var c) && c.ValueKind == JsonValueKind.Number ? c.GetInt32() : -1;
        var msg = Prop(root, "msg");
        var data = root.TryGetProperty("data", out var d) ? d : default;
        return (code, msg, data);
    }

    private static string Prop(JsonElement el, string name)
    {
        if (el.ValueKind == JsonValueKind.Undefined) return "";
        if (el.TryGetProperty(name, out var v))
        {
            if (v.ValueKind == JsonValueKind.String) return v.GetString() ?? "";
            if (v.ValueKind == JsonValueKind.Number) return v.GetRawText();
            return v.ToString();
        }
        return "";
    }

    private static string NewOrderNo()
    {
        // 全局唯一：ML + 时间(17位) + 随机(6位)，仅含 [A-Za-z0-9]，长度 25，满足 8–32 位规则。
        return "ML" + DateTime.Now.ToString("yyyyMMddHHmmssfff") +
               Guid.NewGuid().ToString("N").Substring(0, 6);
    }

    /* ---- 本机 IP（下单报文的 clientIp 字段）----
       ★ 必须缓存（2026-09-21 提速）：老写法每次都调 Dns.GetHostEntry(Dns.GetHostName())，
         那是**反查本机主机名**，在开了 NetBIOS/WINS 或 DNS 慢的网络里能卡 1~5 秒，
         而且它在【下单请求之前】同步执行 —— 收银员扫完码后的第一段等待就耗在这儿。
         现在：优先走纯本地的网卡枚举（完全不查 DNS），结果缓存 10 分钟（换 WiFi 后能自愈）。 */

    private static string _ipCache = "";
    private static DateTime _ipCacheAt = DateTime.MinValue;
    private static readonly TimeSpan IpCacheTtl = TimeSpan.FromMinutes(10);

    internal static string LocalIp()
    {
        if (_ipCache.Length > 0 && DateTime.Now - _ipCacheAt < IpCacheTtl) return _ipCache;

        var ip = ScanLocalIp();
        _ipCache = ip;
        _ipCacheAt = DateTime.Now;
        return ip;
    }

    /// <summary>枚举本机网卡取第一个"已启用 + 非环回"的 IPv4；取不到再退回 DNS 反查；再不行给 127.0.0.1。</summary>
    private static string ScanLocalIp()
    {
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;

                foreach (var ua in ni.GetIPProperties().UnicastAddresses)
                {
                    var a = ua.Address;
                    if (a.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(a))
                        return a.ToString();
                }
            }
        }
        catch { }

        // 兜底：网卡枚举被安全策略/虚拟网卡干扰时，才用 DNS 反查（慢的那条路）
        try
        {
            var host = Dns.GetHostEntry(Dns.GetHostName());
            foreach (var ip in host.AddressList)
                if (ip.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(ip))
                    return ip.ToString();
        }
        catch { }

        return "127.0.0.1";
    }

    private static PayResult Fail(string msg) => new() { Success = false, Message = msg };
}
