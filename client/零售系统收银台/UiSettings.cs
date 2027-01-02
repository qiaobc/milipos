using System;
using System.IO;
using System.Text.Json;

namespace MiLiCashier;

/// <summary>
/// 收银台「常用设置」（需求方 v73 需求：商品字段宽度允许自定义，把常用设置收进一个设置按钮里）。
///
/// 存放位置：%LOCALAPPDATA%\MiLiCashier\ui_settings.json
///   · 与数据库同目录，升级/换发布目录都不丢；
///   · 明文 JSON，需要时也可手动修改；改坏了自动回默认值（Load 里全都有兜底）。
///
/// 原则：**设置只为"顺手"，绝不影响算钱**。任何一项读不到就用默认值，界面照样能收银。
/// </summary>
public sealed class UiSettings
{
    // ---------------- 商品选择区（右侧） ----------------
    /// <summary>商品块宽度（像素）。窄屏可以调小，一屏放更多商品。</summary>
    public double GoodsWidth { get; set; } = 142;

    /// <summary>商品块高度。</summary>
    public double GoodsHeight { get; set; } = 70;

    /// <summary>商品名文字大小。</summary>
    public double GoodsFontSize { get; set; } = 13.5;

    /// <summary>商品块上显示售价（￥3.50）。</summary>
    public bool ShowPrice { get; set; } = true;

    /// <summary>商品块上显示单位 / 规格（件、330ml）。</summary>
    public bool ShowSpec { get; set; } = true;

    /// <summary>商品块上显示自编码（建档时核对用，平时关了更清爽）。</summary>
    public bool ShowSku { get; set; } = false;

    /// <summary>
    /// 商品块上显示「条码 / 编码」（专用于同名不同规格的商品区分）。
    ///
    /// ★ v1.0.23（需求方 2026-12-18）：货架上常常十几个「杏鲍菇」，名字一模一样、
    ///   只有规格和条码不同。收银员光看名字根本点不准是哪一件，
    ///   所以这一行**默认开**：有国际条码就印条码，没有就印自编码。
    ///   嫌挤可以在「常用设置 → 外观 → 商品区」关掉。
    /// </summary>
    public bool ShowBarcode { get; set; } = true;

    /// <summary>
    /// 商品块右上角显示「会员价」角标（档案里填了会员价的商品才出）。
    /// v1.0.97（需求方 2026-10-12）：角标以前是数据有就永远显示，收银员嫌乱/怕客人看见，
    /// 收进「常用设置 → 外观 → 商品区」给开关。默认开（维持老样子，不自动变）。
    /// </summary>
    public bool ShowMemberPrice { get; set; } = true;

    /// <summary>
    /// 商品块上显示库存数量（第二行小字，如「库存 12」）。
    /// v1.0.97（需求方 2026-10-12）：需求方原话「库存一般不用打开」——多数小店不进销存，
    /// 货架上有货心里有数，库存数字对收银员是噪音，默认 **关**。
    /// 需要管库存的店自己在设置里打开。
    /// </summary>
    public bool ShowStock { get; set; } = false;

    /// <summary>
    /// v1.0.45（需求方）：每行列数。&gt;0 时商品块宽度不再看 GoodsWidth，
    /// 改为按商品区宽度平分成这么多列 —— 一屏放多少、块多大，一眼定。
    /// 0 = 不限（按宽度自动换行，旧行为）。
    /// </summary>
    public int GoodsCols { get; set; } = 0;

    /// <summary>v1.0.45：每屏行数。&gt;0 时商品块高度按商品区可视高度平分。0 = 不限。</summary>
    public int GoodsRows { get; set; } = 0;

    /// <summary>v1.0.45（需求方）：购物车列表显示条码列。</summary>
    public bool CartShowBarcode { get; set; } = true;

    /// <summary>
    /// v1.8.0（需求方 2026-12-28）：购物车显示「序号」列（每行 1、2、3…）。
    /// 默认开 —— 挨行报数、顾客核对「第 3 行」都靠它；嫌占地方可以在设置里关掉（宽度收 0）。
    /// </summary>
    public bool CartShowNo { get; set; } = true;

    // ---------------- 销售区（左侧本单列表）列宽 ----------------
    public double ColName { get; set; } = 150;
    public double ColPrice { get; set; } = 62;
    public double ColQty { get; set; } = 50;
    public double ColAmount { get; set; } = 68;
    public double ColFlag { get; set; } = 44;

    /// <summary>v1.0.45：购物车「条码」列宽（开关见 <see cref="CartShowBarcode"/>）。</summary>
    public double ColBarcode { get; set; } = 110;

    /// <summary>本单列表字号。</summary>
    public double CartFontSize { get; set; } = 14;

    // ---------------- v77：分栏宽度 ----------------
    /// <summary>
    /// 左侧销售区（本单列表 + 合计 + 付款）的宽度。
    /// 收银员可以直接拖中间的分隔条改，拖完退出程序会自动记住；这里也能精确填数字。
    /// </summary>
    public double SaleWidth { get; set; } = 476;

