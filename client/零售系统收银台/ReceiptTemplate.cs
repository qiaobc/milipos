using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 小票排版（v111 新增，需求方需求：三套模板 + 58/80 两种纸宽）。
///
/// 全部产出**纯文本** —— 不依赖任何 NuGet、不引二维码库。中文按 2 个显示宽度算、
/// 英文数字按 1 算（见 <see cref="Wide"/>），商品名过长尾部截断加 <c>..</c>，
/// 金额右对齐、名称与金额之间用点号撑开。这样 80mm 下中文行也不会因为 String.Length
/// 数错格子而溢出换行打歪。
///
/// 对外：
///   · <see cref="Preview"/> —— 返回排版好的纯文本（不打印），给设置窗预览 + 自检脚本断言用；
///   · <see cref="Render"/>  —— 打印内部用，和 Preview 同一条排版链路；
///   · <see cref="ShotPreviewAll"/> —— 一次性产出 3 模板 × 2 纸宽样例，供自检"每套不空、每行不超宽"。
/// </summary>
public static class ReceiptTemplate
{
    // ---------------- 纸宽（一行能放几个半角字符） ----------------
    internal const int Col58 = 32;
    internal const int Col80 = 48;
    internal const int ColA4 = 96;

    /// <summary>"80" → 48 字符，"A4" → 96 字符，其它（含 "58"）→ 32 字符。</summary>
    public static int ColumnsFor(string paper)
    {
        var p = (paper ?? "").Trim().ToUpperInvariant();
        return p switch
        {
            "80" => Col80,
            "A4" => ColA4,
            _    => Col58,
        };
    }

    // ============================================================
    // 宽度工具：中文算 2 宽、英文数字算 1 宽
    // ============================================================

    /// <summary>
    /// 一个字符占几格：ASCII / 拉丁字母数字 = 1；CJK、全角标点、假名、Hangul = 2。
    /// 用 <c>c &gt; 0x2E7F</c> 一刀切：覆盖了几乎所有 CJK 与全角字符，又不会把 é/° 这类
    /// 半角拉丁-1 误判成宽（它们都小于 0x2E7F）。
    /// </summary>
    public static int Wide(string s)
    {
        if (s == null) return 0;
        int w = 0;
        foreach (char c in s) w += IsWide(c) ? 2 : 1;
        return w;
    }

    private static bool IsWide(char c) => c > 0x2E7F;

    /// <summary>居中（左右留空）；超宽则截断。</summary>
    public static string Center(string s, int total)
    {
        s = s ?? "";
        int w = Wide(s);
        if (w >= total) return Trim(s, total);
        int left = (total - w) / 2;
        return new string(' ', left) + s + new string(' ', total - w - left);
    }

    /// <summary>
    /// 截断到 total 显示宽度，尾部加 <c>..</c>（中文算 2 宽，所以截断点也按宽度算，
    /// 不会出现「截掉半个汉字」）。
    /// </summary>
    public static string Trim(string s, int total)
    {
        s = s ?? "";
        if (Wide(s) <= total) return s;
        int budget = total - 2;          // 给 ".." 留两位
        if (budget < 0) budget = 0;
        var sb = new StringBuilder();
        int w = 0;
        foreach (char c in s)
        {
            int cw = IsWide(c) ? 2 : 1;
            if (w + cw > budget) break;
            sb.Append(c);
            w += cw;
        }
        sb.Append("..");
        return sb.ToString();
    }

    /// <summary>一整行铺满分隔线（'-' 或 '='）。</summary>
    public static string Sep(char ch, int total) => new string(ch, total);

    /// <summary>
    /// 左文 + 右文，中间用 fill 撑开（默认点号）。金额右对齐、名称过长自动截断。
    /// 例：<c>名称............12.00</c>
    /// </summary>
    public static string FillLine(string left, string right, int total, char fill = '.')
    {
        right = right ?? "";
        int rw = Wide(right);
        // 给右边 + 至少一个撑开字符留位置；名字过长就截断（保证整行显示宽度不超 total）
        int budget = total - rw - 1;
        if (budget < 0) budget = 0;
        left = Trim(left ?? "", budget);
        int gap = total - Wide(left) - rw;
        if (gap < 1) gap = 1;
        return left + new string(fill, gap) + right;
    }

    // ============================================================
    // 对外入口
    // ============================================================

    /// <summary>
    /// 返回排版好的纯文本（不打印）。签名给设置窗预览用，也给自检脚本读取断言用。
    /// 预览**不受** UiSettings.ShotDefaults 影响（那闸只拦真出纸的 Print）。
    /// </summary>
    public static string Preview(ReceiptData d, UiSettings ui) => ReadableQrMarkers(Render(d, ui));

    /// <summary>
    /// 打印内部用：按 ui 里的模板/纸宽排出一张小票的纯文本（单份，不含份数复制）。
    ///
    /// v1.0.41 优先级修正（需求方反馈「选了纸宽/模板，右侧预览没任何变化」）：
    ///   ① **纸宽一律以本机设置为准**（ColumnsFor(ui.PrintWidth)）—— 纸宽是打印机硬件属性，
    ///      后台模板自带的 Paper/Cols 不再覆盖它。原实现「后台模板优先且连纸宽一起用」
    ///      会把设置窗里那两个下拉整体丢弃，点什么都不动。
    ///   ② **模板**：后台有模板时按设置窗选的名字挑（FindTicket），挑不到用后台默认模板
    ///      —— 老配置存的是 simple/brand/detail，必然挑不到，于是走默认模板，行为不变；
    ///      后台完全没有模板才回退内置三套版式。
    /// </summary>
    /// <param name="builtinOnly">true = 强制走内置三套版式（自检脚本用，不受后台模板影响）。</param>
    /// <summary>
    /// v1.5.4：补打的票在票头加一行醒目标记。
    /// 为什么非要标：补打的票和原票长得一模一样，顾客拿它去退货、或者店员当成新单入账，
    /// 一张票就会被算两次。标注「补打」是最省事也最不容易漏的防呆。
    /// </summary>
    static string MarkReprint(ReceiptData d, int w, string body)
    {
        if (d == null || !d.Reprint) return body;
        return Center("*** 补打小票（非首次打印）***", w) + Environment.NewLine + body;
    }

