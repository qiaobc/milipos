using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Printing;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 一张小票要打印的全部内容（**收款那一刻的快照**）。
///
/// 为什么单独抽一个类，而不是打印函数直接读 MainWindow 的字段：
///   收款成功之后购物车和会员都会被清空（<c>ResetAfterPayment</c>），
///   打印又是在后台线程上慢慢跑的 —— 不先把数据拓下来，打出来的就是一张空单。
///
/// v111 新增 <see cref="Parts"/>：逐笔付款明细，给「明细」模板交班对账用。
///   只加这一个字段，**不动任何已有字段**（主界面依赖它们）。
/// </summary>
public sealed class ReceiptData
{
    public string TicketNo { get; init; } = "";
    public string Time { get; init; } = "";
    public string ShopName { get; init; } = "";
    public string Cashier { get; init; } = "";
    public string Member { get; init; } = "";
    public List<CartLine> Lines { get; init; } = new();
    public decimal Subtotal { get; init; }
    public decimal Discount { get; init; } = 100m;
    public decimal Payable { get; init; }
    public decimal Received { get; init; }
    public decimal Change { get; init; }
    public string Method { get; init; } = "";
    public string Copyright { get; init; } = "";
    /// <summary>是否顾客递了现钱（决定要不要打「实收 / 找零」两行）。</summary>
    public bool Tendered { get; init; }

    /// <summary>
    /// 收银机标识（v1.0.42）。后台「票面编排」里有一项「收银机」，默认取机器名 ——
    /// 不用改任何调用方就能印出来，多店多机对账时能分清是哪台打的。
    /// </summary>
    public string Device { get; init; } = Environment.MachineName;

    /// <summary>
    /// 逐笔付款（v111）。一笔单可分几次付，每次一笔 —— 明细模板按笔印，交班对账一眼对得上。
    /// 主界面 <c>BuildReceipt</c> 负责填；这里只定义，**绝不改已有字段**。
    /// </summary>
    public List<PayPart> Parts { get; init; } = new();

    /// <summary>
    /// 优惠券抵扣（元）与券名（v1.0.32）。
    /// 跟「折扣」是两回事：折扣是整单打折，券是独立的让利 —— 小票上分开印，对账才分得清。
    /// </summary>
    public decimal CouponCut { get; init; }
    public string CouponText { get; init; } = "";

    /// <summary>
    /// 积分抵现（v1.0.101）：用掉的积分与抵掉的金额（元）。
    /// 和券一样是独立让利行：小票上印「积分抵 -X.XX（Y 分）」，客人看得见、对账对得上。
    /// </summary>
    public decimal PointUse { get; init; }
    public decimal PointCut { get; init; }

    // ==================== 票尾「为您推荐」（v1.0.128） ====================
    //
    // 开关在 ERP 后台「系统设置 · 小票设置」（receipt.recommend.enable）——**服务端权威**：
    // 后台没开，这里就是空列表，前台不管什么设置都不该画这一块。
    //
    // 数据由 Data/ReceiptRecoStore 在打印前同步一次（在 FirePrint 的后台线程里，
    // 不占 UI、不让收银员等网络）；断网/超时就拿不到，票面退回老样子，绝不卡出票。

    /// <summary>推荐行（改 List 而不是 init：由 RecoStore 在出票前回填）。</summary>
    public List<RecoLine> Recos { get; } = new();

    /// <summary>分区标题（默认「为您推荐」，后台可改成「热卖推荐」等）。</summary>
    public string RecoTitle { get; set; } = "为您推荐";

    /// <summary>要不要在推荐行后面印价格（后台 receipt.recommend.show_price）。</summary>
    public bool RecoShowPrice { get; set; } = true;

    /// <summary>
    /// 电子小票在线地址（顾客扫码看的票）。空串 = 后台没开通 / 没拿到签名 → 不印二维码。
    /// 由 RecoStore 用 BaseUrl 拼，不走后台返回值里的绝对地址（那可能是内网域名）。
    /// </summary>
    public string EReceiptUrl { get; set; } = "";

    /// <summary>
    /// 本单会员在后台的主键（0 = 散客）。只给推荐接口用：
    /// 后台按它翻会员的历史购买记录来挑推荐商品，票面本身不印这个数字。
    /// </summary>
    public long MemberId { get; set; }

    // ==================== 品牌小票（好想来模板）用到的票面信息 ====================
    //
    // 这几项都是「有就印、没有就整行不印」，老模板一个字节都不受影响：
    //   · MemberPhone  会员手机号（打码后，如 150****9577）
    //   · PointEarn    本次获得积分（按门店积分比例估算，后台有品类规则/会员日倍数时以积分流水为准）
    //   · MemberPoints 会员当前总积分
    //   · Store*       门店信息：地址电话取门店档案，营业时间与服务热线取门店设置

    /// <summary>会员手机号（打码）。空 = 本单没会员，票面不印。</summary>
    public string MemberPhone { get; init; } = "";
    /// <summary>本次获得积分。0 = 不印（没会员 / 门店没配积分比例）。</summary>
    public int PointEarn { get; init; }
    /// <summary>会员当前总积分（含本单之前累计）。</summary>
    public decimal MemberPoints { get; init; }
    public string StoreAddress { get; init; } = "";
    public string StorePhone { get; init; } = "";
    public string StoreHours { get; init; } = "";
    public string StoreHotline { get; init; } = "";