    /// <summary>
    /// 中间「快捷键」窄条的宽度（默认 84）。
    ///
    /// ★ v105：界面上**不能拖**了 —— 需求方要求「中间的快捷键，不允许更改大小，
    ///   现在有一条竖线，删除」，那条可拖的 GridSplitter 已经整条删掉。
    ///   要改宽度只能进「常用设置」填数字（70~220）。
    /// </summary>
    public double CtrlWidth { get; set; } = 84;

    /// <summary>
    /// v105：购物车放左边（需求方 2026-09-22 需求）。
    ///
    ///   false（默认）：商品销售区在左、购物车在右 —— 右手习惯，也是老界面本来的样子；
    ///   true         ：购物车在左、商品销售区在右 —— 结算和改单的手不用绕到右边。
    ///
    /// ★ 默认 false 而不是 true：老收银员升级后界面不能自己翻个个儿。
    /// ★ 换边只是"搬家"：商品区永远吃剩余宽度、购物车永远是 SaleWidth 那个宽度，
    ///   本单里的商品、选中行、滚动位置都不会丢（见 MainWindow.ApplyPaneLayout）。
    /// </summary>
    public bool CartOnLeft { get; set; } = false;

    // ---------------- v1.0.71：多购物车 ----------------

    /// <summary>
    /// 多购物车模式（需求方 2026-10-08 需求：购物车设置里「支持多购物车」）。
    ///
    ///   false（默认）：走老行为 —— 一次只能有一张本单，要暂存多单靠「挂单 / 取单」（G 键或底栏挂单）。
    ///   true         ：购物车顶部多出一条「购物车切换条」，可以同时开多张单、点一下就切回去
    ///                   （底层就是挂单系统，但把"暂存 / 取回"做成一眼可见的标签页，不用每次开列表窗）。
    ///
    /// ★ 默认 false：老收银员升级后界面不能自己多出一条东西；想用的店在「常用设置 → 收银」里打开。
    /// ★ 多购物车只是把现有挂单能力"可视化"，不引入第二套状态：当前本单在内存，其它单都在本机库的挂单表里，
    ///   切换＝先把当前单挂起、再把目标单取回（取回即删挂单记录），因此断电/关程序后这些单都还在（挂单表持久化）。
    /// </summary>
    public bool MultiCartOn { get; set; } = false;

    // ---------------- v105：最小化后的桌面悬浮图标 ----------------

    /// <summary>
    /// 悬浮图标最后停在屏幕上的位置（DIP，相对主屏幕左上角）。
    /// null（默认）= 还没挪过 → 第一次浮出来摆在屏幕右下角工作区内侧。
    ///
    /// ★ 记位置是必须的：收银机屏幕小，浮块压在商品区/收款码上会碍事，
    ///   收银员挪开一次，就该一直待在挪过去的地方，不能每次最小化又跑回去。
    /// ★ 读出来还要过一遍"是不是还在屏幕上"（换显示器、拔外接屏都会让旧坐标失效），
    ///   判定在 FloatIconWindow.IsOnScreen，不在屏幕上就回默认角。
    /// </summary>
    public double? FloatX { get; set; }
    public double? FloatY { get; set; }

    // ---------------- 行为 ----------------
    /// <summary>收款成功后自动开始下一单（清空会员与本单）。关掉则保留本单，由收银员手动结束。</summary>
    public bool AutoClearAfterPay { get; set; } = true;

    /// <summary>底部显示快捷键提示。</summary>
    public bool ShowShortcutHint { get; set; } = true;

    /// <summary>点商品块 / 录入商品后，那一行自动选中（高亮），方便接着改数量改价。</summary>
    public bool SelectAfterAdd { get; set; } = true;

    /// <summary>
    /// 现金收款取整规则（应对"零钱不好找"的小店场景）：
    ///   0 = 不取整（保留到分，默认）；
    ///   1 = 舍分到角（如 19.98 → 19.90，分位直接舍去，商家微让利）；
    ///   2 = 四舍五入到角（19.98 → 20.00 → 显示 20.0；19.93 → 19.90）；
    ///   3 = 四舍五入到元（19.98 → 20.00，顾客付整数）；
    ///   4 = 舍去角到元（19.98 → 19.00）；
    ///   5 = 零头不足阈值舍去（零头 &lt; <see cref="CashRoundingFree"/> 元时舍到元，如阈值 0.5：19.40 → 19.00，19.60 不动）。
    /// 只作用于【现金】这一条的"应付现金"，找零据此算；不影响其它支付方式，也不改商品金额。
    /// </summary>
    public int CashRounding { get; set; } = 0;

    /// <summary>取整阈值（元）：只给 <see cref="CashRounding"/> = 5「零头不足阈值舍去」用；后台设置中心下发。</summary>
    public decimal CashRoundingFree { get; set; } = 0.5m;

    /// <summary>
    /// v1.0.47（需求方）：是否「默认现金付全款」。
    ///
    ///   关闭（默认）：现金**不**预填金额 —— 收银员必须手输实收金额。
    ///                 目的：避免收银员连续按回车（或误触）把本单直接按现金结算掉；
    ///                 手输金额这一步是"我确实收了这笔现金"的确认。
    ///   开启        ：现金同其它方式一样，选中即预填全款，点「收款」即结算。
    ///
    /// ★ 默认关闭：与需求方「现金不付全款」的要求一致；想省一步的店在「常用设置」里打开即可。
    /// </summary>
    public bool CashFullByDefault { get; set; } = false;