    internal static string Render(ReceiptData d, UiSettings ui, bool builtinOnly = false)
    {
        int w = ColumnsFor(ui.PrintWidth);

        if (!builtinOnly)
        {
            /* v1.0.34：后台「小票模板」可视化配好的那套**优先** —— 需求方要求「模板在后台编辑，
               收银台自动同步」。读不到（老后台 / 断网无缓存 / 后台没建模板）才走内置三套版式。 */
            try
            {
                var tpl = CashierConfigStore.Cached()?.FindTicket(ui.PrintTemplate);
                if (tpl?.Layout?.Blocks is { Count: > 0 })
                {
                    return MarkReprint(d, w, RenderByLayout(d, ui, tpl, w));
                }
            }
            catch
            {
                // 读缓存出任何问题都不该拦住打印 —— 下面回退内置版式
            }
        }

        try
        {
            return (ui.PrintTemplate ?? "simple") switch
            {
                "brand" => MarkReprint(d, w, Brand(d, ui, w)),
                "detail" => MarkReprint(d, w, Detail(d, ui, w)),
                _ => MarkReprint(d, w, Simple(d, ui, w)),
            };
        }
        catch (Exception)
        {
            // 任何模板意外都回退最简版，保证总能出一张票，绝不连累收款
            try { return MarkReprint(d, w, Simple(d, ui, w)); }
            catch { return "小票排版异常\n"; }
        }
    }

    // ============================================================
    // 后台可视化模板（v1.0.34）
    //
    // 区块 id 与后台 inc/ticket_tpl.php 的 ticket_block_catalog() 逐一对齐；
    // 认不出的区块**直接跳过**（而不是当错误）—— 后台将来加新区块时，老收银台最多不印那一块，
    // 不会因为多了个字段就打不出票。
    // ============================================================

    /// <summary>
    /// 按后台同步下来的可视化模板排版。
    /// v1.0.41：列数由调用方传（本机纸宽优先），只有没传时才退回模板自带的 Paper/Cols。
    /// </summary>
    internal static string RenderByLayout(ReceiptData d, UiSettings ui, TicketTpl tpl, int? width = null)
    {
        var blocks = tpl?.Layout?.Blocks;
        int w = width ?? ColumnsFor(tpl?.Paper ?? "58");
        if (blocks == null || blocks.Count == 0) return Simple(d, ui, w);

        var b = new StringBuilder();
        var brandHeader = "";   // 票头大字已经印过什么（避免门店名重复打两遍）

        foreach (var blk in blocks)
        {
            if (blk.On == 0) continue;
            var align = string.IsNullOrEmpty(blk.Align) ? "left" : blk.Align.Trim().ToLowerInvariant();
            var id    = (blk.T ?? "").Trim().ToLowerInvariant();
            /* 宽度(字节)（v1.0.42）：后台「票面编排」那一栏。0 = 整行；填了比整行小的值
               就按它对齐（这行只占那么宽，超了截断）—— 与后台预览同一套算法。 */
            int bw = (blk.Pad > 0 && blk.Pad < w) ? blk.Pad : w;

            switch (id)
            {
                case "logo":
                    /* 票头大字（v1.5.3）：
                       模板里没写品牌名 → 打本店门店名（票头永远不能印别人的牌子）；
                       老模板缓存里如果还留着示例品牌名 / 示例品牌图，一律丢掉、回落门店名。
                       配了图片地址就输出一行标记 @@LOGO:地址|品牌名@@ —— 打印驱动通路把它换成图片，
                       LPT 直写通路跳过这一行（老并口机画不了图，跳过后照常出票）。 */
                    {
                        var brand = (blk.Text ?? "").Trim();
                        var src = (blk.Src ?? "").Trim();
                        // 只做「模板没写品牌 → 用本店门店名」这一件事。
                        // 不做任何按字面匹配的替换：门店自己就叫这个名字、或商品名里含这几个字，
                        // 都不能被改写（v1.6.1 修：以前全票兜底替换会把真店名打错）。
                        if (brand.Length == 0) brand = (d.ShopName ?? "").Trim();
                        brandHeader = brand;
                        if (src.Length > 0)
                            b.AppendLine("@@LOGO:" + src + "|" + brand + "@@");
                        else if (brand.Length > 0)
                            b.AppendLine(Line(BigFit(brand, blk.Size, bw), bw, align));
                    }
                    break;

                case "shop":
                    /* 票头已经用大字打过同一个门店名时，这里不再重复印一遍 */
                    if (brandHeader.Length > 0 && brandHeader == (d.ShopName ?? "").Trim()) break;
                    b.AppendLine(Line(BigFit(d.ShopName, blk.Size, bw), bw, align));
                    break;

                case "title":
                    b.AppendLine(Line(Big(blk.Text ?? "", blk.Size), bw, align));
                    break;

                case "sub":
                    foreach (var ln in SplitLines(blk.Text ?? ""))
                        b.AppendLine(Line(Big(ln, blk.Size), bw, align));
                    break;

                case "line":
                    b.AppendLine(Sep(LineChar(blk.Char), bw));
                    break;

                case "blank":
                    for (int i = 0; i < Math.Clamp(blk.Lines, 1, 6); i++) b.AppendLine();
                    break;

                case "meta":
                    AppendMeta(b, d, blk, bw);
                    break;

                case "items":
                    AppendItems(b, d, w, numbered: blk.Numbered != 0, barcode: blk.Barcode != 0, subline: blk.Subline != 0, cols4: blk.Cols4 != 0, cols5: blk.Cols5 != 0);
                    break;

                case "totals":
                    AppendTotals(b, d, w, received: blk.Received != 0, method: blk.Method != 0,
                        count: blk.Count != 0, orderTotal: blk.OrderTotal != 0, discountRow: blk.DiscountRow != 0);
                    break;

                case "payparts":
                    AppendPayParts(b, d, w);
                    break;

                case "member":
                    AppendMember(b, d, w, blk);
                    break;

                case "store":
                    AppendStore(b, d, w, blk);
                    break;

                case "qr":
                    // 二维码用途由后台决定：电子小票 / 评价系统 / 不打（none 时整块跳过，不占纸）
                    // ★ v1.5.2：不再印「#」假点阵（扫不出来，客人以为坏了），改成一行标记
                    //   @@QR:内容@@ —— 打印驱动通路把它换成真二维码图（ZXing 现场编码），
                    //   LPT 并口通路用打印机自己的 GS(k) 指令出码。两头都是能扫的真码。
                    {
                        var url = QrUrl(d, ui);
                        if (url.Length == 0) break;                 // 没有可用地址就不占纸
                        b.AppendLine(QrMarker(url));
                        var qm = (CashierConfigStore.LastQrMode ?? "ereceipt").Trim().ToLowerInvariant();
                        var tip = (blk.Text ?? "").Trim();
                        if (tip.Length == 0) tip = qm == "review" ? "扫码评价本次服务" : "扫码查看电子小票";
                        foreach (var ln in SplitLines(tip)) b.AppendLine(Center(ln, w));
                    }
                    break;

                case "recommend":
                    // 票尾推荐区：模板里手填了营销文案就印文案（后台「营销版」模板），
                    // 没填才回落推荐商品列表（Recos 为空时一个字都不画）。
                    {
                        var rec = (blk.Text ?? "").Trim();
                        if (rec.Length > 0)
                        {
                            foreach (var ln in SplitLines(rec)) b.AppendLine(Line(Big(ln, blk.Size), bw, align));
                        }
                        else
                        {
                            AppendReco(b, d, bw);
                        }
                    }
                    break;

                case "footer":
                {
                    // 模板里写了文字就用它；没写才回落设置窗的页脚 / 内置版权
                    var ft = (blk.Text ?? "").Trim();
                    if (ft.Length == 0) ft = (ui.PrintFooter ?? "").Trim();
                    if (ft.Length > 0)
                    {
                        foreach (var ln in SplitLines(ft)) b.AppendLine(Line(Big(ln, blk.Size), bw, align));
                    }
                    else
                    {
                        if (d.Copyright.Length > 0) b.AppendLine(Center(d.Copyright, w));
                        b.AppendLine(Center("谢谢惠顾，欢迎再次光临", w));
                    }
                    break;
                }

                default:
                    // 认不出的区块：跳过（后台加了新版块而收银台还没升级时的正常情况）
                    break;
            }
        }

        // v1.6.1：这里不再做「票面字样替换」。票面内容只由模板 + 本店数据决定，
        // 门店名叫什么、商品名里有什么字，都原样打出来。
        return b.ToString();
    }

