using System;

namespace MiLiCashier.Data;

/// <summary>
/// 会员数据源工厂。按 appsettings.json 的 MemberSource 选择实现：
///   "remote"（默认）→ 官网 PHP 接口，服务器为唯一数据源；
///   "local"        → 本机 SQLite，离线可用但与服务器不同步。
/// </summary>
public static class MemberStore
{
    public static IMemberStore Current { get; } =
        string.Equals(AppConfig.MemberSource, "local", StringComparison.OrdinalIgnoreCase)
            ? new LocalMemberStore()
            : new RemoteMemberStore();
}