    /// <summary>
    /// 抹零方式有没有被本机用户主动改过（v1.0.36）。
    ///
    /// 为什么需要这个标记：后台营业参数里也有一份「抹零方式」，那是**店铺统一口径**；
    /// 本机设置里这份是**这台机的实际选择**。两者冲突时不能简单地"后台覆盖本机"
    /// ——那会把收银员在这台机上的调整每次同步都抹掉。
    /// 规则：本机用户没主动改过 → 跟后台走；改过 → 尊重本机，后台不再覆盖。
    /// </summary>
    public bool RoundTouched { get; set; } = false;

    /// <summary>
    /// 「收款后自动打印小票」有没有被本机用户主动改过（v1.0.36）。
    ///
    /// ★ 这是需求方反复反馈的「小票打印没读取服务器参数」的落地开关：
    ///   后台营业参数里的 auto_print 是店铺默认值，本机没改过就套用它；
    ///   收银员在结算窗里勾过一次（无论勾还是取消）就算"本机已表态"，之后不再被后台覆盖。
    /// </summary>
    public bool AutoPrintTouched { get; set; } = false;

    /// <summary>
    /// 扫码建档（需求方 v100 需求）。
    ///
    ///   开启（默认）：扫到的商品条码在本机档案里查不到时，问一句「商品不存在，是否建档」，
    ///         点「是」就当场录入条码 / 名称 / 类别 / 零售价等信息，建成商品档案并直接录进本单，
    ///         后台线程把档案传到后台商品档案（含门店归属、单位、类别、价格）。
    ///   关闭：维持老行为 —— 只在状态栏说一句"档案里没有这个码"，不弹任何窗。
    ///
    /// ★ v1.0.21 起默认打开：需求方的要求是"档案不存在时在收银台直接建档"，
    ///   原来默认关着，装完机扫不出来只会报错，等于功能没开箱可用。
    ///   现场嫌烦（扫错码老弹窗）的，在「设置 → 收银习惯」里关掉即可，选择会被记住。
    /// </summary>
    public bool ScanCreateEnabled { get; set; } = true;

    // ---------------- v101：界面主题 ----------------

    /// <summary>
    /// 界面主题（需求方 v101 需求：暗色 / 白色两套，样式统一）。
    ///
    ///   "dark"（默认）：深蓝暗色 —— 就是主收银界面 v92 起"主流深蓝配色"的那套配色，
    ///                   弹窗也统一成同色系（以前弹窗是浅色系统脸，点开像换了个软件）。
    ///   "light"       ：白色 —— 浅灰底 + 白卡片，打印机旁 / 光线强的收银台更清楚。
    ///
    /// ★ 默认暗色而不是白色，是因为主界面本来就是这个色；默认白色会让老收银员
    ///   一升级就"界面全变了"。
    /// </summary>
    public string Theme { get; set; } = ThemeManager.Dark;

    // ---------------- v112：主题色（叠在明暗之上的一层）----------------

    /// <summary>
    /// 主题色（需求方 v112 需求：多给几套配色，别只有橙/白两套）。
    ///
    ///   "mint"（默认）：薄荷青 —— 与后台网页默认主题同色，叠加层覆盖 59 个彩色键。
    ///   "blue" / "green" / "red" / "teal"：科技蓝 / 田园绿 / 丹霞红 / 松石青。
    ///
    /// ★ 为什么不是"换一整本色板"：那样每加一个色键要同步改 2×5=10 个文件，
    ///   漏一处就有弹窗永远是橙色。改成叠加层后明暗仍归 Dark/Light 管，
    ///   这里只覆盖跟着主题色走的那 30 来个键（见 AccentManager.cs）。
    /// </summary>
    public string Accent { get; set; } = AccentManager.Mint;

    // ---------------- v102：小票打印 ----------------

    /// <summary>
    /// 结算后自动打印小票（2026-09-21 新增）。
    ///
    ///   开启：每收完一单（钱收齐那一刻）自动把这一单的小票丢给**系统默认打印机**；
    ///   关闭（默认）：一张不打得，收银员要打另想办法。
    ///
    /// ★ 默认关闭是刻意的：大部分小店还没接小票机，默认打开会变成"每收一单报一次错"。
    ///   勾选状态记在「确认收款」窗的那个勾选框上，勾一次以后就记住了。
    ///
    /// ★ 打印走 <see cref="ReceiptPrinter"/>：没接打印机 / 驱动报错都**不抛异常、不挡收款**，
    ///   只在状态栏说一句。打印机用哪台 = Windows 里设置的默认打印机，收银台上不再配第二遍。
    /// </summary>
    public bool AutoPrintReceipt { get; set; } = false;

    // ---------------- v110：收银语音 / 音效（需求方需求） ----------------

    /// <summary>商品加入购物车时播「叮」的提示音（v110，需求方需求）。默认开。</summary>
    public bool AddSoundOn { get; set; } = true;

    /// <summary>结算后语音播报「收款成功 + 金额 + 找零」（v110，需求方需求）。默认开。</summary>
    public bool SettleSpeechOn { get; set; } = true;