    /// <summary>大字模拟：等宽打印机上没有字号，用字符间插空格把它“撑大”（与后台预览一致）。</summary>
    /// <summary>
    /// 票头大字（v1.5.3）：Big() 靠「字间加空格」做出大字效果，字多了会超过一行宽度被截断
    /// （门店名一长就打成「米 粒 便 利 店 （ 临 沂 罗 庄 ..」）。
    /// 这里先算宽度：塞得下就用带字距的大字，塞不下就退回不加字距的原样，宁可字小也不能截断。
    /// </summary>
    static string BigFit(string s, string size, int total)
    {
        var sp = Big(s, size);
        return Wide(sp) <= total ? sp : (s ?? "");
    }

    static string Big(string s, string size)
    {
        s ??= "";
        if ((size ?? "").Trim().ToLowerInvariant() != "lg") return s;
        var sb = new StringBuilder();
        foreach (var c in s)
        {
            sb.Append(c);
            if (c != ' ') sb.Append(' ');
        }
        return sb.ToString().TrimEnd();
    }

    /// <summary>一行按对齐方式铺满 / 左靠 / 居中 / 右靠。</summary>
    static string Line(string s, int total, string align)
    {
        s ??= "";
        if (Wide(s) >= total) return Trim(s, total);
        return (align ?? "left").Trim().ToLowerInvariant() switch
        {
            "center" => Center(s, total),
            "right"  => new string(' ', total - Wide(s)) + s,
            _        => s,
        };
    }

    static char LineChar(string c)
    {
        var s = (c ?? "-").Trim();
        return s.Length > 0 && "-=*~_".IndexOf(s[0]) >= 0 ? s[0] : '-';
    }

    static IEnumerable<string> SplitLines(string s)
    {
        s ??= "";
        return s.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
    }

    /// <summary>
    /// 按显示宽度折行（中文算 2 格）。长地址在小票上折成两行而不是截断 ——
    /// 地址被截掉「交叉口南60米」这种尾巴，顾客照样找不到店。
    /// </summary>
    static List<string> Wrap(string s, int w)
    {
        var outList = new List<string>();
        s ??= "";
        var sb = new StringBuilder();
        int cur = 0;
        foreach (var c in s)
        {
            int one = IsWide(c) ? 2 : 1;
            if (cur + one > w && sb.Length > 0)
            {
                outList.Add(sb.ToString());
                sb.Clear();
                cur = 0;
            }
            sb.Append(c);
            cur += one;
        }
        if (sb.Length > 0) outList.Add(sb.ToString());
        return outList;
    }

    /// <summary>两栏一行：左栏靠左、右栏靠右，加起来正好纸宽（品牌小票的件数/金额区）。</summary>
    static string TwoCol(int w, string left, string right)
    {
        left = Trim(left ?? "", w);
        right = right ?? "";
        int pad = w - Wide(left) - Wide(right);
        if (pad < 1) pad = 1;
        return left + new string(' ', pad) + right;
    }

    /// <summary>单据信息区：按后台勾的字段逐个印（顺序固定，勾了才印）。</summary>
    /// <summary>
    /// 票头信息（v1.0.42）：后台可以**逐项**配「标题 / 宽度 / 字号 / 对齐 / 是否打印」，
    /// 这里按项输出，每项独占一行。
    /// 老后台（只有 fields 串、没有 items）走 MetaLines —— 行为与升级前完全一致。
    /// </summary>
    static void AppendMeta(StringBuilder b, ReceiptData d, TicketTplBlock blk, int w)
    {
        var items = blk.Items;
        if (items == null || items.Count == 0)
        {
            foreach (var ln in MetaLines(d, blk.Fields)) b.AppendLine(ln);
            return;
        }

        foreach (var it in items)
        {
            if (it.On == 0) continue;
            var val = MetaValue(d, it.K);
            if (val == null) continue;                  // 本单没这项（如非会员单的「会员」）→ 不印
            var label = string.IsNullOrEmpty(it.Label) ? DefaultMetaLabel(it.K) : it.Label;
            int bw = (it.Pad > 0 && it.Pad < w) ? it.Pad : w;
            var al = string.IsNullOrEmpty(it.Align) ? "left" : it.Align.Trim().ToLowerInvariant();
            b.AppendLine(Line(Big(label + val, it.Size), bw, al));
        }
    }

    /// <summary>票头字段取值。null = 本单没这项，不印（与后台预览同一口径）。</summary>
    static string? MetaValue(ReceiptData d, string k) => (k ?? "").Trim().ToLowerInvariant() switch
    {
        "no"      => d.TicketNo,
        "time"    => d.Time,
        "cashier" => d.Cashier.Length > 0 ? d.Cashier : "—",
        "shop"    => d.ShopName,
        "member"  => d.Member.Length > 0 ? d.Member : null,
        "device"  => d.Device ?? "",
        _         => "",
    };

    /// <summary>票头项没写标题时的默认文字（与后台 ticket_meta_item_labels() 一致）。</summary>
    static string DefaultMetaLabel(string k) => (k ?? "").Trim().ToLowerInvariant() switch
    {
        "no"      => "单  号：",
        "time"    => "时  间：",
        "cashier" => "收银员：",
        "shop"    => "门  店：",
        "member"  => "会  员：",
        "device"  => "收银机：",
        _         => k + "：",
    };