    /// <summary>
    /// 是不是「补打」（v1.5.4）。true 时票头多印一行「*** 补打小票 ***」，
    /// 免得补打的票被当成新单入账、或者拿去二次退货。
    /// </summary>
    public bool Reprint { get; init; }
}

/// <summary>小票推荐区的一行。</summary>
public sealed class RecoLine
{
    public string Name { get; init; } = "";
    /// <summary>成交价（元）。</summary>
    public decimal Price { get; init; }
    /// <summary>原价（元）；0 表示没优惠，不印划线价。</summary>
    public decimal OldPrice { get; init; }
    /// <summary>促销标签（特价/折扣…）；空 = 不印。</summary>
    public string Tag { get; init; } = "";
    public string Unit { get; init; } = "";
}

/// <summary>
/// 小票打印（2026-09-21 新增，v111 改成模板化）。
///
/// 走的是 **系统默认打印机** —— 收银机装完小票机，在 Windows 里把它设成默认就行，
/// 收银台不用再配一遍。版式由 <see cref="ReceiptTemplate"/> 按纸宽（58/80）和模板
/// （simple/brand/detail）排好纯文本，这里只负责把文本送进打印机、并把打印通道守住。
///
/// ★ 三条底线（和"收银优先"一个思路）：
///   1. **绝不在 UI 线程上等打印机** —— 调用方（MainWindow.FirePrint）丢到后台线程；
///   2. **绝不抛异常** —— 没接打印机、驱动报错、纸张不够，全都只在状态栏说一句；
///   3. **绝不改账** —— 打印只是把已经记好的账复述一遍，不参与任何金额计算。
///
/// ★ 截图护栏：<c>UiSettings.ShotDefaults</c> 为真时 <see cref="Print"/> 直接返回成功、
///   不碰打印机，避免自检/摆拍时狂吐纸。预览（<see cref="ReceiptTemplate.Preview"/>）不受此闸影响。
/// </summary>
public static class ReceiptPrinter
{
    private static readonly FontFamily YaHei = new("Microsoft YaHei");

    /// <summary>打一张小票（按设置里的份数打 N 份）。返回 (是否成功, 给人看的原因)。</summary>
    public static (bool Ok, string Message) Print(ReceiptData d) => Print(d, null);

    /// <summary>
    /// 打一张小票，<paramref name="uiOverride"/> 非空时用它代替落盘配置（★ v1.0.108）。
    ///
    /// 存在的理由只有一条：设置页的「打印测试页」。用户在那儿改完打印机/并口就想马上试一张，
    /// 但设置要等点「保存并应用」才落盘 —— 不给重载就只能"改 → 保存 → 重开 → 试"，
    /// 调一次打印机要点五次，太蠢。正式出小票（<c>MainWindow.FirePrint</c>）一律走无参重载。
    /// </summary>
    public static (bool Ok, string Message) Print(ReceiptData d, UiSettings? uiOverride)
    {
        // 截图/自检模式：假成功、绝不真出纸（防止摆拍时小票机狂吐纸）
        if (UiSettings.ShotDefaults) return (true, "");

        // 设置读一次，两条通路共用（★ v1.0.108）
        UiSettings ui;
        try { ui = uiOverride ?? UiSettings.Load(); }
        catch { ui = new UiSettings(); }

        // ★ v1.0.128 票尾推荐装配：只在打印线程里做 —— UI 线程绝不等网络。
        //   拉不到（断网/后台没升级）就什么都没有，票面退回老样子，**出票一条都不许被卡**。
        if (ui.PrintRecommend)
        {
            try { ReceiptRecoStore.Attach(d, d.MemberId, ui.PrintRecommend); }
            catch { /* 推荐失败不影响出票 */ }
        }

        // 排版失败也不能崩收银台 —— 拦下来在状态栏说一句（放在分流之前：两条通路共用同一份文本）
        string text;
        try { text = ReceiptTemplate.Render(d, ui); }
        catch (Exception ex) { return (false, "排版失败（" + ex.Message + "）"); }

        // 份数：夹到 1~3（UiSettings.Normalize 已夹过，这里再兜一层），多份之间留空行当切纸
        int copies = ui.PrintCopies;
        if (copies < 1) copies = 1;
        if (copies > 3) copies = 3;
        var full = new StringBuilder();
        for (int i = 0; i < copies; i++)
        {
            if (i > 0) full.AppendLine();
            full.Append(text);
        }
        text = full.ToString();

        // ★ v1.0.108 按设置分流：LPT 直写（不经驱动）还是走 Windows 打印驱动。
        // ★ v1.0.111 第三条路「自动」：现实现场大量是并口机，机器上却可能只挂了个
        //   Microsoft Print to PDF 当默认；这种时候再问收银员"你选哪台"没意义，
        //   直接改走并口把票打出来 —— 打不出来才报错，且两边的理由一起说清楚。
        var mode = (ui.PrintMode ?? "").Trim().ToLowerInvariant();
        // 小票二维码内容：后台店长选「电子小票 / 评价系统 / 不打」，收银台跟着走（v1.5.2 抽成 ReceiptTemplate.QrUrl，
        // 排版层与打印层用同一份口径，票面上那块和并口末尾那条永远是同一个码）。
        var qr = ReceiptTemplate.QrUrl(d, ui);

        if (mode == "lpt") return PrintRaw(text, ui.PrintPort, qr);

        if (mode == "auto")
        {
            var q = ResolveQueue(ui);
            if (q != null && !IsVirtualQueue(q))
                return PrintByDriver(text, d.TicketNo, ui);

            // 驱动这台不是小票机（或压根没有打印机）→ 试并口
            var raw = PrintRaw(text, ui.PrintPort, qr);
            if (raw.Ok) return (true, "");

            var why = q == null ? "系统里没找到小票机" : "「" + (q.FullName ?? q.Name) + "」不是小票机";
            return (false, why + "；并口 " + (ui.PrintPort ?? "LPT1") + " 也没打开：" + raw.Message
                         + "。请按 F1 → 打印小票，选「LPT 并口直写」或指定收银小票机。");
        }

        return PrintByDriver(text, d.TicketNo, ui);
    }