    // ---------------- v1.0.105：虚拟键盘已整窗移除 ----------------
    //
    // 原「点输入框自动弹出软键盘」开关随全局浮动键盘一并删除：
    // 它在登录页/收银设置里乱弹、输入不生效、还关不掉（需求方 2026-10-15）。
    // 各弹窗自己的内建数字小键盘（登录页、商品查找、结算）不受影响，仍在原处。

    // ---------------- v111：可配置快捷键（需求方需求） ----------------
    //
    // 需求方原话：「收银台设置，加一个快捷键设置标签，现在 G 挂单，就是按字母 G 挂单的意思，
    //   M 会员，就是按 M，进入会员。修改了快捷键，图标对应的字母也更改。
    //   比如会员设置了 K，则收银台显示 K 会员」
    //
    // ★ v111 之前这些字母**只是界面上的徽标文字**，并没有真正的按键监听 ——
    //   本轮才把它做成真的快捷键（见 MainWindow 的字母键判定）。
    // ★ 全部的读取/校验/联动统一走 <see cref="HotKeys"/>，各界面不要自己拼字母字符串，
    //   否则「改了键但界面上还是老字母」这种 bug 会到处都是。

    /// <summary>是否启用字母快捷键（关掉之后字母全部当商品码输入，不会误触功能）。</summary>
    public bool LetterKeysOn { get; set; } = true;

    /// <summary>会员（默认 M）。</summary>
    public string KeyMember { get; set; } = "M";

    /// <summary>挂单（默认 G）。</summary>
    public string KeyHold { get; set; } = "G";

    /// <summary>商品查找（默认 F）。</summary>
    public string KeyGoods { get; set; } = "F";

    /// <summary>工作台（默认 W）。</summary>
    public string KeyWork { get; set; } = "W";

    /// <summary>兑奖（默认 H）。</summary>
    public string KeyPrize { get; set; } = "H";

    /// <summary>结算（默认 Enter，只允许在 Enter / 空格 之间改）。</summary>
    public string KeySettle { get; set; } = "Enter";

    // ---------------- v111：小票打印（模板 / 纸宽 / 份数 / 页脚 / 二维码） ----------------
    //
    // 需求方原话：「在设置，增加小票打印功能，并添加小票模板，增加几个好看的，详细的」。
    // 纸宽两种都要（58 / 80），模板三套（简约 simple / 品牌 brand / 明细 detail）。
    // 版式实现全在 <see cref="ReceiptPrinter"/>，这里只存用户选了什么。

    /// <summary>小票纸宽："58"（32 字符）或 "80"（48 字符）。认不出来的值一律回 58。</summary>
    public string PrintWidth { get; set; } = "58";

    /// <summary>小票模板："simple" / "brand" / "detail"。认不出来的值一律回 simple。</summary>
    public string PrintTemplate { get; set; } = "simple";

    /// <summary>打印份数（1~3）。</summary>
    public int PrintCopies { get; set; } = 1;

    /// <summary>小票页脚文字（门店电话 / 退换货说明等）。留空则用内置默认。</summary>
    public string PrintFooter { get; set; } = "";

    /// <summary>小票上是否打印二维码（写小票号，扫码可查）。</summary>
    public bool PrintQr { get; set; } = false;

    /// <summary>
    /// v1.3.0（需求方 2026-12-21）：**是否允许本机微调小票**。
    /// false（默认）= 完全按后台下发的模板（纸宽/模板/二维码/页脚都以后台为准）；
    /// true = 这台机的改动生效，后台模板不动。
    /// </summary>
    public bool PrintLocalOverride { get; set; } = false;

    // ---------------- ★ v1.0.128 票尾推荐 / 电子小票 ----------------

    /// <summary>
    /// 本机是否在小票票尾打印「为您推荐」商品。
    ///
    /// ★ 这是**二次开关**，任何一侧关着都不印：
    ///   · 后台（ERP「系统设置 · 小票设置」的「小票打印推荐商品」）才是权威；
    ///     后台没开 → ReceiptRecoStore 拉不到数据 → 这里设为 true 也不会多印一行。
    ///   · 本机这一侧关掉，适合"这台机纸卷短"或者"这台机只出极简票"的场景。
    /// 默认开（true）：后台开了就跟着生效，不必每台机再调一次。
    /// </summary>
    public bool PrintRecommend { get; set; } = true;

    /// <summary>
    /// LPT 直写通路下，票尾是否用 ESC/POS 指令画一个**真二维码**（指向顾客在线电子小票）。
    ///
    /// ⚠️ 默认**关**：老一代并口机不支持 GS(k) 二维码模型，指令会被当成乱码打印出来。
    ///    开通前必须在这台机上试一张，确认打得出来、顾客手机扫得开。
    ///    走 Windows 驱动通路时这个开关无效（驱动只接收文本，画不了二维码）。
    /// </summary>
    public bool PrintElecQr { get; set; } = false;

    // ---------------- ★ v1.0.108 打印通路：驱动 / LPT 直写 ----------------