    static List<string> MetaLines(ReceiptData d, string fields)
    {
        var want = (fields ?? "").Split(',');
        bool Has(string k) => Array.IndexOf(want, k) >= 0;
        var outList = new List<string>();
        if (Has("no"))      outList.Add("单号：" + d.TicketNo);
        if (Has("time"))    outList.Add("时间：" + d.Time);
        if (Has("cashier")) outList.Add("收银员：" + (d.Cashier.Length > 0 ? d.Cashier : "—"));
        if (Has("shop"))    outList.Add("门店：" + d.ShopName);
        if (Has("member") && d.Member.Length > 0) outList.Add("会员：" + d.Member);
        return outList;
    }

    /// <summary>逐笔付款明细（模板里有 payparts 区块才印）。</summary>
    static void AppendPayParts(StringBuilder b, ReceiptData d, int w)
    {
        var parts = d.Parts;
        if (parts == null || parts.Count == 0)
        {
            if (d.Tendered && d.Received > 0m)
            {
                parts = new List<PayPart>
                {
                    new PayPart { Name = d.Method.Length == 0 ? "现金" : d.Method, Amount = d.Received, Time = ShortTime(d.Time) },
                };
            }
        }
        if (parts == null || parts.Count == 0) return;

        b.AppendLine(Center("付 款 明 细", w));
        foreach (var p in parts)
            // v1.0.43：① 走 ToString() 才会带上外币原币（「美元 $2.00(¥14.00)」），
            //            以前只印人民币，外币单在小票上分不出收的是哪种钱；
            //          ② 套 Trim 到纸宽 —— 以前是裸拼接，58mm 下方式名一长就把时间顶没了。
            b.AppendLine(Trim("  " + p + "  " + (p.Time.Length > 0 ? p.Time : "--:--"), w));
    }

    /// <summary>
    /// 自检用：一次性产出 三套模板 × 两种纸宽 的样例文本，每段带标题。
    /// 自检脚本据此断言「每套都不空、每行显示宽度不超纸宽」。
    /// </summary>
    internal static string ShotPreviewAll()
    {
        var d = Sample();
        var sb = new StringBuilder();
        foreach (var tpl in new[] { "simple", "brand", "detail" })
        {
            foreach (var paper in new[] { "58", "80" })
            {
                var ui = new UiSettings
                {
                    PrintTemplate = tpl,
                    PrintWidth = paper,
                    PrintFooter = "客服热线 400-000-0000  退换货请凭小票",
                    PrintQr = true,
                };
                ui.Normalize();
                sb.AppendLine("===== " + tpl + " / " + paper + "mm =====");
                sb.Append(Render(d, ui, builtinOnly: true));
                sb.AppendLine();
            }
        }

        /* v1.0.42：再跑一遍「后台逐项配置」的模板 ——
           验证收银台能正确消费 items 的 标题 / 宽度 / 字号 / 对齐 / 打印开关。
           纯内存构造，不读不写任何缓存；「打印」没勾的项必须一个字都不出现。 */
        foreach (var paper in new[] { "58", "80" })
        {
            var ui2 = new UiSettings { PrintTemplate = "builtin", PrintWidth = paper };
            ui2.Normalize();
            var tpl2 = new TicketTpl
            {
                Id = 9001, Name = "自检·逐项配置", Paper = paper, IsDefault = true,
                Layout = new TicketTplLayout
                {
                    Blocks = new List<TicketTplBlock>
                    {
                        new() { T = "shop", On = 1, Align = "center", Size = "lg" },
                        new() { T = "line", On = 1, Char = "=" },
                        new()
                        {
                            T = "meta", On = 1, Pad = 0,
                            Items = new List<TicketMetaItem>
                            {
                                new() { K = "no",      On = 1, Label = "票号:",   Pad = 0,  Size = "sm", Align = "left" },
                                new() { K = "cashier", On = 1, Label = "收银员:", Pad = 0,  Size = "sm", Align = "left" },
                                new() { K = "device",  On = 1, Label = "收银机:", Pad = 0,  Size = "sm", Align = "left" },
                                new() { K = "time",    On = 0, Label = "时间:",   Pad = 0,  Size = "sm", Align = "left" },
                                new() { K = "member",  On = 1, Label = "会员:",   Pad = 0,  Size = "sm", Align = "left" },
                            }
                        },
                        new() { T = "line",  On = 1, Char = "-" },
                        new() { T = "title", On = 1, Text = "逐项配置验证", Align = "center", Size = "lg", Pad = 0 },
                        new() { T = "sub",   On = 1, Text = "宽度20右对齐", Align = "right",  Size = "sm", Pad = 20 },
                    }
                }
            };
            sb.AppendLine("===== 后台逐项配置 / " + paper + "mm =====");
            sb.Append(RenderByLayout(d, ui2, tpl2, ColumnsFor(paper)));
            sb.AppendLine();
        }

        return sb.ToString();
    }

    // ============================================================
    // 三套模板
    // ============================================================

    /// <summary>simple 简约：店名/单号/时间/商品/合计/收款/找零/页脚。信息密度低、字距舒服。</summary>
    static string Simple(ReceiptData d, UiSettings ui, int w)
    {
        var b = new StringBuilder();
        b.AppendLine(Center(d.ShopName, w));
        b.AppendLine(Center("销售小票", w));
        b.AppendLine(Sep('-', w));
        b.AppendLine("单号：" + d.TicketNo);
        b.AppendLine("时间：" + d.Time);
        b.AppendLine(Sep('-', w));
        AppendItems(b, d, w, numbered: false, barcode: false);
        b.AppendLine(Sep('-', w));
        AppendTotals(b, d, w);
        // v1.0.128 票尾推荐区：画在合计之后、页脚之前 —— 客人看完钱一眼扫到的是广告，
        // 但结构上是独立一块，不会被当成收款的一部分。
        AppendReco(b, d, w);
        b.AppendLine(Sep('-', w));
        AppendFooter(b, d, ui, w);
        return b.ToString();
    }

