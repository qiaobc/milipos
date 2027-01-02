using System.Collections.Generic;
using MiLiCashier.Models;

namespace MiLiCashier.Data;

/// <summary>查会员结果：Ok=调用本身是否成功（网络/鉴权）；Found=是否查到该会员。</summary>
public sealed class MemberGetResult
{
    public bool Ok { get; init; }
    public bool Found { get; init; }
    public Member? Member { get; init; }
    public string Message { get; init; } = "";
}

/// <summary>会员写操作（新增/充值/扣款）结果。</summary>
public sealed class MemberOpResult
{
    public bool Ok { get; init; }
    public string Message { get; init; } = "";
    public decimal Balance { get; init; }
}

/// <summary>
/// 会员数据来源抽象。实现有两套：
///   · RemoteMemberStore —— 调官网 PHP 接口（服务器为唯一数据源，默认）
///   · LocalMemberStore  —— 本机 SQLite（离线兜底）
/// 用哪套由 AppConfig.MemberSource 决定，见 MemberStore.Current。
/// </summary>
public interface IMemberStore
{
    /// <summary>数据来源说明（显示在界面上）。</summary>
    string Describe();

    /// <summary>探测数据源是否可达：远程=会员服务器在线；本地=本机库可用。用于前台 WiFi 图标状态。</summary>
    bool Ping();

    /// <summary>按卡号查会员。</summary>
    MemberGetResult Get(string cardNo);

    /// <summary>新增会员（余额从 0 起）。</summary>
    MemberOpResult Create(string cardNo, string name, string phone);

    /// <summary>余额变动：isRecharge=true 充值加钱；false 消费扣款。</summary>
    MemberOpResult ChangeBalance(string cardNo, decimal amount, bool isRecharge, string orderNo, string remark);

    /// <summary>
    /// 消费入账（不扣余额）：现金 / 聚合收款等非余额支付挂着会员结账时补记流水、积分、累计消费。
    /// 余额支付走 ChangeBalance(isRecharge:false)，不调这里。
    /// </summary>
    MemberOpResult RecordSpend(string cardNo, decimal amount, string orderNo, string remark);

    /// <summary>
    /// 重置会员「顾客手机端」的登录密码（柜台场景：顾客忘了密码，收银员点一下就重置成 123456，
    /// 顾客回去用数字键盘改掉）。离线库没有账号体系，直接返回不支持。
    /// </summary>
    MemberOpResult ResetMobilePwd(long erpId);

    /// <summary>
    /// 查会员流水（余额 + 积分变动）。typeFilter 为空 = 全部；非空 = 只返回匹配类型。
    /// </summary>
    List<TxnsRecord> GetTxns(string cardNo, int limit = 50, string? typeFilter = null);
}