    /// <summary>
    /// 小票打印通路：<c>"auto"</c>（默认）/ <c>"driver"</c>（走 Windows 打印驱动）/ <c>"lpt"</c>（直接写并口）。
    ///
    /// 为什么要三条路（需求方 v1.0.108「打印机加 LPT 打印功能，允许非驱动打印」，
    /// v1.0.111「真实场景里大部分是并口打印机」）：
    ///   ·<b>auto</b>：先看驱动那台——是真小票机就走驱动；是 PDF/XPS/传真这类虚拟打印机
    ///     （或者压根没装打印机）就自动改走并口，票照样出得来。门店不用懂这些。
    ///   ·<b>driver</b>：绝大多数热敏小票机都装了自己的 Windows 驱动，走它最稳，
    ///     而且能指定具体是哪台打印机（收银台 + 后台出小票两台机的情况很常见）。
    ///   · <b>lpt</b>：老式并口小票机、或者厂商只给了"接上就能用"不装驱动的机器。
    ///     这种情况在 Windows 里根本没有打印队列，驱动模式无从选择，
    ///     只能自己开 <c>\\.\LPT1</c> 把字节写进去。
    ///     代码层面见 <see cref="ReceiptPrinter.PrintRaw"/>。
    /// 认不出来的值一律回 "auto"（自动兜底最不容易让门店打不出票）。
    /// </summary>
    public string PrintMode { get; set; } = "auto";

    /// <summary>
    /// LPT 直写模式下的端口名，如 <c>"LPT1"</c> / <c>"LPT2"</c>。
    /// 只接受 LPT1~LPT9（<see cref="ReceiptPrinter"/> 里做白名单校验），
    /// 认不出来一律回 LPT1 —— 端口名会拼进 Win32 路径，绝不能任由配置随便写。
    /// </summary>
    public string PrintPort { get; set; } = "LPT1";

    /// <summary>
    /// driver 模式下指定用哪台打印机（<c>PrintQueue.FullName</c>，如<code>"EPSON TM-T88VII"</code>）。
    /// 空 = 系统默认打印机（老行为）。
    /// 为什么现在需要它：以前只取 <c>GetDefaultPrintQueue()</c>，
    /// 一台机装两台打印机（小票机 + 后台出单 A4）时没法指定，纸全打到 A4 上去了。
    /// </summary>
    public string ReceiptPrinter { get; set; } = "";

    // ---------------- v111：消息通知已读位（后台调价/新品下发） ----------------

    /// <summary>
    /// 已读到哪一条通知（后台下发的通知 id）。
    /// 比它新的通知才计入收银台顶栏的角标数字，点开看完即记账，角标清零。
    /// </summary>
    public string NoticeSeenId { get; set; } = "";

    // ---------------- v96：本机日志（文件日志 + 上传开关） ----------------

    /// <summary>
    /// 收银日志**是否上传到服务器**（需求方 v96 需求）。
    ///
    ///   关闭（默认）：所有日志只写本机 —— 安装目录 log\ 下的文本文件 + 本机库，
    ///                一条都不往服务器发。适合"不想占服务器、平时也不看后台"的店。
    ///   开启        ：从**开启那一刻**起的新日志才上传；开启之前的日志只留本机
    ///                （不给服务器补历史，避免一次性灌一大堆）。
    ///
    /// 不管开关是开是关，「立即上传日志」按钮都能用 —— 出问题时主动把日志包提交给技术。
    /// </summary>
    public bool LogUploadEnabled { get; set; } = false;

    /// <summary>开始上传的时间点（yyyy-MM-dd HH:mm:ss）。每次「从关到开」时刷新为本机当前时间；此前的日志忽略不上传。</summary>
    public string LogUploadFrom { get; set; } = "";

    /// <summary>本机文件日志保留天数（7~365，默认 30）。超期自动清理，防止把磁盘写满。</summary>
    public int LogKeepDays { get; set; } = 30;

    // ---------------- v112.3：桌面切换（需求方 2026-09-23） ----------------

    /// <summary>
    /// 是否允许切到桌面 / 窗口化（全屏 ↔ 窗口）。
    ///
    ///   关闭（默认）：登录后**锁死全屏** —— 双击标题栏也不还原、不给切到窗口，
    ///                 收银台一直是铺满整屏的样子。需求方原话：「取消最大化，登录就全屏和
    ///                 最小化，防止意外触摸顶部」—— 触摸屏上误碰顶部把收银台变成窗口，
    ///                 任务栏一露出来，顾客就能点到别的东西，这是要避免的。
    ///   开启        ：双击标题栏可在「铺满整屏」与「窗口化」之间来回切 —— **调试用**
    ///                 （要开浏览器查东西、要看桌面时方便）。
    ///
    /// ★ 默认关闭：交付给客户的机器就该锁全屏；只有技术支援 / 调试时才打开。
    /// </summary>
    public bool AllowDesktopSwitch { get; set; } = false;

    // ---------------- v1.0.66：顾客副屏（客显） ----------------
    //
    // 需求方 2026-10-08 需求：收银台接第二块屏给顾客看，内容由后台下发。
    // 四项本机设置（后台只维护「广告图 / 广告语」，推荐商品来自促销单）：
    //   ① 启用双屏     —— 这台机后面有没有挂副屏；
    //   ② 副屏配色     —— 米粒橙 / 生鲜绿；
    //   ③ 会员条显隐   —— 刷会员卡后副屏顶上那条要不要露；
    //   ④ 推荐商品     —— 右下角「猜您喜欢」要不要出。
    //
    // ★ 全部默认「保守」：DualScreenOn 默认 **false** —— 绝大多数收银机就一块屏，
    //   默认打开会在单屏机上白开一个窗口（还抢不到第二块屏的位置）。需求方确认：
    //   「只有一块屏时静默不显示副屏」。

