namespace MiLiCashier.Models;

/// <summary>
/// 会员储值卡（自家发卡、自家读、自己管卡号库，合规无碍）。
/// 真实环境卡号至少 AES 加密存储，不落明文磁道数据。
/// </summary>
public class Member
{
    public int Id { get; set; }              // 本地库主键（远程数据源为 0）
    /// <summary>SupermarketERP 的会员主键（数字）。结算上报 /api/pos/checkout 必须带它，
    /// ERP 才会按会员价/储值/积分算权益 —— 卡号 ERP 不认。</summary>
    public long ErpId { get; set; }
    public string CardNo { get; set; } = "";
    public string Name { get; set; } = "";
    public decimal Balance { get; set; }
    public int Points { get; set; }
    public string Phone { get; set; } = "";  // 手机号（远程）
    public string Level { get; set; } = "";  // 等级 / 标签（远程）
    public int Status { get; set; } = 1;     // 1 正常 0 停用（远程）

    // ================= v3：补齐 ERP MEMBER_SELECT 已返回、此前未接的字段 =================

    /// <summary>性别（远程 gender）。</summary>
    public string Gender { get; set; } = "";

    /// <summary>生日（远程 birthday，字符串 YYYY-MM-DD）。</summary>
    public string Birthday { get; set; } = "";

    /// <summary>累计积分（远程 total_points，含已消耗）。</summary>
    public int TotalPoints { get; set; }

    /// <summary>赠送金余额（远程 gift_balance，元）。</summary>
    public decimal GiftBalance { get; set; }

    /// <summary>累计充值（远程 total_recharge，元）。</summary>
    public decimal TotalRecharge { get; set; }

    /// <summary>累计消费（远程 total_consume，元）。</summary>
    public decimal TotalConsume { get; set; }

    /// <summary>消费次数（远程 consume_count）。</summary>
    public int ConsumeCount { get; set; }

    /// <summary>最近消费时间（远程 last_consume_at）。</summary>
    public string LastConsumeAt { get; set; } = "";

    // 权益开关（ben_*）：收银台据此提示「本单可用哪些会员权益」
    public bool BenPoint { get; set; } = true;
    public bool BenBalance { get; set; } = true;
    public bool BenDiscount { get; set; } = true;

    /// <summary>本会员是断网时从本机缓存兜底返回的（余额/积分可能不是最新的，仅展示用）。</summary>
    public bool Offline { get; set; }
}