    /// <summary>
    /// 通路①：走 Windows 打印驱动（默认）。
    ///
    /// ★ v1.0.108 可以指定打印机（<c>ui.ReceiptPrinter</c>）：一台机装两台打印机时
    /// （小票机 + 后台出 A4 单），以前只能取系统默认，纸容易打到A4 上；现在按名字取。
    /// 名字对不上（打印机被卸载/改名）就退回系统默认 —— 不能因为"选的那台暂时不在"
    /// 就把小票整个不打，那是收银事故。
    /// </summary>
    private static (bool Ok, string Message) PrintByDriver(string text, string ticketNo, UiSettings ui)
    {
        try
        {
            // 没指名 / 指名的没找到 → 系统默认（老行为）
            var queue = ResolveQueue(ui);
            if (queue == null) return (false, "系统里没有设置默认打印机");

            // ★ v1.0.111 虚拟打印机兜底：默认打印机如果是「Microsoft Print to PDF / XPS / OneNote / 传真」，
            //   PrintVisual 会弹一个模态的「将打印输出另存为」框，收银员被卡在小票上、后面还排着队。
            //   这类打印机不是小票机，直接提示去设置，绝不弹框。
            if (IsVirtualQueue(queue))
                return (false, "默认打印机是「" + (queue.FullName ?? queue.Name)
                             + "」，它不是小票机。请按 F1 → 打印小票，选好收银小票机再打。");

            var pd = new PrintDialog { PrintQueue = queue };

            // 排版宽度 = 打印机能打的实际宽度；取不到就用 58mm 小票机的常见值
            var width = 220.0;
            try
            {
                var cap = queue.GetPrintCapabilities(pd.PrintTicket);
                var area = cap?.PageImageableArea;
                if (area != null && area.ExtentWidth > 60) width = area.ExtentWidth;
            }
            catch { /* 取不到就用默认宽度，不影响打印 */ }

            var visual = BuildVisual(text, width);
            visual.Measure(new Size(width, double.PositiveInfinity));
            visual.Arrange(new Rect(new Size(width, Math.Max(1, visual.DesiredSize.Height))));
            visual.UpdateLayout();

            pd.PrintVisual(visual, "小票 " + ticketNo);
            return (true, "");
        }
        catch (Exception ex)
        {
            // 小票打不出来不是收银事故，说一句就过（钱已经收了、账已经记了）
            return (false, ex.Message);
        }
    }

    /// <summary>
    /// 找这次该用哪台打印队列：配置点名了就先找它，找不到（卸载 / 改名 / 没插）退回系统默认。
    /// 拿不到队列 / 没有默认机时返回 <c>null</c>（调用方各自给说法）。
    /// </summary>
    private static PrintQueue? ResolveQueue(UiSettings ui)
    {
        var want = (ui.ReceiptPrinter ?? "").Trim();
        if (want.Length > 0)
        {
            try
            {
                using var srv = new LocalPrintServer();
                var hit = srv.GetPrintQueues()
                             .FirstOrDefault(x => string.Equals(x.FullName, want, StringComparison.OrdinalIgnoreCase)
                                               || string.Equals(x.Name, want, StringComparison.OrdinalIgnoreCase));
                if (hit != null) return hit;
            }
            catch { /* 队列列表拿不到就往下走默认 */ }
        }

        try { return LocalPrintServer.GetDefaultPrintQueue(); }
        catch { return null; }
    }

    /// <summary>
    /// 这台队列是不是「不是小票机」的虚拟打印机（PDF / XPS / OneNote / 传真）。
    /// 命中它去打小票，Windows 会弹模态「将打印输出另存为」，收银员当场卡住。
    /// </summary>
    private static bool IsVirtualQueue(PrintQueue queue)
    {
        var qn = (queue.FullName ?? queue.Name ?? "").ToLowerInvariant();
        return qn.Contains("print to pdf") || qn.Contains("xps") || qn.Contains("onenote")
            || qn.Contains("fax") || qn.Contains("打印到 pdf") || qn.Contains("pdf 文档");
    }