    /// <summary>启用顾客副屏（第二块屏）。默认关，见上面说明。</summary>
    public bool DualScreenOn { get; set; } = false;

    /// <summary>副屏配色："orange"（米粒橙，品牌色，默认）或 "green"（生鲜绿）。</summary>
    public string ScreenPalette { get; set; } = "orange";

    /// <summary>副屏「会员条」是否显示（刷了会员卡才出内容）。默认开。</summary>
    public bool ScreenMemberBar { get; set; } = true;

    /// <summary>副屏「猜您喜欢」推荐商品是否显示。默认开。</summary>
    public bool ScreenRecoOn { get; set; } = true;

    // ---------------- v1.2.2：主界面「太米积分」浮动快捷钮 ----------------
    //
    // 需求方 2026-12-20 需求：太米积分支付要在**收银主界面**上有个自己的按钮，
    // 而且能拖着放到顺手的角落（每个店/每个收银员的习惯位置不一样）。
    //
    // 位置记在窗口内的左上角坐标（Canvas.Left / Canvas.Top）；-1 = 还没拖过，用默认位
    // （右下角、结算区上方）。窗口缩小时会夹回可见范围，不会拖出屏幕找不回来。

    /// <summary>太米积分快捷钮的横坐标（窗口内），-1 = 用默认位置。</summary>
    public double TaimiQuickX { get; set; } = -1;

    /// <summary>太米积分快捷钮的纵坐标（窗口内），-1 = 用默认位置。</summary>
    public double TaimiQuickY { get; set; } = -1;

    /// <summary>太米积分快捷钮是否显示（有些店不卖太米积分，嫌占地方可以关掉）。默认显示。</summary>
    public bool TaimiQuickShow { get; set; } = true;

    // ---------------- 读写 ----------------

    private static string Dir =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MiLiCashier");

    private static string FilePath => Path.Combine(Dir, "ui_settings.json");

    private static readonly JsonSerializerOptions Json = new()
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = true,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    // ---------------- v1.0.46：价签打印（需求方需求，参照主流收银界面价签工具） ----------------

    /// <summary>标签纸宽（mm）。默认 40（40×30 是最常用规格）。</summary>
    public double PriceTagW { get; set; } = 40;

    /// <summary>标签纸高（mm）。默认 30。</summary>
    public double PriceTagH { get; set; } = 30;

    /// <summary>价签字号缩放（0.5~3 任意数字，可直接输）。默认 1。</summary>
    public double PriceTagFontScale { get; set; } = 1.0;

    /// <summary>价签显示品名。</summary>
    public bool PriceTagShowName { get; set; } = true;

    /// <summary>价签显示售价（大字）。</summary>
    public bool PriceTagShowPrice { get; set; } = true;

    /// <summary>价签显示条码图形（扫码枪对准它扫）。</summary>
    public bool PriceTagShowBarcode { get; set; } = true;

    /// <summary>价签显示单位 / 规格。</summary>
    public bool PriceTagShowUnit { get; set; } = true;

    /// <summary>价签显示门店名（多店时好区分）。</summary>
    public bool PriceTagShowShop { get; set; } = true;

    /// <summary>价签显示打印日期。默认关（打一堆同款没必要每张都带日期）。</summary>
    public bool PriceTagShowDate { get; set; } = false;

    // ---- v1.0.47 追加 ----

    /// <summary>价签显示会员价（档案里填了才印）。</summary>
    public bool PriceTagShowMember { get; set; } = false;

    /// <summary>价签显示产地（档案里填了才印）。</summary>
    public bool PriceTagShowOrigin { get; set; } = false;

    /// <summary>价签显示自定义文字（内容见 <see cref="PriceTagCustomText"/>）。</summary>
    public bool PriceTagShowCustom { get; set; } = false;

    /// <summary>自定义文字内容（如「买一送一」）。</summary>
    public string PriceTagCustomText { get; set; } = "";

    /// <summary>旋转 180° 出纸（装纸方向反了时勾上）。</summary>
    public bool PriceTagRotate180 { get; set; } = false;

    /// <summary>
    /// 字段摆位（mm 坐标）："name=2,1.2;price=2,6.6;…"。
    /// 预览里拖完就存，打印与预览同源。空 = 回默认版面。
    /// </summary>
    public string PriceTagLayout { get; set; } = "";

    /// <summary>上次打印用的打印机名（空 = 用系统默认打印机）。</summary>
    public string PriceTagPrinter { get; set; } = "";

    // ---- v1.0.48：参数弹窗 / 逐字段样式 / 多条自定义文字 / 简称全名 ----

    /// <summary>
    /// 启用的字段，逗号分隔 key：name,price,member,barcode,unit,origin,shop,date（自定义文字不在这).
    /// 空 = 第一次升级，从老的 Show* 布尔字段迁移。
    /// </summary>
    public string PriceTagFields { get; set; } = "";

    /// <summary>品名取值："short" 简称（默认，空回退全名）/ "full" 全名。</summary>
    public string PriceTagNameSource { get; set; } = "short";