    /// <summary>brand 品牌：居中大字店名 + 上下双线、欢迎语、带序号商品、会员区、二维码、页脚。最"像样"。</summary>
    static string Brand(ReceiptData d, UiSettings ui, int w)
    {
        var b = new StringBuilder();
        b.AppendLine(Sep('=', w));
        b.AppendLine(Center(d.ShopName, w));
        b.AppendLine(Sep('=', w));
        b.AppendLine(Center("欢 迎 光 临", w));
        b.AppendLine("单号：" + d.TicketNo);
        b.AppendLine("时间：" + d.Time);
        b.AppendLine("收银：" + (d.Cashier.Length > 0 ? d.Cashier : "—"));
        if (d.Member.Length > 0) b.AppendLine("会员：" + d.Member);
        b.AppendLine(Sep('-', w));
        AppendItems(b, d, w, numbered: true, barcode: false);
        b.AppendLine(Sep('-', w));
        AppendTotals(b, d, w);
        if (d.Member.Length > 0)
        {
            b.AppendLine(Sep('-', w));
            b.AppendLine(Center("【 会 员 专 享 】", w));
            b.AppendLine(Center(d.Member, w));
        }
        // 票尾推荐区：画在合计之后、页脚之前 —— 客人对完钱一眼扫到的就是广告，
        // 但结构上是独立一块，不会被当成收款的一部分。
        AppendReco(b, d, w);
        if (ui.PrintQr)
        {
            var url = QrUrl(d, ui);
            if (url.Length > 0) b.AppendLine(QrMarker(url));
        }
        if (d.EReceiptUrl.Length > 0)
            foreach (var l in EReceiptBlock(d, w)) b.AppendLine(l);
        b.AppendLine(Sep('-', w));
        AppendFooter(b, d, ui, w);
        b.AppendLine(Sep('=', w));
        return b.ToString();
    }

    /// <summary>
    /// detail 明细：在简约基础上追加——每个商品条码、逐笔付款明细（用 Parts，一笔一行：
    /// 「现金 1.00 15:30」）、优惠/抹零、收银员、门店、会员积分。交班对账一眼看清。
    /// </summary>
    static string Detail(ReceiptData d, UiSettings ui, int w)
    {
        var b = new StringBuilder();
        b.AppendLine(Center(d.ShopName, w));
        b.AppendLine(Center("销 售 明 细 单", w));
        b.AppendLine(Sep('=', w));
        b.AppendLine("单号：" + d.TicketNo);
        b.AppendLine("时间：" + d.Time);
        b.AppendLine("收银员：" + (d.Cashier.Length > 0 ? d.Cashier : "—"));
        b.AppendLine("门店：" + d.ShopName);
        if (d.Member.Length > 0) b.AppendLine("会员：" + d.Member);
        b.AppendLine(Sep('=', w));
        AppendItems(b, d, w, numbered: false, barcode: true);
        b.AppendLine(Sep('=', w));
        AppendTotals(b, d, w);
        if (d.Discount < 100m)
            b.AppendLine(FillLine("优惠", (d.Subtotal - d.Payable).ToString("0.00"), w));

        // 逐笔付款明细：优先用主界面填的 Parts；没填则优雅降级成用现成单笔信息合成一行
        List<PayPart>? parts = d.Parts;
        if (parts == null || parts.Count == 0)
        {
            if (d.Tendered && d.Received > 0m)
                parts = new List<PayPart>
                {
                    new PayPart { Name = d.Method.Length == 0 ? "现金" : d.Method, Amount = d.Received, Time = ShortTime(d.Time) },
                };
        }
        if (parts != null && parts.Count > 0)
        {
            b.AppendLine(Sep('-', w));
            b.AppendLine(Center("付 款 明 细", w));
            foreach (var p in parts)
                b.AppendLine(Trim("  " + p + "  " + (p.Time.Length > 0 ? p.Time : "--:--"), w));
        }

        if (d.Member.Length > 0)
            b.AppendLine(FillLine("会员积分", "—（详询店员）", w));
        AppendReco(b, d, w);
        b.AppendLine(Sep('=', w));
        AppendFooter(b, d, ui, w);
        return b.ToString();
    }

    // ============================================================
    // 共用小段
    // ============================================================

    static void AppendItems(StringBuilder b, ReceiptData d, int w, bool numbered, bool barcode, bool subline = true, bool cols4 = false, bool cols5 = false)
    {
        if (d.Lines.Count == 0)
        {
            b.AppendLine(Center("（手动输入金额，无商品明细）", w));
            return;
        }
        if (cols5)
        {
            AppendItemsFive(b, d, w);
            return;
        }
        if (cols4)
        {
            AppendItemsFour(b, d, w, barcode);
            return;
        }
        int idx = 0;
        foreach (var l in d.Lines)
        {            idx++;
            string name = l.Name.Length == 0 ? Cart.ManualName : l.Name;
            // ★ 赠品必须在小票上看得出来（v1.0.69 促销赠品 / v1.0.106 手工赠送）：
            //   手工赠送印「（赠）」、促销自动赠送印「（赠品）」，两种来源分开，
            //   顾客一眼知道哪件是送的、哪件是活动送的，收银员复核也不用回后台翻。
            if (l.IsManualGift) name += "（赠）";
            else if (l.IsGift) name += "（赠品）";
            else if (l.IsPrize) name += "（兑）";   // 兑奖行（v1.0.117）：瓶盖奖按规则价出货，票面上要认得出
            string label = numbered ? (idx + ". ") : "";
            // 名称行（左）........金额（右）
            b.AppendLine(FillLine(label + name, l.AmountText, w));
            // 子行：单价 × 数量（带单品折扣）—— 后台模板里可以把这行关掉
            if (subline)
            {
                // 赠品行不印「0.00 × N」——那会让人以为原价是 0；直接写「赠 × N」
                // 兑奖 0 元行（买一赠一）同理印「兑 × N」；加价购等有金额的兑奖行照常印价
                var prizeZero = l.IsPrize && l.Price <= 0m;
                var sub = l.IsGiftRow
                    ? "  赠 × " + l.QtyText
                    : prizeZero
                      ? "  兑 × " + l.QtyText
                      : "  " + l.PriceText + " × " + l.QtyText;
                if (!l.IsGiftRow && !prizeZero && l.HasLineDiscount) sub += "  " + l.LineDiscountText;
                b.AppendLine(sub);
            }
            if (barcode && l.Barcode.Length > 0)
                b.AppendLine("  条码：" + l.Barcode);
        }
    }