    /// <summary>
    /// ★ v1.0.111 并口探测：这个 LPT 端口上到底有没有设备（能不能打开）。
    /// 设置页用它给下拉项打「已检测到 / 没有设备」，省得收银员在 LPT1~LPT9 里瞎试。
    /// 只开不写、立刻关，不会让打印机走纸。
    /// </summary>
    public static bool PortReady(string port)
    {
        var p = (port ?? "").Trim().ToUpperInvariant();
        if (p.Length != 4 || !p.StartsWith("LPT") || p[3] < '1' || p[3] > '9') return false;

        IntPtr h = IntPtr.Zero;
        try
        {
            h = CreateFile(@"\\.\" + p, 0x40000000, 0x03, IntPtr.Zero, 3 /* OPEN_EXISTING */, 0, IntPtr.Zero);
            return h != IntPtr.Zero && h.ToInt64() != -1;
        }
        catch { return false; }
        finally
        {
            if (h != IntPtr.Zero && h.ToInt64() != -1) CloseHandle(h);
        }
    }

    /// <summary>
    /// 通路②：★ v1.0.108 **LPT 直写，不经Windows 打印驱动**。
    ///
    /// 适用机型：老式并口小票机，或厂商只给"接上就能用"、根本不给装驱动的机器。
    /// 这种机在 Windows 里**没有打印队列**，驱动模式无从选择，只能自己开 <c>\\.\LPT1</c> 写字节。
    ///
    /// 字节怎么来的（和驱动模式的关键差别）：
    ///   小票文本是 GBK 编码的（老小票机都按 GB2312/GBK 出中文，UTF-8 会乱码）。
    ///   每行补<code>CR+LF</code>（并口打印机要 CR+LF 才换行，只给 LF 常常不挪纸），
    ///   末尾连打 5 个 <c>0x0C</code>（FF，走纸换页）把纸推出来并切断。
    ///   ⚠️ 不发 ESC/POS 指令 —— 非 ESC/POS 机（老松下/映美）对切纸指令的反应各不相同，
    ///   乱发指令轻则多打一截黑条，重则卡纸；用最朴素的换页符兼容性最好。
    ///
    /// 底线同 <see cref="Print"/>：绝不抛异常，绝不改账。
    /// </summary>
    private static (bool Ok, string Message) PrintRaw(string text, string port, string qrUrl = "")
    {
        //端口名白名单（LPT1~LPT9）。它会拼进 Win32 路径，绝不能让配置随便写。
        var p = (port ?? "").Trim().ToUpperInvariant();
        if (p.Length != 4 || !p.StartsWith("LPT") || p[3] < '1' || p[3] > '9')
            p = "LPT1";

        IntPtr h = IntPtr.Zero;
        try
        {
            // GENERIC_WRITE | FILE_SHARE_READ：并口是独占设备，别人占着就排队等着
            h = CreateFile(@"\\.\" + p, 0x40000000, 0x03, IntPtr.Zero, 3 /* OPEN_EXISTING */, 0, IntPtr.Zero);

            // 0x1 = FILE_INVALID_HANDLE_VALUE
            if (h == IntPtr.Zero || h.ToInt64() == -1)
            {
                // 两种最常见原因要给不同的说法，省得门店一句"打印机坏了"其实只是没插线
                return (false, "打不开并口 " + p + "：可能没插线、没开机，或端口被别的程序占着（可在「设备管理器→端口」里看）");
            }

            var bytes = BuildRawBytes(text, qrUrl);

            var total = bytes.Length;
            int sent = 0;
            while (sent < total)
            {
                var chunk = Math.Min(4096, total - sent);

                // Win32 的 WriteFile **不接受"从第几个字节开始"** —— 它只会从数组头开始写。
                // 所以想分片就得自己切一个 chunk 长的数组出来，拷过去再写。
                var slice = new byte[chunk];
                Buffer.BlockCopy(bytes, sent, slice, 0, chunk);

                var okWrite = WriteFile(h, slice, (uint)chunk, out var written, IntPtr.Zero);
                if (!okWrite)
                    return (false, $"写并口 {p} 失败（Win32 错误 {Marshal.GetLastWin32Error()}）");

                sent += (int)written;
                if (written <= 0)
                    return (false, $"写并口 {p} 卡住了（已写出 {sent}/{total} 字节），请检查打印机是否缺纸");

                // 小票机很慢，分片之间让一下，别把 CPU 睡死在这儿空转
                if (sent < total) System.Threading.Thread.Sleep(20);
            }

            return (true, "");
        }
        catch (Exception ex)
        {
            return (false, "LPT 打印出错（" + ex.Message + "）");
        }
        finally
        {
            if (h != IntPtr.Zero && h.ToInt64() != -1) CloseHandle(h);
        }
    }

    /// <summary>
    /// 排好的小票文本 → 并口要写的字节。
    /// GBK 编码（老小票机出中文的标准编码）+ 每行补 CR LF + 末尾连打5 个 FF 走纸。
    /// </summary>
    private static byte[] BuildRawBytes(string text, string qrUrl = "")
    {
        var sb = new StringBuilder();
        foreach (var line in (text ?? "").Replace("\r\n", "\n").Replace("\r", "\n").Split('\n'))
        {
            // 票头品牌图：并口直写只能出字符，画不了图 —— 整行跳过（不占纸、不留空行），
            // 图上那个品牌名在模板里另有「门店抬头」接着，票面照样认得出来是哪家店
            if (line.Contains("@@LOGO:")) continue;
            // 二维码标记：并口通路不印字符占位，二维码在正文末尾用 GS(k) 让打印机自己画（见 BuildRawBytes 末尾）
            if (line.Contains("@@QR:")) continue;
            sb.Append(line).Append("\r\n");   // CR LF 都要：只给 LF 在很多并口机上不换行
        }

        byte[] body;
        try
        {
            body = Encoding.GetEncoding("GBK").GetBytes(sb.ToString());
        }
        catch
        {
            // 极端情况（精简版 Windows 缺 GBK）：退回 UTF-8，宁可可能乱码也别打不出纸
            body = Encoding.UTF8.GetBytes(sb.ToString());
        }

        // ★ 二维码必须用**字节流**拼在文本后面，不能塞回 StringBuilder 再过一次编码：
        //   GS(k) 指令里有 0x00 和高位字节，GBK 会把它们当成字符重新编码一遍，
        //   打出来的是一坨乱码（甚至触发打印机自检），比没有二维码更糟。
        var ms = new MemoryStream();
        ms.Write(body, 0, body.Length);
        if (!string.IsNullOrWhiteSpace(qrUrl))
        {
            var qr = QrEscPos(qrUrl);
            ms.Write(qr, 0, qr.Length);
            ms.Write(new byte[] { 0x0A }, 0, 1);   // 二维码后补个换行，别贴着 FF
        }
        var ff = new byte[5];
        for (int i = 0; i < ff.Length; i++) ff[i] = 0x0C;  // FF ×5：走纸 + 切刀
        ms.Write(ff, 0, ff.Length);
        return ms.ToArray();
    }

    /// <summary>
    /// 生成 ESC/POS 二维码指令（GS(k) 模型2），用于 LPT 直写通路。
    ///
    /// 为什么不引二维码库：本程序长期坚持零第三方依赖（一条 exe 不挂任何 DLL），
    /// 而**打印机自己就会画二维码** —— 只要告诉它"把这串数据编成 QR"，机内的固件负责绘图，
    /// 我们这里只拼四条 GS(k) 命令。这也比在 58mm 纸上塞字符方块强：那个其实扫不出来。
    ///
    /// ⚠️ 默认关闭（UiSettings.PrintElecQr）：老机器有不支持 QR 模型的，
    ///    指令会被当成乱码打印出来。要不要开通得先在本机试一张确认机器支持。
    /// </summary>
    private static byte[] QrEscPos(string data)
    {
        var payload = Encoding.UTF8.GetBytes(data ?? "");
        int len = payload.Length + 3;                 // 数据长度 + 3 字节头
        byte pL = (byte)(len & 0xFF), pH = (byte)((len >> 8) & 0xFF);

        var ms = new MemoryStream();
        void Put(params byte[] bs) => ms.Write(bs, 0, bs.Length);

        Put(0x1D, 0x28, 0x6B, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00);   // 选模型 2
        Put(0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x43, 0x06);         // 点径 6
        Put(0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x45, 0x31);         // 纠错 M
        Put(0x1D, 0x28, 0x6B, pL, pH, 0x31, 0x50, 0x30);             // 存数据
        ms.Write(payload, 0, payload.Length);
        Put(0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x51, 0x30);         // 打印（内部译码）
        return ms.ToArray();
    }

    // ---------------- Win32 并口直写（自己声明 P/Invoke，不引 System.IO.Ports） ----------------
    // 为什么不用 SerialPort：它对 LPT 支持不稳（端口名映射、共享方式都和 Win32 直接开不一样），
    // 而并口只有"打开 / 写字节"两个动作，自己声明两个函数最直接，也少一个依赖。

    [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true, CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    private static extern IntPtr CreateFile(
        string lpFileName, uint dwDesiredAccess, uint dwShareMode, IntPtr lpSecurityAttributes,
        uint dwCreationDisposition, uint dwFlagsAndAttributes, IntPtr hTemplateFile);

    [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
    [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
    private static extern bool WriteFile(
        IntPtr hFile, byte[] lpBuffer, uint nNumberOfBytesToWrite,
        out uint lpNumberOfBytesWritten, IntPtr lpOverlapped);

    [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
    [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
    private static extern bool CloseHandle(IntPtr hObject);

    /// <summary>
    /// 把排好版的纯文本画成一个 Visual 交给 WPF 打印。
    ///
    /// ⚠️ 这里**故意写死黑白 + 不允许换行重排**：热敏小票机是单色，且文本已经按显示宽度
    ///   （中文 2 宽、英文 1 宽）排好版、右对齐和点号撑开都算好了；一旦允许 TextWrapping，
    ///   中文整行会被重新折行打歪。所以 NoWrap，宽度交给上层模板保证。
    ///
    /// 票头品牌图（v1.0.1xx）：模板里有 logo 区块时排版结果是 <c>@@LOGO:地址|品牌名@@</c> 一行，
    ///   这里把它换成图片（读本地缓存，打印线程绝不联网）；图没缓存到 / 解不出来，
    ///   就退回印品牌名 —— 宁可少一张图，不能少一行字、更不能不出票。
    /// </summary>
    private static FrameworkElement BuildVisual(string text, double width)
    {
        var panel = new StackPanel { Width = width, Background = Brushes.White };
        var buf = new StringBuilder();

        void FlushText()
        {
            if (buf.Length == 0) return;
            panel.Children.Add(new TextBlock
            {
                Text = buf.ToString().TrimEnd('\n'),
                FontFamily = YaHei,
                FontSize = 10.5,
                Foreground = Brushes.Black,
                Background = Brushes.White,
                TextWrapping = TextWrapping.NoWrap,   // 已按显示宽度排好，禁止重排，否则中文会溢出换行打歪
                Margin = new Thickness(3, 0, 3, 0),
            });
            buf.Clear();
        }

        foreach (var line in (text ?? "").Replace("\r\n", "\n").Split('\n'))
        {
            // 二维码标记（v1.5.2）：驱动通路画不出字符码，换成真正能扫的二维码图
            if (TryParseQr(line, out var qrData))
            {
                FlushText();
                var qrImg = BuildQrVisual(qrData, width);
                if (qrImg != null) panel.Children.Add(qrImg);
                continue;
            }

            if (!TryParseLogo(line, out var src, out var brand))
            {
                buf.Append(line).Append('\n');
                continue;
            }

            // 命中品牌图：先把前面的文字冲出去，再插一张图
            FlushText();
            var img = TryLoadLogoImage(src, width);
            if (img != null)
            {
                panel.Children.Add(img);
            }
            else if (brand.Length > 0)
            {
                panel.Children.Add(new TextBlock
                {
                    Text = brand,
                    FontFamily = YaHei,
                    FontSize = 16,
                    FontWeight = FontWeights.Bold,
                    Foreground = Brushes.Black,
                    Background = Brushes.White,
                    TextAlignment = TextAlignment.Center,
                    TextWrapping = TextWrapping.NoWrap,
                    Margin = new Thickness(3, 2, 3, 2),
                });
            }
        }
        FlushText();

        // 留一点尾部走纸，方便撕纸
        panel.Children.Add(new Border { Height = 24, Background = Brushes.Transparent });

        return new Border
        {
            Background = Brushes.White,
            Padding = new Thickness(2),
            Child = panel,
        };
    }

    /// <summary>解析二维码标记 <c>@@QR:内容@@</c>（不是这一行返回 false）。</summary>
    private static bool TryParseQr(string line, out string data)
    {
        data = "";
        if (line == null) return false;
        var s = line.Trim();
        if (!s.StartsWith("@@QR:", StringComparison.Ordinal) || !s.EndsWith("@@", StringComparison.Ordinal)) return false;
        if (s.Length <= 7) return false;
        data = s.Substring(5, s.Length - 7);
        return data.Length > 0;
    }

    /// <summary>
    /// 真二维码（v1.5.2）：用 ZXing 现场把 URL 编成 QR 点阵，再按矢量画到纸上。
    ///
    /// 为什么必须自己画：驱动通路只能把「图形」交给打印机，字符方块码扫不出来 ——
    /// 之前票尾那堆 <c>#</c> 就是占位符，顾客拿手机怎么扫都没反应（需求方实测反馈）。
    /// 这里编码失败一律返回 null（宁可不印，也绝不印一个假码）。
    /// </summary>
    internal static FrameworkElement? BuildQrVisual(string data, double width)    {
        var matrix = QrMatrix(data);
        if (matrix == null) return null;

        var dv = new DrawingVisual();
        using (var dc = dv.RenderOpen())
        {
            dc.DrawRectangle(Brushes.White, null, new Rect(0, 0, matrix.Width, matrix.Height));
            for (int y = 0; y < matrix.Height; y++)
            {
                int x = 0;
                while (x < matrix.Width)
                {
                    if (!matrix[x, y]) { x++; continue; }
                    int run = 0;
                    while (x + run < matrix.Width && matrix[x + run, y]) run++;
                    dc.DrawRectangle(Brushes.Black, null, new Rect(x, y, run, 1));
                    x += run;
                }
            }
        }

        // 58mm 纸（可打宽度约 220）上 ~30mm 见方最稳：既不过分占纸，203dpi 下也扫得动
        double size = width * 0.42;
        if (size > width - 24) size = width - 24;
        if (size < 90) size = Math.Min(90, width - 16);
        if (size < 40) return null;

        return new System.Windows.Shapes.Rectangle
        {
            Width = size,
            Height = size,
            HorizontalAlignment = HorizontalAlignment.Center,
            Margin = new Thickness(0, 2, 0, 2),
            Fill = new VisualBrush(dv)
            {
                Stretch = Stretch.Fill,
                ViewboxUnits = BrushMappingMode.Absolute,
                Viewbox = new Rect(0, 0, matrix.Width, matrix.Height),
            },
        };
    }

    /// <summary>编 QR 点阵（UTF-8、纠错 M、留 2 格静区）；编不出来返回 null。</summary>
    internal static ZXing.Common.BitMatrix? QrMatrix(string data)
    {
        data = (data ?? "").Trim();
        if (data.Length == 0) return null;
        try
        {
            var hints = new Dictionary<ZXing.EncodeHintType, object>
            {
                [ZXing.EncodeHintType.CHARACTER_SET] = "UTF-8",
                [ZXing.EncodeHintType.ERROR_CORRECTION] = ZXing.QrCode.Internal.ErrorCorrectionLevel.M,
                [ZXing.EncodeHintType.MARGIN] = 2,      // 静区：太小很多手机扫不出
            };
            return new ZXing.QrCode.QRCodeWriter().encode(data, ZXing.BarcodeFormat.QR_CODE, 0, 0, hints);
        }
        catch { return null; }
    }

    /// <summary>解析票头图标记 <c>@@LOGO:地址|品牌名@@</c>（不是这一行返回 false）。</summary>
    private static bool TryParseLogo(string line, out string src, out string brand)
    {
        src = ""; brand = "";
        if (line == null) return false;
        var s = line.Trim();
        if (!s.StartsWith("@@LOGO:", StringComparison.Ordinal) || !s.EndsWith("@@", StringComparison.Ordinal)) return false;
        var body = s.Substring(7, s.Length - 9);
        int bar = body.LastIndexOf('|');
        if (bar >= 0) { src = body.Substring(0, bar).Trim(); brand = body.Substring(bar + 1).Trim(); }
        else src = body.Trim();
        return true;
    }

    /// <summary>
    /// 读本地缓存的品牌图 → WPF 图片元素（宽度夹在纸宽内）。
    /// 缓存没有就返回 null（调用方退回印品牌名）：**打印线程不联网**，网慢不能拖住出票。
    /// </summary>
    private static System.Windows.Controls.Image? TryLoadLogoImage(string src, double width)
    {
        try
        {
            var local = MiLiCashier.Data.LogoCache.Local(src);
            if (local.Length == 0) return null;

            var bmp = new BitmapImage();
            bmp.BeginInit();
            bmp.CacheOption = BitmapCacheOption.OnLoad;      // 一次读进内存，别占着文件
            bmp.CreateOptions = BitmapCreateOptions.IgnoreColorProfile;
            bmp.UriSource = new Uri(local, UriKind.Absolute);
            bmp.EndInit();
            bmp.Freeze();

            double maxW = Math.Max(80, width - 16);
            double w = Math.Min(maxW, bmp.PixelWidth * 0.26);   // 小票机 ~203dpi：按 1/4 缩到纸上宽度
            if (w < 24) w = 24;
            double h = bmp.PixelHeight * (w / Math.Max(1, bmp.PixelWidth));

            return new System.Windows.Controls.Image
            {
                Source = bmp,
                Width = w,
                Height = h,
                Stretch = Stretch.Uniform,
                HorizontalAlignment = HorizontalAlignment.Center,
                Margin = new Thickness(0, 2, 0, 2),
            };
        }
        catch { return null; }   // 图坏了就当没有：宁可印品牌名，也不能不出票
    }

    // ============================================================
    // 自检（v1.5.2）：折后价取值 + 真二维码 —— 只给 --shot 自检脚本调，正常收银不走这里
    // ============================================================

    /// <summary>把刚画出来的二维码位图交给 ZXing 回解一次：解得出来才算真能扫。</summary>
    internal static bool TryDecodeQr(BitmapSource src, out string text)
    {
        text = "";
        try
        {
            var conv = new FormatConvertedBitmap(src, PixelFormats.Bgr24, null, 0);
            int w = conv.PixelWidth, h = conv.PixelHeight;
            int stride = w * 3;
            var buf = new byte[stride * h];
            conv.CopyPixels(buf, stride, 0);
            var ls = new ZXing.RGBLuminanceSource(buf, w, h);
            var reader = new ZXing.QrCode.QRCodeReader();
            var result = reader.decode(new ZXing.BinaryBitmap(new ZXing.Common.HybridBinarizer(ls)));
            if (result == null) return false;
            text = result.Text ?? "";
            return text.Length > 0;
        }
        catch (Exception ex) { text = "异常：" + ex.Message; return false; }
    }

    /// <summary>
    /// 把「一行 189.90 打 5 折」的票面排出来，核对折后价列是不是 94.95；
    /// 再把评价二维码编成点阵、画成图存 png —— 假码扫不出来，这一步能直接看出来。
    /// </summary>
    internal static string DebugReceiptSelfTest(string dir)
    {
        var sb = new StringBuilder();
        try
        {
            var d = new ReceiptData
            {
                TicketNo = "202612220826463380003",
                Time = "2026-12-22 08:26:46",
                ShopName = "米粒便利店（临沂罗庄店）",
                Cashier = "管理员",
                Lines =
                {
                    new CartLine { Name = "立白 家庭装洗发水 2L", Price = 189.90m, OrigPrice = 189.90m, Qty = 1m, Unit = "瓶", LineDiscountPercent = 50m },
                },
                Subtotal = 94.95m, Payable = 94.95m, Discount = 100m,
            };
            var tpl = new TicketTpl
            {
                Paper = "58", Cols = 32,
                Layout = new TicketTplLayout
                {
                    Blocks = new List<TicketTplBlock> { new() { T = "items", On = 1, Cols5 = 1 } },
                },
            };
            var text = ReceiptTemplate.RenderByLayout(d, new UiSettings { PrintWidth = "58" }, tpl);
            sb.AppendLine("---- 折后价（189.90 打 5 折）----");
            sb.AppendLine(text.TrimEnd());
            bool ok = text.Contains("94.95") && !text.Contains("折后价" + Environment.NewLine);
            sb.AppendLine("折后价自检：" + (ok ? "OK" : "FAIL"));
        }
        catch (Exception ex) { sb.AppendLine("折后价自检异常：" + ex.Message); }

        try
        {
            // v1.5.2：走真实取值链 —— 后台只填「/review.html」这种站内相对地址，
            //   QrUrl 必须补成完整域名，否则手机扫出来是「/review.html」打不开页面。
            CashierConfigStore.LastQrMode = "review";
            CashierConfigStore.LastQrReviewUrl = "/review.html?no={no}";
            AppConfig.Backend.Url = "http://47.104.144.149";
            var d2 = new ReceiptData { TicketNo = "202612220826463380003", Time = "2026-12-22 08:26:46" };
            var url = ReceiptTemplate.QrUrl(d2, new UiSettings { PrintWidth = "58" });
            sb.AppendLine("qr.url=" + url);
            bool urlOk = url.StartsWith("http://", StringComparison.OrdinalIgnoreCase) && url.Contains("202612220826463380003");
            sb.AppendLine("二维码取址自检：" + (urlOk ? "OK（相对地址已补全域名）" : "FAIL"));

            var m = QrMatrix(url);
            sb.AppendLine("qr.matrix=" + (m == null ? "null" : m.Width + "x" + m.Height));

            var vis = BuildQrVisual(url, 220);
            if (vis == null) { sb.AppendLine("qr.visual=null（编码失败）"); }
            else
            {
                vis.Measure(new Size(220, double.PositiveInfinity));
                var h = Math.Max(1, vis.DesiredSize.Height);
                vis.Arrange(new Rect(new Size(220, h)));
                vis.UpdateLayout();

                var rtb = new RenderTargetBitmap(220, (int)Math.Ceiling(h), 96, 96, PixelFormats.Pbgra32);
                rtb.Render(vis);
                var enc = new PngBitmapEncoder();
                enc.Frames.Add(BitmapFrame.Create(rtb));
                var png = Path.Combine(dir, "_selfcheck152_qr.png");
                using (var fs = File.Create(png)) enc.Save(fs);
                sb.AppendLine("qr.visual=" + (int)vis.Width + "x" + (int)vis.Height + " → " + png);

                // ★ 关键证据：把刚渲染出来的位图交给 ZXing 回解一次 —— 解得出来才算「真能扫」。
                sb.AppendLine("qr.decode=" + TryDecodeQr(rtb, out var txt) + " → " + txt);
            }
            sb.AppendLine("二维码自检：" + (vis != null && m != null && urlOk ? "OK" : "FAIL"));
        }
        catch (Exception ex) { sb.AppendLine("二维码自检异常：" + ex.Message); }

        try
        {
            // v1.5.3：票头不许印别家店招名。两种来源都要过：
            //   ① 老客户端缓存的旧模板（品牌名写着别家 + 挂着别家 logo 图）
            //   ② 后台新模板（logo 块文字留空，期望自动打本店门店名）
            var dt = new ReceiptData
            {
                TicketNo = "202612220826463380003",
                Time = "2026-12-22 08:26:46",
                ShopName = "米粒便利店（临沂罗庄店）",
                Cashier = "管理员",
                Lines = { new CartLine { Name = "农夫山泉 550ml", Price = 2m, OrigPrice = 2m, Qty = 1m, Unit = "瓶" } },
                Subtotal = 2m, Payable = 2m,
            };
            int CountOf(string s, string sub)
            {
                if (string.IsNullOrEmpty(s) || string.IsNullOrEmpty(sub)) return 0;
                int n = 0, i = 0;
                while ((i = s.IndexOf(sub, i, StringComparison.Ordinal)) >= 0) { n++; i += sub.Length; }
                return n;
            }

            // 票头大字是「大字号」：Big() 会在每个字后面插一个空格（老票面就是「好 想 来」这种字距），
            // 所以比对前先把空白去掉，否则永远匹配不上。
            string Sq(string s) { return string.Concat((s ?? "").Where(ch => !char.IsWhiteSpace(ch))); }

            // ① 回归用例：门店本来就叫「好想来」，模板 logo 也写着它 ——
            //    必须原样打出来。v1.6.0 的全票「品牌替换」会把它改成本店门店名，属于严重 bug（v1.6.1 已删）。
            var haoTpl = new TicketTpl
            {
                Paper = "58", Cols = 32,
                Layout = new TicketTplLayout
                {
                    Blocks = new List<TicketTplBlock>
                    {
                        new() { T = "logo", On = 1, Align = "center", Size = "lg", Text = "好想来", Src = "" },
                        new() { T = "shop", On = 1, Align = "center", Size = "lg" },
                    },
                },
            };
            var dtHao = new ReceiptData
            {
                TicketNo = dt.TicketNo, Time = dt.Time, Cashier = dt.Cashier,
                ShopName = "好想来（临沂罗庄店）", Copyright = dt.Copyright,
            };
            var t1 = ReceiptTemplate.RenderByLayout(dtHao, new UiSettings { PrintWidth = "58" }, haoTpl);
            var s1 = Sq(t1);
            var head1 = t1.Split('\n').FirstOrDefault(l => Sq(l).Contains("好想来")) ?? "(没印出模板品牌字)";
            bool ok1 = s1.Contains(Sq(dtHao.ShopName)) && CountOf(s1, Sq(dtHao.ShopName)) == 1;
            sb.AppendLine("---- 票头①（门店本来就叫这个名：字面必须原样保留）----");
            sb.AppendLine(head1.TrimEnd());
            sb.AppendLine("票头不改店名自检：" + (ok1 ? "OK（原样打出，没有替换任何一个字）" : "FAIL"));

            var newTpl = new TicketTpl
            {
                Paper = "58", Cols = 32,
                Layout = new TicketTplLayout
                {
                    Blocks = new List<TicketTplBlock>
                    {
                        new() { T = "logo", On = 1, Align = "center", Size = "lg", Text = "", Src = "" },
                        new() { T = "shop", On = 1, Align = "center", Size = "lg" },
                    },
                },
            };
            var t2 = ReceiptTemplate.RenderByLayout(dt, new UiSettings { PrintWidth = "58" }, newTpl);
            var s2 = Sq(t2);
            var head2 = t2.Split('\n').FirstOrDefault(l => Sq(l).Contains(dt.ShopName)) ?? "(没印出门店名)";
            bool ok2 = CountOf(s2, dt.ShopName) == 1 && !s2.Contains("@@LOGO:");
            sb.AppendLine("---- 票头②（新模板：logo 文字留空）----");
            sb.AppendLine(head2.TrimEnd());
            sb.AppendLine("票头默认门店名自检：" + (ok2 ? "OK" : "FAIL"));
        }
        catch (Exception ex) { sb.AppendLine("票头去品牌自检异常：" + ex.Message); }

        return sb.ToString();
    }
}
