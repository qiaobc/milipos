// 米粒传秤价签打印 - 32 位厂家通道桥
// 编译：C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe /nologo /platform:x86 /optimize+ /out:MiLiScaleBridge.exe Bridge.cs
// 用法：MiLiScaleBridge.exe --task 任务.txt --out 结果.txt
// 任务文件（UTF-8）：KEY=VALUE 若干行，[ITEMS] 之后每行 条码\t名称\t价格\t会员价\t计量
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class Bridge
{
    private static readonly Encoding Gbk = Encoding.GetEncoding(936);

    [DllImport("kernel32.dll", CharSet = CharSet.Ansi, SetLastError = true)]
    private static extern IntPtr LoadLibraryA(string fileName);

    [DllImport("kernel32.dll", CharSet = CharSet.Ansi, SetLastError = true)]
    private static extern bool SetDllDirectoryA(string path);

    // 托利多官方通用 DLL 入口（见《通用 DLL 说明手册 V1.1》第 3 章）
    [DllImport("TransferEth.dll", CharSet = CharSet.Ansi, CallingConvention = CallingConvention.StdCall)]
    private static extern uint Transfer_Ethernet_EX(string cTransScale, int nKey);

    private static int Main(string[] args)
    {
        string taskPath = null, outPath = null;
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--task" && i + 1 < args.Length) taskPath = args[++i];
            else if (args[i] == "--out" && i + 1 < args.Length) outPath = args[++i];
        }
        if (taskPath == null || outPath == null)
        {
            Console.Error.WriteLine("用法: MiLiScaleBridge.exe --task 任务.txt --out 结果.txt");
            return 2;
        }

        var res = new List<string>();
        try
        {
            var kv = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            var items = new List<string[]>();
            bool inItems = false;
            foreach (var raw in File.ReadAllLines(taskPath, Encoding.UTF8))
            {
                var line = raw.TrimEnd('\r', '\n');
                if (line == "[ITEMS]") { inItems = true; continue; }
                if (inItems)
                {
                    if (line.Trim().Length == 0) continue;
                    items.Add(line.Split('\t'));
                }
                else if (line.Trim().Length > 0 && !line.StartsWith(";"))
                {
                    int p = line.IndexOf('=');
                    if (p > 0) kv[line.Substring(0, p).Trim()] = line.Substring(p + 1).Trim();
                }
            }

            string brand = Get(kv, "BRAND", "");
            if (brand.Contains("托利多")) RunMt(kv, items, res);
            else if (brand.Contains("大华")) RunDh(kv, items, res);
            else { res.Add("OK=0"); res.Add("MSG=该品牌暂无厂家通道，请用内置报文通道"); }

            res.Add("COUNT=" + items.Count);
            res.Add("DEV=" + Get(kv, "NAME", ""));
        }
        catch (Exception ex)
        {
            res.Clear();
            res.Add("OK=0");
            res.Add("MSG=" + ex.GetType().Name + ": " + ex.Message.Replace("\r", " ").Replace("\n", " "));
        }

        File.WriteAllLines(outPath, res.ToArray(), new UTF8Encoding(false));
        return 0;
    }

    // ---------------- 托利多（TransferEth.dll） ----------------
    private static void RunMt(Dictionary<string, string> kv, List<string[]> items, List<string> res)
    {
        string sdk = Get(kv, "SDK", "");
        string ip = Get(kv, "IP", "192.168.1.202");
        string port = Get(kv, "PORT", "3001");
        string name = Get(kv, "NAME", "1号秤");
        int groupNo = ToInt(Get(kv, "GROUP", "1"), 1);
        int timeout = ToInt(Get(kv, "TIMEOUT", "60"), 60);

        if (sdk.Length == 0 || !Directory.Exists(sdk)) { res.Add("OK=0"); res.Add("MSG=缺少托利多 SDK 目录"); return; }

        string work = Path.Combine(Path.GetTempPath(), "MiLiBridge", "mt_" + Safe(ip + "_" + port));
        Directory.CreateDirectory(work);
        foreach (var f in Directory.GetFiles(sdk))
        {
            var dst = Path.Combine(work, Path.GetFileName(f));
            File.Copy(f, dst, true);
        }

        // 地址配置文件（DLL 从当前运行目录读取）
        var sb = new StringBuilder();
        sb.AppendLine("[CONFIG]");
        sb.AppendLine("THREADNUM=1");
        sb.AppendLine("MEDIA=1");
        sb.AppendLine();
        sb.AppendLine("[1]");
        sb.AppendLine("NAME=" + name);
        sb.AppendLine("IP=" + ip);
        sb.AppendLine("PORT=" + port);
        File.WriteAllText(Path.Combine(work, "ScaleAddress.ini"), sb.ToString(), Gbk);

        // 秤文件：PLU 24 字段（手册 10.1）
        var plu = new StringBuilder();
        plu.AppendLine("[MT_STAND_FIRE,PLU,WRITE,0,0,0,0,]");
        int seq = 0;
        foreach (var it in items)
        {
            seq++;
            string code = it.Length > 0 ? it[0].Trim() : "";
            string pname = it.Length > 1 ? it[1].Trim() : "";
            string price = it.Length > 2 ? it[2].Trim() : "0";
            string pluNo = PluNoOf(code, seq);
            plu.AppendLine(string.Join(",", new string[] {
                pluNo,                          // 1  Plu Number
                code,                           // 2  Article Number（货号/条码）
                groupNo.ToString(),             // 3  Group No 0-20
                Fix4(price),                    // 4  Unit Price
                "0",                            // 5  Tare No
                "0",                            // 6  Extra Text No
                "0",                            // 7  Label No
                "0",                            // 8  Sell By Days
                "0",                            // 9  Best Before Days
                "0",                            // 10 Fix Weight
                "0",                            // 11 By Count 0=称重 1=计件
                "1",                            // 12 Open Price 允许改价
                "1",                            // 13 By Discount 允许折扣
                pname,                          // 14 Desc
                pname,                          // 15 Desc2
                "0",                            // 16 Second Price
                "0",                            // 17 Price Rule
                "0",                            // 18 Second Label No
                "0",                            // 19 Pack On Print
                "0",                            // 20 Sell By Print
                "0",                            // 21 Best Before Print
                "0",                            // 22 Qty Per Item
                "0",                            // 23 Nutrition Facts No
                "1"                             // 24 Department No
            }));
        }
        string pluPath = Path.Combine(work, "plu.txt");
        File.WriteAllText(pluPath, plu.ToString(), Gbk);

        // 传输配置文件：一对一 秤号:秤文件
        string transPath = Path.Combine(work, "TransScale.ini");
        File.WriteAllText(transPath, "1:" + pluPath + "\r\n", Gbk);

        string resultLog = Path.Combine(work, "resultlog.ini");
        try { if (File.Exists(resultLog)) File.Delete(resultLog); } catch { }
        try { if (File.Exists(Path.Combine(work, "log.txt"))) File.Delete(Path.Combine(work, "log.txt")); } catch { }

        SetDllDirectoryA(work);
        Directory.SetCurrentDirectory(work);
        var h = LoadLibraryA(Path.Combine(work, "TransferEth.dll"));
        if (h == IntPtr.Zero)
        {
            int err = Marshal.GetLastWin32Error();
            res.Add("OK=0");
            res.Add("MSG=" + (err == 126 || err == 193
                ? "TransferEth.dll 加载失败（缺 VC++2010 运行库或位数不符），请先运行 sdk\\托利多\\vcredist_x86.exe 安装后重试。代码 " + err
                : "TransferEth.dll 加载失败，错误代码 " + err));
            return;
        }

        uint rc = 0;
        Exception callErr = null;
        var th = new Thread(() =>
        {
            try { rc = Transfer_Ethernet_EX(transPath, 0); }
            catch (Exception e) { callErr = e; }
        });
        th.IsBackground = true;
        th.SetApartmentState(ApartmentState.STA);
        th.Start();

        // 等 DLL 写出 resultlog.ini（最多 timeout 秒）
        var sw = Stopwatch.StartNew();
        bool got = false;
        while (sw.Elapsed.TotalSeconds < timeout)
        {
            if (File.Exists(resultLog) && new FileInfo(resultLog).Length > 0) { got = true; break; }
            if (callErr != null) break;
            Thread.Sleep(400);
        }

        if (callErr != null)
        {
            res.Add("OK=0");
            res.Add("MSG=托利多 DLL 调用异常：" + callErr.Message);
            return;
        }

        string text = "";
        if (got) { try { text = File.ReadAllText(resultLog, Gbk); } catch { } }
        bool ok = got && !LooksFailed(text);
        res.Add("OK=" + (ok ? "1" : "0"));
        res.Add("MSG=" + (ok
            ? "托利多 DLL 回写成功（" + items.Count + " 条，秤 " + ip + ":" + port + "）"
            : (got ? "托利多回写失败：" + OneLine(text) : "托利多 DLL 未在 " + timeout + " 秒内回写 resultlog.ini（可能弹窗未关闭或网络不通）")));
        if (got) res.Add("RAW=" + OneLine(text));
    }

    // ---------------- 大华（DhPluDownload.exe） ----------------
    private static void RunDh(Dictionary<string, string> kv, List<string[]> items, List<string> res)
    {
        string sdk = Get(kv, "SDK", "");
        string ip = Get(kv, "IP", "192.168.1.201");
        int type = ToInt(Get(kv, "TYPE", "3"), 3);          // 1 TMBZ5位 2 TMBZ6位 3 TMA_07
        int timeout = ToInt(Get(kv, "TIMEOUT", "90"), 90);
        if (sdk.Length == 0 || !Directory.Exists(sdk)) { res.Add("OK=0"); res.Add("MSG=缺少大华 SDK 目录"); return; }

        string work = Path.Combine(Path.GetTempPath(), "MiLiBridge", "dh_" + Safe(ip));
        Directory.CreateDirectory(work);
        foreach (var f in Directory.GetFiles(sdk)) File.Copy(f, Path.Combine(work, Path.GetFileName(f)), true);

        // 1. 秤 IP 与秤型
        var hip = new StringBuilder();
        hip.AppendLine("秤型说明:\t1 代表\tTMBZ_5位单价条码秤");
        hip.AppendLine("\t\t2 代表\tTMBZ_6位单价条码秤");
        hip.AppendLine("\t\t3 代表\tTMA_07年新版条码秤");
        hip.AppendLine();
        hip.AppendLine("IP地址\t\t秤型");
        hip.AppendLine(ip + "\t" + type);
        File.WriteAllText(Path.Combine(work, "dhip.ini"), hip.ToString(), Gbk);

        // 2. PLU 路径
        File.WriteAllText(Path.Combine(work, "dhplupathname.ini"),
            "PLU路径说明:\t在下面的_PLU_PATH_后写入要下载的PLU路径名和文件名\r\n\r\n_PLU_PATH_\t.\\tma07.txt\r\n", Gbk);

        // 3. PLU 版本
        File.WriteAllText(Path.Combine(work, "dhpluversion.ini"),
            "PLU版本说明:\t1 代表\tTMBZ_5位单价条码秤PLU\r\n\t\t2 代表\tTMBZ_6位单价条码秤PLU\r\n\t\t3 代表\tTMA_07年新版条码秤PLU\r\n\t在下面的PLU_VERSION后修改调用的PLU版本\r\n\r\nPLU_VERSION\t" + type + "\r\n", Gbk);

        // 4. PLU 数据：5 位 PLU 号,5 位 PLU 号,0,单价(4 位小数),0,0,0,保质期,0,0,0,1,1,品名,品名,
        var body = new StringBuilder();
        int seq = 0;
        foreach (var it in items)
        {
            seq++;
            string code = it.Length > 0 ? it[0].Trim() : "";
            string pname = it.Length > 1 ? it[1].Trim() : "";
            string price = it.Length > 2 ? it[2].Trim() : "0";
            string pluNo = PluNoOf(code, seq);
            pluNo = pluNo.PadLeft(type == 2 ? 6 : 5, '0');
            body.AppendLine(string.Join(",", new string[] {
                pluNo, pluNo, "0", Fix4(price), "0", "0", "0", "365",
                "0", "0", "0", "1", "1", pname, pname, ""
            }));
        }
        File.WriteAllText(Path.Combine(work, "tma07.txt"), body.ToString(), Gbk);

        // 5. 起官方下载程序
        string exe = Path.Combine(work, "DhPluDownload.exe");
        if (!File.Exists(exe)) { res.Add("OK=0"); res.Add("MSG=缺少 DhPluDownload.exe"); return; }

        var psi = new ProcessStartInfo(exe)
        {
            WorkingDirectory = work,
            UseShellExecute = false,
            CreateNoWindow = false
        };
        string err = "";
        int exitCode = -1;
        try
        {
            using (var p = Process.Start(psi))
            {
                if (p == null) { res.Add("OK=0"); res.Add("MSG=大华下载程序启动失败"); return; }
                if (!p.WaitForExit(timeout * 1000))
                {
                    try { p.Kill(); } catch { }
                    err = "大华下载程序 " + timeout + " 秒未结束（网络不通或界面等待操作）";
                }
                else exitCode = p.ExitCode;
            }
        }
        catch (Exception e) { err = "大华下载程序异常：" + e.Message; }

        if (err.Length > 0) { res.Add("OK=0"); res.Add("MSG=" + err); return; }
        res.Add("OK=" + (exitCode == 0 ? "1" : "0"));
        res.Add("MSG=" + (exitCode == 0
            ? "大华下载程序执行完成（" + items.Count + " 条，秤 " + ip + "，秤型 " + type + "）"
            : "大华下载程序退出码 " + exitCode));
    }

    // ---------------- 工具 ----------------
    private static string PluNoOf(string code, int seq)
    {
        var digits = new StringBuilder();
        foreach (var ch in code) if (ch >= '0' && ch <= '9') digits.Append(ch);
        string d = digits.ToString();
        if (d.Length >= 5) return d.Substring(d.Length - 5);
        if (d.Length > 0) return d;
        return seq.ToString().PadLeft(5, '0');
    }

    private static string Fix4(string price)
    {
        double v;
        if (!double.TryParse(price, out v)) v = 0;
        return v.ToString("0.0000", System.Globalization.CultureInfo.InvariantCulture);
    }

    private static bool LooksFailed(string text)
    {
        if (text == null) return true;
        string t = text.ToLowerInvariant();
        return t.Contains("失败") || t.Contains("error") || t.Contains("false") || t.Contains("timeout");
    }

    private static string OneLine(string s)
    {
        if (s == null) return "";
        s = s.Replace("\r", " ").Replace("\n", " ").Trim();
        return s.Length > 300 ? s.Substring(0, 300) : s;
    }

    private static string Safe(string s)
    {
        var sb = new StringBuilder();
        foreach (var c in s) sb.Append(char.IsLetterOrDigit(c) || c == '.' || c == '_' ? c : '_');
        return sb.ToString();
    }

    private static string Get(Dictionary<string, string> kv, string key, string def)
    {
        string v;
        return kv.TryGetValue(key, out v) && v.Length > 0 ? v : def;
    }

    private static int ToInt(string s, int def)
    {
        int v;
        return int.TryParse(s, out v) ? v : def;
    }
}