    /// <summary>
    /// 折后价明细（品牌连锁小票版式）：品名一行，下一行印「零售价 / 折后价 / 数量 / 金额」。
    /// 零售价取档案价（改价/促销之前的价格），折后价是本行成交价 —— 两个数并排，顾客一眼看得出便宜了多少。
    /// </summary>
    static void AppendItemsFive(StringBuilder b, ReceiptData d, int w)
    {
        int one = w / 4;
        var cw = new[] { one, one, one, w - one * 3 };
        b.AppendLine(Trim("品名（计价单位）", w));
        b.AppendLine(Cell("零售价", cw[0], true) + Cell("折后价", cw[1], true) + Cell("数量", cw[2], true) + Cell("金额", cw[3], true));
        foreach (var l in d.Lines)
        {
            string name = l.Name.Length == 0 ? Cart.ManualName : l.Name;
            // 折扣/促销要能在品名后面看出来（赠/兑优先，其次是几折、促销标签）
            string tag = l.IsManualGift ? "赠" : (l.IsGift ? "赠品" : (l.IsPrize ? "兑" : ""));
            if (tag.Length == 0 && l.HasLineDiscount) tag = l.LineDiscountText.Trim();
            if (tag.Length == 0 && l.HasPromo && !string.IsNullOrEmpty(l.PromoTag)) tag = l.PromoTag.Trim();
            if (tag.Length > 0) name += "（" + tag + "）";
            b.AppendLine(Trim(name, w));

            // ★ v1.5.2（需求方实测「商品打折，折扣金额不生效」）：折后价这一列必须印**本行实际成交单价**。
            //   原来印的是 l.PriceText（挂单价/改价后的价），而单品折扣与促销是压在「行金额」上的，
            //   于是实票上出现「折后价 189.90 / 金额 94.95」这种自相矛盾的数，看着就像折扣没生效。
            //   成交单价 = 行金额 ÷ 数量（赠品 0 元行自然印 0.00）。
            var eff = l.Qty > 0m
                ? decimal.Round(l.Amount / l.Qty, 2, MidpointRounding.AwayFromZero)
                : l.Price;

            // 赠/兑 已经在品名后面标了（（赠品）/（兑）），价格列就照实印 0.00，不再把「赠」塞进零售价列
            string orig = l.OrigPrice > 0m ? l.OrigPrice.ToString("0.00") : l.PriceText;
            string qty = l.QtyText + (l.Unit ?? "").Trim();
            b.AppendLine(Cell(orig, cw[0], true) + Cell(eff.ToString("0.00"), cw[1], true) + Cell(qty, cw[2], true) + Cell(l.AmountText, cw[3], true));
        }
    }

    /// <summary>四列明细：商品 / 数量 / 单价 / 小计（仿大超、加油站重打小票的版式）</summary>
    static void AppendItemsFour(StringBuilder b, ReceiptData d, int w, bool barcode)
    {
        int[] cw = w >= 44 ? new[] { 20, 8, 9, 11 } : new[] { 12, 6, 7, 7 };
        if (cw[0] + cw[1] + cw[2] + cw[3] != w)
        {
            cw = new[] { (int)(w * 0.42), (int)(w * 0.16), (int)(w * 0.19), 0 };
            cw[3] = w - cw[0] - cw[1] - cw[2];
        }
        b.AppendLine(Cell("商品", cw[0], false) + Cell("数量", cw[1], true) + Cell("单价", cw[2], true) + Cell("小计", cw[3], true));
        b.AppendLine(Sep('-', w));
        foreach (var l in d.Lines)
        {
            string name = l.Name.Length == 0 ? Cart.ManualName : l.Name;
            if (l.IsManualGift) name += "（赠）";
            else if (l.IsGift) name += "（赠品）";
            else if (l.IsPrize) name += "（兑）";
            else if (l.HasLineDiscount) name += "（" + l.LineDiscountText.Trim() + "）";
            if (barcode && l.Barcode.Length > 0) b.AppendLine(" " + Trim(l.Barcode, w));
            // ★ v1.5.2：单价列同样改成**成交单价**（行金额 ÷ 数量），折扣/促销压的是行金额，
            //   再印挂单价就会出现「单价 189.90 / 小计 94.95」的假象。
            var eff = l.Qty > 0m ? decimal.Round(l.Amount / l.Qty, 2, MidpointRounding.AwayFromZero) : l.Price;
            string price = l.IsGiftRow ? "赠" : (l.IsPrize && l.Price <= 0m ? "兑" : eff.ToString("0.00"));
            b.AppendLine(Cell(name, cw[0], false) + Cell("x" + l.QtyText, cw[1], true) + Cell(price, cw[2], true) + Cell(l.AmountText, cw[3], true));
        }
    }

    /// <summary>定宽一格：右对齐补前空格，左对齐补后空格（中文按 2 宽算）</summary>
    static string Cell(string s, int n, bool right)
    {
        s = Trim(s ?? "", n);
        int pad = n - Wide(s);
        if (pad < 0) pad = 0;
        return right ? new string(' ', pad) + s : s + new string(' ', pad);
    }

    static void AppendTotals(StringBuilder b, ReceiptData d, int w, bool received = true, bool method = true,
        bool count = false, bool orderTotal = false, bool discountRow = false)
    {
        if (d.Discount < 100m)
        {
            b.AppendLine(FillLine("小计", d.Subtotal.ToString("0.00"), w));
            b.AppendLine(FillLine("折扣", (d.Discount / 10m).ToString("0.##") + " 折", w));
        }
        // v1.0.32 优惠券：单独一行，跟「折扣」分开（折扣是整单打折，券是另一笔让利）
        if (d.CouponCut > 0m)
        {
            b.AppendLine(FillLine("优惠券", "-" + d.CouponCut.ToString("0.00"), w));
            if ((d.CouponText ?? "").Length > 0)
                b.AppendLine("  券：" + d.CouponText);
        }
        // v1.0.101 积分抵现：同样单独一行（「用 Y 分抵了 X 元」印出来，客人才知道积分少了）
        if (d.PointCut > 0m)
        {
            b.AppendLine(FillLine("积分抵", "-" + d.PointCut.ToString("0.00"), w));
            if (d.PointUse > 0m)
                b.AppendLine("  积分：" + d.PointUse.ToString("0.##") + " 分");
        }

        /* 品牌小票的金额区：件数 / 订单总价 一行，订单优惠 / 应收 一行，
           再往下才是实收、找零、支付方式 —— 与「好想来」这类连锁小票的版式一致。
           三个开关全关时走老版式（只印应收），一张票的字节都不变。 */
        if (count || orderTotal || discountRow)
        {
            var qty = d.Lines.Sum(l => l.Qty);
            var cut = Math.Max(0m, d.Subtotal - d.Payable);
            if (count || orderTotal)
                b.AppendLine(TwoCol(w,
                    count ? "件数：" + qty.ToString("0.00") : "",
                    orderTotal ? "订单总价：¥" + d.Subtotal.ToString("0.00") : ""));
            b.AppendLine(TwoCol(w,
                discountRow ? "订单优惠：¥" + cut.ToString("0.00") : "",
                "应收：¥" + d.Payable.ToString("0.00")));

            // 品牌票面：不管现金还是扫码，实收/找零都印一行（扫码时实收=应收、找零 0.00，和实拍一致）
            if (received)
            {
                var paid = d.Tendered && d.Received > 0m ? d.Received : d.Payable;
                b.AppendLine(TwoCol(w,
                    "实收：¥" + paid.ToString("0.00"),
                    "找零：¥" + d.Change.ToString("0.00")));
            }
            if (method)
                b.AppendLine(Trim("支付方式：" + (d.Method.Length == 0 ? "现金" : d.Method), w));
            return;
        }
        else
        {
            b.AppendLine(FillLine("应收", d.Payable.ToString("0.00"), w));
        }

        if (received && d.Tendered && d.Received > 0m)
        {
            b.AppendLine(FillLine("实收", d.Received.ToString("0.00"), w));
            b.AppendLine(FillLine("找零", d.Change.ToString("0.00"), w));
        }
        if (method)
            b.AppendLine(FillLine("支付方式", d.Method.Length == 0 ? "现金" : d.Method, w));
    }

