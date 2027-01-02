using System.Collections.Generic;
using MiLiCashier.Models;

namespace MiLiCashier.Data;

/// <summary>
/// 本地 SQLite 会员库（离线兜底）。会员数据存在这台收银机，换机器/重装就看不到。
/// </summary>
public sealed class LocalMemberStore : IMemberStore
{
    public string Describe() => "本机离线库";

    public bool Ping() => true;   // 本机库永不离线

    public MemberGetResult Get(string cardNo)
    {
        var m = AppDb.GetMemberByCard(cardNo);
        return m == null
            ? new MemberGetResult { Ok = true, Found = false, Message = "未找到该会员卡" }
            : new MemberGetResult { Ok = true, Found = true, Member = m, Message = "已识别会员" };
    }

    public MemberOpResult Create(string cardNo, string name, string phone)
    {
        if (string.IsNullOrWhiteSpace(cardNo))
            return new MemberOpResult { Ok = false, Message = "卡号不能为空" };
        if (AppDb.GetMemberByCard(cardNo) != null)
            return new MemberOpResult { Ok = false, Message = "该卡号已存在" };
        if (!AppDb.AddMember(cardNo, name))
            return new MemberOpResult { Ok = false, Message = "新增失败" };
        return new MemberOpResult { Ok = true, Message = "会员已创建" };
    }

    public MemberOpResult ChangeBalance(string cardNo, decimal amount, bool isRecharge, string orderNo, string remark)
    {
        if (amount <= 0)
            return new MemberOpResult { Ok = false, Message = "金额必须大于 0" };

        var m = AppDb.GetMemberByCard(cardNo);
        if (m == null)
            return new MemberOpResult { Ok = false, Message = "会员不存在" };

        if (isRecharge)
        {
            if (!AppDb.AddBalanceByCard(cardNo, amount))
                return new MemberOpResult { Ok = false, Message = "充值失败", Balance = m.Balance };
            return new MemberOpResult { Ok = true, Message = "充值成功", Balance = m.Balance + amount };
        }

        if (m.Balance < amount)
            return new MemberOpResult { Ok = false, Message = $"余额不足（当前 {m.Balance:C}）", Balance = m.Balance };
        if (!AppDb.DeductBalance(m.Id, amount))
            return new MemberOpResult { Ok = false, Message = "扣款失败", Balance = m.Balance };
        return new MemberOpResult { Ok = true, Message = "扣款成功", Balance = m.Balance - amount };
    }

    /// <summary>本机离线库没有会员流水表（只有余额），消费入账无事可做，直接认成功。</summary>
    public MemberOpResult RecordSpend(string cardNo, decimal amount, string orderNo, string remark)
        => new MemberOpResult { Ok = true, Message = "本机离线库不记会员流水" };

    /// <summary>离线库没有登录账号，密码只在服务器上，这里不支持。</summary>
    public MemberOpResult ResetMobilePwd(long erpId)
        => new MemberOpResult { Ok = false, Message = "本机离线库没有会员登录账号，连上服务器再重置" };

    /// <summary>本机离线库没有会员流水表，返回空列表。</summary>
    public List<TxnsRecord> GetTxns(string cardNo, int limit = 50, string? typeFilter = null)
        => new List<TxnsRecord>();
}