    /// <summary>
    /// 自定义文字多条，每条 "1|买一送一"（启用标记|文本），换行分隔。
    /// 空 = 第一次升级，从老的 PriceTagShowCustom/PriceTagCustomText 迁移。
    /// </summary>
    public string PriceTagCustomTexts { get; set; } = "";

    /// <summary>逐字段样式："key=字体名|倍数|粗体(1/0)"，分号分隔。没配的字段用默认。</summary>
    public string PriceTagStyles { get; set; } = "";

    /// <summary>读设置（文件不存在/损坏/数值越界都回默认值）。</summary>
    public static UiSettings Load()
    {
        UiSettings s = new();
        try
        {
            // 截图/自检模式：直接给出厂默认（见 ShotDefaults 的说明），本机存档一概不理
            if (!ShotDefaults && File.Exists(FilePath))
                s = JsonSerializer.Deserialize<UiSettings>(File.ReadAllText(FilePath), Json) ?? new UiSettings();
        }
        catch
        {
            // 解析失败：用默认值，不阻断收银
        }
        s.Normalize();
        return s;
    }

    /// <summary>
    /// 截图 / 自检模式的总闸：置 true 后 <see cref="Save"/> 一律不落盘。
    ///
    /// 为什么要有这个"总闸"（v106 补）：v105 只给 MainWindow 关窗那条路加了 `_shotNoSave`，
    /// 结果**别的保存点照样漏** —— 截图要摆拍成购物车在左 / 把悬浮块挪到屏幕中间，
    /// 那些动作会经 `FloatIconWindow.OnMoved`、布局快照等路径写进**需求方真实的**
    /// `ui_settings.json`，他下次打开收银台界面就整个翻了个个儿（v106 实测抓到了：
    /// 文件里 `CartOnLeft` 已经是 true）。
    /// 这种"到处都能 Save"的东西，**堵住唯一的出口**比在每个调用点判一次可靠。
    /// （与 `LogStore.Silent` / `FileLog.Silent` 同一套做法。）
    /// </summary>
    public static bool Silent { get; set; }

    /// <summary>
    /// 截图 / 自检模式：<see cref="Load"/> 一律给**出厂默认**，不读本机存档。
    ///
    /// 为什么还要封 Load（v107 补，v106 只堵了 Save 的漏）：
    ///   `Silent` 能让截图过程不再往 `ui_settings.json` 写东西，可**需求方机器上那份文件里
    ///   `CartOnLeft` 早就是 true 了**（v105 开发时被写进去的），文件本身没修回来。
    ///   于是截图进程一开就跑成"购物车在左"布局 —— 主界面商品区跑到右边，
    ///   「默认布局 / 商品卡位置 / 取单选中行」几条像素钉子全跟着错位（v107 实测踩到）。
    ///   截图是要拿来做回归基准的，**基准必须和用户存档无关**，否则同一版代码在两台机器上
    ///   跑出两套图，钉子就成了摆设。
    /// </summary>
    public static bool ShotDefaults { get; set; }

    public void Save()
    {
        if (Silent) return;          // 截图模式：绝不动用户真实设置

        Normalize();
        try
        {
            Directory.CreateDirectory(Dir);
            File.WriteAllText(FilePath, JsonSerializer.Serialize(this, Json));
        }
        catch
        {
            // 写不进去只影响"下次启动是否记得设置"，不影响收银
        }
    }