    /// <summary>
    /// 会员区（品牌小票版式）：会员手机号 / 本次积分 / 会员积分 三项各自可关。
    /// 三项全关时按老版式打「会员专享 + 会员串」，老模板行为一点不变。
    /// </summary>
    static void AppendMember(StringBuilder b, ReceiptData d, int w, TicketTplBlock blk)
    {
        bool wantPhone = blk.Phone != 0 && d.MemberPhone.Length > 0;
        bool wantEarn = blk.Earn != 0 && d.PointEarn > 0;
        bool wantPts = blk.Points != 0 && d.MemberPoints > 0m;

        if (!wantPhone && !wantEarn && !wantPts)
        {
            if (d.Member.Length == 0) return;
            b.AppendLine(Center("【 会 员 专 享 】", w));
            b.AppendLine(Center(d.Member, w));
            return;
        }

        if (wantPhone) b.AppendLine(Trim("会员手机号：" + d.MemberPhone, w));
        if (wantEarn || wantPts)
            b.AppendLine(TwoCol(w,
                wantEarn ? "本次积分：" + d.PointEarn : "",
                wantPts ? "会员积分：" + d.MemberPoints.ToString("0.##") : ""));
    }

    /// <summary>
    /// 门店信息（票面底部）：地址 / 电话来自门店档案，营业时间 / 服务热线来自门店设置。
    /// 有哪项印哪项；一项都没有才退回模板里手填的文字（老门店没填也能出票）。
    /// </summary>
    static void AppendStore(StringBuilder b, ReceiptData d, int w, TicketTplBlock blk)
    {
        var rows = new (string Label, string Value)[]
        {
            ("门店地址：", d.StoreAddress), ("门店电话：", d.StorePhone),
            ("营业时间：", d.StoreHours), ("服务热线：", d.StoreHotline),
        };

        bool any = false;
        foreach (var (label, value) in rows)
        {
            if (string.IsNullOrWhiteSpace(value)) continue;
            any = true;
            var lines = Wrap(label + value.Trim(), w);
            for (int i = 0; i < lines.Count; i++)
                b.AppendLine(i == 0 ? lines[i] : "    " + lines[i]);
        }
        if (any) return;

        foreach (var ln in SplitLines(blk.Text ?? ""))
            if (ln.Trim().Length > 0) b.AppendLine(Trim(ln.Trim(), w));
    }

    static void AppendFooter(StringBuilder b, ReceiptData d, UiSettings ui, int w)
    {
        // 自定义页脚优先；非空时按 \n 拆成多行、逐行居中
        if (!string.IsNullOrEmpty(ui.PrintFooter))
        {
            foreach (var line in ui.PrintFooter.Split('\n'))
                b.AppendLine(Center(line.Trim(), w));
        }
        else
        {
            if (d.Copyright.Length > 0) b.AppendLine(Center(d.Copyright, w));
            b.AppendLine(Center("谢谢惠顾，欢迎再次光临", w));
        }
        // 本机开关（老版式专用）：模板里已经排过二维码块时不再重复印第二个码
        if (ui.PrintQr && b.ToString().IndexOf("@@QR:", StringComparison.Ordinal) < 0)
        {
            var url = QrUrl(d, ui);
            if (url.Length > 0) b.AppendLine(QrMarker(url));
        }
    }

    // ============================================================
    // 二维码（v1.5.2 真码）
    // ============================================================

    /// <summary>
    /// 这张票要印的二维码内容（后台店长在「小票模板 → 二维码用途」里选）：
    ///   review     评价系统（地址支持 {no} 占位，替换成本单号）
    ///   ereceipt   电子小票（后台签发的本单在线地址）
    ///   none       不打
    ///   空/未知    老后台或断网 → 退回本机开关 ui.PrintElecQr
    /// 返回空串 = 这张票不印二维码（任何通路都别占纸、更别印假码）。
    /// </summary>
    internal static string QrUrl(ReceiptData? d, UiSettings? ui)
    {
        try
        {
            var mode = (CashierConfigStore.LastQrMode ?? "").Trim().ToLowerInvariant();
            if (mode == "none") return "";
            if (mode == "review")
            {
                // 评价页凭「no + 令牌」才认（只给单号会提示「链接已失效」）——
                // 先问后台要本单带令牌的地址；拿不到才退回配置里的模板，并补全域名。
                var signed = ReceiptRecoStore.ReviewUrl(d?.TicketNo ?? "");
                if (signed.Length > 0) return signed;

                var u = (CashierConfigStore.LastQrReviewUrl ?? "").Trim();
                if (u.Length == 0) return "";
                u = u.Replace("{no}", Uri.EscapeDataString(d?.TicketNo ?? ""));
                return AbsoluteUrl(u);
            }
            if (mode == "ereceipt") return AbsoluteUrl((d?.EReceiptUrl ?? "").Trim());

            // 没配（老后台 / 首次启动还没同步）：按本机开关决定要不要印电子小票码
            return (ui?.PrintElecQr ?? false) ? AbsoluteUrl((d?.EReceiptUrl ?? "").Trim()) : "";
        }
        catch { return ""; }
    }

