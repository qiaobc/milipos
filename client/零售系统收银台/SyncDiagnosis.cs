using System;

namespace MiLiCashier;

/// <summary>同步失败的原因分类（界面据此给"能照着做"的提示，而不是一句"连不上后台"）。</summary>
public enum SyncFailKind
{
    None = 0,
    /// <summary>收银台自己还没连后台（v83：没在初始化界面激活过）。</summary>
    NotReady,
    /// <summary>服务器上没有商品接口（HTTP 404）：官网上还没上传新版部署包。</summary>
    NotDeployed,
    /// <summary>网络不通 / 地址不对 / 超时。</summary>
    Network,
    /// <summary>服务器返回了别的 HTTP 状态（403 / 500 等）。</summary>
    Http,
    /// <summary>接口在、但密钥不对。</summary>
    Auth,
    /// <summary>200 但返回的不是 JSON（被防火墙 / 网关 / 跳转页拦了，或文件损坏）。</summary>
    NotJson,
    /// <summary>JSON 解析失败。</summary>
    Parse,
}

/// <summary>
/// 「同步商品档案为什么失败」的判定与文案（纯逻辑，不依赖网络 / WPF，可单独单测）。
///
/// ★ 为什么要单独拆出来（v73 修需求方报的 bug）：
///   以前 ProductStore 把所有异常塞进一个 catch，一律显示"连不上后台，继续用本机的商品档案
///   （JsonException）"。可实际情况是：
///     · 官网还没上传带商品接口的部署包 → 服务器返回的是一页 **HTML 404** → 反序列化报
///       JsonException → 提示却让人去查网络，白折腾半天；
///     · 密钥不对 → 后台明明回了"鉴权失败"，也被吞成"连不上"。
///   现在按「HTTP 状态码 → 返回内容 → 解析结果」分层判定，每种都给一句
///   **能照着做**的话（该传包 / 该查网络 / 该对密钥），并且永远告诉收银员"本机档案还能用"。
/// </summary>
public static class SyncDiagnosis
{
    /// <summary>失败时统一补一句"本机还能用"，免得收银员以为收银台坏了。</summary>
    public static string LocalHint(int localCount) =>
        localCount > 0
            ? $"本机仍在用上一次的档案（{localCount} 个商品），扫码录商品不受影响"
            : "本机还没有商品档案，可先用「手动金额」收款";

    /// <summary>
    /// 按「HTTP 状态码 + 返回体」判定是否属于"一眼就能定性"的失败。
    /// 返回 Kind=None 表示"看着是正常 JSON"，交给调用方继续反序列化。
    /// </summary>
    public static (SyncFailKind Kind, string Msg) FromResponse(int status, string? body, int localCount)
    {
        if (status == 404)
        {
            return (SyncFailKind.NotDeployed,
                "商品档案同步失败：服务器上还没有商品接口（HTTP 404，api/products.php 不存在），" +
                "说明官网上还没上传带「线下商品」的部署包（v72 起）。" +
                $"请先在官网后台把最新部署包传上去（记得勾选「覆盖同名文件」），再点一次「同步商品」；{LocalHint(localCount)}");
        }

        if (status == 403)
        {
            return (SyncFailKind.Http,
                "商品档案同步失败：服务器拒绝了这次请求（HTTP 403）。" +
                $"通常是 api/ 目录权限或站点防火墙拦截，请联系维护；{LocalHint(localCount)}");
        }

        if (status >= 500)
        {
            return (SyncFailKind.Http,
                $"商品档案同步失败：服务器内部出错（HTTP {status}）。" +
                $"请登录官网后台点一次「系统升级」，或联系维护看服务器日志；{LocalHint(localCount)}");
        }

        var head = (body ?? "").TrimStart();
        if (head.Length == 0 || head[0] != '{')
        {
            return (SyncFailKind.NotJson,
                $"商品档案同步失败：后台返回的不是接口数据（HTTP {status}，内容开头是「{Snippet(body)}」）。" +
                $"常见原因是部署包没传全、或请求被网关/防火墙拦了；{LocalHint(localCount)}");
        }

        return (SyncFailKind.None, "");
    }

    /// <summary>真·连不上（DNS / 超时 / 证书 / 地址写错）时的提示。</summary>
    public static (SyncFailKind Kind, string Msg) FromException(string? exceptionName, string? url, int localCount) =>
        (SyncFailKind.Network,
         $"商品档案同步失败：连不上后台（{exceptionName}）。" +
         $"请检查收银机网络，以及后台地址是否写对（当前 {url}）；{LocalHint(localCount)}");

    /// <summary>后台明确回了 ok=false（例如鉴权失败）时的提示。</summary>
    public static (SyncFailKind Kind, string Msg) FromServerMsg(string? serverMsg, int localCount)
    {
        var m = string.IsNullOrWhiteSpace(serverMsg) ? "后台返回同步失败" : serverMsg.Trim();
        var auth = m.Contains("鉴权") || m.Contains("密钥");
        var msg = auth
            ? $"商品档案同步失败：{m}。收银台的接口密钥要与官网后台一致（后台「系统升级」页可写入/查看）；{LocalHint(localCount)}"
            : $"商品档案同步失败：{m}；{LocalHint(localCount)}";
        return (auth ? SyncFailKind.Auth : SyncFailKind.NotJson, msg);
    }

    /// <summary>把返回内容截一小段放提示里（去掉换行、合并连续空白，避免把界面撑开）。</summary>
    public static string Snippet(string? txt, int max = 40)
    {
        var s = (txt ?? "").Replace("\r", " ").Replace("\n", " ").Replace("\t", " ").Trim();
        while (s.Contains("  ")) s = s.Replace("  ", " ");
        if (s.Length == 0) return "空";
        return s.Length <= max ? s : s.Substring(0, max) + "…";
    }
}