    /// <summary>把越界/异常的数值夹回安全范围（手改 JSON 写错了也不会把界面搞崩）。</summary>
    public void Normalize()
    {
        GoodsWidth = Clamp(GoodsWidth, 90, 400, 142);
        GoodsHeight = Clamp(GoodsHeight, 46, 200, 70);
        GoodsFontSize = Clamp(GoodsFontSize, 10, 22, 13.5);

        ColName = Clamp(ColName, 60, 400, 150);
        ColPrice = Clamp(ColPrice, 40, 200, 62);
        ColQty = Clamp(ColQty, 30, 160, 50);
        ColAmount = Clamp(ColAmount, 40, 220, 68);
        ColFlag = Clamp(ColFlag, 30, 140, 44);
        ColBarcode = Clamp(ColBarcode, 40, 300, 110);
        CartFontSize = Clamp(CartFontSize, 10, 26, 14);
        CashRounding = ClampInt(CashRounding, 0, 5, 0);
        CashRoundingFree = (decimal)Clamp((double)CashRoundingFree, 0d, 9.99d, 0.5d);

        // v77 分栏宽度：只夹"合理区间"，不夹到"当前窗口放得下" ——
        // 窗口尺寸是运行时才知道的，那个由 MainWindow.ApplyPaneWidths 兜底（超了按比例压回）。
        SaleWidth = Clamp(SaleWidth, 320, 1100, 476);
        CtrlWidth = Clamp(CtrlWidth, 70, 220, 84);

        /* v1.0.17（需求方 2026-12-18）：行列数上限从 12 收到 8。
           上限的依据是「最小的收款机屏幕也得点得到」：卡片最小 110×62（再窄商品名前两个字都放不下），
           1366×768 的机器商品区大约 800×600，最多 6 列 7 行；1920×1080 也才 8 列 8 行封顶。
           填 12 只会让卡片缩到 90 像素、名字糊成一片，早就不该放开。
           ★ 这里只管"存档里的值别越界"，真正这台机能放几行几列由 MainWindow.GetGoodsGridLimits 按
             实际商品区尺寸算（换显示器 / 窗口更小 → 运行时再压一次，见 RecalcGoodsBlockSize）。 */
        GoodsCols = GoodsCols <= 0 ? 0 : ClampInt(GoodsCols, 2, 8, 4);
        GoodsRows = GoodsRows <= 0 ? 0 : ClampInt(GoodsRows, 2, 8, 4);

        // v1.0.46 价签：纸宽高夹到热敏标签机合理区间；字号 0.5~3 任意（v1.0.47 放开三档限制）
        PriceTagW = Clamp(PriceTagW, 20, 210, 40);
        PriceTagH = Clamp(PriceTagH, 15, 210, 30);
        PriceTagFontScale = Clamp(PriceTagFontScale, 0.5, 3.0, 1.0);
        PriceTagPrinter = (PriceTagPrinter ?? "").Trim();
        PriceTagCustomText = (PriceTagCustomText ?? "").Trim();
        PriceTagLayout = (PriceTagLayout ?? "").Trim();
        PriceTagFields = (PriceTagFields ?? "").Trim();
        PriceTagCustomTexts = (PriceTagCustomTexts ?? "").Trim();
        PriceTagStyles = (PriceTagStyles ?? "").Trim();
        PriceTagNameSource = PriceTagNameSource == "full" ? "full" : "short";

        LogKeepDays = ClampInt(LogKeepDays, 7, 365, 30);
        LogUploadFrom = (LogUploadFrom ?? "").Trim();

        // v111 小票打印：认不出来的值一律回最保守的那一档（58mm + 简约模板）
        PrintWidth = (PrintWidth ?? "").Trim() == "80" ? "80" : "58";

        /* v1.0.41：PrintTemplate 不再只认内置三值 —— 后台「小票模板」下发的模板名也存这里，
           用户在设置窗选的模板即时生效（预览 + 打印同一条链路）。
           ★ 兼容铁律：老配置里的 simple/brand/detail 原样保留，匹配不到后台模板时
             Render() 会自动回退后台默认模板 —— 与升级前行为完全一致，不会打错版式。 */
        var tpl = (PrintTemplate ?? "").Trim();
        if (tpl.Length > 40) tpl = tpl.Substring(0, 40);
        PrintTemplate = tpl.Length == 0 ? "simple" : tpl;
        PrintCopies = ClampInt(PrintCopies, 1, 3, 1);
        PrintFooter = (PrintFooter ?? "").Trim();

        //★ v1.0.108 打印通路：PrintMode 只认 auto/driver/lpt；PrintPort 是要拼进 Win32 路径的
        //   （\\.\LPT1），**绝不能让配置随便写**，一律按 LPT1~LPT9 白名单夹。
        var pm = (PrintMode ?? "").Trim().ToLowerInvariant();
        PrintMode = pm == "lpt" ? "lpt" : pm == "driver" ? "driver" : "auto";
        PrintPort = NormalizeLptPort(PrintPort);
        ReceiptPrinter = (ReceiptPrinter ?? "").Trim();

        NoticeSeenId = (NoticeSeenId ?? "").Trim();

        // v111 快捷键：合法性 / 去重 / 与结算键冲突，全部交给 HotKeys 一处判定
        HotKeys.Normalize(this);

        // v101 主题：认不出来的值一律回暗色（手改 JSON 写错了也不会开出个空白界面）
        Theme = ThemeManager.Normalize(Theme);

        // v112 主题色：认不出来一律回薄荷青（同上，理由一样）
        Accent = AccentManager.Normalize(Accent);

        // v1.0.66 副屏配色：只认 orange / green，其它一律回橙（品牌色）
        ScreenPalette = (ScreenPalette ?? "").Trim().ToLowerInvariant() == "green" ? "green" : "orange";
    }

    private static int ClampInt(int v, int min, int max, int fallback)
    {
        if (v < min) return min;
        if (v > max) return max;
        return v;
    }

    /// <summary>
    /// ★ v1.0.108 并口名归一：只放行 <c>LPT1</c>~<c>LPT9</c>，其余一律回 <c>LPT1</c>。
    ///
    /// 为什么必须白名单：这个值最后会拼成 <c>\\.\LPT1</c> 交给 <c>CreateFile</c>。
    /// 虽然路径前缀已经限定死了（写不出别的文件），但白名单还能挡掉
    /// 手改JSON 写成 <c>LPT0</c> / <c>\\\\.\\COM1</c> / 超长串这类把打印线程卡死的值，
    /// 顺手也把大小写和空格统一掉。
    /// </summary>
    private static string NormalizeLptPort(string? port)
    {
        var p = (port ?? "").Trim().ToUpperInvariant();
        return p.Length == 4 && p.StartsWith("LPT") && p[3] >= '1' && p[3] <= '9'
            ? p
            : "LPT1";
    }

    private static double Clamp(double v, double min, double max, double fallback)
    {
        if (double.IsNaN(v) || double.IsInfinity(v)) return fallback;
        if (v < min) return min;
        if (v > max) return max;
        return v;
    }
}