    /// <summary>站内相对地址（/review.html）补成完整网址；已经是 http(s) 的原样返回。</summary>
    private static string AbsoluteUrl(string url)
    {
        if (url.Length == 0) return "";
        if (url.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
            || url.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return url;
        var baseUrl = BackendAuth.BaseUrl.TrimEnd('/');
        if (baseUrl.Length == 0) return url;
        return baseUrl + (url.StartsWith("/") ? url : "/" + url);
    }

    /// <summary>二维码占位标记：排版时只写这一行，真正画图在打印通路里做（ReceptPrinter.BuildVisual）。</summary>
    internal static string QrMarker(string url) => "@@QR:" + (url ?? "").Replace("\n", "").Replace("\r", "") + "@@";

    /// <summary>把纯文本里的二维码标记换成给人看的一行（预览/自检用，不出图）。</summary>
    internal static string ReadableQrMarkers(string text)
    {
        if (string.IsNullOrEmpty(text) || text.IndexOf("@@QR:", StringComparison.Ordinal) < 0) return text ?? "";
        return System.Text.RegularExpressions.Regex.Replace(text, "@@QR:([^@]*)@@", "[ 二维码 ] $1");
    }

    // ============================================================
    // 票尾推荐区 + 电子小票二维码（v1.0.128）
    //
    // 两个前台（网页收银台、本机）和顾客电子小票共用同一份后台数据，
    // 三处口径一致 —— 顾客拿着纸票和手机对照，同一单要能对得上号。
    // ============================================================

    /// <summary>
    /// 画推荐区。
    ///
    /// 版式（58mm 为例，32 字符）：
    ///   ------------------------------
    ///            为您推荐
    ///   卫龙亲嘴烧辣条          ¥2.50
    ///   君乐宝酸奶200g          ¥4.90
    ///   ------------------------------
    ///
    /// ★ 品名过长截断（<see cref="Trim"/>）：收银台的商品名比 ERP 后台的长，
    ///   一行超出纸宽会把价格挤到下一行，看起来像两个不同商品的报价。
    /// ★ 开关关着时什么都不画 —— 连那条分隔线也不画，
    ///   否则票尾会多出一条孤零零的横线，客人会以为上面漏印了东西。
    /// </summary>
    internal static void AppendReco(StringBuilder b, ReceiptData d, int w)
    {
        try
        {
            var items = d?.Recos;
            if (items == null || items.Count == 0) return;

            b.AppendLine(Sep('-', w));
            b.AppendLine(Center(string.IsNullOrWhiteSpace(d!.RecoTitle) ? "为您推荐" : d.RecoTitle.Trim(), w));
            foreach (var it in items)
            {
                var name = (it.Name ?? "").Trim();
                if (name.Length == 0) continue;
                if (it.Tag.Length > 0) name += "[" + it.Tag + "]";

                if (!d.RecoShowPrice)
                {
                    b.AppendLine(Trim(name, w));
                    continue;
                }
                // 有原价就在后面带个"原 X.XX"，没有只印现价
                var right = it.Price.ToString("0.##");
                if (it.OldPrice > 0m && it.OldPrice > it.Price)
                    right = "原" + it.OldPrice.ToString("0.##") + " " + right;
                b.AppendLine(FillLine(name, right, w));
            }
        }
        catch
        {
            // 画图失败不影响出票：最多少印几行广告
        }
    }

    /// <summary>
    /// 电子小票二维码。
    ///
    /// ⚠️ 本程序不引任何二维码库（长期坚持：一条 exe 不打任何 NuGet/C++ 依赖），
    ///    而 Windows **打印驱动**通路只能接收文本，画不了真二维码。
    ///    所以这里输出的是「提示 + 单号」而不是方格子：真二维码只有在
    ///    LPT 直写通路下由 <see cref="ReceiptPrinter"/> 用 ESC/POS 指令（GS(k)）绘出。
    ///    两条通路的存在意义一致：给顾客一个能查到在线票的入口，纸面上绝不撒谎。
    /// </summary>
    internal static IEnumerable<string> EReceiptBlock(ReceiptData d, int w)
    {
        if (d == null || d.EReceiptUrl.Length == 0) return Array.Empty<string>();
        return new[]
        {
            Center("[ 电 子 小 票 ]", w),
            Center("扫码查看 / 退换货凭证", w),
            Center("单号 " + d.TicketNo, w),
        };
    }

    static string ShortTime(string t)
    {
        // BuildReceipt 给的是 "yyyy-MM-dd HH:mm:ss"，取末 5 位即 "HH:mm"
        if (t != null && t.Length >= 5) return t.Substring(t.Length - 5);
        return "";
    }

    /// <summary>自检样例数据（含中文长名、会员、逐笔付款），覆盖三种模板两种纸宽。</summary>
    static ReceiptData Sample()
    {
        return new ReceiptData
        {
            TicketNo = "ML20260923-000128",
            Time = "2026-09-23 15:30:08",
            ShopName = "米粒便利店（中心广场店）",
            Cashier = "张收银",
            Member = "金卡会员 138****8888",
            Lines = new List<CartLine>
            {
                new CartLine { Name = "经典原味薯片", Price = 6.5m, Qty = 2, Barcode = "6901234500001" },
                new CartLine { Name = "冰镇可乐330ml", Price = 3m, Qty = 3, Barcode = "6901234500002" },
                new CartLine { Name = "手工现磨咖啡拿铁（大杯）", Price = 18m, Qty = 1, Barcode = "6901234500003" },
                // ★ 两种赠品都进样例：小票自检会断言「每行显示宽度不超纸宽」，
                //   赠品行那两行（名称后缀 + 「赠 × N」子行）只有真在样例里才会被量到。
                new CartLine { Name = "冰镇可乐330ml", Price = 0m, OrigPrice = 3m, Qty = 1,
                               Barcode = "6901234500002", IsGift = true },
                new CartLine { Name = "手工现磨咖啡拿铁（大杯）", Price = 0m, OrigPrice = 18m, Qty = 1,
                               Barcode = "6901234500003", GiftKind = "manual", PriceBeforeGift = 18m },
                // 兑奖行也进样例（v1.0.117）：0 元买一赠一印「（兑）+ 兑 × 1」，加价购印实收金额
                new CartLine { Name = "东鹏特饮250ml", Price = 0m, OrigPrice = 0m, Qty = 1,
                               Barcode = "6901234500004", IsPrize = true },
                new CartLine { Name = "东鹏特饮500ml", Price = 1m, OrigPrice = 1m, Qty = 1,
                               Barcode = "6901234500005", IsPrize = true },
            },
            Subtotal = 46.0m,
            Discount = 100m,
            Payable = 46.0m,
            Received = 50.0m,
            Change = 4.0m,
            Method = "现金",
            Tendered = true,
            // 品牌小票（好想来模板）的样例字段：手机号/积分/门店信息都必须进样例，
            // 自检会量这两行（会员手机号、门店地址折行）的显示宽度
            MemberPhone = "150****9577",
            PointEarn = 46,
            MemberPoints = 579m,
            StoreAddress = "临沂市罗庄区开元路与建设街交叉口南60米",
            StorePhone = "17686296726",
            StoreHours = "8:00-23:00",
            StoreHotline = "400-010-7777",
            Parts = new List<PayPart>
            {
                new PayPart { Name = "现金", Amount = 50.0m, Time = "15:30" },
            },
        };
    }
}
