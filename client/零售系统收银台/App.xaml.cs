using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using MiLiCashier.Data;

namespace MiLiCashier;

public partial class App : Application
{
    protected override void OnStartup(StartupEventArgs e)
    {
        /* ⚠️ v100 起**不再**全局 ImmDisableTextFrameService。
           以前在这里把整个进程的 TSF 关掉（"收银台不需要汉字"），但那会导致一个硬伤：
           扫码建档要收银员手动填**中文商品名** —— TSF 关掉了就一个字都打不出来。
           现在改成：主界面 / 各号码弹窗各自 Ime.Disable(窗口)，需要输中文的窗口（扫码建档）不关。
           安全性没有退：主界面的输入走"按键码 → ASCII"那条路（PreviewKeyDown → TryVkChar），
           本来就不依赖输入法，也不吃 IME 的组合态；数字键在中文输入法下也是直接上屏的。 */
        InstallCrashGuards();

        // 自动截图模式（自动化验证用，见 RunShotMode 注释）：--shot=<目录>
        // ⚠️ 判定必须排在 FileLog.Init() / 任何埋点【之前】：
        //    Silent 置位晚一步，"程序启动"那条就会真写进安装目录，
        //    在需求方机器上留下演示日志（v96 实测踩到过：截图跑完 dist\log 里多了 309 字节）。
        var shotDir = ShotDirFrom(e.Args);

        /* 顾客副屏（客显）**单独**自检入口（v1.0.66）：--screentest=<目录>。
           为什么另开一个：副屏是独立窗，改一次就要看一眼；整套 --shot= 要跑五分钟且中间还有别的环节，
           它一出问题就没法快速迭代。这里只做副屏这一件事（自检 166 + 橙/绿两张图）。
           ⚠️ 同 --shot=：日志不写、设置不落盘、也不联网拉副屏内容（见 ScreenAdStore.ShotMode）。 */
        var screenDir = ArgValue(e.Args, "--screentest=");

        /* 促销引擎**单独**自检入口（v1.0.67）：--promotest=<目录>。
           促销算错钱是收银台最不能犯的错，所以这个入口跑的全是**数值断言**（省了多少钱），
           不是"界面上看着对":
             ① _selfcheck167.txt —— 后台促销单 → 本单金额的算法逐条验证
             ② _selfcheck167b.txt —— 后台报文 → 前台对象（字段名 / 类型）验证
             ③ 66_主界面_促销生效.png —— 跑真界面，看促销真的作用到了合计上 */
        var promoDir = ArgValue(e.Args, "--promotest=");

        // v1.7.4：升级相关界面单独出图 —— --shotupdate=<目录>，只拍升级弹窗 / 自动升级进度 / 设置里的开关，
        //   十几秒出完，不用陪整套 --shot= 跑几分钟（改一行弹窗样式时就靠它）。
        var updShotDir = ArgValue(e.Args, "--shotupdate=");

        // v1.7.4：升级判断自检 —— --updplan=<目录>，把「启动时会怎么处理」写成文字（不弹窗、不下载）。
        var updPlanDir = ArgValue(e.Args, "--updplan=");

        // v1.7.4：下载自检 —— --upddl=<目录>，真下安装包并核对大小/sha256/留底（不安装）。
        var updDlDir = ArgValue(e.Args, "--upddl=");

        // v1.0.36（需求方 2026-09-23）：**收银台不允许同时开两个**。
        //   为什么要堵：两个实例会同时写同一个本地库（SQLite）、同时抢打印机、
        //   同时联网上报订单 —— 轻则订单重复上报，重则库存算错。
        //   做法：进程级命名互斥体（Local\ 前缀 = 当前登录会话，收银机就是单会话）。
        //   ★ 截图模式（--shot=）放行：自动化验证可能要多窗口摆拍，且它不连真实业务。
        if (shotDir == null && screenDir == null && promoDir == null && updShotDir == null && updPlanDir == null && updDlDir == null && !AcquireSingleInstance())
        {
            // 已经在跑了：给一句人话，别让用户对着"没反应"连点
            try
            {
                MessageBox.Show("收银台已经在运行了。\n\n请在任务栏（或屏幕右下角托盘）找到已打开的窗口。",
                    "聚财收银台", MessageBoxButton.OK, MessageBoxImage.Information);
            }
            catch { }
            Shutdown();
            return;
        }

        if (shotDir != null || screenDir != null || promoDir != null || updShotDir != null || updPlanDir != null || updDlDir != null)
        {
            // 截图模式会走真实业务方法：把日志关掉，别在需求方机器上留下演示记录
            // （与"截图只填内存样例、不写真实库"的一贯做法一致）
            MiLiCashier.Data.LogStore.Silent = true;
            MiLiCashier.Data.FileLog.Silent = true;   // v96：文本日志同样不写
            // v106：界面设置也一并封口 —— 截图要摆拍「购物车在左」布局、要挪悬浮块，
            // 这些动作都有 Save 路径，不堵住就会把需求方真实的 ui_settings.json 改掉。
            MiLiCashier.UiSettings.Silent = true;
            // v107：光堵 Save 不够 —— 需求方机器上那份 ui_settings.json 里 CartOnLeft 早被写成 true
            // （v105 开发时留下的），截图一开就是购物车在左的界面，像素钉子全错位。
            // 截图基准必须与用户存档无关，所以 Load 也封口到出厂默认。
            MiLiCashier.UiSettings.ShotDefaults = true;
        }
        // v96：本机文件日志（安装目录 log\ 下按类别分文件夹）+ 日志偏好（上传开关 / 起始时间 / 保留天数）。
        // 放在最前面：后面所有环节（登录、同步、支付）出问题时才有底账可查。
        try
        {
            var root = MiLiCashier.Data.FileLog.Init();
            MiLiCashier.Data.LogPrefs.Load();
            MiLiCashier.Data.FileLog.Device("程序启动",
                "版本=" + LoginConfig.ClientVersion
                + " | 设备=" + MiLiCashier.Data.OrderUploader.DeviceNo
                + " | 机器=" + Environment.MachineName
                + " | 系统=" + Environment.OSVersion
                + " | 程序目录=" + (AppContext.BaseDirectory ?? "")
                + " | 日志目录=" + root + (MiLiCashier.Data.FileLog.UsingInstallDir ? "(安装目录)" : "(用户目录回退)"));
        }
        catch { }

        base.OnStartup(e);

        // v101：开任何窗口之前先把主题铺上 —— 登录页、启动闪屏、主界面、截图模式全都吃同一套色。
        // 界面里所有颜色都靠这几本字典（见 Themes/ 与 ThemeManager.cs / AccentManager.cs），这里铺晚了会闪一下默认色。
        // 截图模式可用 --theme=light|dark --accent=blue|green|red|teal 覆盖（校验脚本靠它一套代码出各种配色）。
        try
        {
            var us = UiSettings.Load();
            // ⚠️ 两个都要传：Apply 内部会先换明暗色板、再按新明暗重建主题色叠加层，
            //    分两次调的话第二次会把第一次的明暗判断用错（叠加层在深浅底上取值不同）。
            ThemeManager.Apply(ShotThemeFrom(e.Args) ?? us.Theme, ShotAccentFrom(e.Args) ?? us.Accent);
        }
        catch { }

        // 截图模式到此为止：不清理真实日志（Cleanup 会删过期文件，不能替需求方做这个决定）
        if (shotDir != null)
        {
            RunShotMode(shotDir);
            return;
        }
        if (screenDir != null)
        {
            RunScreenTestMode(screenDir);
            return;
        }

        if (promoDir != null)
        {
            RunPromoTestMode(promoDir);
            return;
        }

        if (updShotDir != null)
        {
            RunUpdateShotMode(updShotDir);
            return;
        }

        if (updPlanDir != null)
        {
            RunUpdatePlanMode(updPlanDir);
            return;
        }

        if (updDlDir != null)
        {
            RunUpdateDownloadMode(updDlDir);
            return;
        }

        // 过期日志清理 + 开关状态记一笔（后台线程，不挡开张）
        Task.Run(() =>
        {
            try
            {
                var s = MiLiCashier.UiSettings.Load();
                var removed = MiLiCashier.Data.FileLog.Cleanup(s.LogKeepDays);
                if (removed > 0) MiLiCashier.Data.FileLog.Device("日志清理", "按保留 " + s.LogKeepDays + " 天清理了 " + removed + " 个过期日志文件");
                MiLiCashier.Data.FileLog.Device("日志上传开关", MiLiCashier.Data.LogPrefs.StateText);
            }
            catch { }
        });

        /* v1.0.111：启动参数 --webpos → 直接进「网页收银台」，不弹登录页。
           用途：① 桌面「网页收银台」快捷方式一开就是新系统；② 自动化验证（配截图模式看效果）。
           单实例互斥体上面已经拿过了，这里只决定"起来先看哪一屏"。 */
        foreach (var arg in e.Args)
        {
            if (string.Equals(arg, "--webpos", StringComparison.OrdinalIgnoreCase))
            {
                ShutdownMode = ShutdownMode.OnExplicitShutdown;
                var webPos = new WebPosWindow();
                MainWindow = webPos;
                ShutdownMode = ShutdownMode.OnMainWindowClose;
                webPos.Show();
                return;
            }
        }

        ShowLoginThenMain();
    }

    /// <summary>退出时收掉订单上报的定时器，避免进程退出过程中还在发请求；并把文件日志缓冲落盘。</summary>
    protected override void OnExit(ExitEventArgs e)
    {
        try { StopCustomerScreen(); } catch { }   // v1.0.66：副屏跟着一起收
        try { MiLiCashier.Data.FileLog.Device("程序退出", "收银台正常关闭（" + LoginConfig.ClientVersion + "）"); } catch { }
        try { MiLiCashier.Data.OrderUploader.Stop(); } catch { }
        try { MiLiCashier.Data.LogUploader.Stop(); } catch { }
        try { MiLiCashier.Data.FileLog.Flush(); } catch { }
        base.OnExit(e);
    }

    /// <summary>
    /// 启动流程（v76 需求方需求：收银台默认没有登录，先过登录页）。
    ///
    /// 【为什么不用 StartupUri】写了它 WPF 会自动开 MainWindow，登录页就被绕过去了。
    /// 【为什么要 ShutdownMode 切到 OnExplicitShutdown】默认是 OnLastWindowClose：
    ///   登录窗口关掉那一刻，程序会认为"最后一个窗口没了"而直接退出，
    ///   导致 MainWindow 还没来得及显示就没了。所以登录阶段必须显式控制退出时机。
    /// </summary>
    private void ShowLoginThenMain()
    {
        ShutdownMode = ShutdownMode.OnExplicitShutdown;

        // v1.7.4：开局先把版本检测发出去（不等待）。真实弹窗在闪屏之后，那几秒正好把请求跑完，
        //  正常情况操作员感觉不到任何等待。
        var updateCheck = MiLiCashier.UpdateFlow.StartCheck();

        // v1.8.0（需求方 2026-12-28）：启动动画**先出来**，后面的活都在它盖着的时候干完。
        //   原来顺序相反：先查初始化状态 → 再闪屏（ShowDialog 干等 3 秒）→ 再查升级，
        //   操作员双击后先看见桌面静止好几秒，才会出画面。
        ShowSplashIfNeeded();

        // v83：还没初始化（新机器 / 换了服务器域名）→ 先弹「初始化」界面，
        //      让装机的人填后台网址和管理员账号拿令牌。关掉这个窗口 = 不干了，直接退出。
        // v1.0.13：带 --setup 启动 = 强制重走装机向导（装机师傅换后台 / 改门店编号用）。
        //   为什么不让人删配置文件：程序装在 Program Files 时连配置都找不到，
        //   而且删配置会顺手丢设备令牌和本机流水。给个参数最省事：快捷方式后面加 --setup 就行。
        var forceSetup = Array.Exists(Environment.GetCommandLineArgs(),
            a => string.Equals(a, "--setup", StringComparison.OrdinalIgnoreCase));

        if (forceSetup || !AppConfig.Initialized)
        {
            // 装机向导要自己占屏，不能两层窗叠着 —— 先把闪屏收掉
            EndSplash();
            var setup = new SetupWindow();
            if (setup.ShowDialog() != true)
            {
                Shutdown();
                return;
            }
        }

        // v85 / v1.7.4：每次打开都查一次升级（先看本机已下好的包，再看后台最新版本），
        // 有新版就弹「立即升级 / 暂不升级 / 忽略此版本」，操作员可勾「以后自动升级，不再询问」。
        // 返回 true = 安装程序已接管，本程序退出让它安静装完（装完会自己重新拉起）。
        // v1.8.0：这一步就排在闪屏期内（版本检测在函数开头已经异步发出去了，这里只是收结果）。
        var upgrading = MiLiCashier.UpdateFlow.OnStartup(updateCheck);
        EndSplash();
        if (upgrading)
        {
            Shutdown();
            return;
        }

        // v1.7.11（需求方 2026-12-28）：登录成功**直接进收银台**，不再先弹「工作台」导航页（NavWindow 已移除）。
        //   原来那 8 个模块（收银结算 / 会员管理 / 盘点业务 / 出入库 / 采购收货 / 调价管理 / 营业报表 / 系统设置）
        //   已经并进收银台里的「工作台」面板（底栏「工作台」或按 W），要换人走「交班 → 换人」回登录页。
        var login = new LoginWindow();
        if (login.ShowDialog() != true)
        {
            // 用户关掉登录页 / 按 Esc / 点 X —— 不登录就不进收银台，直接退出。
            Shutdown();
            return;
        }

        // 登录通过：开主界面。登录窗口已经关了，这里接管"主窗口"的身份。
        var main = new MainWindow();
        MainWindow = main;
        ShutdownMode = ShutdownMode.OnMainWindowClose;

        // 订单上报的定时补传启动：把上次断网时攒下的单子传上去（v82）。
        // 放在登录之后 —— 登录成功说明这台机器认得人，上报才有意义。
        MiLiCashier.Data.OrderUploader.Start();

        // v84：断网时留底未传的交班报文，启动时补传一次（交班是低频动作，启动试一次就够）。
        System.Threading.Tasks.Task.Run(() => { try { MiLiCashier.Data.ShiftReporter.FlushPending(); } catch { } });

        main.Show();

        // v1.0.66：顾客副屏（第二块屏）—— 开了「启用双屏」且确实有第二块屏才铺；
        // 单屏机静默跳过（需求方确认：单屏不显示副屏，不弹窗不报错）。
        StartCustomerScreen(main);

        // v1.0.09：配置刚调好的那一次，问一句要不要把「配置生效前」收到的历史记录清掉
        // （需求方反馈：收款记录里还混着调试期的数据，应该只有配置正确以后的才算）。
        // 等主界面闲下来再弹，别和窗口初始化抢。
        main.Dispatcher.BeginInvoke(new Action(() =>
        {
            try { MiLiCashier.Data.ConfigBaseline.EnforceOnce(main); } catch { }
        }), System.Windows.Threading.DispatcherPriority.ApplicationIdle);
    }

    /// <summary>
    /// v1.0.72（需求方 2026-10-09）：**交班完成，换人** —— 关掉主界面，回登录页，让下一个收银员登录，
    /// 收银系统**不退出**。
    ///
    /// ★ 为什么必须有这个（需求方原话「交接班以后，应该返回登录界面，让下一个收银员登录，
    ///   交班并退出，才是交接完了关闭收银系统」）：
    ///   原来只有一个「确认交班」，交完班程序照旧开着 —— 于是**下一班的钱算在同一个人头上**，
    ///   出了事查日志时"上一班的收银员"和"这一班的收银员"是同一个人，交接班等于没交接。
    ///
    /// 为什么走"关掉主界面 → 新开登录窗"而不是复用主窗口切换界面：
    ///   主界面状态极多（挂单/会员/多购物车/未完成支付…），靠切 Visibility 复位必漏；
    ///   关掉重建是唯一能保证"下一个收银员看到的是干净界面"的做法 —— 宁可牺牲交接班时的挂单。
    ///   ⚠️ 未完成的挂单会丢，所以**交班前必须先确认没有进行中的单**（见调用处的前置校验）。
    ///
    /// @param quit true = 交班并退出，直接关程序；false = 交班后回登录页换人。
    /// </summary>
    public static void AfterShift(bool quit)
    {
        // ⚠️ Shutdown / MainWindow / ShutdownMode 都是 **Application 的实例成员**，
        //   这个类是 static 的，直接写会编译不过（CS0120）。统一走 Current 拿实例。
        var app = Application.Current;
        if (app == null) return;

        try
        {
            if (quit)
            {
                app.Shutdown();
                return;
            }

            var main = app.MainWindow as MiLiCashier.MainWindow;
            if (main == null)
            {
                app.Shutdown();
                return;
            }

            // 顾客副屏跟着主界面一起收（否则副屏还挂着上一班的画面，下一班收银员看到会以为没交完）
            try { StopCustomerScreen(); } catch { }

            // ⚠️ 顺带把订单补传的定时器停掉：它是在 OnStartup 里 Start() 的（全局单例），
            //   主界面关掉后不停的话，新收银员还没登录它就在往后台补传上一班的单。
            //   新主界面起来后要重新 Start —— 见下面 m2 那段。
            try { MiLiCashier.Data.OrderUploader.Stop(); } catch { }

            app.ShutdownMode = ShutdownMode.OnExplicitShutdown;   // ★ 关主界面时不退出整个程序

            // 切回登录页：先让主界面真的关掉，再 ShowDialog 登录窗。
            // 顺序反了（先 ShowDialog 再 Close）会在模态循环里关掉 Owner，引发 WPF 的
            // "Cannot set Owner property..." 之类的问题。
            main.Dispatcher.BeginInvoke(new Action(() =>
            {
                try
                {
                    // ★★ 必须先 AllowCloseForShift()（2026-10-09 修）：
                    //   MainWindow.Window_Closing 里 `if (!_exitConfirmed) { e.Cancel = true; ...弹「结束营业」 }`
                    //   —— 不开这把钥匙，main.Close() 会被拦下，交班完既没回登录页、
                    //   又多弹一个窗口（需求方报「点了没反应、切桌面有 2 个进程」）。
                    main.AllowCloseForShift();
                    main.Close();

                    // v1.7.11：换人也走「登录 → 收银台」直达同一条路（工作台导航页已移除）。
                    var login = new LoginWindow();
                    if (login.ShowDialog() != true)
                    {
                        // 收银员在登录页点了 X / 按 Esc = 不让下一个接班，收银系统就关掉。
                        // 这是对的：交班已经完成，没人接手就别开着空界面占着。
                        app.Shutdown();
                        return;
                    }

                    // 下一位收银员登录成功：开一个全新的主界面。
                    var m2 = new MainWindow();
                    app.MainWindow = m2;
                    app.ShutdownMode = ShutdownMode.OnMainWindowClose;
                    // 上面 Stop 过补传定时器，这里要再起回来（接新收银员的第一单）
                    try { MiLiCashier.Data.OrderUploader.Start(); } catch { }
                    m2.Show();
                    try { StartCustomerScreen(m2); } catch { }
                }
                catch
                {
                    // 换人流程出问题，绝不能把程序卡在"没有窗口但进程还在"的状态
                    app.Shutdown();
                }
            }), System.Windows.Threading.DispatcherPriority.ApplicationIdle);
        }
        catch
        {
            try { app?.Shutdown(); } catch { }
        }
    }

    /// <summary>当前开着的启动闪屏（非模态）。干完活用它关掉，见 <see cref="EndSplash"/>。</summary>
    private static SplashWindow? _splash;

    /// <summary>
    /// 启动画面（v86）：后台配了就闪，配了关就不闪。
    ///
    /// 数据来源是本机缓存（上次拉到过的品牌配置）—— 启动阶段不能等网络，
    /// 图片换新由 SplashWindow 自己异步去拉（见那边的 LoadRemoteAsync）。
    /// 全新机器一次都没拉到配置时，也闪一下出厂画面：收银台是摆在柜台上的，
    /// 开机第一眼就该是自家品牌，而不是"什么都没有直接跳登录"。
    ///
    /// ★ v1.8.0（需求方「双击就启动，加载都在启动动画里边」）：改成**非模态 Show()**，
    ///   一按就出来，主线程继续做升级检查、配置预读，干完再 <see cref="EndSplash"/> 关掉。
    ///   原来是 ShowDialog 阻塞等固定 3 秒，等于每次开机白等三秒。
    /// </summary>
    private static void ShowSplashIfNeeded()
    {
        try
        {
            var brand = MiLiCashier.Data.CashierConfigStore.Cached()?.Brand;
            if (brand != null && !brand.SplashOn) return;

            var w = new SplashWindow(brand);
            _splash = w;
            w.Show();
        }
        catch
        {
            // 一张开机图出问题绝不能拦着收款 —— 吞掉，继续走登录页
        }
    }

    /// <summary>
    /// 关掉启动闪屏（App 干完活时调）。闪屏自己可能已经被收银员点掉了，
    /// 所以这里只管发信号，关不关由它自己按最短显示时长决定；空引用/已关闭都安全。
    /// </summary>
    private static void EndSplash()
    {
        try
        {
            var w = _splash;
            _splash = null;
            w?.FinishNow();
        }
        catch
        {
            // 关闪屏失败不影响进登录页
        }
    }

    /* ---------------- 未处理异常兜底（v74 新增） ----------------
       为什么必须加：v73 有个「更多付款方式」弹窗的双 handler bug，点一下就抛
       InvalidOperationException，进程**直接消失**（WER 里有 APPCRASH 记录）——
       收银台正在结账，界面凭空没了，这是最糟的失败方式：收银员不知道发生了什么、
       不知道刚才那单收到哪一步，只能重来。

       兜底策略分两级：
         · UI 线程异常（DispatcherUnhandledException）—— 这是绝大多数情况。
           弹窗告诉收银员「刚才那步没成功、可以继续用」，然后把异常吞掉继续跑
           （e.Handled = true）。收银台是收银员的饭碗，能不停就别停。
         · 非 UI 线程异常（AppDomain.UnhandledException）—— 系统会终止进程，救不回来，
           只能把堆栈写进日志留证据（Task 里的异常另走 UnobservedTaskException）。
       日志：%LOCALAPPDATA%\MiLiCashier\crash.log（追加，最多留最近约 200KB）。 */

    private void InstallCrashGuards()
    {
        DispatcherUnhandledException += (s, e) =>
        {
            LogCrash("UI", e.Exception);
            e.Handled = true;   // 吃掉异常，收银台继续用

            try
            {
                /* ⚠️ v104：这个提示必须带 Owner。主界面现在是**铺满整屏 + 置顶**的，
                   无主的 MessageBox 会跑到它后面 —— 收银员看到的是"程序卡死不动了"，
                   而实际上底下正躺着一句"这一步操作没成功…"，比不提示还糟。

                   反过来，**一个可见窗口都没有时就不弹**（启动早期、界面还没亮出来）：
                   那时虽然也没有置顶窗口会挡它，但同样没有窗口能把它关掉 ——
                   收银台会卡在一个关不掉的模态弹窗上，比不提示更糟。
                   这种情况堆栈 LogCrash 已经写进 crash.log 了，不丢证据。 */
                if (ActiveWindow() is { } owner)
                {
                    MessageBox.Show(owner,
                        "这一步操作没成功，但收银台还能继续用。\n\n" +
                        "请确认一下刚才那笔收款的状态，再重试一次。\n" +
                        "如果反复出现，把这个文件发给技术：\n" + CrashLogPath,
                        "操作未完成", MessageBoxButton.OK, MessageBoxImage.Warning);
                }
            }
            catch
            {
                // 连弹窗都失败就算了，绝不能因为"报错时的报错"再把程序搞崩
            }
        };

        AppDomain.CurrentDomain.UnhandledException += (s, e) =>
            LogCrash("非UI(进程将退出)", e.ExceptionObject as Exception);

        TaskScheduler.UnobservedTaskException += (s, e) =>
        {
            LogCrash("后台任务", e.Exception);
            e.SetObserved();
        };
    }

    internal static string CrashLogPath =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "MiLiCashier", "crash.log");

    /// <summary>
    /// v104：弹 MessageBox 时的"主人"窗口。
    ///
    /// 为什么非要它：主界面现在是**铺满整屏 + 置顶**（盖住任务栏用的，见 ScreenKiosk），
    /// 无主弹窗会被压在它后面 —— 收银员看到的是"点了没反应/程序卡死"，只能强制结束进程。
    /// 优先给主界面当 Owner，其次是当前活动窗口；一个都没有（启动早期）返回 null，调用方退回无主弹窗。
    /// </summary>
    private static Window? ActiveWindow()
    {
        try
        {
            var app = Application.Current;
            if (app == null) return null;

            var main = app.MainWindow;
            // ★ 三个条件缺一不可（2026-10-09 修）：
            //   IsVisible —— 隐藏的窗不能当 Owner；
            //   IsLoaded  —— ★ **已 Close 的窗对象还在 Application.MainWindow 上挂着**，
            //     此时设 Owner 会抛「无法将 Owner 属性设置为已关闭的 Window」。
            //     交班换人会 Close 主窗口再 ShowDialog 登录页，截图流程更是反复开关主窗口，
            //     所以这条不是理论风险、是真会踩到的；
                        if (main != null && main.IsVisible && main.IsLoaded) return main;

            foreach (Window w in app.Windows)
            {
                if (w.IsVisible && w.IsActive && w.IsLoaded) return w;
            }
        }
        catch
        {
            // 取不到就退回无主弹窗，绝不在异常处理里再抛
        }
        return null;
    }

    private static readonly object LogLock = new();

    private static void LogCrash(string kind, Exception? ex)
    {
        // v96：错误也写一份到安装目录 log\error\（技术拿日志包时一眼看到堆栈）
        try { MiLiCashier.Data.FileLog.ErrorLog("程序异常 / " + kind, ex); } catch { }

        try
        {
            var dir = Path.GetDirectoryName(CrashLogPath)!;
            if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);

            var sb = new StringBuilder();
            sb.AppendLine("==== " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  [" + kind + "] ====");
            sb.AppendLine(ex?.ToString() ?? "(无异常对象)");
            sb.AppendLine();

            lock (LogLock)
            {
                File.AppendAllText(CrashLogPath, sb.ToString(), Encoding.UTF8);

                // 简单滚动：超过 200KB 只留后半段，避免日志无限长大
                var fi = new FileInfo(CrashLogPath);
                if (fi.Length > 200 * 1024)
                {
                    var all = File.ReadAllText(CrashLogPath, Encoding.UTF8);
                    File.WriteAllText(CrashLogPath, all.Substring(all.Length / 2), Encoding.UTF8);
                }
            }
        }
        catch
        {
            // 记日志本身失败就算了，不能在异常处理里再抛
        }
    }

    /* ================= 自动截图模式（--shot=<目录>） =================
       为什么程序要自己截图（v79）：
         某些环境（远程 / 无头会话、DWM 合成受限）下，外部工具的
         PrintWindow(PW_RENDERFULLCONTENT) 和屏幕 BitBlt **都拿不到窗口内容** ——
         实测同一个 exe，已交付版本和新版本抓图结果一模一样（全黑），
         所以是环境问题、不是程序问题。
         用 WPF 自带的 RenderTargetBitmap 直接渲染 Visual 树，不经过 DWM，
         任何环境都能出图，用于自动化验证与交付截图。

       仅当命令行带 --shot= 时才启用，正常启动完全不受影响。
       截图对象是各个窗口本身，后开的窗口不会遮挡前一张（直接渲染 Visual 树）。 */

    /* ================= 单实例锁（v1.0.36 防双开） =================
       需求方原话：「收银台不允许运行两个，再次点击，提示已经在运行了」。
       为什么不靠"找同名进程"：进程名可以改（改 exe 名字就绕过去了），
       而且两个不同版本的收银台装在不同目录也是同名进程 —— 用命名互斥体最干净。
       ★ 静态字段存引用：互斥体一旦被 GC 回收，句柄就关了，锁自动失效。
       ★ 只创建不 Dispose：进程退出时 OS 自动回收，不用手动清理。 */
    private static System.Threading.Mutex? _singleLock;

    /// <summary>抢单实例锁；已经有人在跑返回 false。</summary>
    private static bool AcquireSingleInstance()
    {
        try
        {
            // Local\ = 当前登录会话。收银机是单用户单会话，用 Local 足够，
            // 且不会踩到 Global\ 在受限账号下的权限问题。
            _singleLock = new System.Threading.Mutex(initiallyOwned: true,
                name: @"Local\MiLiCashier_SingleInstance_v1", out var createdNew);
            return createdNew;
        }
        catch
        {
            // 互斥体本身出问题（极端权限场景）→ 放行，绝不能因为防双开把收银台卡死
            return true;
        }
    }

    private static string? ShotDirFrom(string[] args)
    {
        foreach (var a in args)
        {
            if (a.StartsWith("--shot=", StringComparison.OrdinalIgnoreCase))
                return a.Substring("--shot=".Length).Trim('"');
        }
        return null;
    }

    /// <summary>
    /// v101：截图模式指定要出的主题 —— --theme=light / --theme=dark。
    /// 不传就跟设置里的主题走（自动化校验就是靠它一套代码出两套主题的图）。
    /// </summary>
    private static string? ShotThemeFrom(string[] args)
    {
        foreach (var a in args)
        {
            if (a.StartsWith("--theme=", StringComparison.OrdinalIgnoreCase))
                return a.Substring("--theme=".Length).Trim('"');
        }
        return null;
    }

    /// <summary>
    /// 取 --accent=blue|green|red|teal（截图校验用；不传就走用户自己的设置）。
    /// 与 --theme= 同一套路：解析出来先过 AccentManager.Normalize，脏值自动回默认的薄荷青。
    /// </summary>
    private static string? ShotAccentFrom(string[] args)
    {
        foreach (var a in args)
        {
            if (a.StartsWith("--accent=", StringComparison.OrdinalIgnoreCase))
                return AccentManager.Normalize(a.Substring("--accent=".Length).Trim('"'));
        }
        return null;
    }

    /// <summary>取 <c>--键=值</c> 形式的命令行参数值（没有则返回 null）。</summary>
    private static string? ArgValue(string[] args, string prefix)
    {
        foreach (var a in args)
        {
            if (a.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                return a.Substring(prefix.Length).Trim().Trim('"');
        }
        return null;
    }

    /// <summary>
    /// 促销引擎独立自检 —— 只跑促销这一件事（v1.0.67）。
    ///
    /// 用法：<c>MiLiCashier.exe --promotest=&lt;目录&gt;</c>
    /// 产出：<c>_selfcheck167.txt</c>（算法数值）/ <c>_selfcheck167b.txt</c>（报文解析）/
    ///       <c>66_主界面_促销生效.png</c>（促销真的作用到了主界面合计上）。
    ///
    /// 三条底线（同 --shot= / --screentest=）：不写日志、不动 ui_settings.json、**不联网**（
    /// PromoStore 在 ShotDefaults 下把联网整条路堵死了，这里只往内存里塞样例）。
    /// </summary>
    private async void RunPromoTestMode(string dir)
    {
        try { Directory.CreateDirectory(dir); } catch { }

        // ① 算法数值断言（核心）
        try
        {
            var sc = PromoEngine.ShotSelfCheck();
            File.WriteAllText(Path.Combine(dir, "_selfcheck167.txt"), sc, System.Text.Encoding.UTF8);
            Console.WriteLine("[SELFCHECK167]");
            Console.Write(sc);
        }
        catch (Exception ex) { LogCrash("促销自检 167", ex); }

        // ② 下发报文 → 前台对象
        try
        {
            var sc2 = MiLiCashier.Data.PromoStore.ShotSelfCheck();
            File.WriteAllText(Path.Combine(dir, "_selfcheck167b.txt"), sc2, System.Text.Encoding.UTF8);
            Console.WriteLine("[SELFCHECK167B]");
            Console.Write(sc2);
        }
        catch (Exception ex) { LogCrash("促销自检 167b", ex); }

        // ③ 跑真界面：促销落到合计上
        MainWindow? m = null;
        try
        {
            var jopt = new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true };
            MiLiCashier.Data.PromoBill B(string j)
                => System.Text.Json.JsonSerializer.Deserialize<MiLiCashier.Data.PromoBill>(j, jopt)!;

            /* 摆拍单里就三样：可乐 3.50×1 + 农夫山泉 2.00×2 + 康师傅 4.50×1 = 12.00
               配两条促销：① 整单满 10 减 3；② 康师傅（020001）特价 3.00。
               合计 12.00 → 行级省 1.50 → 整单再省 3.00 → 7.50。
               ⚠️ 第 ② 条**明细行的促销价留 0**（故意）：要的就是逼它走"单头 rule.price 回落"
                  —— 2026-10-08 真机上正是这条路断了（后台键名写错 + 0 元被当成没设）。 */
            /* 摆拍两条促销：① 农夫山泉买 2 赠 1（v1.0.69 新能力：赠品单独成行、金额 0）；
               ② 全场满 10 减 3（改钱）。
               摆拍单里农夫山泉正好录了 2 件 → 截图能同时看到「赠品行」和「促销减现行」。 */
            Func<MiLiCashier.Data.PromoBill[]> seedBills = () => new[]
            {
                B("{\"id\":901,\"no\":\"PR-DEMO-1\",\"name\":\"农夫山泉买2赠1\",\"mode\":\"gift_buy\"," +
                  "\"scope\":\"product\",\"scope_skus\":[\"010002\"],\"priority\":2," +
                  "\"rule\":{\"mode\":\"gift_buy\",\"kind\":\"gift\",\"buy_n\":2,\"free_m\":1}}"),
                B("{\"id\":902,\"no\":\"PR-DEMO-2\",\"name\":\"全场满10减3\",\"mode\":\"cut_amount\"," +
                  "\"scope\":\"all\",\"priority\":1,\"rule\":{\"full\":1000,\"cut\":300}}"),
                B("{\"id\":903,\"no\":\"PR-DEMO-3\",\"name\":\"康师傅特价3元\",\"mode\":\"price_item\"," +
                  "\"scope\":\"product\",\"scope_skus\":[\"020001\"],\"priority\":3," +
                  "\"rule\":{\"mode\":\"price_item\",\"kind\":\"price\",\"price\":300}}"),
            };

            m = new MainWindow();
            m.Show();
            await Task.Delay(2200);

            /* ★ 必须在窗口 Show **之后**才 ShotSeed：
               Window_Loaded 会调 PromoStore.LoadCache() 把本机缓存读进来
               （生产上是对的 —— 缓存是断网兜底），但那会把这里刚种下的样例整个盖掉，
               截图就成了"促销没生效"的假象，把真 bug 和假 bug 搅在一起。
               2026-10-08 正是踩了这个：本机缓存里有一台真机留下的促销，
               截图看着像促销坏了，其实是样例被盖了。 */
            MiLiCashier.Data.PromoStore.ShotSeed(new List<MiLiCashier.Data.PromoBill>(seedBills()));

            /* 再种一份「服务端试算返回」（data 段，一字不改的结构）：
               摆拍单 3 行（client_id 1/2/3）→ 可乐 9 折、康师傅特价 3.00、整单满 10 减 3。
               这样截图能同时验证行级印章（折 / 特）与合计下滑。 */
            MiLiCashier.Data.PromoStore.ShotSeedCalc(
                "{\"goods_amount\":12.00,\"promo_discount\":3.00,\"promo_save\":4.85," +
                "\"lines\":[" +
                "{\"client_id\":1,\"promo_discount\":0.35,\"member_discount\":0,\"stamp\":\"折\",\"stamp_kind\":\"discount\"}," +
                "{\"client_id\":3,\"promo_discount\":1.50,\"member_discount\":0,\"stamp\":\"特\",\"stamp_kind\":\"special\"}" +
                "]," +
                "\"hits\":[" +
                "{\"name\":\"康师傅特价3元\",\"type_name\":\"指定商品特价\",\"discount\":1.50}," +
                "{\"name\":\"全场满10减3\",\"type_name\":\"满金额减现\",\"discount\":3.00}" +
                "]}");

            /* 摆拍商品要先落进本机商品库并带上后台 sku_id ——
               促销试算只认 sku_id（拿不到就整单不参与促销），不落库就拍不出促销效果。 */
            MiLiCashier.Data.AppDb.UpsertProduct(new MiLiCashier.Models.Product
            {
                Sku = "010001", Barcode = "6901234567890", Name = "可口可乐 330ml",
                PriceSale = 3.50m, Unit = "瓶", Spec = "330ml", CatName = "饮料", SkuId = 101,
            });
            MiLiCashier.Data.AppDb.UpsertProduct(new MiLiCashier.Models.Product
            {
                Sku = "010002", Barcode = "6901234567891", Name = "农夫山泉 550ml",
                PriceSale = 2.00m, Unit = "瓶", Spec = "550ml", CatName = "饮料", SkuId = 102,
            });
            MiLiCashier.Data.AppDb.UpsertProduct(new MiLiCashier.Models.Product
            {
                Sku = "020001", Barcode = "6902345678901", Name = "康师傅红烧牛肉面 桶装",
                PriceSale = 4.50m, Unit = "桶", CatName = "方便食品", SkuId = 103,
            });

            m.ShotFillCartAndMember();      // 摆一单样品（只填内存，不落库）
            await Task.Delay(700);
            Pump(m);
            SaveVisual(m, Path.Combine(dir, "66_主界面_促销生效.png"));
            Console.WriteLine("painted 66_主界面_促销生效.png   （促销：" + MiLiCashier.Data.PromoStore.Bills.Count + " 条）");
        }
        catch (Exception ex) { LogCrash("促销截图 167", ex); }
        finally
        {
            try { m?.Close(); } catch { }
        }

        Console.WriteLine("[SHUTDOWN]");
        Shutdown();
        Environment.Exit(0);
    }

    /// <summary>
    /// 顾客副屏（客显）独立自检 —— 只跑副屏这一件事，不用陪跑整套截图（v1.0.66）。
    ///
    /// 用法：<c>MiLiCashier.exe --screentest=&lt;目录&gt;</c>
    /// 产出：① <c>_selfcheck166.txt</c>（后台报文 → 前台对象那一段的断言）
    ///       ② <c>63_顾客副屏_米粒橙.png</c> / <c>64_顾客副屏_生鲜绿.png</c>
    ///
    /// 三条底线（与 --shot= 一致，见 OnStartup）：
    ///   · 不写日志、不动 ui_settings.json（Silent + ShotDefaults）；
    ///   · **不联网、不写本机缓存** —— ScreenAdStore 在 ShotDefaults 下把联网整条路堵死了，
    ///     这里只往内存里塞样例内容（真实机器上的副屏内容只能由后台下发）；
    ///   · 副屏窗是**独立窗口**、不在主界面视觉树里，所以得真建一块才能拍到 —— 拿不到主界面里现成的。
    /// </summary>
    private async void RunScreenTestMode(string dir)
    {
        try { Directory.CreateDirectory(dir); } catch { }

        // ① 自检 166：钉「后台报文 → 前台对象」（见 ScreenAdStore.ShotSelfCheck 的说明）
        try
        {
            var sc = MiLiCashier.Data.ScreenAdStore.ShotSelfCheck();
            File.WriteAllText(Path.Combine(dir, "_selfcheck166.txt"), sc, System.Text.Encoding.UTF8);
            Console.WriteLine("[SELFCHECK166]");
            Console.Write(sc);
        }
        catch (Exception ex) { LogCrash("副屏自检 166", ex); }

        // ② 两张配色图
        string? shotAd = null;
        MainWindow? m = null;
        CustomerScreenWindow? cs = null;
        try
        {
            // 样例广告图：真机上是后台下发的图，这里现画一张，只为让广告位有东西看（跑完就删）
            shotAd = Path.Combine(dir, "_shot_ad_sample.png");
            try { ShotWriteSampleAd(shotAd); } catch { }

            var reco = new List<MiLiCashier.Data.ScreenRecoItem>
            {
                new() { Name = "可口可乐 330ml",   Short = "可乐",       Unit = "瓶", Tag = "8.5折", Price = 298, Old = 350 },
                new() { Name = "农夫山泉 550ml",   Short = "农夫山泉",   Unit = "瓶", Tag = "特价",  Price = 150, Old = 200 },
                new() { Name = "康师傅红烧牛肉面", Short = "红烧牛肉面", Unit = "桶", Tag = "满减",  Price = 450, Old = 0   },
                new() { Name = "伊利纯牛奶 250ml", Short = "纯牛奶",     Unit = "盒", Tag = "9折",   Price = 270, Old = 300 },
                new() { Name = "红富士苹果 500g",  Short = "红富士苹果", Unit = "份", Tag = "特价",  Price = 590, Old = 780 },
            };
            MiLiCashier.Data.ScreenAdStore.ShotSeed(
                File.Exists(shotAd) ? new List<string> { shotAd } : new List<string>(),
                new List<string> { "欢迎光临，谢谢惠顾。", "全场满 100 减 20，满 200 减 50", "新鲜水果每日直达，尝鲜价请放心选购" },
                reco);

            m = new MainWindow();
            m.Show();
            await Task.Delay(2200);
            m.ShotFillCartAndMember();      // 摆一单样品 + 一张会员卡（只填内存，不落库）
            await Task.Delay(500);

            var ui = UiSettings.Load();
            ui.DualScreenOn = true;
            ui.ScreenMemberBar = true;
            ui.ScreenRecoOn = true;
            ui.ScreenPalette = "orange";

            cs = new CustomerScreenWindow(m, ui);
            cs.Show();                      // 本机只有一块屏时会铺在主屏上（只是拍图）
            await Task.Delay(1800);
            Pump(cs);
            SaveVisual(cs, Path.Combine(dir, "63_顾客副屏_米粒橙.png"));

            // 换配色走的就是「设置里点一下」那条路（不重启窗口即时生效）
            ui.ScreenPalette = "green";
            cs.ApplySettings(ui);
            await Task.Delay(500);
            Pump(cs);
            SaveVisual(cs, Path.Combine(dir, "64_顾客副屏_生鲜绿.png"));

            // 会员条/推荐开关即时生效也走一遍（证据在图上：会员条没了、推荐区没了）
            ui.ScreenPalette = "orange";
            ui.ScreenMemberBar = false;
            ui.ScreenRecoOn = false;
            cs.ApplySettings(ui);
            await Task.Delay(500);
            Pump(cs);
            SaveVisual(cs, Path.Combine(dir, "65_顾客副屏_关会员条与推荐.png"));

            Console.WriteLine("[SCREENTEST] 截图完成");
        }
        catch (Exception ex) { LogCrash("副屏自检截图", ex); }
        finally
        {
            try { cs?.Close(); } catch { }
            try { m?.Close(); } catch { }
            try { if (shotAd != null && File.Exists(shotAd)) File.Delete(shotAd); } catch { }
        }

        try { Shutdown(); } catch { }
        Environment.Exit(0);
    }

    /* ================= 升级界面单独出图（--shotupdate=<目录>，v1.7.4） =================
       为什么单开一个模式：整套 --shot= 要跑好几分钟（几十个窗口），改一行升级弹窗不值得等。
       这里只拍升级这条线上的三屏：启动检测弹窗 / 自动升级进度窗 / 设置里的自动升级开关。
       与 --shot= 同一套底线：不写日志、不动 ui_settings.json、不联网、不写升级偏好。 */
    private async void RunUpdateShotMode(string dir)
    {
        IsShotMode = true;
        ShutdownMode = ShutdownMode.OnExplicitShutdown;
        try { Directory.CreateDirectory(dir); } catch { }

        try
        {
            // 样例：服务器上有 1.7.5，本机没下过（点「立即升级」才会下载 → 弹窗里是下载前的样子）
            var info = new MiLiCashier.Data.UpdateInfo
            {
                Version = "1.7.5",
                HasUpdate = true,
                HasFile = true,
                Size = 70152874,
                Filename = "MiLiCashier_Setup_1.7.5.exe",
                Notes = "1. 每次打开收银台自动检测新版本，有更新就提示是否升级\n"
                      + "2. 升级提示里可勾「以后有新版本自动升级，不再询问」\n"
                      + "3. 没下好的包，点「立即升级」当场下载，带进度条\n"
                      + "4. 装完自动重新打开收银台，不用手动点图标",
            };

            var dlg = new UpdateDialog(info) { Owner = null };
            dlg.Show();
            await Task.Delay(900);
            SaveVisual(dlg, Path.Combine(dir, "升级-01启动检测弹窗.png"));

            // 点了「立即升级」、包还没下好 → 当场下载，进度条在弹窗里
            dlg.ShotShowDownloading(0.46);
            await Task.Delay(400);
            SaveVisual(dlg, Path.Combine(dir, "升级-02下载中带进度.png"));

            dlg.ShotCheckAlways();
            await Task.Delay(300);
            SaveVisual(dlg, Path.Combine(dir, "升级-03勾选不再询问.png"));
            dlg.Close();

            var auto = new AutoUpdateWindow("1.7.5");
            auto.Show();
            await Task.Delay(700);
            auto.SetProgress(0.46, "正在下载 1.7.5 安装包…");
            await Task.Delay(300);
            SaveVisual(auto, Path.Combine(dir, "升级-04自动升级进度.png"));
            auto.Close();

            // 设置 → 系统（关于本机）：检测升级按钮 + 自动升级开关
            // 窗口临时拉高到 1500 —— 无头会话里滚动不一定生效，拉高让整页都在画面里最实在
            var st = new SettingsDialog(MiLiCashier.UiSettings.Load()) { Height = 1500, Width = 1180 };
            st.Show();
            await Task.Delay(1200);
            st.ShotSelectSystem();
            await Task.Delay(600);
            SaveVisual(st, Path.Combine(dir, "升级-05设置关于本机.png"));
            st.Close();
        }
        catch (Exception ex)
        {
            LogCrash("升级截图", ex);
        }

        Shutdown();
    }

    /* ================= 升级判断自检（--updplan=<目录>，v1.7.4） =================
       无头 / 无人值守机器上验升级这条路：查后台最新版本、比版本、看「自动升级」「忽略版本」，
       把结论写进 _update_plan.txt。不弹窗、不下载、不安装，跑完就退。 */
    private async void RunUpdatePlanMode(string dir)
    {
        ShutdownMode = ShutdownMode.OnExplicitShutdown;
        try { Directory.CreateDirectory(dir); } catch { }
        try
        {
            var text = await MiLiCashier.UpdateFlow.DescribeAsync();
            File.WriteAllText(Path.Combine(dir, "_update_plan.txt"), text, System.Text.Encoding.UTF8);
            Console.WriteLine("[UPDATEPLAN]");
            Console.Write(text);
        }
        catch (Exception ex)
        {
            LogCrash("升级判断自检", ex);
        }
        Shutdown();
    }

    /* ================= 升级下载自检（--upddl=<目录>，v1.7.4） =================
       真下载一遍安装包，核对字节数与 sha256、看留底记录写没写对；**不安装**。
       升不了级的机器最怕"下了一半当成功"，这条要能单独验。 */
    private async void RunUpdateDownloadMode(string dir)
    {
        ShutdownMode = ShutdownMode.OnExplicitShutdown;
        try { Directory.CreateDirectory(dir); } catch { }
        try
        {
            var text = await MiLiCashier.UpdateFlow.DownloadSelfTestAsync();
            File.WriteAllText(Path.Combine(dir, "_update_download.txt"), text, System.Text.Encoding.UTF8);
            Console.WriteLine("[UPDATEDL]");
            Console.Write(text);
        }
        catch (Exception ex)
        {
            LogCrash("升级下载自检", ex);
        }
        Shutdown();
    }

    private async void RunShotMode(string dir)
    {
        IsShotMode = true;              // ★ 主界面 Close() 不再被退出确认拦下（见 IsShotMode 注释）
        ShutdownMode = ShutdownMode.OnExplicitShutdown;
        try { Directory.CreateDirectory(dir); } catch { }

        /* v104：开跑前先把上一次留下的旧图和旧自检文本清掉。
           为什么必须清：改过截图命名之后（v104 把「01_登录页_默认弹数字键盘.png」
           换成了「01_登录页_无键盘.png」+「01b_登录页_点输入框弹数字键盘.png」），
           旧图会一直躺在目录里 —— 校验脚本"按名字找图""数文件数"都会被它蒙过去，
           等于拿着上一版的设计过了这一版的检查。只清 .png 与 _selfcheck*.txt，
           别的一概不碰。 */
        try
        {
            foreach (var stale in Directory.GetFiles(dir))
            {
                var name = Path.GetFileName(stale);
                bool isShot = name.EndsWith(".png", StringComparison.OrdinalIgnoreCase);
                bool isCheck = name.StartsWith("_selfcheck", StringComparison.OrdinalIgnoreCase);
                if (isShot || isCheck) File.Delete(stale);
            }
        }
        catch { }

        try
        {
            // 0) 启动画面（v86）：程序打开先闪的那一屏（样例品牌配置，图走内置兜底）
            var sp = new SplashWindow(new MiLiCashier.Data.BrandConfig
            {
                SplashSec = 3,
                Copyright = BuildInfo.Publisher,
                Icp = "鲁ICP备00000000号",
            });
            sp.Show();
            await Task.Delay(1300);
            SaveVisual(sp, Path.Combine(dir, "00_启动画面.png"));
            sp.Close();

            // 0.1) 初始化界面（v83）：没激活时才弹。给一张图，免得改了 XAML 只在装机时才炸
            //      截图模式下一律渲染一张 —— 本地机器通常已激活，否则这个窗口永远拍不到，
            //      而它恰恰是最容易「改了 XAML 到客户现场才发现」的地方（v1.0.05 加了门店编码框）。
            {
                var setup = new SetupWindow();
                setup.Show();
                await Task.Delay(1500);
                SaveVisual(setup, Path.Combine(dir, "00_装机向导_后台地址与门店编号.png"));
                setup.Close();
            }

            // 1) 登录页（v104）：整页铺满显示器整屏，默认**不弹**键盘 —— 干干净净
            var login = new LoginWindow();
            login.Show();
            await Task.Delay(1800);
            login.ShotShowIdle();          // 收键盘 + 焦点给「登 录」：这一张要的就是"没键盘"的样子
            await Task.Delay(500);
            SaveVisual(login, Path.Combine(dir, "01_登录页_无键盘.png"));

            // 1b) 点一下工号框 → 数字键盘从登录框下方弹出来（v104 改的核心，需求方原话：
            //     「不要固定的 0~9，点击账号密码弹出虚拟数字键」）
            login.ShotFocusUser();
            await Task.Delay(700);
            SaveVisual(login, Path.Combine(dir, "01b_登录页_点输入框弹数字键盘.png"));

            // 1c) v1.5.1：工号 / 密码允许字母 —— 填 admin / Abc123 拍一张，
            //     顺手把读回的值打进自检（图能看，值能查，两样都在）
            login.ShotTypeLetters();
            await Task.Delay(500);
            SaveVisual(login, Path.Combine(dir, "01c_登录页_账号密码可输字母.png"));
            Console.WriteLine("[V151] " + login.ShotTypedText);
            File.WriteAllText(Path.Combine(dir, "_selfcheck151.txt"),
                "login.typed=" + login.ShotTypedText + Environment.NewLine, System.Text.Encoding.UTF8);

            // 1d) v1.5.2：小票两处硬伤自检 —— 折扣后「折后价」列取值 + 真二维码（假码扫不出来）
            try
            {
                var sc152 = ReceiptPrinter.DebugReceiptSelfTest(dir);
                File.WriteAllText(Path.Combine(dir, "_selfcheck_ticketfix.txt"), sc152, System.Text.Encoding.UTF8);
                Console.WriteLine("[V152]");
                Console.Write(sc152);
            }
            catch (Exception ex) { Console.WriteLine("[V152] 自检异常：" + ex.Message); }

            // 2) 取消协议 → 登录按钮应立即变禁用
            login.TermsChk.IsChecked = false;
            login.UpdateLayout();
            await Task.Delay(600);
            SaveVisual(login, Path.Combine(dir, "02_登录页_取消协议后按钮禁用.png"));

            // 2.5) 自检（v104）：铺满矩形 / 点输入框弹键盘这两件事**截图拍不到**（自渲染只画窗口自己，
            //      任务栏压根不在画面里），所以跑真代码把矩形与键盘状态写成文本。
            try
            {
                var sc104 = SelfCheck104();
                File.WriteAllText(Path.Combine(dir, "_selfcheck104.txt"), sc104, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK104]");
                Console.Write(sc104);
            }
            catch (Exception exSC104)
            {
                LogCrash("截图自检 v104", exSC104);
            }

            // 3) 主界面（管理员视角：改价 / 折扣 / 删除 / 同步 / 设置 都在）
            Session.Code = "1001";
            Session.Name = "店长";
            Session.Role = "admin";
            Session.RoleName = "管理员";
            Session.Perms = CashierPerms.Admin();

            // 2.6) 工作台导航页（NavWindow）已按需求方要求移除（v1.7.11：登录直达收银台），
            //      它那 8 个模块入口并进了收银台的「工作台」面板，截图见下面第 13 号图。

            var m1 = new MainWindow();
            m1.Show();
            await Task.Delay(2400);
            SaveVisual(m1, Path.Combine(dir, "03_主界面_管理员.png"));

            // 3a) v1.3.1：购物车「称重模式」——开起来后合计上方多一条秤读数（截图给的是 0.536kg）
            try
            {
                m1.ShotScaleDemo();          // 车里放一件 0.536kg 的散装菜，换算才看得出
                m1.ShotScaleMode(0.536m);
                await Task.Delay(700);
                SaveVisual(m1, Path.Combine(dir, "03a_主界面_称重模式.png"));

                // 3b) v1.3.1：一体机真实动作 —— 秤上 0.536kg，点生鲜商品自动按秤重入车（行尾标「秤」），
                //     再演一次「想手改重量」，状态栏会留那句拦下来的提示
                m1.ShotScalePickDemo();
                await Task.Delay(700);
                SaveVisual(m1, Path.Combine(dir, "03a2_主界面_点选生鲜自动上秤.png"));

                // 3c) v1.3.2：称重模式**关**着时点商品 —— 称重商品弹「输入重量」、计件商品弹「输入件数」
                var dW = m1.ShotPickWeighDialog();
                await Task.Delay(400);
                SaveVisual(dW, Path.Combine(dir, "03a3_点称重商品_输入重量.png"));
                dW.Close();

                var dP = m1.ShotPickPieceDialog();
                await Task.Delay(400);
                SaveVisual(dP, Path.Combine(dir, "03a4_点计件商品_输入件数.png"));
                dP.Close();

                m1.ShotScaleOff();           // 关回去，后面几张还是原来的主界面
                m1.ShotScaleUndoDemo();      // 清掉摆拍那件菜，后面按空车拍
                await Task.Delay(300);
            }
            catch (Exception exScale)
            {
                LogCrash("截图 称重模式", exScale);
            }

            // 3b) v1.2.2（需求方 2026-12-20）：主界面「太米积分」浮动快捷钮
            //     后台启用太米才会出现；位置可拖，这里拍「默认位」与「拖到左上」两种。
            try
            {
                var qp = new List<MiLiCashier.Data.PayChannel>
                {
                    new() { Key = "cash",    Name = "现金",     Kind = "cash" },
                    new() { Key = "wechat",  Name = "微信",     Kind = "wechat" },
                    new() { Key = "jucai",   Name = "巨彩付",   Kind = "aggregate" },
                    new() { Key = "balance", Name = "会员卡",   Kind = "balance" },
                    new() { Key = "taimi",   Name = "太米积分", Kind = "taimi" },
                };
                m1.ShotChannels(qp);
                await Task.Delay(800);
                SaveVisual(m1, Path.Combine(dir, "03b_主界面_太米积分浮动钮.png"));

                m1.ShotMoveTaimi(132, 150);       // 模拟拖到左上
                await Task.Delay(600);
                SaveVisual(m1, Path.Combine(dir, "03c_太米积分浮动钮_拖到左上.png"));

                m1.ShotChannels(qp);              // 复位到默认位，后面几张按原样拍
                await Task.Delay(400);
            }
            catch (Exception exQp)
            {
                LogCrash("截图 太米积分浮动钮", exQp);
            }

            // 4) 主界面（收银员视角：上述功能全部收起，只剩开单收款）
            Session.Code = "2001";
            Session.Name = "张收银";
            Session.Role = "cashier";
            Session.RoleName = "收银员";
            Session.Perms = CashierPerms.Cashier();
            var m2 = new MainWindow();
            m2.Show();
            await Task.Delay(2400);
            SaveVisual(m2, Path.Combine(dir, "04_主界面_收银员.png"));

            // 4b) v1.0.16：购物车「同简称不同规格」（需求方 2026-12-18：18 行全叫杏鲍菇）
            try
            {
                m1.ShotCartSameShortName();
                await Task.Delay(700);
                SaveVisual(m1, Path.Combine(dir, "04b_购物车_同简称不同规格.png"));
            }
            catch (Exception exCart)
            {
                LogCrash("截图 04b 购物车同简称", exCart);
            }

            // 4c) v1.0.16：商品区「名称 + 规格」两层排布（需求方：销售区规格被遮挡）
            try
            {
                m1.ShotSeedGoodsWithSpec();
                await Task.Delay(700);
                SaveVisual(m1, Path.Combine(dir, "04c_商品区_名称与规格.png"));
            }
            catch (Exception exGoods)
            {
                LogCrash("截图 04c 商品区规格", exGoods);
            }

            // 4d) v1.0.17（需求方 2026-12-18）：商品区按 5 行 5 列平分 —— 设置里的行列参数真的生效，
            //     且卡片不该被压到看不清名字。拍完顺手试 50×50（必须自动收回本机上限）+ 还原自动。
            try
            {
                m1.ShotSetGoodsGrid(5, 5);
                await Task.Delay(700);
                SaveVisual(m1, Path.Combine(dir, "04d_商品区_5行5列.png"));
                Console.WriteLine("[SHOT] 5×5 → " + m1.ShotGoodsLimitText());

                m1.ShotSetGoodsGrid(50, 50);
                await Task.Delay(500);
                Console.WriteLine("[SHOT] 50×50 → " + m1.ShotGoodsLimitText());
                SaveVisual(m1, Path.Combine(dir, "04e_商品区_50x50自动收回上限.png"));

                m1.ShotSetGoodsGrid(-1, -1);   // 还原「自动」
                await Task.Delay(400);
            }
            catch (Exception exGrid)
            {
                LogCrash("截图 04d 商品区行列", exGrid);
            }

            // 5) 收款成功后：商品录入区顶出「上一单」灰卡（应收 / 实收 / 找零），提醒收银员找零
            m1.ShotShowLastOrderSample();
            m1.UpdateLayout();
            await Task.Delay(900);
            SaveVisual(m1, Path.Combine(dir, "05_商品区_上一单找零提示.png"));

            // 5b) 多购物车切换条（v1.0.106，需求方「多购物车也没实现」复查）：
            //     开关 + 样品单摆上 → 切换条（本单 / 暂存N / ＋ 新单）真的显出来。拍完还原开关。
            try
            {
                m1.ShotShowCartTabs();
                await Task.Delay(600);
                SaveVisual(m1, Path.Combine(dir, "05b_购物车_多购物车切换条.png"));
            }
            finally { m1.ShotHideCartTabs(); }

// ★ v1.0.110 5c) 商品区翻页（需求方「收银商品翻页…最起码快速到某页」）：
            //   把网格压成 3×2（每页 6 个）逼出多页 → 拍第 1 页，再翻到第 2 页拍一张，
            //   顺便验证「一页装得下就收起翻页条」不会误显示。
            try
            {
                m1.ShotSetGoodsGrid(3, 2);
                await Task.Delay(500);
                SaveVisual(m1, Path.Combine(dir, "57_商品区_翻页第1页.png"));
                Console.WriteLine($"[SHOT] 商品翻页(3x2) {m1.ShotGoodsPagerState()}");

                m1.ShotGotoGoodsPage(2);
                await Task.Delay(400);
                SaveVisual(m1, Path.Combine(dir, "58_商品区_翻页第2页.png"));
                Console.WriteLine($"[SHOT] 翻到第2页 {m1.ShotGoodsPagerState()}");

                // 还原成不限行列（默认布局）
                m1.ShotSetGoodsGrid(0, 0);
                await Task.Delay(400);
                Console.WriteLine($"[SHOT] 还原默认布局 {m1.ShotGoodsPagerState()}");
            }
            catch (Exception ex) { Console.WriteLine("[SHOT] 商品翻页自检失败 " + ex.Message); }

            // 6) 交班对账弹窗（v84）：本班汇总 + 实点现金 + 差异提示
        var sh = new ShiftDialog();
            sh.ShotFillSample();
            sh.Show();
            await Task.Delay(900);
            SaveVisual(sh, Path.Combine(dir, "06_交班对账弹窗.png"));
            sh.Close();

            // 6c) 盲交（v1.0.78）：没有「交班对账」权限的收银员，交班时金额全部打码。
            //     ⚠️ 这里临时把权限降成收银员 —— ★ 拍完必须原样还回去（先存后还，不写默认值），
            //        否则后面几十张图全都变成"无权限"的样子，症状还会伪装成别的功能坏了。
            var savedPerms = Session.Perms;
            try
            {
                Session.Perms = CashierPerms.Cashier();
                var bd = new ShiftDialog();
                bd.SetBlind(true);
                bd.ShotFillSample();
                bd.Show();
                await Task.Delay(900);
                SaveVisual(bd, Path.Combine(dir, "06c_交班对账_盲交.png"));
                bd.Close();
            }
            finally
            {
                Session.Perms = savedPerms;
            }

            // 7) 升级提示弹窗（v85）：静默下载完成后，下次启动会看到的界面
            var upd = new UpdateDialog(new Data.UpdateInfo
            {
                Version = BuildInfo.Version,
                Size = 66_000_000,
                Notes = "新增：交班对账一键上报后台\n新增：在线升级（登录后自动检测、静默下载）\n修复：现金退款统计口径",
                FilePath = Path.Combine(Path.GetTempPath(), "MiLiCashier_Setup_" + BuildInfo.Version + ".exe"),
                DownloadedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
                HasFile = true,
            });
            upd.Show();
            await Task.Delay(900);
            SaveVisual(upd, Path.Combine(dir, "07_升级提示弹窗.png"));
            upd.Close();

            // 8) 常用设置 → 门店绑定（v1.0.05）：收银台上输入门店编码，把流水归到对应门店
            var st = new SettingsDialog(UiSettings.Load());
            st.Show();
            await Task.Delay(900);

            // 8.4) v1.2.7：设置窗默认停在「账号与班次」（顶栏齿轮点进来第一眼就是这页）
            st.MainScroll.ScrollToTop();
            await Task.Delay(400);
            SaveVisual(st, Path.Combine(dir, "24a_设置_账号与班次.png"));

            // 8.5) 常用设置 → 界面主题（v101）：暗色 / 白色两张可点的预览卡。
            //      ⚠️ 必须赶在下面 BringIntoView 之前拍：这张卡在设置页最顶上，
            //      为了拍门店绑定会把滚动条推下去，它就被滚出视野了（v101 踩过一次，
            //      截图里怎么都找不到"界面主题"，还以为没插进去）。
            st.ShotGoto("外观");              // v1.2.7：默认页改成账号与班次了，拍主题前先切到外观
            st.MainScroll.ScrollToTop();
            await Task.Delay(500);
            SaveVisual(st, Path.Combine(dir, "24_设置_界面主题.png"));

            st.ShotGoto("系统");             // 门店绑定在「门店与系统」页
            st.ShopCodeBox.BringIntoView();
            await Task.Delay(500);
            SaveVisual(st, Path.Combine(dir, "08_设置_门店绑定.png"));

            // 8.6) v1.2.9：设置 → 硬件外设（打印机+钱箱 / 客显 / 电子秤取重 / 扫码读卡 四张卡）
            //      ⚠️ 同「关于本机」：四张卡一屏放不下，截图时临时撑高窗口，一屏拍全。
            try
            {
                st.ShotGoto("硬件");
                st.MainScroll.ScrollToTop();
                st.MainScroll.VerticalScrollBarVisibility = System.Windows.Controls.ScrollBarVisibility.Disabled;
                st.MaxHeight = double.PositiveInfinity;
                if (st.MainScroll.Content is System.Windows.FrameworkElement hwContent)
                {
                    hwContent.Measure(new System.Windows.Size(st.MainScroll.ActualWidth, double.PositiveInfinity));
                    hwContent.Arrange(new System.Windows.Rect(0, 0, hwContent.DesiredSize.Width, hwContent.DesiredSize.Height));
                    st.Height = System.Math.Min(hwContent.DesiredSize.Height + 180, 2100);
                }
                st.UpdateLayout();
            }
            catch { }
            await Task.Delay(500);
            SaveVisual(st, Path.Combine(dir, "25_设置_硬件外设.png"));
            // 25b) 一屏放不下四张卡（窗口高受屏高限制），下半截再拍一张，扫码/读卡器自检在里面
            try { st.MainScroll.VerticalScrollBarVisibility = System.Windows.Controls.ScrollBarVisibility.Auto; st.MainScroll.ScrollToBottom(); } catch { }
            await Task.Delay(400);
            SaveVisual(st, Path.Combine(dir, "25b_设置_硬件外设_下半.png"));
            try { st.MainScroll.ScrollToTop(); } catch { }

            // 9) 常用设置 → 关于本机（v86）：软件信息 + 公司 + 版权 + 技术支持 + 二维码（v1.0.36）。
            //    ⚠️ 关于本机在设置页最底部，默认窗口高 720 拍不到。
            //    ★ v1.0.36 截图踩坑（连踩三次）：ScrollToEnd / ScrollToVerticalOffset / BringIntoView
            //      在 headless 下全部无效 —— ScrollViewer 把内容压进一屏（Extent==Viewport），无从滚动，
            //      截图永远停在「界面布局 / 界面主题」那一屏，二维码怎么都进不了画面。
            //      正解：**截图时把窗口临时撑到能容下全部内容**（禁用滚动 + 按内容真实高度设窗口高），
            //      这样 SaveVisual 拍到的就是完整设置页，关于本机 / 二维码自然在画面里。
            try
            {
                st.ShotGoto("系统");   // ★ 关于本机在「系统」分类里，不切分类永远拍不到（连踩三次的真正根因）
                st.MainScroll.VerticalScrollBarVisibility = System.Windows.Controls.ScrollBarVisibility.Disabled;
                st.MaxHeight = double.PositiveInfinity;
                if (st.MainScroll.Content is System.Windows.FrameworkElement c)
                {
                    c.Measure(new System.Windows.Size(st.MainScroll.ActualWidth, double.PositiveInfinity));
                    c.Arrange(new System.Windows.Rect(0, 0, c.DesiredSize.Width, c.DesiredSize.Height));
                    st.Height = System.Math.Min(c.DesiredSize.Height + 180, 1900);
                }
                st.UpdateLayout();
            }
            catch { }
            await Task.Delay(350);
            SaveVisual(st, Path.Combine(dir, "09_设置_关于本机.png"));
            st.Close();

            // 10) 退出确认（v88）：点标题栏 ✕ / 托盘退出时先问一句「要不要先交班」
            var ex2 = new ExitDialog();
            ex2.ShotFillSample();     // ⚠️ 必须在 Show 之前塞演示数据（Loaded 里才不会用真实统计覆盖）
            ex2.Show();
            await Task.Delay(900);
            SaveVisual(ex2, Path.Combine(dir, "10_退出确认.png"));
            ex2.Close();

            // 11) 收款记录 / 退款（v1.0.09）：配置生效前的脏数据可以在这里一键清掉
            //     ⚠️ 按钮要等 Loaded 里的 Refresh() 跑完再摆出来（它会按真实数据重设显隐），
            //     否则又被盖回 Collapsed。
            var rec = new RecordsWindow();
            rec.Show();
            await Task.Delay(1200);
            rec.ClearHistoryBtn.Visibility = Visibility.Visible;
            rec.ClearHistoryBtn.Content = "清理历史数据（117 笔）";
            rec.UpdateLayout();
            await Task.Delay(300);
            SaveVisual(rec, Path.Combine(dir, "11_收款记录.png"));
            rec.Close();

            // 12) 扫到「已淘汰」的商品（v1.0.09）：说清"这货为什么不能卖"，
            //     而不是干巴巴一句"档案里没有这个码"（需求方反馈那样不合理 ——
            //     收银员会以为建档漏了，转头去后台补档）。
            m2.ShotShowBlockedScan("6901234567890", "康师傅红烧牛肉面 桶装", true);
            await Task.Delay(900);
            SaveVisual(m2, Path.Combine(dir, "12_扫到已淘汰商品.png"));

            // 13) 工作台面板（v106 重做：左侧树形导航 + 右侧卡片网格，点底栏 W 弹出）
            m1.ShotShowWorkPanel();
            await Task.Delay(900);
            SaveVisual(m1, Path.Combine(dir, "13_工作台面板.png"));

            // 13b) 工作台切到「商品」分类：右侧只剩商品类卡片（左树 → 卡片网格联动）
            m1.ShotPickWorkCat("商品");
            await Task.Delay(500);
            SaveVisual(m1, Path.Combine(dir, "13b_工作台_切到商品分类.png"));
            m1.ShotPickWorkCat("全部");

            // 14) 断网图标（v93）：WiFi 标志代表联网，无网络时换成断网图标（红弧 + 红斜杠 + 徽标染红）。
            //     真机连着网时截不到这一屏，所以留了 ShotShowWifiOffline 这个口子。
            m1.ShotHideWorkPanel();          // 上一张把工作台展开了，先收起来，这张要拍干净顶栏
            m1.ShotShowWifiOffline();
            await Task.Delay(700);
            SaveVisual(m1, Path.Combine(dir, "14_顶栏_断网图标.png"));

            // 15) 挂单列表（v98 重做）：左边挂单单号（↑↓ 挑）、右边这一单的商品明细，
            //     底部取单 / 删除 / 关闭。
            //     ⚠️ 演示数据只进内存（不建挂单、不写库、不写日志），需求方机器上的数据一点不碰。
            {
                var hd = new HoldDialog();
                hd.ShotFillSample();      // ⚠️ 要在 Show 之前塞演示数据（构造函数里会读一次真实库）
                hd.Show();
                await Task.Delay(900);
                SaveVisual(hd, Path.Combine(dir, "15_挂单列表.png"));
                hd.Close();
            }

            // 16/17) 商品查找（v93）：顶部搜索框 / 结果列表 / 最底一行关闭。
            //        v1.0.105：中间那块「数字 / 英文」触摸键盘已删除，输入交给系统 / 第三方键盘。
            //   ⚠️ 用演示商品档案，不读本机真实档案 —— 需求方机器上的数据一根汗毛都不碰。
            var demoGoods = new System.Collections.Generic.List<MiLiCashier.Models.Product>
            {
                // ★ 会员价必带（v1.0.106）：商品区截图要能验到「会员 x.xx」角标
                new() { Sku = "010001", Barcode = "6901234567890", Name = "可口可乐 330ml", PriceSale = 3.50m, PriceMember = 2.80m, CatName = "饮料", Unit = "瓶", Spec = "330ml" },
                new() { Sku = "010002", Barcode = "6901234567891", Name = "农夫山泉 550ml", PriceSale = 2.00m, PriceMember = 1.80m, CatName = "饮料", Unit = "瓶", Spec = "550ml" },
                new() { Sku = "020001", Barcode = "6902345678901", Name = "康师傅红烧牛肉面 桶装", PriceSale = 4.50m, CatName = "方便食品", Unit = "桶", Spec = "桶装" },
            };

            {
                var gs = new GoodsSearchDialog(demoGoods);
                gs.Show();
                await Task.Delay(900);
                gs.ShotTypeSample("0100", alpha: false);     // 数字键盘 + 按自编码前缀命中
                await Task.Delay(700);
                SaveVisual(gs, Path.Combine(dir, "16_商品查找_数字键盘.png"));

                gs.ShotTypeSample("6901234567890", alpha: true);   // 英文键盘 + 扫国际条码命中
                await Task.Delay(700);
                SaveVisual(gs, Path.Combine(dir, "17_商品查找_英文键盘.png"));
                gs.Close();
            }

            // 18) 收银操作日志（v94）：挂单 / 取单 / 删除 / 改价 / 改数量都留痕，本机也能查
            {
                var lw = new CashierLogWindow();
                lw.Show();
                await Task.Delay(700);
                // ⚠️ 必须在 Show 之后再塞演示数据：这个窗口的 Loaded 里会读真实库刷新，
                //    先塞会被它盖掉（与 HoldDialog 相反，那边是构造函数里读、Loaded 不读）
                lw.ShotFillSample();
                await Task.Delay(600);
                SaveVisual(lw, Path.Combine(dir, "18_收银日志窗.png"));
                lw.Close();
            }

            // 19) 取单价差提醒（v95）：挂单期间商品调过价 → 取单前让商户选按哪个价结算。
            //   ⚠️ 演示数据只进内存（不建挂单、不写库、不写日志），需求方机器上的数据一点不碰。
            {
                var diffs = new System.Collections.Generic.List<MiLiCashier.Models.PriceDiffItem>
                {
                    new() { Sku = "010001", Barcode = "6901234567890", Name = "可口可乐 330ml", Unit = "瓶",
                            Qty = 2m, HoldPrice = 3.50m, HoldOrigPrice = 3.50m, NowPrice = 4.00m },
                    new() { Sku = "020001", Barcode = "6902345678901", Name = "康师傅红烧牛肉面 桶装", Unit = "桶",
                            Qty = 1m, HoldPrice = 4.50m, HoldOrigPrice = 4.50m, NowPrice = 3.90m },
                    // 这一行挂单时被收银员改过价（4.60 → 4.20），档案价现在又涨到 4.90 —— 弹窗要把它说明白
                    new() { Sku = "030001", Barcode = "6903456789012", Name = "散装鸡蛋", Unit = "斤",
                            Qty = 2.5m, HoldPrice = 4.20m, HoldOrigPrice = 4.60m, NowPrice = 4.90m },
                };
                var pc = new PriceChangeDialog(diffs, 22.00m, 24.15m, "09-20 14:32");
                pc.Show();
                await Task.Delay(900);
                SaveVisual(pc, Path.Combine(dir, "19_取单_价格变更提醒.png"));
                pc.Close();
            }

            // 20) 常用设置 → 日志与诊断（v96）：本机日志目录（安装目录 log\ 分类）、
            //     自动上传开关 + 起始时间、本机保留天数、上传日志包 / 打开日志文件夹。
            {
                var st2 = new SettingsDialog(UiSettings.Load());
                st2.Show();
                await Task.Delay(900);
                // 整张卡片（开关 + 状态 + 保留天数 + 日志目录 + 两个按钮）一次拍全：
                // 滚到卡片本身，而不是卡片里某个控件 —— 后者会把卡片上半截顶出视野
                st2.LogCard.BringIntoView();
                await Task.Delay(500);
                SaveVisual(st2, Path.Combine(dir, "20_设置_日志与诊断.png"));
                st2.Close();
            }

            // 21) 本单有货时点「挂单」的反馈（v98）：不弹窗，只在底部状态栏给一句「挂单成功」。
            //     ⚠️ 只改状态栏文字，不真挂单 —— 真挂会往需求方机器的挂单表里写数据。
            m1.ShotHoldSuccessStatus();
            await Task.Delay(600);
            SaveVisual(m1, Path.Combine(dir, "21_挂单_底部成功提示.png"));

            // 22) 自检（v98）：把"点了之后该发生什么"直接跑一遍写成文本，供校验脚本断言。
            //     ① 「更多」面板点完动作是不是自动收起；② 「挂单」按钮的五种状态走向。
            try
            {
                var sc = m1.ShotSelfCheck();
                File.WriteAllText(Path.Combine(dir, "_selfcheck.txt"), sc, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK]");
                Console.Write(sc);
            }
            catch (Exception exSC)
            {
                LogCrash("截图自检", exSC);
            }

            // 23) 收款弹窗（v99）：顾客手机账单上会显示的商品名称就长这样。
            //     ⚠️ 用 Show() 不用 ShowDialog()（不阻塞截图流程），也**绝不点确认** ——
            //        这个弹窗一走真通道就是真扣款，截图模式下绝不能碰。
            try
            {
                var pay = new PayDialog(
                    MiLiCashier.Payments.PayMethod.Aggregate,
                    38.60m,
                    null,
                    MiLiCashier.Payments.PaymentService.CreateConfigured(),
                    subject: MiLiCashier.MainWindow.ShotPaySubjectSample());
                pay.Show();
                await Task.Delay(900);
                SaveVisual(pay, Path.Combine(dir, "23_收款弹窗_商品名称.png"));
                pay.Close();
            }
            catch (Exception exPay)
            {
                LogCrash("截图 收款弹窗", exPay);
            }

            // 24) 自检（v99）：账单商品名怎么拼、轮询节奏多快、付款码什么时候自动提交。
            //     跑的是真代码，写成文本供校验脚本逐行断言（比截图/OCR 硬得多）。
            try
            {
                var sc99 = SelfCheck99();
                File.WriteAllText(Path.Combine(dir, "_selfcheck99.txt"), sc99, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK99]");
                Console.Write(sc99);
            }
            catch (Exception exSC9)
            {
                LogCrash("截图自检 v99", exSC9);
            }

            // 22) 使用协议（v101）：这个窗口之前被外壳迁移漏掉了，顶上还是系统标题栏。
            //     登录页点《使用协议》弹出来，和旁边全自绘的弹窗一比就露馅 —— 补拍一张钉住。
            try
            {
                var td = new TermsDialog();
                td.Show();
                await Task.Delay(800);
                SaveVisual(td, Path.Combine(dir, "22_使用协议.png"));
                td.Close();
            }
            catch (Exception exTd)
            {
                LogCrash("截图 使用协议", exTd);
            }

            // 25) 常用设置 → 收银习惯（v100）：新增「扫码建档」开关（默认关，见 UiSettings）。
            //     ⚠️ 截图时才把勾打上，改的只是本进程里这个窗口的勾选框 —— 不保存、不碰需求方的设置文件。
            {
                var st3 = new SettingsDialog(UiSettings.Load());
                st3.Show();
                await Task.Delay(900);
                st3.ShotGoto("收银");            // v1.2.7：默认页改成账号与班次，这里先切回收银习惯
                st3.ScanCreateChk.IsChecked = true;
                st3.HabitCard.BringIntoView();   // 整张卡片一次拍全，别只拍半个
                await Task.Delay(500);
                SaveVisual(st3, Path.Combine(dir, "25_设置_扫码建档开关.png"));
                st3.Close();
            }

            // 26) 「商品不存在，是否建档」问句（v100）：扫到的条码本机档案里查不到时弹的就是它。
            //     用 Show() 不用 Ask()（Ask 是模态会卡住截图流程），文案取自 MainWindow 的常量，
            //     与收银员真机上看到的字**完全同一份**。
            {
                var ask = new ConfirmDialog(
                    MiLiCashier.MainWindow.CreateAskTitle,
                    MiLiCashier.MainWindow.CreateAskBody("6901234567890"),
                    MiLiCashier.MainWindow.CreateAskYes,
                    MiLiCashier.MainWindow.CreateAskNo,
                    MiLiCashier.MainWindow.CreateAskHint);
                ask.Show();
                await Task.Delay(800);
                SaveVisual(ask, Path.Combine(dir, "26_扫码建档_是否建档问句.png"));
                ask.Close();
            }

            // 27) 建档录入窗（v100）：条码 / 名称 / 类别 / 零售价 四项必填，进货价等选填；
            //     名称优先从商品库回填，查不到就手打（中文直接输，见 Ime.cs 的说明）。
            //     ⚠️ 样例数据，不联网、不写本机档案 —— 需求方机器上的数据一根汗毛都不碰。
            {
                var pcd = new ProductCreateDialog("6901234567890",
                    Array.Empty<CatOption>(), Array.Empty<string>());
                pcd.ShotFillCats();           // 造三个类别（不读本机真实类别）
                pcd.ShotPickCat("方便食品");   // 选中后「留空自动生成」才能出预览
                pcd.ShotFillSample();         // ⚠️ 必须在 Show 之前：Loaded 里才不会去查后台
                pcd.Show();
                await Task.Delay(1100);
                pcd.UpdateLayout();
                SaveVisual(pcd, Path.Combine(dir, "27_扫码建档_录入窗.png"));
                pcd.Close();
            }

            // 28) 自检（v100）：建档的必填四项判据 / 自编码与后台同规则 / 开关默认关 / 输入法没被进程级关掉。
            //     这几件事都验不到在截图上（一个是要敲回车才发生的校验，一个是进程级副作用），
            //     所以跑真代码写成文本，交给 _v100_check.py 逐行断言。
            try
            {
                var sc100 = SelfCheck100();
                File.WriteAllText(Path.Combine(dir, "_selfcheck100.txt"), sc100, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK100]");
                Console.Write(sc100);
            }
            catch (Exception exSC10)
            {
                LogCrash("截图自检 v100", exSC10);
            }

            // 29) 自检（v101）：两套主题换成功没有。文件名带上主题名 ——
            //     截图循环是"同一份 exe 跑两遍"（--theme=dark / light），
            //     不带主题名的话第二遍会把第一遍的自检文本覆盖掉。
            try
            {
                var sc101 = SelfCheck101();
                File.WriteAllText(Path.Combine(dir, "_selfcheck101_" + ThemeManager.Current + ".txt"),
                                  sc101, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK101]");
                Console.Write(sc101);
            }
            catch (Exception exSC11)
            {
                LogCrash("截图自检 v101", exSC11);
            }

            /* ================= v102（界面收口）新增的几张图 =================
               需求方 2026-09-21 那批需求：会员入口收到左下角一张卡、购物车删掉付款三按钮、
               结算统一走 Enter 弹「确认收款」窗。下面这几张就是把改动拍下来钉住。 */

            // 30) 主界面：购物车 + 左下角「M 会员卡」已绑定（会员名 / 手机打星 / 余额 / 积分）。
            //     ⚠️ 新开一个窗口拍，别复用 m1/m2 —— 它们前面被 ShotShowBlockedScan /
            //        ShotShowWifiOffline 折腾过，状态不干净，拍出来会误导人。
            try
            {
                Session.Code = "1001";
                Session.Name = "店长";
                Session.Role = "admin";
                Session.RoleName = "管理员";
                Session.Perms = CashierPerms.Admin();

                var m3 = new MainWindow();
                m3.Show();
                await Task.Delay(2000);
                m3.ShotFillCartAndMember();
                await Task.Delay(900);
                SaveVisual(m3, Path.Combine(dir, "30_主界面_购物车与会员卡.png"));
                m3.Close();
            }
            catch (Exception exM3)
            {
                LogCrash("截图 主界面会员卡", exM3);
            }

            // 31) 「确认收款」窗（v102）：结算的唯一入口。默认选中现金、实收金额预填现金应付、
            //     找零实时算。⚠️ 只 Show() 不点付款 —— 这里面一点确认就是真扣款。
            try
            {
                var co = new CheckoutDialog(
                    12.00m, 0m, 3m, 12.00m,
                    new MiLiCashier.Models.Member
                    {
                        CardNo = "8801234567890", Name = "张小明", Phone = "13312345678",
                        Balance = 128.50m, Points = 360, Level = "黄金会员",
                    },
                    new MiLiCashier.Data.MethodSwitches(),
                    autoPrint: false);
                co.Show();
                await Task.Delay(900);
                SaveVisual(co, Path.Combine(dir, "31_确认收款_默认现金.png"));

                // 32) 同一扇窗：实收 8.00 < 应收 12.00 → 第一次按「付款」只提示"部分收款要再确认"，
                //     不关窗、不记账（再按一次才会真按部分收款收）。这条提示必须看得见。
                co.ShotPartialWarn(8.00m);
                await Task.Delay(600);
                SaveVisual(co, Path.Combine(dir, "32_确认收款_部分收款提示.png"));
                co.Close();
            }
            catch (Exception exCo)
            {
                LogCrash("截图 确认收款窗", exCo);
            }

            // 32a/32b/32c) v1.0.118：太米积分接进 Windows 收银台（需求方 2026-12-18）
            //   · 付款方式按后台真实下发的 7 项铺格子（优惠券/积分是抵扣，不铺）；
            //     太米积分固定插到第 2 格，不会被挤进「更多支付」；
            //   · 太米只抵整分：8.01 元的单抵 8.00 元，剩 0.01 留在待付让现金补；
            //   · 太米查询窗：输手机号 → 查太米积分 → 显示可抵与还需补收。
            try
            {
                var posChans = new List<MiLiCashier.Data.PayChannel>
                {
                    new() { Key = "cash",        Name = "现金",     Kind = "cash" },
                    new() { Key = "balance",     Name = "会员卡",   Kind = "balance" },
                    new() { Key = "wechat",      Name = "微信",     Kind = "wechat" },
                    new() { Key = "alipay",      Name = "支付宝",   Kind = "alipay" },
                    new() { Key = "jucai",       Name = "巨彩付",   Kind = "aggregate" },
                    new() { Key = "congmingpay", Name = "聪明付款", Kind = "aggregate" },
                    new() { Key = "taimi",       Name = "太米积分", Kind = "taimi" },
                };
                // v1.0.19：走一遍真实的本机筛选 —— 微信/支付宝默认关（纯记账方式），
                //   没配通道的聚合也不会出现。截图拍到的就是收银员默认看到的样子。
                posChans = MiLiCashier.MainWindow.FilterChannelsLocal(posChans);
                var co6 = new CheckoutDialog(8.01m, 0m, 3m, 8.01m,
                    new MiLiCashier.Models.Member
                    {
                        CardNo = "8801234567890", Name = "张小明", Phone = "15092989577",
                        Balance = 0m, Points = 0, Level = "普通会员",
                    },
                    new MiLiCashier.Data.MethodSwitches(), autoPrint: false, channels: posChans);
                co6.Show();
                await Task.Delay(900);
                SaveVisual(co6, Path.Combine(dir, "31b_确认收款_7种支付方式含太米积分.png"));

                // 太米抵完：已收 8.00（太米积分），待付 0.01，提示要用现金/微信补
                co6.ShotAddPart("太米积分", 8.00m, "15092989577");
                await Task.Delay(700);
                SaveVisual(co6, Path.Combine(dir, "32b_确认收款_太米抵8元还需补1分.png"));
                co6.Close();

                var td = new TaimiDialog(8.01m);
                td.Show();
                await Task.Delay(600);
                td.ShotFill("15092989577", 84m, 1m);
                await Task.Delay(600);
                SaveVisual(td, Path.Combine(dir, "32c_太米积分_查积分按整分抵扣.png"));
                td.Close();

                // 32d) v1.2.2 自检：主界面「太米积分」浮动钮走的就是这条路 ——
                //      AutoPickTaimi 开着时，窗一画完就自动落到太米积分那一格并记一笔抵扣。
                //      回调换成假的（不弹太米查询窗、不联网），只验「自动落格 + 记账」这一步。
                var qc = new CheckoutDialog(8.01m, 0m, 3m, 8.01m,
                    new MiLiCashier.Models.Member
                    {
                        CardNo = "8801234567890", Name = "张小明", Phone = "15092989577",
                        Balance = 0m, Points = 0, Level = "普通会员",
                    },
                    new MiLiCashier.Data.MethodSwitches(), autoPrint: false, channels: posChans)
                {
                    PayTaimiChannel = (ch2, amt) => (true, "15092989577", 8.00m),
                    AutoPickTaimi = true,
                };
                qc.Show();
                await Task.Delay(1500);
                SaveVisual(qc, Path.Combine(dir, "32d_太米浮动钮_开窗自动落太米格.png"));
                var qsb = new System.Text.StringBuilder();
                var taimiChan = 0;
                foreach (var pc in posChans) { if (pc.IsTaimi) taimiChan++; }
                qsb.AppendLine("chans.taimi=" + taimiChan + "/" + posChans.Count);
                // 已付应为 8.00（太米抵整分、零头 0.01 留待付）—— 这就是「开窗自动落太米格」的证据
                qsb.AppendLine("taimi.auto.paid=" + qc.PaidNow.ToString("0.00"));
                File.WriteAllText(Path.Combine(dir, "_selfcheck_taimi_quick.txt"), qsb.ToString(),
                    System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK-TAIMIQUICK] " + qsb.ToString().Trim());
                qc.Close();
            }
            catch (Exception exTaimi)
            {
                LogCrash("截图 太米积分收款", exTaimi);
            }

            // 34) v1.2.3（需求方 2026-12-20 实测反馈）：
            //     A. 通道没配好 → 格子必须置灰 + 标「未配置」，点它只给一句话、不选中、不记账；
            //     B. 选中的格子必须一眼看得出来（以前只换一层底色，暗色主题里几乎看不见）。
            //     这台机器 appsettings 带的是巨彩**测试**参数，正好就是需求方踩到的现场。
            try
            {
                var gchans = new List<MiLiCashier.Data.PayChannel>
                {
                    new() { Key = "cash",        Name = "现金",     Kind = "cash" },
                    new() { Key = "balance",     Name = "会员卡",   Kind = "balance" },
                    new() { Key = "jucai",       Name = "巨彩付",   Kind = "aggregate" },
                    new() { Key = "congmingpay", Name = "聪明付款", Kind = "aggregate" },
                    new() { Key = "taimi",       Name = "太米积分", Kind = "taimi" },
                };
                gchans = MiLiCashier.MainWindow.FilterChannelsLocal(gchans);

                var mem2 = new MiLiCashier.Models.Member
                {
                    CardNo = "8801234567890", Name = "张小明", Phone = "15092989577",
                    Balance = 128m, Points = 0, Level = "普通会员",
                };
                var gc = new CheckoutDialog(8.01m, 0m, 3m, 8.01m, mem2,
                    new MiLiCashier.Data.MethodSwitches(), autoPrint: false, channels: gchans);
                gc.Show();
                await Task.Delay(900);
                SaveVisual(gc, Path.Combine(dir, "34_结算窗_通道未配置置灰.png"));

                var gsb = new System.Text.StringBuilder();
                gsb.AppendLine("payguard.test_gateway=" + AppConfig.JuCaiFuIsTestGateway);
                gsb.AppendLine("payguard.usemock=" + AppConfig.UseMock);
                gsb.AppendLine("payguard.method.aggregate=" + (PayChannelGuard.Ready(MiLiCashier.Payments.PayMethod.Aggregate, out var aggWhy) ? "ok" : "blocked") + " | " + aggWhy);
                gsb.AppendLine("grid.ready=" + gc.ShotReadyMap());

                // 点「聪明付款」：必须被挡住，选中项不变、提示条出现
                var before = gc.CurrentSelectionName;
                var after = gc.ShotTap("聪明付款");
                gsb.AppendLine("tap.congming.before=" + before);
                gsb.AppendLine("tap.congming.after=" + after);
                gsb.AppendLine("tap.congming.warn=" + gc.ShotWarnText());
                await Task.Delay(500);
                SaveVisual(gc, Path.Combine(dir, "35_结算窗_点未配置通道_提示请更换.png"));

                // 点「巨彩付」（测试参数）：同样挡
                gc.ShotTap("巨彩付");
                gsb.AppendLine("tap.jucai.warn=" + gc.ShotWarnText());

                // 点「会员卡」：正常选中 —— 拍选中态，验「一眼看得出来」
                var selNow = gc.ShotTap("会员卡");
                gsb.AppendLine("tap.balance.after=" + selNow);
                gsb.AppendLine("tap.balance.warn=" + gc.ShotWarnText());
                await Task.Delay(500);
                SaveVisual(gc, Path.Combine(dir, "36_结算窗_选中态明显.png"));
                gc.Close();

                File.WriteAllText(Path.Combine(dir, "_selfcheck_payguard.txt"), gsb.ToString(),
                    System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK-PAYGUARD] " + gsb.ToString().Trim());
            }
            catch (Exception exGuard)
            {
                LogCrash("截图 通道就绪闸门", exGuard);
            }

            // 33) 会员查询窗「查不到」那一屏：说清"会员不存在"，并当场给出「新增会员」入口
            //     （平时这颗按钮藏着，只有真查不到才现身）。
            try
            {
                var md = new MemberDialog();
                md.Show();
                await Task.Delay(700);
                md.ShotShowNotFound("8800000000000");
                await Task.Delay(500);
                SaveVisual(md, Path.Combine(dir, "33_会员查询_不存在可新增.png"));
                md.Close();
            }
            catch (Exception exMd)
            {
                LogCrash("截图 会员查询窗", exMd);
            }

            // 34) 自检（v102）：会员手机号打星、结算窗默认现金与快捷键、
            //     现金部分收款/找零上限这几条纯逻辑，跑真代码写成文本。
            try
            {
                var sc102 = SelfCheck102();
                File.WriteAllText(Path.Combine(dir, "_selfcheck102.txt"), sc102, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK102]");
                Console.Write(sc102);
            }
            catch (Exception exSC12)
            {
                LogCrash("截图自检 v102", exSC12);
            }

            /* ================= v105（需求方 2026-09-22）新增的几张图 =================
               ① 购物车与商品销售区可左右互换（设置里的「界面布局」）；
               ② 中间那条能拖的竖线删掉、快捷键条宽度锁死；
               ③ 标题栏最大 / 最小 / 关闭三个按钮收进顶栏「更多」菜单；
               ④ 最小化后桌面留一个可拖动的悬浮图标。 */

            // 35) 顶栏「更多」菜单展开：最小化 / 交班 / 交班退出 / 不交班退出。
            //     三个窗口按钮撤掉之后，这几个入口就全在这儿了（需求方指定了这四项名称）。
            try
            {
                Session.Code = "1001";
                Session.Name = "店长";
                Session.Role = "admin";
                Session.RoleName = "管理员";
                Session.Perms = CashierPerms.Admin();

                var m4 = new MainWindow();
                m4.Show();
                await Task.Delay(2000);
                // v1.2.7：顶栏齿轮不再弹五项小菜单，点下去直接开设置页 —— 这里只拍顶栏本身，
                //    菜单控件留着（F6 自检还读它），但产品里已经不会出现。
                await Task.Delay(600);
                SaveVisual(m4, Path.Combine(dir, "35_顶栏_设置齿轮.png"));

                // 36) 购物车在左：购物车搬到左边、商品区在右。
                //     ⚠️ 走的是**真实的** ApplyPaneLayout（不是摆拍），只是不落盘（见 ShotForceClose）。
                //     ShotCartLeftLayout 内部会先把「更多」菜单收起来，免得压在图上。
                m4.ShotCartLeftLayout();
                await Task.Delay(900);
                SaveVisual(m4, Path.Combine(dir, "36_购物车在左.png"));

                m4.ShotForceClose();
            }
            catch (Exception exM4)
            {
                LogCrash("截图 顶栏更多菜单", exM4);
            }

            // 37) 最小化后的桌面悬浮图标：程序藏进后台，桌面上留一个可拖动的小块，
            //     收银员一眼看得见"收银台还在跑"。它**不在主窗口视觉树里**，得单独渲染一张。
            try
            {
                var m5 = new MainWindow();
                m5.Show();
                await Task.Delay(1800);

                m5.ShotMinimize();               // 走真实的"最小化"（HideToTray）
                await Task.Delay(700);
                m5.ShotPlaceFloatCenter();       // 摆到工作区中间，方便截
                await Task.Delay(400);

                var fi = m5.ShotFloatIconWindow;
                if (fi != null)
                {
                    fi.UpdateLayout();
                    await Task.Delay(400);
                    SaveVisual(fi, Path.Combine(dir, "37_最小化_桌面悬浮图标.png"));
                }

                m5.ShotRestore();                // 把主界面叫回来，别留个藏起来的收银台
                await Task.Delay(400);
                m5.ShotForceClose();
            }
            catch (Exception exM5)
            {
                LogCrash("截图 桌面悬浮图标", exM5);
            }

            /* ================= v106（需求方 2026-09-22 下午）=================
               ① 只有一张挂单时，点「挂单」直接把那张单加载回购物车（不弹列表）；
               ② 取单回到购物车的商品，**默认选中最后一条** —— 这样紧接着按
                  「删除 / 改价 / 改数量 / 打折」就直接作用在它身上，不用先点一下。
               ① 是"点一下之后发生了什么"，只能靠自检；② 拍得出来，出图钉住。 */

            // 38) 取单回来的购物车：三条商品，**最后一条是高亮选中的**。
            //     走的是真代码路径（Capture → Restore → RefreshCart(LastLineId())），
            //     跟 RecallHeldOrder 里那一行完全一致；只是不去动挂单表。
            try
            {
                Session.Code = "1001";
                Session.Name = "店长";
                Session.Role = "admin";
                Session.RoleName = "管理员";
                Session.Perms = CashierPerms.Admin();

                var m6 = new MainWindow();
                m6.Show();
                await Task.Delay(2000);
                m6.ShotCartAfterRecall();
                await Task.Delay(800);
                SaveVisual(m6, Path.Combine(dir, "38_取单回来_默认选中最后一条.png"));
                m6.ShotForceClose();
            }
            catch (Exception exM6)
            {
                LogCrash("截图 取单回来默认选中", exM6);
            }

            /* ================= v107（需求方 2026-09-22 晚 · UI 优化第一批）=================
               ① 凡是要"输一个数"的弹窗都长出数字小键盘（789/456/123/.0⌫）：改数量 / 改价 /
                  整单打折 / 单品打折 / 手动金额 / 实收金额 / 识别会员 / 会员充值；
               ② 清空本单的确认窗换成自绘弹窗（原来是系统灰框，跟收银台一点都不像）；
               ③ 订单查询与收银日志加查询框，点一下弹键盘，支持"订单 / 小票尾号后四位"；
               ④ 交班对账一屏放下，不再上下滑。 */

            // 39) 清空本单的确认窗（v107 换掉系统 MessageBox）
            try
            {
                var cf = new ConfirmDialog("清空本单",
                    "当前 3 种商品、5 件，合计 86.50 元（还没收款）。\n清掉之后这一单就找不回来了。",
                    "清空本单", "再想想",
                    "想留着先收别的顾客？点「挂单」，回头取出来接着算。");
                cf.Show();
                await Task.Delay(700);
                SaveVisual(cf, Path.Combine(dir, "39_清空本单确认.png"));
                cf.Close();
            }
            catch (Exception exCf) { LogCrash("截图 清空本单确认", exCf); }

            // 40) 改数量弹窗 + 数字小键盘。改价 / 整单打折 / 单品打折 / 手动金额 / 实收金额
            //     走的是同一个弹窗，所以这一张代表六个入口。
            try
            {
                var ni = new NumInputDialog(NumInputKind.Qty, "康师傅红烧牛肉面 桶装　当前数量 2", 2m);
                ni.Show();
                await Task.Delay(800);
                SaveVisual(ni, Path.Combine(dir, "40_改数量弹窗_数字键盘.png"));
                ni.Close();
            }
            catch (Exception exNi) { LogCrash("截图 改数量弹窗", exNi); }

            // 41) 识别会员 + 数字键盘（条码卡号是纯数字，小数点键是灰的）
            try
            {
                var md2 = new MemberDialog();
                md2.Show();
                await Task.Delay(700);
                SaveVisual(md2, Path.Combine(dir, "41_识别会员_数字键盘.png"));
                md2.Close();
            }
            catch (Exception exMd2) { LogCrash("截图 识别会员键盘", exMd2); }

            // 42) 会员充值 + 数字键盘（充值要小数点，所以小数键留着）
            try
            {
                var rc = new RechargeDialog(new MiLiCashier.Models.Member
                {
                    CardNo = "8801234567890", Name = "张小明", Phone = "13312345678",
                    Balance = 128.50m, Points = 360, Level = "黄金会员",
                });
                rc.Show();
                await Task.Delay(700);
                SaveVisual(rc, Path.Combine(dir, "42_会员充值_数字键盘.png"));
                rc.Close();
            }
            catch (Exception exRc) { LogCrash("截图 会员充值键盘", exRc); }

            // 43) 订单查询：新增查询框（点一下弹键盘），按"尾号后四位"筛。
            //     样例记录只进内存，不写库。
            try
            {
                var rq = new RecordsWindow();
                rq.Show();
                await Task.Delay(900);
                rq.ShotFillSampleAndQuery("2241");
                await Task.Delay(500);
                SaveVisual(rq, Path.Combine(dir, "43_订单查询_查询框与键盘.png"));
                rq.Close();
            }
            catch (Exception exRq) { LogCrash("截图 订单查询", exRq); }

            // 43b) 订单查询 · 单品退面板（v1.5.4）：明细逐行勾选 + 补打小票按钮
            try
            {
                var rq2 = new RecordsWindow();
                rq2.Show();
                await Task.Delay(900);
                rq2.ShotFillSampleAndQuery("2241");
                await Task.Delay(300);
                rq2.ShotShowItemRefund();
                await Task.Delay(500);
                SaveVisual(rq2, Path.Combine(dir, "43b_订单查询_单品退与补打.png"));
                rq2.Close();
            }
            catch (Exception exRq2) { LogCrash("截图 单品退", exRq2); }

            // 44) 收银日志：查询框点一下也弹键盘（小票号可只输后四位）
            try
            {
                var lw2 = new CashierLogWindow();
                lw2.Show();
                await Task.Delay(700);
                lw2.ShotFillSample();
                lw2.ShotShowQuery("2241");
                await Task.Delay(500);
                SaveVisual(lw2, Path.Combine(dir, "44_收银日志_键盘弹窗.png"));
                lw2.Close();
            }
            catch (Exception exLw2) { LogCrash("截图 收银日志键盘", exLw2); }

            // 45) 自检（v107）：键盘键位与输入边界、查询匹配规则、交班窗里到底还剩没剩 ScrollViewer。
            //     这三件事截图都拍不出来（图能拍，但"点退格真的少一位"看不出来）。
            try
            {
                var sc107 = SelfCheck107();
                File.WriteAllText(Path.Combine(dir, "_selfcheck107.txt"), sc107, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK107]");
                Console.Write(sc107);
            }
            catch (Exception exSC17) { LogCrash("截图自检 v107", exSC17); }

            // 39) 自检（v105）：左右互换到底换没换（读 Grid 的实际列位与列宽类型）、
            //     快捷键条还锁不锁得住、顶栏菜单四项齐不齐、菜单会不会跑出窗口。
            //     这些"读实际值"的事截图看不出来 —— 图对了但列宽没跟着换，肉眼一样分辨不出。
            //     （v106 的挂单分支与"取回后选中哪一行"也写在 _selfcheck.txt 里，见 ShotSelfCheck）
            try
            {
                var sc105 = SelfCheck105();
                File.WriteAllText(Path.Combine(dir, "_selfcheck105.txt"), sc105, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK105]");
                Console.Write(sc105);
            }
            catch (Exception exSC15)
            {
                LogCrash("截图自检 v105", exSC15);
            }

            /* ================= v110（需求方 2026-09-22 晚 · 工作台四个新入口）=================
               工作台新增「商品建档 / 调价 / 出入库报损 / 收支」四个入口（需求方需求 5 的后四项，
               会员那项早就在左下角 M 卡上）。本批把四个入口摆拍 + 把「截图拍不出」的读数写成
               _selfcheck110.txt。摆拍一律只调 ShotFill()，绝不触发保存/上传（且 SaveStock 在
               截图模式下本来就被护栏挡掉，双保险）。 */

            // 45) 工作台浮层展开：能看到「商品建档 / 调价 / 出入库报损 / 收支」四个按钮
            //     ⚠️ 复用 13 号那套展开逻辑（m1 是 RunShotMode 里现成的 MainWindow 实例）；
            //     拍完记得收起来复原（虽然后面只剩自检，但保持干净）。
            try
            {
                m1.ShotShowWorkPanel();
                await Task.Delay(900);
                SaveVisual(m1, Path.Combine(dir, "45_工作台_四新入口.png"));
                m1.ShotHideWorkPanel();
            }
            catch (Exception ex45) { LogCrash("截图 工作台四新入口", ex45); }

            // 46) 调价弹窗摆拍：new 无参构造（owner/initial 都是可选），只 ShotFill 不落库
            try
            {
                var rp = new RepriceDialog();
                rp.Show();
                await Task.Delay(700);
                rp.ShotFill();
                await Task.Delay(400);
                SaveVisual(rp, Path.Combine(dir, "46_调价.png"));
                rp.Close();
            }
            catch (Exception exRp) { LogCrash("截图 调价弹窗", exRp); }

            // 47) 出入库报损弹窗摆拍（业务类型=报损、明细 2 行）
            try
            {
                var sbz = new StockBizDialog();
                sbz.Show();
                await Task.Delay(700);
                sbz.ShotFill();
                await Task.Delay(400);
                SaveVisual(sbz, Path.Combine(dir, "47_出入库报损.png"));
                sbz.Close();
            }
            catch (Exception exSbz) { LogCrash("截图 出入库报损弹窗", exSbz); }

            // 48) 收支弹窗摆拍（支出 / 水费 / 现金 / 12.50）
            try
            {
                var fd = new FinanceDialog();
                fd.Show();
                await Task.Delay(700);
                fd.ShotFill();
                await Task.Delay(400);
                SaveVisual(fd, Path.Combine(dir, "48_收支.png"));
                fd.Close();
            }
            catch (Exception exFd) { LogCrash("截图 收支弹窗", exFd); }

            // 49) 自检（v110）：字典 / 语音 / 三个弹窗读数 / 工作台四入口 / 待上传队列 / 新表
            try
            {
                var sc110 = SelfCheck110(m1);
                File.WriteAllText(Path.Combine(dir, "_selfcheck110.txt"), sc110, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK110]");
                Console.Write(sc110);
            }
            catch (Exception exSC110) { LogCrash("截图自检 v110", exSC110); }

            /* ================= v111（需求方 2026-09-22 深夜 · 界面重做 + 兑奖/通知/同步 + 小票）=================
               这一批改的是「看得见但读不出」的东西：工作台网格、快捷键字母联动、兑奖算钱、
               通知角标、小票三套模板。截图只拍四个新窗口，其余全靠 _selfcheck111.txt 读数值。
               摆拍一律只调 ShotFill()，不落库、不上传、不出纸。 */

            // 49) 兑奖弹窗摆拍
            try
            {
                var pz = new PrizeDialog();
                pz.Show();
                await Task.Delay(700);
                pz.ShotFill("6901234567890");
                await Task.Delay(400);
                SaveVisual(pz, Path.Combine(dir, "49_兑奖.png"));
                pz.Close();
            }
            catch (Exception exPz) { LogCrash("截图 兑奖弹窗", exPz); }

            // 50) 消息通知摆拍（调价橙 / 新品蓝）
            try
            {
                var nw = new NoticeWindow(null, null);
                nw.Show();
                await Task.Delay(700);
                nw.ShotFill();
                await Task.Delay(400);
                SaveVisual(nw, Path.Combine(dir, "50_消息通知.png"));
                nw.Close();
            }
            catch (Exception exNw) { LogCrash("截图 消息通知", exNw); }

            // 51) 设置窗 · 快捷键设置页
            try
            {
                var sd = new SettingsDialog(new UiSettings());
                sd.Show();
                await Task.Delay(600);
                sd.ShotGoto("快捷键");
                await Task.Delay(500);
                SaveVisual(sd, Path.Combine(dir, "51_设置_快捷键.png"));

                // 51b) v1.0.17：外观 → 商品区，行列上限提示要看得见（需求方：得知道这台机最多几行几列）
                try
                {
                    sd.ShotShowGoodsCard();
                    await Task.Delay(400);
                    SaveVisual(sd, Path.Combine(dir, "51b_设置_商品区_行列上限.png"));
                    Console.WriteLine("[SHOT] 行列上限提示=" + sd.ShotGridHintText());
                }
                catch (Exception exHint) { LogCrash("截图 51b 商品区行列上限", exHint); }

                // 52) 设置窗 · 打印小票页（同一实例切过去，省一次构造）
                sd.ShotGoto("打印");
                await Task.Delay(500);
                SaveVisual(sd, Path.Combine(dir, "52_设置_打印小票.png"));

                // ★ v1.0.108 52c) 打印方式切到「LPT 并口直写」—— 驱动区要收起来、LPT 区要露出来。
                //   这一步专门盯可见性互斥：两块同时露或同时藏，门店就选不了了。
                try
                {
                    sd.ShotSetPrintMode("lpt");
                    await Task.Delay(400);
                    SaveVisual(sd, Path.Combine(dir, "55_设置_打印小票_LPT并口直写.png"));
                    Console.WriteLine($"[SHOT] LPT模式 驱动区可见={sd.ShotPrintModeState()}");

                    sd.ShotSetPrintMode("driver");
                    await Task.Delay(300);
                    Console.WriteLine($"[SHOT] 驱动模式 驱动区可见={sd.ShotPrintModeState()}");
                    SaveVisual(sd, Path.Combine(dir, "52_设置_打印小票.png"));
                }
                catch (Exception ex) { Console.WriteLine("[SHOT] LPT 模式自检失败 " + ex.Message); }

                // ★ v1.0.108 52d) 副屏页：双屏检测结果 + 未检测到时的禁用态
                try
                {
                    sd.ShotGoto("副屏");
                    await Task.Delay(400);
                    SaveVisual(sd, Path.Combine(dir, "56_设置_副屏_双屏检测.png"));
                    Console.WriteLine($"[SHOT] 副屏 检测通过={sd.ShotDualScreenState()}");
                }
                catch (Exception ex) { Console.WriteLine("[SHOT] 副屏检测自检失败 " + ex.Message); }

                // 52b) v1.0.41 自检：切纸宽 / 换模板 → 预览必须跟着变。
                //      需求方反馈「选择了纸张宽度、模板，右侧预览没任何变化」——
                //      真因是「后台模板优先」分支把这两个参数整体丢弃。这里锁死回归。
                try
                {
                    sd.ShotSetWidth("58");
                    var sbT = new System.Text.StringBuilder();
                    sbT.AppendLine("[模板下拉项] " + sd.ShotTplItems());

                    string p58 = sd.ShotSetWidth("58");
                    await Task.Delay(250);
                    p58 = sd.ShotPreviewText();
                    string p80 = sd.ShotSetWidth("80");
                    await Task.Delay(250);
                    p80 = sd.ShotPreviewText();
                    sbT.AppendLine("58mm 行数=" + p58.Split('\n').Length + " / 80mm 行数=" + p80.Split('\n').Length);
                    sbT.AppendLine("纸宽切换预览有变化=" + (p58 != p80));

                    int last = Math.Max(0, sd.ShotTplCount() - 1);
                    sd.ShotSetWidth("58");
                    sd.ShotSetTpl(0); await Task.Delay(300);
                    SaveVisual(sd, Path.Combine(dir, "52b_设置_打印_模板A.png"));
                    string tA = sd.ShotPreviewText();
                    sd.ShotSetTpl(last); await Task.Delay(300);
                    SaveVisual(sd, Path.Combine(dir, "52c_设置_打印_模板B.png"));
                    string tB = sd.ShotPreviewText();
                    sbT.AppendLine("模板切换预览有变化=" + (tA != tB));

                    // 52d) 同一套模板换 80mm 纸宽（对比 52b 的 58mm）—— 需求方最直接的"看得见"证据
                    sd.ShotSetTpl(0);
                    sd.ShotSetWidth("80"); await Task.Delay(300);
                    SaveVisual(sd, Path.Combine(dir, "52d_设置_打印_80mm.png"));

                    File.WriteAllText(Path.Combine(dir, "_selfcheck_tpl.txt"), sbT.ToString(), System.Text.Encoding.UTF8);
                    Console.WriteLine("[SELFCHECK-TPL]\n" + sbT);
                }
                catch (Exception exTpl) { LogCrash("截图 打印预览自检", exTpl); }

                // 53) 设置窗 · 外观页（v113 / 1.0.35）：末尾新增「允许切换桌面」开关 ——
                //     不勾则登录后锁全屏（防误触顶部），调试时才打开。
                sd.ShotGoto("外观");
                await Task.Delay(500);
                SaveVisual(sd, Path.Combine(dir, "53_设置_外观_允许切换桌面.png"));

                // 54) 设置窗 · 收银习惯页：没装中文语音包时的提示 + 「打开 Windows 语音设置」按钮。
                //     强制亮出来（本机装了也能拍到），只改可见性不写设置。
                sd.ShotGoto("收银");
                sd.ShotForceVoiceHint();
                await Task.Delay(600);
                SaveVisual(sd, Path.Combine(dir, "54_设置_收银习惯_语音包提示.png"));

                // 54b) 设置窗 · 移动支付页（v1.0.18）：巨彩付参数怎么填、通道现在能不能用、
                //      以及「断网 / 服务器故障时怎么收钱」四条兜底说明。
                sd.ShotGoto("支付");
                await Task.Delay(700);
                SaveVisual(sd, Path.Combine(dir, "54b_设置_移动支付.png"));
                sd.Close();
            }
            catch (Exception exSd) { LogCrash("截图 设置双栏", exSd); }

            // 53) 自检（v111）：快捷键联动 / 兑奖算钱 / 通知 / 小票模板宽
            try
            {
                var sc111 = SelfCheck111(m1);
                File.WriteAllText(Path.Combine(dir, "_selfcheck111.txt"), sc111, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK111]");
                Console.Write(sc111);
            }
            catch (Exception exSC111) { LogCrash("截图自检 v111", exSC111); }

            // 55) 「确认收款」多币种（v113 / 1.0.35）：后台配了「美元现钞 1 美元 = 7 元」时，
            //     选中它 → 货币前缀变 $、提示写明汇率、快捷金额变美元整数档。
            //     ⚠️ 只摆界面（ShotPickForeign 不记账），一点确认就是真扣款。
            try
            {
                var fxChans = new List<MiLiCashier.Data.PayChannel>
                {
                    new() { Key = "cash", Name = "现金", Kind = "cash", Currency = "CNY", Symbol = "¥", Rate = 1m },
                    new() { Key = "aggregate", Name = "聚合收款", Kind = "aggregate", Currency = "CNY", Symbol = "¥", Rate = 1m },
                    new() { Key = "", Name = "美元现钞", Kind = "other", Currency = "USD", Symbol = "$", Rate = 7.00m },
                    new() { Key = "", Name = "港币现钞", Kind = "other", Currency = "HKD", Symbol = "HK$", Rate = 0.92m },
                };
                var co2 = new CheckoutDialog(14.00m, 0m, 2m, 14.00m, null,
                    new MiLiCashier.Data.MethodSwitches(), autoPrint: false, fxChans);
                co2.Show();
                await Task.Delay(800);
                co2.ShotPickForeign();
                await Task.Delay(600);
                SaveVisual(co2, Path.Combine(dir, "55_确认收款_多币种美元.png"));
                co2.Close();
            }
            catch (Exception exCo2) { LogCrash("截图 确认收款多币种", exCo2); }

            // 56/57) 库存查询（v1.0.44 新增入口）：工作台 → 库存查询，查的是后台**实时**库存。
            //     ⚠️ 演示数据只进内存：不查后台、不写库，需求方机器上的真实库存一根汗毛都不碰。
            try
            {
                var sq = new StockQueryDialog();
                sq.Show();
                await Task.Delay(800);
                sq.ShotFillSample();          // 模式A：扫一下出卡片（本店库存 / 预警 / 全店 / 售价）
                await Task.Delay(600);
                SaveVisual(sq, Path.Combine(dir, "56_库存查询_单条.png"));

                sq.ShotShowListSample();      // 模式B：实时库存列表（含一条已到预警线的，整行标黄）
                await Task.Delay(700);
                SaveVisual(sq, Path.Combine(dir, "57_库存查询_实时库存.png"));
                sq.Close();
            }
            catch (Exception exSq) { LogCrash("截图 库存查询", exSq); }

            // 58) 价签打印（v1.0.46 新增）：工作台 → 价签打印。本机档案挑商品 → 排标签 → 打印。
            //     ⚠️ 演示数据只进内存：不查库不写库不碰打印机，「打印」按钮不点就不出纸。
            try
            {
                var pt = new PriceTagDialog();
                pt.Show();
                await Task.Delay(800);
                pt.ShotFillSample();          // 三个商品（含会员价/产地），预览按模板默认版面出第一张
                await Task.Delay(700);
                SaveVisual(pt, Path.Combine(dir, "58_价签打印.png"));

                pt.ShotDragSample();          // v1.0.47：自定义文字 + 拖动后的摆位
                await Task.Delay(600);
                SaveVisual(pt, Path.Combine(dir, "58b_价签打印_自定义拖动.png"));
                File.WriteAllText(Path.Combine(dir, "_selfcheck148.txt"),
                    $"SelKey={pt.DebugSelKey} SelText='{pt.DebugSelScaleText}' Visible={pt.DebugSelScaleVisible}",
                    System.Text.Encoding.UTF8);

                // v1.0.49：拖动 → 松手 → 接着选下一个 的链路自检
                //     （需求方报的「可以拖动，但无法确认、也不能选择下一个」= 拖完没放开鼠标捕获）
                var sc149 = pt.DebugDragSelfTest();
                File.WriteAllText(Path.Combine(dir, "_selfcheck149.txt"), sc149, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK149]");
                Console.Write(sc149);

                // v1.0.50：条码「图形 / 数字」拆成两块，各自摆位、各自字号（需求方要求的"分开调整"）
                var sc150 = pt.DebugSplitSelfTest();
                File.WriteAllText(Path.Combine(dir, "_selfcheck150.txt"), sc150, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK150]");
                Console.Write(sc150);

                // v1.0.51：条码宽高能调（mm），且宽高比永远贴合条码本身的比例 —— 不再一圈大白边
                var sc151 = pt.DebugBarSizeSelfTest();
                File.WriteAllText(Path.Combine(dir, "_selfcheck151.txt"), sc151, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK151]");
                Console.Write(sc151);

                // 58d：双击字段弹出的「字段设置」小窗（v1.0.50；v1.0.51 起条码图形是宽/高 mm）
                var ptd = new PriceTagFieldDialog("条码图形", true, "Microsoft YaHei", 1.0, false, 0, 0, 34, 10.5) { Owner = pt };
                ptd.Show();
                await Task.Delay(450);
                SaveVisual(ptd, Path.Combine(dir, "58d_价签_字段设置弹窗.png"));
                ptd.Close();

                // 58c：打印内容弹窗（字段复选 + 自定义文字多条 + 简称/全名）
                var ptf = new PriceTagFieldsDialog();
                ptf.LoadFrom(new[] { "name", "price", "barcode", "barcode_no", "unit", "shop" }, "short",
                    new List<PriceTagFieldsDialog.CustomText>
                    {
                        new() { On = true, Text = "买一送一" },
                        new() { On = false, Text = "第二件半价" },
                    });
                ptf.Show();
                await Task.Delay(500);
                SaveVisual(ptf, Path.Combine(dir, "58c_价签_打印内容弹窗.png"));
                ptf.Close();
                pt.Close();
            }
            catch (Exception exPt) { LogCrash("截图 价签打印", exPt); }

            /* ================= v1.0.52：商品建档照行业主流商品建档重排 + 主界面搜索 =================
               ① 自检 152：新字段有没有真进档案、必填还是老的 4 项、脏值收不收得住、搜索命中范围；
               ② 截图：主界面商品区的搜索框（照行业主流商品列表）。
               ⚠️ 搜索只改界面文字，不写库；商品来自本机档案（只读）。 */

            // 60) 自检（v1.0.52）
            try
            {
                var sc152 = SelfCheck152();
                File.WriteAllText(Path.Combine(dir, "_selfcheck152.txt"), sc152, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK152]");
                Console.Write(sc152);
            }
            catch (Exception exSC152) { LogCrash("截图自检 v1.0.52", exSC152); }

            // 61) 主界面商品区搜索框（照行业主流商品列表）
            try
            {
                var m5 = new MainWindow();
                m5.Show();
                await Task.Delay(2200);
                m5.ShotSetSearch("可乐");
                await Task.Delay(700);
                SaveVisual(m5, Path.Combine(dir, "61_主界面_商品区搜索.png"));
                m5.ShotSetSearch("");
                await Task.Delay(300);
                m5.Close();
            }
            catch (Exception exS61) { LogCrash("截图 主界面搜索", exS61); }

            // 59) 自检（v1.0.46）：价签条码编码 —— 真有效 EAN-13 能编、校验位错的退 CODE-128 也能编、
            //     短码走 CODE-128；再加一条 mm→px 换算。全是不落盘的纯计算。
            try
            {
                var ok1 = PriceTagDialog.EncodeMatrix("6921168509256") is { } mtx && mtx.Width > 0 && mtx.Height > 0;
                var ok2 = PriceTagDialog.EncodeMatrix("6901234567890") != null;   // EAN-13 校验错 → 退 CODE-128
                var ok3 = PriceTagDialog.EncodeMatrix("010001") != null;          // 自编码 → CODE-128
                var ok4 = PriceTagDialog.EncodeMatrix("") == null;                // 空码 → 不编
                double px = Math.Round(40 * 96.0 / 25.4);                          // 40mm ≈ 151px
                var sc146 = $"EAN13有效={ok1} 校验错退CODE128={ok2} 自编码CODE128={ok3} 空码拒编={ok4} 40mm={px}px";
                File.WriteAllText(Path.Combine(dir, "_selfcheck146.txt"), sc146, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK146]");
                Console.Write(sc146);
            }
            catch (Exception exSC146) { LogCrash("截图自检 v1.0.46 价签", exSC146); }

            // 58) 自检（v113）：删行焦点 / 多币种折算 / 语音包探测
            try
            {
                var sc113 = SelfCheck113(m1);
                File.WriteAllText(Path.Combine(dir, "_selfcheck113.txt"), sc113, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK113]");
                Console.Write(sc113);
            }
            catch (Exception exSC113) { LogCrash("截图自检 v113", exSC113); }

            // 59) 自检（v1.0.44）：库存查询的显示口径 —— 分转元、低库存判定、数量去尾零。
            //     这些都是纯计算，不发请求不写库，直接把数读出来断言比看截图硬。
            try
            {
                var sc144 = SelfCheck144();
                File.WriteAllText(Path.Combine(dir, "_selfcheck144.txt"), sc144, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK144]");
                Console.Write(sc144);
            }
            catch (Exception exSC144) { LogCrash("截图自检 v144", exSC144); }

            // 60) 未定价商品现场报价（收银台 1.0.53）：一个窗口 + 一份自检。
            //     窗口拍出来是为了让需求方看见"这窗长什么样、键够不够大"；
            //     真正的规则（必须 >0、同款不同价分两行、取单不比 0 元）全在 _selfcheck114.txt 里。
            try
            {
                var ap = new NumInputDialog(NumInputKind.AskPrice,
                    "联营商品　自编码 900001　条码 690000000901")
                { Owner = m1 };
                ap.Show();
                ap.ValueInput.Text = "18";      // 摆拍一个已填好的样子（不点确定，不产生任何业务写入）
                ap.UpdateLayout();
                Pump(ap);
                SaveVisual(ap, Path.Combine(dir, "62_未定价商品_输入售价.png"));
                ap.Close();
            }
            catch (Exception exAP) { LogCrash("截图 未定价商品问价窗", exAP); }

            try
            {
                var sc114 = SelfCheck114();
                File.WriteAllText(Path.Combine(dir, "_selfcheck114.txt"), sc114, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK114]");
                Console.Write(sc114);
            }
            catch (Exception exSC114) { LogCrash("截图自检 v114", exSC114); }

            /* ================= v1.0.66：顾客副屏（客显） =================
               自检 165 钉的是「后台报文 → 前台对象」那一段（见 ScreenAdStore.ShotSelfCheck 说明）；
               截图独立建一块副屏窗 —— 它是独立 Window、不在主界面视觉树里，不建就拍不到。
               ⚠️ 副屏的联网刷新在截图模式下被 ScreenAdStore 自己堵死了，这里只塞内存样例，
                  绝不写本机缓存、不动需求方机器上的真实状态。 */

            // 63) 自检（v1.0.66）
            try
            {
                var sc166 = MiLiCashier.Data.ScreenAdStore.ShotSelfCheck();
                File.WriteAllText(Path.Combine(dir, "_selfcheck166.txt"), sc166, System.Text.Encoding.UTF8);
                Console.WriteLine("[SELFCHECK166]");
                Console.Write(sc166);
            }
            catch (Exception exSC166) { LogCrash("截图自检 v1.0.66 副屏", exSC166); }

            // 64/65) 副屏两套配色的样子（橙 / 绿）
            try
            {
                // 样例广告图：真机上是后台下发的图，这里现画一张，只为让画面完整（拍完就删）
                var shotAd = Path.Combine(dir, "_shot_ad_sample.png");
                try { ShotWriteSampleAd(shotAd); } catch { }

                var reco = new List<MiLiCashier.Data.ScreenRecoItem>
                {
                    new() { Name = "可口可乐 330ml",   Short = "可乐",       Unit = "瓶", Tag = "8.5折", Price = 298,  Old = 350 },
                    new() { Name = "农夫山泉 550ml",   Short = "农夫山泉",   Unit = "瓶", Tag = "特价",  Price = 150,  Old = 200 },
                    new() { Name = "康师傅红烧牛肉面", Short = "红烧牛肉面", Unit = "桶", Tag = "满减",  Price = 450,  Old = 0   },
                    new() { Name = "伊利纯牛奶 250ml", Short = "纯牛奶",     Unit = "盒", Tag = "9折",   Price = 270,  Old = 300 },
                    new() { Name = "红富士苹果 500g",  Short = "红富士苹果", Unit = "份", Tag = "特价",  Price = 590,  Old = 780 },
                };
                MiLiCashier.Data.ScreenAdStore.ShotSeed(
                    File.Exists(shotAd) ? new List<string> { shotAd } : new List<string>(),
                    new List<string> { "欢迎光临，谢谢惠顾。", "全场满 100 减 20，满 200 减 50", "新鲜水果每日直达，尝鲜价请放心选购" },
                    reco);

                m1.ShotFillCartAndMember();
                await Task.Delay(400);

                var uiS = UiSettings.Load();
                uiS.DualScreenOn = true;
                uiS.ScreenMemberBar = true;
                uiS.ScreenRecoOn = true;
                uiS.ScreenPalette = "orange";

                var cs = new CustomerScreenWindow(m1, uiS);
                cs.Show();                        // 单屏机上它铺在主屏（只是拍图；本机没有第二块屏）
                await Task.Delay(1800);
                Pump(cs);
                SaveVisual(cs, Path.Combine(dir, "63_顾客副屏_米粒橙.png"));

                // 换配色：走的就是设置里那一下（不重启窗口即时生效），顺便把这条路径也走一遍
                uiS.ScreenPalette = "green";
                cs.ApplySettings(uiS);
                await Task.Delay(500);
                Pump(cs);
                SaveVisual(cs, Path.Combine(dir, "64_顾客副屏_生鲜绿.png"));

                cs.Close();

                try { if (File.Exists(shotAd)) File.Delete(shotAd); } catch { }
            }
            catch (Exception exCS) { LogCrash("截图 顾客副屏", exCS); }

        }
        catch (Exception ex)
        {
            LogCrash("截图模式", ex);
        }

        /* ⚠️ 硬退出兜底（v100 踩到的坑）：
           Shutdown() 在这个模式里**不保证把进程带走** —— 实测跑完一次截图后进程还挂在后台，
           下一次再跑就被单实例锁顶回来了，一张图都不出（而且不报错，只是目录空的，很容易误判成"改了没生效"）。
           截图进程没有任何要保存的状态，直接 Environment.Exit(0) 最干净。 */
        try { Shutdown(); } catch { }
        Environment.Exit(0);
    }

    /// <summary>
    /// v1.0.44 自检：库存查询那一行的显示口径（纯计算，不发网络请求、不写业务库）。
    /// 三件必须准的事：① 金额分转元；② 低库存判定（预警线为 0 = 没设，不能算"到线"）；
    /// ③ 数量去尾零（2.50 → "2.5"，整数不显示小数）。
    /// </summary>
    private static string SelfCheck144()
    {
        var sb = new StringBuilder();
        sb.AppendLine("== V144 库存查询显示口径 ==");

        var a = new MiLiCashier.Data.StockRow
        {
            Sku = "010001", Barcode = "6921168509256", Name = "农夫山泉 550ml",
            Cat = "饮料", Unit = "瓶", Spec = "550ml",
            SaleCents = 200, Stock = 18, StockWarn = 20, StockTotal = 356,
        };
        sb.AppendLine("a.price=" + a.PriceText);           // 期望 ￥2.00
        sb.AppendLine("a.stock=" + a.StockText);           // 期望 18
        sb.AppendLine("a.total=" + a.StockTotalText);      // 期望 356
        sb.AppendLine("a.warn=" + a.WarnText);             // 期望 20
        sb.AppendLine("a.isLow=" + a.IsLow);               // 期望 True（18 ≤ 20）
        sb.AppendLine("a.sub=" + a.SubText);               // 期望 瓶 · 550ml

        // 没设预警线（0）→ 不能算"到线"，预警显示「—」
        var b = new MiLiCashier.Data.StockRow { Sku = "040001", Name = "抽纸 三层", SaleCents = 1290, Stock = 0, StockWarn = 0, StockTotal = 24 };
        sb.AppendLine("b.isLow=" + b.IsLow);               // 期望 False
        sb.AppendLine("b.warn=" + b.WarnText);             // 期望 —

        // 小数库存（斤 / 公斤类）：去尾零但保留有效小数
        var c = new MiLiCashier.Data.StockRow { Sku = "030002", Name = "散装鸡蛋", Unit = "斤", SaleCents = 890, Stock = 3.5m, StockWarn = 5, StockTotal = 12 };
        sb.AppendLine("c.stock=" + c.StockText);           // 期望 3.5
        sb.AppendLine("c.isLow=" + c.IsLow);               // 期望 True
        sb.AppendLine("c.sub=" + c.SubText);               // 期望 斤（没规格就只显示单位）

        // 生命周期：正常的留空，不正常的才显示中文
        var d = new MiLiCashier.Data.StockRow { Name = "旧款可乐", Life = "normal", LifeName = "正常" };
        var e = new MiLiCashier.Data.StockRow { Name = "旧款雪碧", Life = "stopbuy", LifeName = "停购" };
        sb.AppendLine("d.life=[" + d.LifeText + "]");      // 期望 空
        sb.AppendLine("e.life=[" + e.LifeText + "]");      // 期望 停购

        return sb.ToString();
    }

    /// <summary>
    /// v111 自检：这一批改的东西大多「拍得出来但读不出来」——
    /// 快捷键字母到底有没有联动、兑奖按规则算出来多少钱、小票模板在 58/80 下有没有超宽、
    /// 通知拉到几条。这些只有把数值读出来才算验过，截图看一眼说明不了问题。
    ///
    /// ★ 全程只用纯函数与本地缓存，不发网络请求、不写业务库（兑奖/交班那几个查询都是只读）。
    /// </summary>
    private static string SelfCheck111(MainWindow m1)
    {
        var sb = new StringBuilder();

        // ---- ① 快捷键：默认键 + 改键之后界面标签与按键分发要一起变 ----
        var ui = new UiSettings();
        HotKeys.Normalize(ui);
        sb.AppendLine("== V111 快捷键（默认） ==");
        foreach (var k in HotKeys.All(ui))
            sb.AppendLine($"key.{k.Id}={k.Key} label={HotKeys.LabelOf(ui, k.Id)}");

        ui.KeyMember = "K";   // 需求方的例子：会员设成 K，界面就该显示「K 会员」
        sb.AppendLine("== V111 快捷键（会员改成 K） ==");
        sb.AppendLine("label.member=" + HotKeys.LabelOf(ui, HotKeys.Member));
        sb.AppendLine("K 归 -> " + HotKeys.IdOfLetter(ui, 'K'));
        sb.AppendLine("M 归 -> " + (HotKeys.IdOfLetter(ui, 'M').Length == 0 ? "(无人用)" : HotKeys.IdOfLetter(ui, 'M')));
        HotKeys.Normalize(ui);
        sb.AppendLine("normalize 后 member=" + HotKeys.Get(ui, HotKeys.Member) + " hold=" + HotKeys.Get(ui, HotKeys.Hold));

        // ---- ② 兑奖：三种规则各算一遍 ----
        sb.AppendLine("== V111 兑奖算钱（售价 6.00） ==");
        var mk = new Func<string, decimal, MiLiCashier.Models.Product>((rule, param) =>
            new MiLiCashier.Models.Product { Name = "可乐 330ml", PriceSale = 6m, IsPrize = true, PrizeRule = rule, PrizeParam = param });
        sb.AppendLine("bogo="     + PrizeFlow.Calc(mk("bogo", 0m),     out var t1) + "  " + t1);
        sb.AppendLine("halfbuy="  + PrizeFlow.Calc(mk("halfbuy", 0m),  out var t2) + "  " + t2);
        sb.AppendLine("plusbuy="  + PrizeFlow.Calc(mk("plusbuy", 2.5m), out var t3) + "  " + t3);
        sb.AppendLine("未配置="    + PrizeFlow.Calc(mk("", 0m),          out var t4) + "  " + t4);

        // ---- ③ 小票模板：三套 × 两种纸宽，不能空、不能超宽 ----
        sb.AppendLine("== V111 小票模板 ==");
        try
        {
            var all = ReceiptTemplate.ShotPreviewAll();
            var lines = all.Split('\n');
            var maxLen = 0;
            foreach (var ln in lines) if (ln.Length > maxLen) maxLen = ln.Length;
            sb.AppendLine("预览行数=" + lines.Length + " 最长行字符=" + maxLen);
            sb.AppendLine("非空=" + (all.Trim().Length > 0));

            /* v1.0.42：后台「票面编排」可以逐项配 标题/宽度/字号/对齐/打印 ——
               这段把「逐项配置」样例的 58mm 原文写出来，并断言几件必须成立的事。 */
            int mi = all.IndexOf("===== 后台逐项配置 / 58mm =====");
            if (mi >= 0)
            {
                var seg = all.Substring(mi);
                int me = seg.IndexOf("===== 后台逐项配置 / 80mm =====");
                if (me > 0) seg = seg.Substring(0, me);
                sb.AppendLine(seg);
                sb.AppendLine("逐项·自定义标题生效=" + (seg.Contains("票号:") && seg.Contains("收银员:") && seg.Contains("收银机:")));
                sb.AppendLine("逐项·会员项印出=" + seg.Contains("会员:"));
                sb.AppendLine("逐项·未勾选的「时间」不印=" + !seg.Contains("时间:"));
            }
            else sb.AppendLine("逐项配置样例缺失！");
        }
        catch (Exception ex) { sb.AppendLine("预览异常：" + ex.Message); }

        // ---- ④ 通知 ----
        sb.AppendLine("== V111 通知 ==");
        sb.AppendLine("items=" + MiLiCashier.Data.NoticeStore.Items.Count + " unread=" + MiLiCashier.Data.NoticeStore.Unread + " last=" + MiLiCashier.Data.NoticeStore.LastMsg);

        // ---- ⑤ 交班现金支出（只读查询，空账必须是 0 而不是报错） ----
        sb.AppendLine("== V111 交班现金支出 ==");
        try
        {
            var v = MiLiCashier.Data.AppDb.BizFinanceCashExpense(DateTime.Today, DateTime.Now);
            sb.AppendLine("本班现金支出=" + v.ToString("0.00"));
        }
        catch (Exception ex) { sb.AppendLine("查询异常：" + ex.Message); }

        // 应交现金的口径：现金收款 − 现金退款 − 现金支出（纯函数，不碰库）
        var sm = new MiLiCashier.Data.ShiftReporter.Summary
        {
            Cash = 652.30m, CashRefund = 10.00m, CashExpense = 40.00m,
        };
        sb.AppendLine("cashshould=" + sm.CashShould.ToString("0.00"));   // 期望 602.30

        // ---- ⑥ 结算窗「一次点击就结算」（v111.1 修需求方说的"要点两次确定"） ----
        //   走的是生产那条判定路径（CheckoutDialog.TapOnce），不是另写一套"应该结算"的逻辑；
        //   摆拍模式下 Settle() 只关窗不落库，所以这里只读不写。
        sb.AppendLine("== V111.1 结算窗一次点击 ==");
        try
        {
            var allOn = new MiLiCashier.Data.MethodSwitches();
            var mem = new MiLiCashier.Models.Member { CardNo = "8801234567890", Name = "张小明", Balance = 128.50m };

            // A 应收 12.00，输 12.00 点一次 → 应记一笔并当场结算
            var c1 = new CheckoutDialog(12.00m, 0m, 3m, 12.00m, mem, allOn, autoPrint: false);
            sb.AppendLine("co.onetap.exact=" + c1.TapForTest(12.00m));

            // B 应收 10.00，顾客给 20.00 → 一次结算 + 找零 10.00（以前这条会丢找零）
            var c2 = new CheckoutDialog(10.00m, 0m, 1m, 10.00m, mem, allOn, autoPrint: false);
            sb.AppendLine("co.onetap.change=" + c2.TapForTest(20.00m));

            // C 应收 10.00：先给 3.00（只记一笔不结算），再给 7.00（收齐并结算）
            var c3 = new CheckoutDialog(10.00m, 0m, 1m, 10.00m, mem, allOn, autoPrint: false);
            sb.AppendLine("co.partial.first=" + c3.TapForTest(3.00m));
            sb.AppendLine("co.partial.second=" + c3.TapForTest(7.00m));

            // D 现金取整（19.98 → 现金应付 19.90）：收 19.90 也得能结账
            var c4 = new CheckoutDialog(19.98m, 0m, 1m, 19.90m, mem, allOn, autoPrint: false);
            sb.AppendLine("co.round.onetap=" + c4.TapForTest(19.90m));

            // E 金额没填就点 → 不能结算，要提示
            var c5 = new CheckoutDialog(10.00m, 0m, 1m, 10.00m, mem, allOn, autoPrint: false);
            sb.AppendLine("co.empty.tap=" + c5.TapForTest(0m));
        }
        catch (Exception ex) { sb.AppendLine("结算窗自检异常：" + ex.Message); }

        /* ---- ⑦ v1.0.43 拆分账多笔 —— 把「只入第一笔」那个 bug 的修复钉住 ----
           结算窗一次给全多笔时（现金 30 + 微信 16，应收 46）：第一笔必须走 AddPartial
           把拆分组建起来，第二笔才进累积分支；收齐判定用 Paid >= OriginalDue。
           （以前 Begin() 之后 GroupNo 还是空串 → 每笔都当"单笔收讫" → 第二笔凭空消失。） */
        sb.AppendLine("== V1.0.43 拆分账多笔 ==");
        try
        {
            var b = new MiLiCashier.SplitBill();
            b.Begin(46m);
            var g = b.AddPartial(30m);          // 第一笔：入账 + 建组
            b.AddFull(16m);                     // 第二笔
            sb.AppendLine("split.group=" + (g.Length > 0));        // True（组号必须建起来）
            sb.AppendLine($"split.paid={b.Paid:0.00}");            // 46.00（两笔都算进去）
            sb.AppendLine("split.settled=" + b.IsSettled);         // True
            sb.AppendLine("split.parts=" + b.Parts);               // 2
            sb.AppendLine("split.text=" + b.PartsText(new[] { "现金", "微信" }));

            // 单笔（应收 46 一次付清）也必须能收齐
            var b2 = new MiLiCashier.SplitBill();
            b2.Begin(46m);
            b2.AddPartial(46m);
            sb.AppendLine("split.one.settled=" + b2.IsSettled);    // True
        }
        catch (Exception ex) { sb.AppendLine("拆分自检异常：" + ex.Message); }

        return sb.ToString();
    }

    /// <summary>
    /// v113 自检（收银台 1.0.35 那批小修）：
    ///   ① 删购物车行 —— 焦点落上一行、连删直到清空（用真的 <see cref="Cart"/> 跑一遍）；
    ///   ⑦ 多币种结算 —— 外币金额 ÷ 汇率折人民币入账（走生产同一条记账路径）；
    ///   ⑥ 语音包探测 —— 没装中文语音包时要能报 false（设置页拿它决定要不要提示）。
    ///
    /// ★ 全程只用纯函数与内存对象，不发网络请求、不写业务库。
    /// </summary>
    private static string SelfCheck113(MainWindow m1)
    {
        var sb = new StringBuilder();

        // ---- ① 删行焦点：删完停到上一行，一路删到空 ----
        sb.AppendLine("== V113 购物车删行焦点 ==");
        try
        {
            var cart = new Cart();
            foreach (var sku in new[] { "A", "B", "C" })
                cart.AddOrMerge(new MiLiCashier.Models.Product { Sku = sku, Name = sku, PriceSale = 1m });

            // 删中间那行（B）→ 应停在 A
            var mid = cart.At(1);
            var idxBefore = cart.IndexOf(mid);
            cart.RemoveLine(mid);
            var keepId = cart.LineCount == 0 ? -1 : (cart.At(Math.Max(0, idxBefore - 1))?.Id ?? -1);
            sb.AppendLine("cart.del.mid.keep=" + (cart.FindById(keepId)?.Sku ?? "(none)"));
            var left = new List<string>();
            for (var i = 0; i < cart.LineCount; i++) left.Add(cart.At(i)?.Sku ?? "");
            sb.AppendLine("cart.del.mid.left=" + string.Join("/", left));

            // 再删第一行（此时是 A）→ 上一行不存在，停在新的第一行（C）
            var first = cart.At(0);
            var i2 = cart.IndexOf(first);
            cart.RemoveLine(first);
            var keep2 = cart.LineCount == 0 ? -1 : (cart.At(Math.Max(0, i2 - 1))?.Id ?? -1);
            sb.AppendLine("cart.del.first.keep=" + (cart.FindById(keep2)?.Sku ?? "(none)"));

            // 剩下最后一行也删掉 → 不选中（-1）
            var last = cart.At(0);
            var i3 = cart.IndexOf(last);
            cart.RemoveLine(last);
            var keep3 = cart.LineCount == 0 ? -1 : (cart.At(Math.Max(0, i3 - 1))?.Id ?? -1);
            sb.AppendLine("cart.del.last.keep=" + keep3);
            sb.AppendLine("cart.del.empty.count=" + cart.LineCount);
        }
        catch (Exception ex) { sb.AppendLine("删行自检异常：" + ex.Message); }

        // ---- ⑦ 多币种：纯折算数学（先把边界钉死） ----
        sb.AppendLine("== V113 多币种折算 ==");
        try
        {
            var usd = new MiLiCashier.Data.PayChannel { Key = "", Name = "美元现钞", Kind = "other", Currency = "USD", Symbol = "$", Rate = 7m };
            sb.AppendLine("fx.usd.foreign=" + usd.IsForeign);                          // True
            sb.AppendLine($"fx.usd.tocny.2={usd.ToCny(2m):0.00}");                    // 14.00
            sb.AppendLine($"fx.usd.fromcny.14={usd.FromCny(14m):0.00}");              // 2.00
            sb.AppendLine($"fx.usd.tocny.1.97@7.1={new MiLiCashier.Data.PayChannel { Currency = "USD", Rate = 7.1m }.ToCny(1.97m):0.00}");  // 13.99

            // 脏配置（汇率 0 / 负数）：一律当 1，绝不按 0 元入账
            var bad = new MiLiCashier.Data.PayChannel { Currency = "USD", Rate = 0m };
            sb.AppendLine("fx.bad.foreign=" + bad.IsForeign);                          // False
            sb.AppendLine($"fx.bad.tocny.2={bad.ToCny(2m):0.00}");                    // 2.00

            // 人民币方式必须完全不受影响（Rate=1 → 原值进出）
            var cny = new MiLiCashier.Data.PayChannel { Key = "cash", Name = "现金", Kind = "cash", Currency = "CNY", Symbol = "¥", Rate = 1m };
            sb.AppendLine("fx.cny.foreign=" + cny.IsForeign);                          // False
            sb.AppendLine($"fx.cny.tocny.14={cny.ToCny(14m):0.00}");                  // 14.00
        }
        catch (Exception ex) { sb.AppendLine("折算自检异常：" + ex.Message); }

        // ---- ⑦ 多币种：走生产记账路径（1 美元 = 7 元，结账 14 元，付 2 美元） ----
        sb.AppendLine("== V113 多币种结算（走生产路径） ==");
        try
        {
            var allOn = new MiLiCashier.Data.MethodSwitches();
            var fxChans = new List<MiLiCashier.Data.PayChannel>
            {
                new() { Key = "cash", Name = "现金", Kind = "cash", Currency = "CNY", Symbol = "¥", Rate = 1m },
                new() { Key = "", Name = "美元现钞", Kind = "other", Currency = "USD", Symbol = "$", Rate = 7.00m },
            };

            // A 需求方原话那一单：应收 14.00，付 2.00 美元（汇率 7）→ 入账 14.00，一次结算
            var f1 = new CheckoutDialog(14.00m, 0m, 2m, 14.00m, null, allOn, autoPrint: false, fxChans);
            sb.AppendLine("co.fx.usd=" + f1.ShotFxRead());

            // B 汇率不是整数：14 ÷ 7.10 = 1.97 美元，回折 13.99 → 抹掉折算尾差，照样一次结清
            var fxChans2 = new List<MiLiCashier.Data.PayChannel>
            {
                new() { Key = "cash", Name = "现金", Kind = "cash", Currency = "CNY", Symbol = "¥", Rate = 1m },
                new() { Key = "", Name = "美元现钞", Kind = "other", Currency = "USD", Symbol = "$", Rate = 7.10m },
            };
            var f2 = new CheckoutDialog(14.00m, 0m, 2m, 14.00m, null, allOn, autoPrint: false, fxChans2);
            sb.AppendLine("co.fx.tail=" + f2.ShotFxRead());

            // C 只付一半（1 美元）：入账 7.00，还差 7.00，不能结算
            var f3 = new CheckoutDialog(14.00m, 0m, 2m, 14.00m, null, allOn, autoPrint: false, fxChans);
            f3.ShotFxPartial(1.00m);
            sb.AppendLine("co.fx.half=" + f3.ShotRead());

            // D 后台没配外币：读数要明说「无」，不能假装折算了
            var cnyChans = new List<MiLiCashier.Data.PayChannel>
            {
                new() { Key = "cash", Name = "现金", Kind = "cash", Currency = "CNY", Symbol = "¥", Rate = 1m },
            };
            var f4 = new CheckoutDialog(14.00m, 0m, 2m, 14.00m, null, allOn, autoPrint: false, cnyChans);
            sb.AppendLine("co.fx.none=" + f4.ShotFxRead());
        }
        catch (Exception ex) { sb.AppendLine("多币种结算自检异常：" + ex.Message); }

        // ---- ⑦' 后台 JSON → PayChannel：rate 必须一路接得住（闭环最后一环） ----
        //   后台 api/cashier.php 下发的就是这种形状；这里拿真 JSON 串反序列化一遍，
        //   免得「后台存了 rate、前台却没解析进来」这种两边各说各话的坑。
        sb.AppendLine("== V113 后台 JSON → 前台模型 ==");
        try
        {
            const string sample =
                "{\"ok\":true,\"payMethods\":[" +
                "{\"key\":\"cash\",\"name\":\"现金\",\"kind\":\"cash\",\"currency\":\"CNY\",\"symbol\":\"¥\",\"rate\":1}," +
                "{\"key\":\"\",\"name\":\"美元现钞\",\"kind\":\"other\",\"currency\":\"USD\",\"symbol\":\"$\",\"rate\":7.0}," +
                "{\"key\":\"\",\"name\":\"港币现钞\",\"kind\":\"other\",\"currency\":\"HKD\",\"symbol\":\"HK$\",\"rate\":0.92}]}";
            var opt = new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true };
            var cfg = System.Text.Json.JsonSerializer.Deserialize<MiLiCashier.Data.CashierConfig>(sample, opt);
            var chs = cfg?.Channels() ?? new List<MiLiCashier.Data.PayChannel>();
            sb.AppendLine("fx.json.count=" + chs.Count);
            if (chs.Count >= 3)
            {
                sb.AppendLine($"fx.json.usd.rate={chs[1].Rate:0.##}");
                sb.AppendLine("fx.json.usd.foreign=" + chs[1].IsForeign);
                sb.AppendLine($"fx.json.usd.tocny.2={chs[1].ToCny(2m):0.00}");      // 2 美元 → 14.00
                sb.AppendLine("fx.json.hkd.foreign=" + chs[2].IsForeign);
                sb.AppendLine("fx.json.cny.foreign=" + chs[0].IsForeign);          // False
            }
        }
        catch (Exception ex) { sb.AppendLine("反序列化自检异常：" + ex.Message); }

        // ---- ⑥ 语音包探测（没装中文语音包 → false，设置页据此提示怎么装） ----
        sb.AppendLine("== V113 语音包探测 ==");
        try
        {
            sb.AppendLine("voice.chinese=" + Voice.HasChineseVoice());
            sb.AppendLine("voice.describe=" + Voice.Describe());
        }
        catch (Exception ex) { sb.AppendLine("语音自检异常：" + ex.Message); }

        return sb.ToString();
    }

    /// <summary>
    /// v114 自检（收银台 1.0.53）：未定价商品（档案零售价 0）在收银台现场报价这一摊事。
    ///
    /// 为什么必须自检、截图看不出来：
    ///   · 「报价必须 &gt; 0」是点确定那一刻才跑的校验，静态截图里什么也看不出；
    ///   · 「报的价不能被标成改价」（判据是 Price vs OrigPrice）是内存里的标记 ——
    ///     标错了事后复核就会把正常单子当可疑单子查；
    ///   · **同款不同价必须分两行**（不然第二件按第一件的价收，直接少收钱）——
    ///     这种"差几块钱"的事在图上根本看不出来，只有把两个数摆在一起才有意义。
    /// 全程用内存 Cart / Product，不发请求、不写业务库。
    /// </summary>
    private static string SelfCheck114()
    {
        var sb = new StringBuilder();

        // ---- ① 报价窗的取值校验（含反向：改价的 0 元不能被一起堵死）----
        sb.AppendLine("== V114 未定价商品报价窗校验 ==");
        sb.AppendLine("ask.0=" + (NumInputDialog.Validate(NumInputKind.AskPrice, 0m) != null));           // True 必须拦住
        sb.AppendLine("ask.-1=" + (NumInputDialog.Validate(NumInputKind.AskPrice, -1m) != null));         // True
        sb.AppendLine("ask.18=" + (NumInputDialog.Validate(NumInputKind.AskPrice, 18m) == null));        // True 放行
        sb.AppendLine("ask.0.01=" + (NumInputDialog.Validate(NumInputKind.AskPrice, 0.01m) == null));    // True 一分钱也是个价
        sb.AppendLine("ask.9999999=" + (NumInputDialog.Validate(NumInputKind.AskPrice, 9999999m) == null));
        sb.AppendLine("ask.10000000=" + (NumInputDialog.Validate(NumInputKind.AskPrice, 10000000m) != null));
        // ★ 反向断言：改价（Price）**必须仍然允许 0**（0 = 赠品，是已在用的功能）——
        //   不能因为新加了"未定价必须 >0"，把改价那条一起堵死。
        sb.AppendLine("price.0=" + (NumInputDialog.Validate(NumInputKind.Price, 0m) == null));           // True 仍允许赠品
        sb.AppendLine("price.18=" + (NumInputDialog.Validate(NumInputKind.Price, 18m) == null));         // True
        sb.AppendLine("qty.0=" + (NumInputDialog.Validate(NumInputKind.Qty, 0m) == null));               // True（0 = 删行）
        sb.AppendLine("disc.100=" + (NumInputDialog.Validate(NumInputKind.Discount, 100m) == null));     // True

        // ---- ② 报价副本：只换成交价，简称 / 单位 / 条码一概不能丢 ----
        sb.AppendLine("== V114 按本次售价造副本 ==");
        var src = new MiLiCashier.Models.Product
        {
            Sku = "900001", Barcode = "690000000901", Name = "联营不定价商品（全名）",
            ShortName = "联营商品", Unit = "件", PriceSale = 0m, PriceCost = 6.5m,
            CatId = 7, CatName = "联营区", Spec = "500ml",
        };
        var priced = MiLiCashier.MainWindow.WithPrice(src, 18m);
        sb.AppendLine("copy.price=" + priced.PriceSale.ToString("0.00"));               // 18.00
        sb.AppendLine("copy.orig_untouched=" + src.PriceSale.ToString("0.00"));         // 0.00 档案价没被改写
        sb.AppendLine("copy.shortname=" + priced.ShortName);
        sb.AppendLine("copy.rest=" + priced.Unit + "/" + priced.Barcode + "/" + priced.Sku
                      + "/" + priced.Spec + "/" + priced.CatName + "/" + priced.PriceCost.ToString("0.00"));

        // ---- ③ 进车：这一行**不许**被标成「改价」----
        sb.AppendLine("== V114 未定价商品进车 ==");
        var cart = new Cart();
        var l1 = cart.AddOrMerge(priced);
        sb.AppendLine("line.price=" + l1.PriceText + " orig=" + l1.OrigPrice.ToString("0.00")
                      + " changed=" + l1.PriceChanged + " flag=[" + l1.FlagText + "]");

        // ---- ④ ★ 同款不同价必须分两行（并进第一行 = 第二件按第一个价收，少收钱）----
        var l2 = cart.AddOrMerge(MiLiCashier.MainWindow.WithPrice(src, 22m));
        sb.AppendLine("diff.lines=" + cart.LineCount);                                  // 2
        sb.AppendLine("diff.total=" + cart.Total.ToString("0.00"));                     // 40.00（不是 36.00）
        sb.AppendLine("diff.p2=" + l2.PriceText + " qty=" + Num.Fmt(l2.Qty));

        // ---- ⑤ 同款同价仍要合并（不许把正常的数量叠加也拆掉）----
        var cart2 = new Cart();
        cart2.AddOrMerge(MiLiCashier.MainWindow.WithPrice(src, 18m));
        cart2.AddOrMerge(MiLiCashier.MainWindow.WithPrice(src, 18m));
        sb.AppendLine("same.lines=" + cart2.LineCount);                                 // 1
        sb.AppendLine("same.qty=" + Num.Fmt(cart2.TotalQty));                           // 2
        sb.AppendLine("same.total=" + cart2.Total.ToString("0.00"));                    // 36.00

        // ---- ⑥ 兑奖赠品（0 元）不能并进原价行（否则赠品也按原价收了钱）----
        var cart3 = new Cart();
        cart3.AddOrMerge(new MiLiCashier.Models.Product { Sku = "900002", Name = "兑奖商品", PriceSale = 3.5m });
        cart3.AddOrMerge(new MiLiCashier.Models.Product { Sku = "900002", Name = "兑奖商品", PriceSale = 0m });
        sb.AppendLine("prize.lines=" + cart3.LineCount);                                // 2
        sb.AppendLine("prize.total=" + cart3.Total.ToString("0.00"));                   // 3.50（不是 7.00）

        // ---- ⑦ 取单比价：档案未定价的商品不参与比价（否则会提示 20.00 → 0.00）----
        sb.AppendLine("== V114 取单比价跳过未定价商品 ==");
        var dict = new Dictionary<string, MiLiCashier.Models.Product>(StringComparer.Ordinal)
        {
            { "900001", src },      // 档案价 0 = 未定价
            { "900003", new MiLiCashier.Models.Product { Sku = "900003", Name = "正常商品", PriceSale = 5m } },
        };
        var held = new List<MiLiCashier.Models.HoldLine>
        {
            new MiLiCashier.Models.HoldLine { Sku = "900001", Name = "联营不定价商品", Qty = 1m, Price = 18m, OrigPrice = 18m },
            new MiLiCashier.Models.HoldLine { Sku = "900003", Name = "正常商品", Qty = 1m, Price = 4m, OrigPrice = 4m },
        };
        var diffs = MiLiCashier.Models.PriceChangeCheck.Scan(held, dict);
        sb.AppendLine("scan.count=" + diffs.Count);                                     // 1（只剩正常商品那一项）
        // ⚠️ 本文件没引 System.Linq，这里手拼（不为一行自检去动全局 using）
        var skus = new StringBuilder();
        foreach (var d in diffs) { if (skus.Length > 0) skus.Append(','); skus.Append(d.Sku); }
        sb.AppendLine("scan.skus=" + skus);                                             // 900003
        // ★ 反向断言：正常商品的调价**必须仍然抓得到** —— 别把"跳过未定价"写成"全都不比了"
        sb.AppendLine("scan.now=" + (diffs.Count > 0 ? diffs[0].NowPrice.ToString("0.00") : "-"));  // 5.00

        return sb.ToString();
    }

    /// <summary>
    /// v99 自检：把「账单商品名 / 轮询节奏 / 付款码自动提交判据」跑一遍写成文本。
    /// 这些事都不好截图（一个是发给通道的字段，两个是时间），但每一格都能用纯代码验。
    /// </summary>
    private static string SelfCheck99()
    {
        var sb = new StringBuilder();

        sb.AppendLine("== V99 账单商品名 PaySubject.Build ==");
        sb.AppendLine("空单 -> " + MiLiCashier.Payments.PaySubject.Build(Array.Empty<MiLiCashier.CartLine>()));
        sb.AppendLine("只有手动金额行 -> " + MiLiCashier.Payments.PaySubject.Build(
            new[] { new MiLiCashier.CartLine { Name = "", Price = 10m, Qty = 1m } }));
        sb.AppendLine("1种商品x1 -> " + MiLiCashier.Payments.PaySubject.Build(
            new[] { new MiLiCashier.CartLine { Name = "康师傅红烧牛肉面", Price = 4.5m, Qty = 1m } }));
        sb.AppendLine("1种商品x3 -> " + MiLiCashier.Payments.PaySubject.Build(
            new[] { new MiLiCashier.CartLine { Name = "康师傅红烧牛肉面", Price = 4.5m, Qty = 3m } }));
        sb.AppendLine("同款拆两行 -> " + MiLiCashier.Payments.PaySubject.Build(new[]
        {
            new MiLiCashier.CartLine { Name = "康师傅红烧牛肉面", Price = 4.5m, Qty = 1m },
            new MiLiCashier.CartLine { Name = "康师傅红烧牛肉面", Price = 5.0m, Qty = 1m },
        }));
        sb.AppendLine("3行3种商品 -> " + MiLiCashier.Payments.PaySubject.Build(new[]
        {
            new MiLiCashier.CartLine { Name = "康师傅红烧牛肉面", Price = 4.5m, Qty = 1m },
            new MiLiCashier.CartLine { Name = "可乐 330ml", Price = 3.0m, Qty = 2m },
            new MiLiCashier.CartLine { Name = "清风抽纸", Price = 9.9m, Qty = 1m },
        }));
        sb.AppendLine("超长品名 -> " + MiLiCashier.Payments.PaySubject.Build(
            new[] { new MiLiCashier.CartLine { Name = new string('测', 60), Price = 1m, Qty = 1m } }));

        sb.AppendLine("== V99 轮询节奏 PayPolling ==");
        sb.AppendLine("MaxAttempts=" + MiLiCashier.Payments.PayPolling.MaxAttempts
                      + " FirstDelayMs=" + MiLiCashier.Payments.PayPolling.FirstDelayMs
                      + " MaxDelayMs=" + MiLiCashier.Payments.PayPolling.MaxDelayMs
                      + " TotalTimeoutMs=" + MiLiCashier.Payments.PayPolling.TotalTimeoutMs());
        var track = new StringBuilder("前14档:");
        for (var i = 0; i < 14; i++) track.Append(" " + MiLiCashier.Payments.PayPolling.DelayMs(i));
        sb.AppendLine(track.ToString());

        return sb.ToString();
    }

    /// <summary>
    /// v100 自检：扫码建档这一摊事里「截图看不出来」的部分。
    ///
    /// 为什么必须自检，不能只靠截图：
    ///   · 必填四项是**点「建档」那一刻**才跑的校验 —— 静态截图里什么都看不出来；
    ///   · 自编码生成必须与后台 <c>pos_next_sku()</c> 同规则，否则本机生成的码传上去会被改，
    ///     收银员看到"自编码自己变了"会以为软件有问题；
    ///   · 「开关默认关」和「输入法没被进程级关掉」都是**进程级副作用**，肉眼更没有。
    /// 所以直接跑真代码，把结果写成文本让 _v100_check.py 断言。
    /// </summary>
    /// <summary>
    /// v1.0.52 自检：照行业主流「商品档案」补进来的那批字段 ——
    /// ① 建档必填**还是**老的 4 项（没被新字段带成必填，收银台不能因此变卡）；
    /// ② 填了就真进 Product（价格 / 标识位 / 下拉代码 / 只读毛利率）；
    /// ③ 脏值不许进档案（税率填字母、采购因子填 0、经营方式填乱码）；
    /// ④ 主界面商品区搜索的命中范围（名称 / 简称 / 自编码 / 条码 / 助记码 / 品牌）。
    /// </summary>
    private static string SelfCheck152()
    {
        var sb = new StringBuilder();

        NewProductInput Full(
            string barcode = "6901234567890", string name = "康师傅红烧牛肉面 桶装",
            int catId = 2, string catCode = "02", string catName = "方便食品",
            string sale = "21.74", string cost = "19.8", string unit = "桶",
            string spec = "108g×12", string sku = "")
            => new()
            {
                Barcode = barcode, Name = name, CatId = catId, CatCode = catCode, CatName = catName,
                PriceSale = sale, PriceCost = cost, Unit = unit, Spec = spec, Sku = sku,
            };

        // ---------- ① 必填四项没变 ----------
        sb.AppendLine("== V152 必填四项（不能因为加了新字段就变多）==");
        foreach (var (label, inp) in new (string, NewProductInput)[]
                 {
                     ("all", Full()),
                     ("no_barcode", Full(barcode: "")),
                     ("no_name", Full(name: "  ")),
                     ("no_cat", Full(catId: 0, catName: "")),
                     ("no_sale", Full(sale: "")),
                 })
        {
            var c = ProductCreateRules.Validate(inp, null);
            sb.AppendLine($"v152.required.{label}=" + (c.Ok ? "OK" : "拒绝"));
        }

        // ---------- ② 新字段真进了 Product ----------
        var full = Full();
        full.Mnemonic = "ksfhlnrm";
        full.EnName = "Master Kong Beef Noodle";
        full.Brand = "康师傅";
        full.PackUnit = "箱";
        full.PriceWhole = "20.50";
        full.PriceMin = "19.00";
        full.TaxIn = "13.5";
        full.BuyFactor = "1.5";
        full.BizMode = "joint";
        full.PriceMode = "weight";
        full.IsBulk = true;
        full.IsFresh = true;
        full.IsHot = true;
        full.AllowDiscount = false;
        full.AllowBargain = true;
        full.AllowReturn = false;
        full.Composition = "小麦粉、饮用水";

        var ok = ProductCreateRules.Validate(full, null);
        sb.AppendLine("== V152 新字段入档 ==");
        sb.AppendLine("v152.new.ok=" + (ok.Ok ? "OK" : "拒绝:" + ok.Msg));
        var it = ok.Item;
        if (it != null)
        {
            sb.AppendLine("v152.new.mnemonic=" + it.Mnemonic);
            sb.AppendLine("v152.new.en_name=" + it.EnName);
            sb.AppendLine("v152.new.brand=" + it.Brand);
            sb.AppendLine("v152.new.pack_unit=" + it.PackUnit);
            sb.AppendLine("v152.new.price_whole=" + it.PriceWhole);
            sb.AppendLine("v152.new.price_min=" + it.PriceMin);
            sb.AppendLine("v152.new.tax_in=" + it.TaxIn);
            sb.AppendLine("v152.new.buy_factor=" + it.BuyFactor);
            sb.AppendLine("v152.new.biz_mode=" + it.BizMode);
            sb.AppendLine("v152.new.price_mode=" + it.PriceMode);
            sb.AppendLine("v152.new.is_bulk_fresh_hot=" + (it.IsBulk && it.IsFresh && it.IsHot));
            sb.AppendLine("v152.new.allow_discount_bargain_return=" + $"{it.AllowDiscount}/{it.AllowBargain}/{it.AllowReturn}");
            sb.AppendLine("v152.new.composition=" + it.Composition);
            // 老字段不能被打乱
            sb.AppendLine("v152.old.short_name=" + it.ShortName);   // 留空自动取前 8 字
            sb.AppendLine("v152.old.sku=" + it.Sku);
        }

        // ---------- ③ 脏值：要么拒绝，要么收回安全默认 ----------
        sb.AppendLine("== V152 脏值处理 ==");
        var badTax = Full();
        badTax.TaxIn = "abc";
        var bt = ProductCreateRules.Validate(badTax, null);
        sb.AppendLine("v152.dirty.tax_abc=" + (bt.Ok ? "通过(不该)" : "拒绝"));

        var badFactor = Full();
        badFactor.BuyFactor = "0";
        var bf = ProductCreateRules.Validate(badFactor, null);
        sb.AppendLine("v152.dirty.factor_zero=" + (bf.Ok ? "OK:因子=" + bf.Item!.BuyFactor : "拒绝"));

        var badMode = Full();
        badMode.BizMode = "乱码方式";
        badMode.PriceMode = "??";
        var bm = ProductCreateRules.Validate(badMode, null);
        sb.AppendLine("v152.dirty.mode=" + (bm.Ok ? $"{bm.Item!.BizMode}/{bm.Item!.PriceMode}" : "拒绝"));

        var negMin = Full();
        negMin.PriceMin = "-1";
        var nm = ProductCreateRules.Validate(negMin, null);
        sb.AppendLine("v152.dirty.min_negative=" + (nm.Ok ? "通过(不该)" : "拒绝"));

        // ---------- ④ 定价毛利率（只读展示，分母是零售价）----------
        sb.AppendLine("== V152 定价毛利率 ==");
        sb.AppendLine("v152.margin.9.9_4=" + ProductCreateRules.MarginRate(9.9m, 4m)?.ToString("0.00"));
        sb.AppendLine("v152.margin.zero_sale=" + (ProductCreateRules.MarginRate(0m, 4m)?.ToString("0.00") ?? "null"));

        // ---------- ⑤ 主界面商品区搜索的命中范围 ----------
        sb.AppendLine("== V152 商品区搜索 ==");
        var p = new MiLiCashier.Models.Product
        {
            Sku = "020001", Barcode = "6901234567890", Name = "康师傅红烧牛肉面 桶装",
            ShortName = "红烧牛肉面", Mnemonic = "ksfhlnrm", Brand = "康师傅",
        };
        foreach (var q in new[] { "康师傅", "红烧", "020001", "6901234", "KSFHLNRM", "面", "不存在的东西" })
            sb.AppendLine($"v152.search['{q}']=" + MiLiCashier.MainWindow.DebugSearchHit(p, q));

        return sb.ToString();
    }

    private static string SelfCheck100()
    {
        var sb = new StringBuilder();

        // ---- 开关：默认必须是关的 ----
        // 老收银员扫错码（扫到别家的码、扫串行了）时不该被建档窗拦住，
        // 那会把"扫不出来"这件小事升级成一次弹窗打扰。所以默认关、由需求方自己去开。
        sb.AppendLine("== V100 扫码建档开关 ==");
        sb.AppendLine("scan.create_default=" + new UiSettings().ScanCreateEnabled);

        // ---- 必填四项：条码 / 名称 / 类别 / 零售价 ----
        NewProductInput Full(
            string barcode = "6901234567890", string name = "康师傅红烧牛肉面 桶装",
            int catId = 2, string catCode = "02", string catName = "方便食品",
            string sale = "4.5", string cost = "3.6", string unit = "桶",
            string spec = "108g×12", string sku = "")
            => new()
            {
                Barcode = barcode, Name = name, CatId = catId, CatCode = catCode, CatName = catName,
                PriceSale = sale, PriceCost = cost, Unit = unit, Spec = spec, Sku = sku,
            };

        string V(NewProductInput i, IEnumerable<string>? skus = null)
        {
            var c = ProductCreateRules.Validate(i, skus);
            return c.Ok ? "OK:" + (c.Item?.Sku ?? "?") : "拒绝:" + c.Msg;
        }

        sb.AppendLine("== V100 必填四项 ==");
        sb.AppendLine("required.all=" + V(Full()));
        sb.AppendLine("required.no_barcode=" + V(Full(barcode: "")));
        sb.AppendLine("required.no_name=" + V(Full(name: "   ")));
        sb.AppendLine("required.no_cat=" + V(Full(catId: 0, catName: "")));
        sb.AppendLine("required.no_sale=" + V(Full(sale: "")));
        sb.AppendLine("required.sale_zero=" + V(Full(sale: "0")));

        // ---- 选填项：进货价留空也能建（后台那边补） ----
        var noCost = ProductCreateRules.Validate(Full(cost: ""), null);
        sb.AppendLine("optional.no_cost=" + (noCost.Ok ? "OK:进价=" + noCost.Item!.PriceCost : "拒绝:" + noCost.Msg));

        // ---- 自编码：规则必须与后台 pos_next_sku() 一致（分类码 2 位 + 流水 4 位）----
        sb.AppendLine("== V100 自编码（与后台 pos_next_sku 同规则）==");
        sb.AppendLine("sku.empty_pool=" + V(Full(), Array.Empty<string>()));
        sb.AppendLine("sku.next_after_two=" + V(Full(), new[] { "020001", "020002" }));
        sb.AppendLine("sku.manual_ok=" + V(Full(sku: "020099")));
        sb.AppendLine("sku.manual_taken=" + V(Full(sku: "020001"), new[] { "020001" }));
        sb.AppendLine("sku.other_cat_ignored=" + V(Full(), new[] { "010001", "010002" }));

        // ---- 名称：中文原样保留（建档窗不关输入法，就是为了这一步）----
        var cn = ProductCreateRules.Validate(Full(name: "康师傅红烧牛肉面 桶装"), null);
        sb.AppendLine("== V100 名称 ==");
        sb.AppendLine("name.zh_kept=" + (cn.Ok ? cn.Item!.Name : "拒绝:" + cn.Msg));

        // ---- 类别下拉的显示文字 ----
        // ComboBox 不带 DisplayMemberPath 时用 ToString() 显示。少了重写就会显示
        // 「MiLiCashier.CatOption」——v100 截图里真抓到过，所以钉一条断言在这。
        sb.AppendLine("== V100 类别下拉 ==");
        sb.AppendLine("cat.to_string=" + new CatOption { Id = 2, Code = "02", Name = "方便食品" });
        sb.AppendLine("cat.no_code=" + new CatOption { Id = 1, Name = "饮料" });
        sb.AppendLine("cat.unnamed=" + new CatOption { Id = 9 });

        // ---- 建档出来的档案长什么样（要与后台「商品档案」新建的默认一致）----
        sb.AppendLine("== V100 档案字段 ==");
        if (cn.Ok && cn.Item != null)
        {
            var it = cn.Item;
            sb.AppendLine("product.life=" + it.Life);
            sb.AppendLine("product.status=" + it.Status);
            sb.AppendLine("product.cat_name=" + it.CatName);
            sb.AppendLine("product.unit=" + it.Unit);
            sb.AppendLine("product.price_sale=" + it.PriceSale.ToString("0.00"));
        }
        else
        {
            sb.AppendLine("product.error=" + cn.Msg);
        }

        // ---- 输入法：进程级那一刀必须没落下来 ----
        // 落下来就再也打不出中文商品名，"扫码建档"等于残废。
        sb.AppendLine("== V100 输入法 ==");
        sb.AppendLine("ime.global_disabled=" + Ime.GlobalDisabled);

        // ---- 问句文案（截图 26 上那句话的来源）----
        sb.AppendLine("== V100 建档问句 ==");
        sb.AppendLine("ask.title=" + MiLiCashier.MainWindow.CreateAskTitle);
        sb.AppendLine("ask.yes=" + MiLiCashier.MainWindow.CreateAskYes);
        sb.AppendLine("ask.no=" + MiLiCashier.MainWindow.CreateAskNo);
        sb.AppendLine("ask.body=" + MiLiCashier.MainWindow.CreateAskBody("6901234567890").Replace("\n", " / "));

        return sb.ToString();
    }

    /// <summary>
    /// 自检（v101）：主题到底换没换成功。
    ///
    /// 为什么非要这一段：换肤做的是「整本字典替换」，静态看代码看不出结果 ——
    /// 窗口里可能还留着写死的颜色，或者控件挂的还是**本地那份同名样式**（就近优先会把
    /// 全局样式顶掉）。这些只有**运行时把画刷的真实颜色读出来**才作数，所以这里把关键键的
    /// 颜色打成文本，交给 _v101_check.py 与色板源文件逐键比对（两套主题的键名必须完全对齐）。
    /// </summary>
    private static string SelfCheck101()
    {
        var sb = new StringBuilder();

        sb.AppendLine("== V101 主题 ==");
        sb.AppendLine("theme.current=" + ThemeManager.Current);
        sb.AppendLine("theme.display=" + ThemeManager.DisplayName(ThemeManager.Current));
        sb.AppendLine("theme.is_dark=" + ThemeManager.IsDark);
        sb.AppendLine("theme.normalize.junk=" + ThemeManager.Normalize("  WeiRd  "));
        sb.AppendLine("theme.normalize.light=" + ThemeManager.Normalize("LIGHT"));

        // 关键画刷的真实颜色：换肤成功后这些值必须跟着主题变。
        // TxtMain / Gold / OnGold 尤其要命 —— 商品卡片上的商品名、合计的大金额、
        // 金块上的字吃的就是它们；写死一次，另一套主题上就「看不见」
        // （v101 真在白色主题上抓到过白底白字的商品名，卡片上光剩价格）。
        var keys = new[]
        {
            "BgApp", "BgBar", "BgPanel", "BgInset", "LineC",
            "TxtMain", "TxtDim", "TxtOff", "TxtOnBrand",
            "Gold", "OnGold", "Amber", "Brand",
            "FieldBg", "FieldLine", "FieldFg", "SelBg",
        };
        foreach (var k in keys)
        {
            var b = Application.Current?.TryFindResource(k) as SolidColorBrush;
            sb.AppendLine("res." + k + "=" + (b == null ? "(null)" : b.Color.ToString()));
        }

        // ---------- v112：主题色叠加层 ----------
        // 三条最容易悄悄坏掉的判据，都在这几行里：
        //   ① 叠加层必须真的**盖住**色板（不然点卡片等于没点）；
        //   ② 换明暗必须**重铺**叠加层（深底浅底取值不同，不重铺就是拿旧明暗的值）；
        //   ③ v1.8.0 起 8 套色全部走叠加层，「Brand」必须等于配色表里的值（色板基准是科技蓝，
        //      不叠一层就还是蓝的 —— 这条就是查"卡片点了没生效"）。
        sb.AppendLine("== V112 主题色 ==");
        sb.AppendLine("accent.current=" + AccentManager.Current);
        sb.AppendLine("accent.normalize.junk=" + AccentManager.Normalize("  PuRpLe "));
        sb.AppendLine("accent.normalize.blue=" + AccentManager.Normalize("BLUE"));
        sb.AppendLine("accent.all=" + string.Join(",", AccentManager.All));
        foreach (var a in AccentManager.All)
            sb.AppendLine("accent.name." + a + "=" + AccentManager.DisplayName(a));

        // 每一套配色 × 每一层明暗：把关键键的真实颜色打出来。
        // 外部脚本逐条断言「叠上去之后 res.X 等于配色表里的值」。
        //
        // ⚠️ 2026-10-09 踩过的坑（两版）：
        //   这个循环会反复改**全局**主题。循环一结束，界面就停在最后一轮的值上
        //   （= teal + light）。之前只在末尾写死恢复成 Dark+Orange，结果 --theme=dark --accent=blue
        //   跑出来的图前 28 张是深色蓝、第 30 张往后全成浅色 —— 看着像"主界面不跟主题色走"。
        //   所以：**进来什么就恢复成什么**，不能写死任何默认值。
        var keepTheme = ThemeManager.Current;
        var keepAccent = ThemeManager.Accent;
        foreach (var a in AccentManager.All)
        {
            foreach (var dark in new[] { true, false })
            {
                ThemeManager.Apply(dark ? ThemeManager.Dark : ThemeManager.Light, a);
                foreach (var k in new[] { "BgApp", "BgPanel", "BgCell", "LineC", "TxtMain", "Brand", "SelBg", "GoodsCell" })
                {
                    var b = Application.Current?.TryFindResource(k) as SolidColorBrush;
                    sb.AppendLine($"accent.{a}.{(dark ? "dark" : "light")}.{k}="
                                  + (b == null ? "(null)" : b.Color.ToString()));
                }
            }
        }

        // 恢复进来时的样子（不是写死的默认值 —— 上面注释里那两个坑都是这么来的）
        ThemeManager.Apply(keepTheme, keepAccent);
        return sb.ToString();
    }

    /// <summary>
    /// v102 自检：把「界面收口」那批改动里**拍不到、但一改就可能悄悄坏掉**的判据跑一遍。
    ///
    /// 为什么非要有它：
    ///   · 会员手机号打星是隐私功能，出错了截图上看不出来（一眼看着还挺正常）；
    ///   · 结算窗"默认选中现金""1~6 对应哪个方式"是键盘行为，静态图更看不出来；
    ///   · 现金的部分收款 / 找零上限沿用的是老 CashChange，得确认这次改动没动到它。
    /// 跑的是真代码，写成文本交给 _v102_check.py 逐行断言。
    /// </summary>
    private static string SelfCheck102()
    {
        var sb = new StringBuilder();
        sb.AppendLine("== V102 界面收口 ==");

        // ① 会员手机号中间四位打星（需求方要求：柜台后面排队的人别一眼看走）。
        sb.AppendLine("phone.mask.11=" + MiLiCashier.MainWindow.MaskPhone("13312345678"));
        sb.AppendLine("phone.mask.empty=" + MiLiCashier.MainWindow.MaskPhone(""));
        sb.AppendLine("phone.mask.7=" + MiLiCashier.MainWindow.MaskPhone("1234567"));
        sb.AppendLine("phone.mask.4=" + MiLiCashier.MainWindow.MaskPhone("1234"));
        sb.AppendLine("phone.mask.2=" + MiLiCashier.MainWindow.MaskPhone("12"));

        // ② 结算窗：默认必须是**现金**（需求方原话「默认输入的是现金」），
        //    六个格子的快捷键必须是 1~6 且顺序固定（收银员会背）。
        var allOn = new MiLiCashier.Data.MethodSwitches();
        var member = new MiLiCashier.Models.Member
        {
            CardNo = "8801234567890", Name = "张小明", Phone = "13312345678",
            Balance = 128.50m, Points = 360, Level = "黄金会员",
        };
        var co = new CheckoutDialog(12.00m, 0m, 3m, 12.00m, member, allOn, autoPrint: false);
        sb.AppendLine("checkout.default=" + MethodCn(co.CurrentSelection));
        sb.AppendLine("checkout.hotkeys=" + co.HotkeyMap());
        sb.AppendLine("checkout.cell.cash=" + (co.IsCellOn(MiLiCashier.Payments.PayMethod.Cash) ? "on" : "off"));
        sb.AppendLine("checkout.cell.agg=" + (co.IsCellOn(MiLiCashier.Payments.PayMethod.Aggregate) ? "on" : "off"));
        sb.AppendLine("checkout.cell.balance=" + (co.IsCellOn(MiLiCashier.Payments.PayMethod.Balance) ? "on" : "off"));

        // ③ 后台关掉的付款方式 → 这一格**根本不出现**（v111 需求方：未启用的应该隐藏，不是置灰）。
        var aggOff = new MiLiCashier.Data.MethodSwitches { Aggregate = false };
        var co2 = new CheckoutDialog(9.00m, 0m, 1m, 9.00m, member, aggOff, autoPrint: false);
        sb.AppendLine("checkout.agg.off.when_closed=" + (co2.IsCellOn(MiLiCashier.Payments.PayMethod.Aggregate) ? "on" : "off"));
        sb.AppendLine("checkout.cash.on.when_agg_closed=" + (co2.IsCellOn(MiLiCashier.Payments.PayMethod.Cash) ? "on" : "off"));

        // ③.1 v111：启用数 > 5 时，第 6 格是「更多支付」，多出来的方式收进那个浮层。
        //     会员余额不占前 5 格 —— 所以"余额格 off"不再等于"没会员就禁用"（没会员时点它会引导录入）。
        var co3 = new CheckoutDialog(9.00m, 0m, 1m, 9.00m, null, allOn, autoPrint: false);
        sb.AppendLine("checkout.balance.not_on_grid=" + (co3.IsCellOn(MiLiCashier.Payments.PayMethod.Balance) ? "on" : "off"));
        sb.AppendLine("checkout.more.count=" + co3.MoreCount);
        sb.AppendLine("checkout.more.balance=" + (co3.IsInMore(MiLiCashier.Payments.PayMethod.Balance) ? "on" : "off"));

        // ③.2 v112.2：付款方式改成「后台下发的有序列表」—— 出几格 / 叫什么名字 / 顺序，
        //     全由后台决定，还能加自定义方式（如「银行转账」），甚至换个币种符号。
        var customCh = new List<MiLiCashier.Data.PayChannel>
        {
            new() { Key = "cash", Name = "现金",     Kind = "cash",  Symbol = "¥" },
            new() { Key = "",     Name = "银行转账", Kind = "other", Symbol = "¥" },
            new() { Key = "",     Name = "美元现钞", Kind = "other", Symbol = "$" },
        };
        var co4 = new CheckoutDialog(10.00m, 0m, 1m, 10.00m, member, allOn, autoPrint: false, channels: customCh);
        sb.AppendLine("channels.custom.count=" + co4.CellCount);
        sb.AppendLine("channels.custom.first=" + co4.CurrentSelectionName);
        sb.AppendLine("channels.custom.names=" + co4.CellNames());
        sb.AppendLine("channels.custom.cash=" + (co4.IsCellOnKey("cash") ? "on" : "off"));

        // 6 个启用方式 → 前 5 平铺，多的 1 个收进「更多支付」
        var co5 = new CheckoutDialog(10.00m, 0m, 1m, 10.00m, member, allOn, autoPrint: false,
            channels: MiLiCashier.Data.MethodSwitches.Channels(allOn));
        sb.AppendLine("channels.six.more=" + co5.MoreCount);

        // ③.5 快捷金额（v103）：本身 + 向上取整到 5/10/50/100，去重最多 5 个。
        //     需求方举例：消费 128 → 除了 128 本身，还要给 130 这种好收的整数。
        sb.AppendLine("quick.128=" + CheckoutDialog.QuickAmounts(128m));
        sb.AppendLine("quick.12=" + CheckoutDialog.QuickAmounts(12m));
        sb.AppendLine("quick.200=" + CheckoutDialog.QuickAmounts(200m));
        sb.AppendLine("quick.12.5=" + CheckoutDialog.QuickAmounts(12.5m));

        // ④ 现金规则一个字没改：收齐带找零 / 部分收款 / 找零超 100 拒收 / 实收非正数拒收。
        var r1 = CashChange.Check(12.00m, 20.00m, out var c1, out var rem1);
        sb.AppendLine($"cash.ok={r1},change={c1:0.00},rest={rem1:0.00}");
        var r2 = CashChange.Check(12.00m, 8.00m, out var c2, out var rem2);
        sb.AppendLine($"cash.partial={r2},change={c2:0.00},rest={rem2:0.00}");
        var r3 = CashChange.Check(10.00m, 120.00m, out _, out _);
        sb.AppendLine("cash.toolarge=" + r3);
        var r4 = CashChange.Check(10.00m, 0m, out _, out _);
        sb.AppendLine("cash.zero=" + r4);

        // ⑤ 扫码判据：付款码最短长度（微信 18 位、支付宝 25~30 位）—— 结算窗靠它区分
        //    "扫到了顾客付款码"和"收银员手快打了几个数"。
        sb.AppendLine("scan.minlen=" + new ScanChannel().MinCodeLength);

        return sb.ToString();
    }

    /// <summary>
    /// v104 自检：登录页 / 铺满整屏这两件事里**截图拍不到**的部分（需求方 2026-09-22 两拨反馈）。
    ///
    /// 为什么非要它：
    ///   · 「点输入框才弹键盘」是**交互行为**，静态图只能看到最后一帧 ——
    ///     这里必须把"点之前 hidden、点之后 visible、换回空闲又 hidden"三态都打出来；
    ///   · 「铺满整屏盖住任务栏」更是拍不到：程序自渲染截图（SaveVisual）只画窗口自己，
    ///     任务栏根本不在画面里。唯一靠谱的判据是**把窗口矩形和显示器整屏矩形读出来对比** ——
    ///     相等才说明"真的盖到任务栏那条了"（系统的最大化只到工作区，会比屏幕矮一条）。
    /// </summary>
    private static string SelfCheck104()
    {
        var sb = new StringBuilder();
        sb.AppendLine("== V104 登录页 / 铺满整屏 ==");

        // ---- ① 登录页：铺满 + 键盘弹出/收起 ----
        LoginWindow? lw = null;
        try
        {
            lw = new LoginWindow();
            lw.Show();
            lw.UpdateLayout();
            Pump(lw);

            var screen = RectText(ScreenKiosk.ScreenBounds(lw));
            sb.AppendLine("screen.rect=" + screen);
            sb.AppendLine("login.rect=" + lw.ShotWindowRect);
            sb.AppendLine("login.rect_is_screen=" + (lw.ShotWindowRect == screen ? "true" : "false"));
            sb.AppendLine("login.filled=" + (ScreenKiosk.IsFilled(lw) ? "true" : "false"));
            sb.AppendLine("login.topmost=" + (lw.Topmost ? "true" : "false"));
            sb.AppendLine("login.keypad_keys=" + lw.KeypadKeysText);
            sb.AppendLine("login.keypad_initial=" + lw.KeypadState + "(环境相关，不断言)");

            lw.ShotFocusUser();          // 点工号框
            Pump(lw);
            sb.AppendLine("login.keypad_after_click=" + lw.KeypadState);
            sb.AppendLine("login.keypad_target=" + lw.KeypadTargetText);
            sb.AppendLine("login.user_focused=" + (lw.ShotUserFocused ? "true" : "false"));

            lw.ShotShowIdle();           // 焦点给「登 录」
            Pump(lw);
            sb.AppendLine("login.keypad_after_idle=" + lw.KeypadState);
        }
        catch (Exception ex)
        {
            sb.AppendLine("login.error=" + ex.Message);
        }
        finally
        {
            try { lw?.Close(); } catch { }
        }

        // ---- ② 主界面：开机铺满；点 ☐ 还原成窗口（任务栏回来）；再点 ❐ 又铺满 ----
        MainWindow? mw = null;
        try
        {
            mw = new MainWindow();
            mw.Show();
            mw.UpdateLayout();
            Pump(mw);

            var ok = mw.ShotKioskText == RectText(ScreenKiosk.ScreenBounds(mw));
            sb.AppendLine("main.rect=" + mw.ShotKioskText);
            sb.AppendLine("main.rect_is_screen=" + (ok ? "true" : "false"));
            sb.AppendLine("main.filled=" + (ScreenKiosk.IsFilled(mw) ? "true" : "false"));
            sb.AppendLine("main.topmost=" + (mw.Topmost ? "true" : "false"));

            // v113（1.0.35）行为变更：默认「不允许切换桌面」→ 点 ☐ 应当**什么都不做**。
            //   这是 v104 那条「点 ☐ 还原成窗口」的**反向断言** —— 需求方 2026-09-23 要求登录后锁全屏
            //   防误触顶部，旧断言不能留、更不能删（留着才能防止有人悄悄把行为改回去）。
            mw.ShotToggleKiosk();        // 等效点 ☐（锁定态下应无效果）
            Pump(mw);
            sb.AppendLine("main.after_restore_filled=" + (ScreenKiosk.IsFilled(mw) ? "true" : "false"));
            sb.AppendLine("main.after_restore_topmost=" + (mw.Topmost ? "true" : "false"));
            sb.AppendLine("main.after_restore_rect=" + mw.ShotKioskText);

            // 打开「允许切换桌面」后再点一次：这时才轮到 v104 的老行为（还原成窗口）
            mw.ShotAllowDesktopSwitch(true);
            mw.ShotToggleKiosk();
            Pump(mw);
            sb.AppendLine("main.allow_switch_restore_filled=" + (ScreenKiosk.IsFilled(mw) ? "true" : "false"));
            sb.AppendLine("main.allow_switch_restore_topmost=" + (mw.Topmost ? "true" : "false"));

            mw.ShotToggleKiosk();        // 再点 ❐ 又铺满
            Pump(mw);
            sb.AppendLine("main.after_again_filled=" + (ScreenKiosk.IsFilled(mw) ? "true" : "false"));
            sb.AppendLine("main.after_again_rect=" + mw.ShotKioskText);
            mw.ShotAllowDesktopSwitch(false);   // 复位，别影响后面几张图
        }
        catch (Exception ex)
        {
            sb.AppendLine("main.error=" + ex.Message);
        }
        finally
        {
            // ⚠️ 用 Hide 不用 Close：MainWindow 的 Closing 里挂着"先交班再退出"的确认框，
            //    Close 会被它拦下（截图模式不需要走那一套）。反正进程马上就退。
            try { mw?.Hide(); } catch { }
        }

        return sb.ToString();
    }

    /// <summary>窗口矩形写成文本（和 ShotWindowRect / ShotKioskText 同一套格式，好直接比对）。</summary>
    private static string RectText(Rect r) => $"{r.Left:0},{r.Top:0},{r.Width:0},{r.Height:0}";

    /// <summary>
    /// v105 自检：左右互换 / 快捷键条锁死 / 顶栏「更多」菜单 / 最小化后的桌面悬浮块。
    ///
    /// 为什么这几条必须跑真代码读**实际值**，不能只靠截图：
    ///   · "换边"要读两个 Border 真的落在哪一列（Grid.GetColumn）—— 图上的内容看着换了位置，
    ///     但列宽没跟着换的话商品区会被挤成购物车那么窄，缩略图上根本看不出来；
    ///   · "宽度锁死"要读列宽是固定像素还是星号；
    ///   · "那条竖线删干净了"要数视觉树里的 GridSplitter 个数（必须是 0）；
    ///   · 菜单会不会跑出窗口，要读它的 Canvas 坐标；
    ///   · 悬浮块"最小化才亮"是个时序，截图只拍得到拍的那一瞬。
    /// </summary>
    private static string SelfCheck105()
    {
        var sb = new StringBuilder();
        sb.AppendLine("== V105 左右互换 / 快捷键条锁定 / 顶栏更多菜单 ==");

        // ---- ① 设置层：默认值 + 越界夹回 ----
        // 默认 false 是底线：老收银员升级完，界面不许自己翻个个儿
        sb.AppendLine("default.cartOnLeft=" + (new UiSettings().CartOnLeft ? "true" : "false"));

        var bad = new UiSettings { CtrlWidth = -50, SaleWidth = 99999 };
        bad.Normalize();
        sb.AppendLine("normalize.ctrl=" + bad.CtrlWidth.ToString("0"));
        sb.AppendLine("normalize.sale=" + bad.SaleWidth.ToString("0"));

        // ---- ② 界面层：两种模式下两栏的实际落位 ----
        MainWindow? mw = null;
        try
        {
            mw = new MainWindow();
            mw.Show();
            mw.UpdateLayout();
            Pump(mw);

            sb.AppendLine("default.panes=" + mw.ShotPaneText);
            sb.AppendLine("default.menu_items=" + mw.ShotTopMenuItemsText);
            sb.AppendLine("default.topmenu_inside=" + (mw.ShotTopMenuInside ? "true" : "false") + "(没展开时为 false，正常)");

            mw.ShotOpenTopMenu();
            Pump(mw);
            sb.AppendLine("open.topmenu_visible=" + (mw.ShotPaneText.Contains("topMenu=Visible") ? "true" : "false"));
            sb.AppendLine("open.topmenu_inside=" + (mw.ShotTopMenuInside ? "true" : "false"));

            mw.ShotCartLeftLayout();       // 内部会顺手把菜单收起来
            Pump(mw);
            sb.AppendLine("swap.panes=" + mw.ShotPaneText);

            mw.ShotCartRightLayout();
            Pump(mw);
            sb.AppendLine("back.panes=" + mw.ShotPaneText);

            // ---- ③ 悬浮块：只有最小化时才亮 ----
            sb.AppendLine("float.before_minimize=" + (mw.ShotFloatVisible ? "true" : "false"));
            mw.ShotMinimize();
            mw.UpdateLayout();
            Pump(mw);
            sb.AppendLine("float.after_minimize=" + (mw.ShotFloatVisible ? "true" : "false"));
            mw.ShotRestore();
            Pump(mw);
            sb.AppendLine("float.after_restore=" + (mw.ShotFloatVisible ? "true" : "false"));
        }
        catch (Exception ex)
        {
            sb.AppendLine("main.error=" + ex.Message);
        }
        finally
        {
            // ⚠️ 一定要用 ShotForceClose：普通 Close 会被 v88 的退出确认拦下 ——
            //    截图进程里没人去点那个确认框，窗口就挂在那儿了。
            try { mw?.ShotForceClose(); } catch { }
        }

        return sb.ToString();
    }

    /// <summary>把 UI 队列跑干净（布局/绑定都落定）再读窗口尺寸，免得读到中间态。</summary>
    private static void Pump(Window w)
    {
        try
        {
            w.UpdateLayout();
            w.Dispatcher.Invoke(() => { }, System.Windows.Threading.DispatcherPriority.ApplicationIdle);
            w.UpdateLayout();
        }
        catch
        {
            // 读不到就后面自己判断，不抛
        }
    }

    /// <summary>
    /// v107 自检：这一批改的全是"点下去之后会变成什么"和"某个控件还在不在"，
    /// 截图只能证明"长这样了"，证明不了"点退格真的少一位 / 小数点只能有一个 /
    /// 交班窗里那条滚动条真没了"。所以把真代码跑一遍，写成文本交给校验脚本。
    ///
    /// v108 接着用这一段（改动是同一批 UI 的返工，另起一段只会把同一批断言抄两遍）：
    ///   ① 键盘只剩 4 行数字键（取消行删了）→ numpad.rows / keycount / height；
    ///   ② 弹窗缩高以后，右下角那排按钮还在窗口里 → *.okbtn 的 inside；
    ///   ③ 提示行平时是 Collapsed，不再吊着一段空白 → *.status。
    /// </summary>
    private static string SelfCheck107()
    {
        var sb = new StringBuilder();
        sb.AppendLine("=== v107 自检 ===");

        // ---------------- ② 查询框匹配规则（订单 / 小票尾号后四位） ----------------
        {
            var r = new MiLiCashier.Models.PaymentRecord
            {
                OrderNo = "MT20260922102241",
                TicketNo = "MT20260922102241",
                SplitGroup = "SP20260922001",
                TransactionId = "42026092210224188",
                MemberName = "张小明",
                Method = "微信",
            };
            sb.AppendLine("query.match.suffix4=" + RecordsWindow.MatchOrder(r, "2241"));     // 尾号后四位
            sb.AppendLine("query.match.mid=" + RecordsWindow.MatchOrder(r, "0922"));         // 中间一段
            sb.AppendLine("query.match.full=" + RecordsWindow.MatchOrder(r, "MT20260922102241"));
            sb.AppendLine("query.match.member=" + RecordsWindow.MatchOrder(r, "张小明"));
            sb.AppendLine("query.match.txn=" + RecordsWindow.MatchOrder(r, "224188"));
            sb.AppendLine("query.match.none=" + RecordsWindow.MatchOrder(r, "99999999"));
            sb.AppendLine("query.match.empty=" + RecordsWindow.MatchOrder(r, ""));          // 空关键词 = 全放行
        }

        // ---------------- ③ 交班对账窗里还有没有滚动条 ----------------
        //   需求方要「不要上下滑动」= 整棵树里不许再有 ScrollViewer。
        //   ⚠️ 这条只能读控件树：截图上看不出来"有没有滚动条"（内容刚好放下时它本来就不显示，
        //     换台机器/换套主题字号一变就又冒出来）。
        //   ⚠️ 每个 TextBox 的模板里都自带一个 ScrollViewer（PART_ContentHost），那不是滚动条 ——
        //     所以要按 TemplatedParent 把 TextBox 内部那个排除掉，否则永远数出 2 个（两个输入框）。
        try
        {
            var sd = new ShiftDialog();
            sd.Show();
            sd.UpdateLayout();
            sb.AppendLine("shift.body_scrollviewers=" + CountBodyScrollViewers(sd));
            sb.AppendLine("shift.textboxes=" + CountTextBoxes(sd));
            sb.AppendLine("shift.window.height=" + (int)sd.Height);
            sd.Close();

            // ④ 盲交（v1.0.78）：没「交班对账」权限时金额是不是真打码了。
            //    期望 shift.blind=••••|••••|  —— 销售 / 应交打码，差异那格必须是空的。
            var bd = new ShiftDialog();
            bd.SetBlind(true);
            bd.ShotFillSample();
            bd.Show();
            bd.UpdateLayout();
            sb.AppendLine("shift.blind=" + bd.ShotBlindState);
            bd.Close();
        }
        catch (Exception ex)
        {
            sb.AppendLine("shift.body_scrollviewers=ERR " + ex.GetType().Name);
        }

        // ---------------- ④ 弹窗布局回归（虚拟键盘已整窗移除，v1.0.105） ----------------
        //   虚拟键盘（各弹窗内嵌的 + 顶栏图标唤起的全局浮动窗）在 v1.0.105 全部删除：
        //   它在登录页/收银设置里乱弹、输入不生效、还关不掉（需求方 2026-10-15）。
        //   弹窗里不再有键盘占位，这里只保留「各弹窗的按钮/提示行仍完整在窗口内」这类布局回归检查。
        try
        {
            var ni = new NumInputDialog(NumInputKind.Qty, "自检样例", 2m);
            ni.Show();
            ni.UpdateLayout();
            Pump(ni);
            // v108：缩窗后右下角那排按钮必须还在窗口里（Auto 行加起来超了就会被顶出可视区，
            // 而这种"按钮跑窗口外面"在截图上是直接消失，看着像"按钮忘了做"）。
            sb.AppendLine("pad.numinput.okbtn=" + BottomMetrics(ni, ni.OkBtn));
            // v108：提示行平时必须是 Collapsed（不是 Hidden —— Hidden 照样占着那 44px）
            sb.AppendLine("pad.numinput.status=" + ni.StatusText.Visibility);
            ni.Close();
        }
        catch (Exception ex)
        {
            sb.AppendLine("pad.numinput=ERR " + ex.GetType().Name);
        }

        try
        {
            var md = new MemberDialog();
            md.Show();
            md.UpdateLayout();
            Pump(md);
            sb.AppendLine("pad.member.okbtn=" + BottomMetrics(md, md.ConfirmBtn));
            md.Close();
        }
        catch (Exception ex)
        {
            sb.AppendLine("pad.member=ERR " + ex.GetType().Name);
        }

        try
        {
            var rc = new RechargeDialog(new MiLiCashier.Models.Member
            {
                CardNo = "8801234567890", Name = "张小明", Balance = 128.50m,
            });
            rc.Show();
            rc.UpdateLayout();
            Pump(rc);
            sb.AppendLine("pad.recharge.okbtn=" + BottomMetrics(rc, rc.RechargeBtn));
            sb.AppendLine("pad.recharge.status=" + rc.StatusText.Visibility);
            // 提示行**真出现**时按钮还在不在（缩窗的余量就是这么试出来的，见下面 ⑤）
            rc.StatusText.Text = "请输入正确的充值金额";
            rc.StatusText.Visibility = Visibility.Visible;
            rc.UpdateLayout();
            Pump(rc);
            sb.AppendLine("pad.recharge.status_on=" + BottomMetrics(rc, rc.RechargeBtn));
            rc.Close();
        }
        catch (Exception ex)
        {
            sb.AppendLine("pad.recharge=ERR " + ex.GetType().Name);
        }

        try
        {
            var rq = new RecordsWindow();
            rq.Show();
            rq.UpdateLayout();
            Pump(rq);
            rq.ShotFillSampleAndQuery("2241");
            Pump(rq);
            rq.Close();
        }
        catch (Exception ex)
        {
            sb.AppendLine("pad.records=ERR " + ex.GetType().Name);
        }

        try
        {
            var lw = new CashierLogWindow();
            lw.Show();
            lw.UpdateLayout();
            Pump(lw);
            lw.ShotShowQuery("2241");
            Pump(lw);
            lw.Close();
        }
        catch (Exception ex)
        {
            sb.AppendLine("pad.logs=ERR " + ex.GetType().Name);
        }

        // ---------------- ⑤ 提示行冒出来的时候，窗口还装得下吗（v108） ----------------
        //   v108 把 StatusText 改成"有话说才占位"，省下的那 44px 让窗口能收紧；
        //   但省出来的余量到底够不够，不能拍脑袋 —— 要拿**内容最高的那个窗**试：
        //   折扣类（快捷值 6 个、必然换行 + 提示语最长）就是最高的一档。
        //   判据还是 okbtn 的 inside：Auto 行加起来超过窗高，右下角按钮就被顶出可视区，
        //   而截图上那就是"按钮不见了"，极易被当成"忘了做"。
        //   ⚠️ 这条和上面「平时 Collapsed」是一对：一个管常态不浪费地方，一个管出事时别丢按钮。
        try
        {
            var nd = new NumInputDialog(NumInputKind.Discount, "自检样例", 2m);
            nd.Show();
            nd.UpdateLayout();
            Pump(nd);
            nd.StatusText.Text = "折扣百分比要在 0 ~ 100 之间（100 = 不打折）";
            nd.StatusText.Visibility = Visibility.Visible;
            nd.UpdateLayout();
            Pump(nd);
            sb.AppendLine("pad.numinput.worst=" + BottomMetrics(nd, nd.OkBtn));
            nd.Close();
        }
        catch (Exception ex)
        {
            sb.AppendLine("pad.numinput.worst=ERR " + ex.GetType().Name);
        }

        return sb.ToString();
    }

    /// <summary>
    /// v110 自检：工作台「商品建档 / 调价 / 出入库报损 / 收支」四个新入口，以及它们背后
    /// 那一摊「截图拍不出来」的东西：后台字典（字段管理）本机读到了什么、语音开关与 TTS 能力、
    /// 三个新弹窗只填不存的自检读数、工作台四入口真的在不在且可用、待上传队列读数、
    /// 新表（AppDb）建出来了没。全部跑真代码写成文本，交给 _v102_check.py 逐行断言。
    /// </summary>
    private static string SelfCheck110(MainWindow m1)
    {
        var sb = new StringBuilder();
        sb.AppendLine("=== v110 工作台新入口自检 ===");

        // ---------------- ① 后台字典（字段管理）本机可读到什么 ----------------
        //   这些下拉项在后台「字段管理」可配，本机缓存一份、离线有兜底。截图模式不连后台，
        //   读到的要么是缓存要么是兜底 —— 但「卖废品 / 电费 / 报损」是兜底里必有的，
        //   一眼就能看出字典机制没断。
        sb.AppendLine("== 字段管理 DictStore ==");
        var inc = MiLiCashier.Data.DictStore.Income();
        var exp = MiLiCashier.Data.DictStore.Expense();
        var stk = MiLiCashier.Data.DictStore.StockBiz();
        sb.AppendLine("dict.income.count=" + inc.Count);
        sb.AppendLine("dict.income=" + string.Join(",", inc));
        sb.AppendLine("dict.expense.count=" + exp.Count);
        sb.AppendLine("dict.expense=" + string.Join(",", exp));
        sb.AppendLine("dict.stockbiz.count=" + stk.Count);
        sb.AppendLine("dict.stockbiz=" + string.Join(",", stk));
        sb.AppendLine("dict.ver=" + (MiLiCashier.Data.DictStore.Ver().Length == 0 ? "(空/未连后台)" : MiLiCashier.Data.DictStore.Ver()));

        // ---------------- ② 语音开关与 TTS 能力 ----------------
        sb.AppendLine("== 语音 Voice ==");
        sb.AppendLine(MiLiCashier.Voice.Describe());                              // voice.add=... settle=... tts=...
        sb.AppendLine("voice.add_sound_on=" + MiLiCashier.Voice.AddSoundOn);     // 设置页开关
        sb.AppendLine("voice.settle_speech_on=" + MiLiCashier.Voice.SettleSpeechOn);

        // ---------------- ③ 三个新弹窗的自检读数（只填界面，不落库、不发请求） ----------------
        sb.AppendLine("== 弹窗摆拍读数（ShotFill，不保存） ==");
        try
        {
            var rp = new RepriceDialog(); rp.Show(); rp.UpdateLayout();
            rp.ShotFill(); rp.UpdateLayout();
            sb.AppendLine("reprice.read=" + rp.ShotRead());
            rp.Close();
        }
        catch (Exception ex) { sb.AppendLine("reprice.read=ERR " + ex.GetType().Name); }

        try
        {
            var sbz = new StockBizDialog(); sbz.Show(); sbz.UpdateLayout();
            sbz.ShotFill(); sbz.UpdateLayout();
            sb.AppendLine("stockbiz.read=" + sbz.ShotRead());
            sbz.Close();
        }
        catch (Exception ex) { sb.AppendLine("stockbiz.read=ERR " + ex.GetType().Name); }

        try
        {
            var fd = new FinanceDialog(); fd.Show(); fd.UpdateLayout();
            fd.ShotFill(); fd.UpdateLayout();
            sb.AppendLine("finance.read=" + fd.ShotRead());
            fd.Close();
        }
        catch (Exception ex) { sb.AppendLine("finance.read=ERR " + ex.GetType().Name); }

        // ---------------- ④ 工作台四个新入口真的在不在、可见且可用 ----------------
        //   它们都在工作台浮层里（默认收起），先把浮层展开再读（读自己的 Visibility 没意义，
        //   必须考虑祖先，用 IsVisible）。读完后把浮层收起来复原。
        sb.AppendLine("== 工作台四入口 ==");
        try
        {
            m1.ShotShowWorkPanel(); m1.UpdateLayout();
            var entries = new (string tag, System.Windows.Controls.Button btn)[]
            {
                ("CreateGoods", m1.CreateGoodsBtn),
                ("Reprice", m1.RepriceBtn),
                ("StockBiz", m1.StockBizBtn),
                ("Finance", m1.FinanceBtn),
            };
            foreach (var (tag, btn) in entries)
            {
                sb.AppendLine("entry." + tag + ".visible=" + (btn.IsVisible ? "true" : "false")
                    + " enabled=" + (btn.IsEnabled ? "true" : "false")
                    + " text=" + BtnText(btn));
            }
            m1.ShotHideWorkPanel();
        }
        catch (Exception ex) { sb.AppendLine("entry.error=" + ex.GetType().Name + ":" + ex.Message); }

        // ---------------- ⑤ 待上传队列读数 ----------------
        sb.AppendLine("== 待上传队列 BizUploader / BizStore ==");
        sb.AppendLine("uploader.configured=" + MiLiCashier.Data.BizUploader.Configured);
        var pend = MiLiCashier.Data.BizUploader.DescribePending();
        sb.AppendLine("uploader.pending=" + (pend.Length == 0 ? "(空)" : pend));
        sb.AppendLine("biz.stock_pending=" + MiLiCashier.Data.BizStore.StockPendingCount());
        sb.AppendLine("biz.finance_pending=" + MiLiCashier.Data.BizStore.FinancePendingCount());

        // ---------------- ⑥ 新表建出来了没（只读取，绝不写） ----------------
        //   AppDb 启动时 CREATE TABLE IF NOT EXISTS BizStock / BizFinance。截图模式下 SaveStock
        //   被护栏挡掉不落库，所以这里只读，证明表建成功、读得通。
        sb.AppendLine("== 新表 BizStore 读取（只读不写） ==");
        try
        {
            var sl = MiLiCashier.Data.BizStore.StockList(5);
            var fl = MiLiCashier.Data.BizStore.FinanceList(5);
            sb.AppendLine("biz.stock_list.count=" + sl.Count);
            sb.AppendLine("biz.finance_list.count=" + fl.Count);
        }
        catch (Exception ex)
        {
            sb.AppendLine("biz.list.error=" + ex.GetType().Name + ":" + ex.Message);
        }

        return sb.ToString();
    }

    /// <summary>从按钮的可视树里捞出文字（x:Name 指向的是 Button，文字在里面的 TextBlock）。</summary>
    private static string BtnText(System.Windows.Controls.Button b)
    {
        var parts = new System.Collections.Generic.List<string>();
        var stack = new System.Collections.Generic.Stack<System.Windows.DependencyObject>();
        stack.Push(b);
        while (stack.Count > 0)
        {
            var cur = stack.Pop();
            if (cur is System.Windows.Controls.TextBlock tb && !string.IsNullOrWhiteSpace(tb.Text))
                parts.Add(tb.Text.Trim());
            foreach (var child in System.Windows.LogicalTreeHelper.GetChildren(cur))
                if (child is System.Windows.DependencyObject d) stack.Push(d);
        }
        return string.Join("", parts);
    }

    /// <summary>读弹窗里那个数字键盘的落位（v107 自检用）。
    /// 返回 visible / y / h / w / 窗高 / inside —— inside=false 表示键盘被挤到窗口外面了，
    /// 那它在截图上就是"不存在"（渲染不到），像素断言会误报成"键盘没做出来"。</summary>
    /// <summary>读一个控件相对窗口的落位（v108 缩窗后自检用）。
    /// 窗口固定高度 + 一堆 Auto 行，只要 Auto 行加起来超过了窗口高，最后那行就会被顶出去 ——
    /// 在截图上表现为「按钮不见了」，极易被当成"忘了做"。所以坐标必须读出来钉住。</summary>
    private static string BottomMetrics(Window w, System.Windows.FrameworkElement el)
    {
        try
        {
            var v = el.TransformToAncestor(w).Transform(new System.Windows.Point(0, 0));
            var bottom = v.Y + el.ActualHeight;
            return string.Format("y={0:0} h={1:0} win={2:0} inside={3}",
                v.Y, el.ActualHeight, w.ActualHeight,
                v.Y >= -0.5 && bottom <= w.ActualHeight + 0.5);
        }
        catch (Exception ex)
        {
            return "ERR " + ex.GetType().Name;
        }
    }

    /// <summary>数一遍控件树里的「页面级」ScrollViewer（v107 交班窗自检用）。</summary>
    /// TextBox 模板内部那个 PART_ContentHost 不算 —— 它不是滚动条，是输入框自己的一部分。</summary>
    private static int CountBodyScrollViewers(DependencyObject root)
    {
        var n = root is System.Windows.Controls.ScrollViewer sv
                && sv.TemplatedParent is not System.Windows.Controls.TextBox ? 1 : 0;
        var c = VisualTreeHelper.GetChildrenCount(root);
        for (var i = 0; i < c; i++) n += CountBodyScrollViewers(VisualTreeHelper.GetChild(root, i));
        return n;
    }

    /// <summary>数一遍控件树里有几个 TextBox（上面那条排除规则的依据，写进自检方便对照）。</summary>
    private static int CountTextBoxes(DependencyObject root)
    {
        var n = root is System.Windows.Controls.TextBox ? 1 : 0;
        var c = VisualTreeHelper.GetChildrenCount(root);
        for (var i = 0; i < c; i++) n += CountTextBoxes(VisualTreeHelper.GetChild(root, i));
        return n;
    }

    /// <summary>付款方式的中文名（自检文本里可读一点）。</summary>
    private static string MethodCn(MiLiCashier.Payments.PayMethod m) => m switch
    {
        MiLiCashier.Payments.PayMethod.Cash      => "现金",
        MiLiCashier.Payments.PayMethod.Aggregate => "巨彩付",
        MiLiCashier.Payments.PayMethod.WeChat    => "微信",
        MiLiCashier.Payments.PayMethod.AliPay    => "支付宝",
        MiLiCashier.Payments.PayMethod.UnionPay  => "银联云闪付",
        MiLiCashier.Payments.PayMethod.Balance   => "会员余额",
        _ => m.ToString(),
    };

    /// <summary>窗口在 z 序里的位置（0 = 最上层）。</summary>
    private static int ZIndexOf(IntPtr hwnd)
    {
        int i = 0;
        for (var w = GetTopWindow(IntPtr.Zero); w != IntPtr.Zero; w = GetWindow(w, GwHwndNext), i++)
            if (w == hwnd) return i;
        return -1;
    }

    // ---------------- 真实鼠标点击 + 命中判定（自检专用） ----------------

    private const uint GaRoot = 2;
    private const uint MouseLeftDown = 0x0002;
    private const uint MouseLeftUp = 0x0004;
    private const uint GwHwndNext = 2;
    private const int GwlExStyle = -20;
    private const uint SwpNoSize = 0x0001;
    private const uint SwpNoMove = 0x0002;
    private static readonly IntPtr HwndTopmost = new(-1);

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int X; public int Y; }

    [DllImport("user32.dll")] private static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] private static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] private static extern void mouse_event(uint flags, uint dx, uint dy, uint data, IntPtr extra);
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern IntPtr GetTopWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
    [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextW(IntPtr hwnd, StringBuilder s, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassNameW(IntPtr hwnd, StringBuilder s, int max);

    /// <summary>屏幕坐标上站着的顶层窗口句柄。</summary>
    private static IntPtr WinAt(int x, int y)
        => GetAncestor(WindowFromPoint(new POINT { X = x, Y = y }), GaRoot);

    /// <summary>该坐标上站的是不是这几个窗口之一（安全护栏：不是就绝不真按）。</summary>
    private static bool IsOurs(int x, int y, params IntPtr[] mine)
    {
        var at = WinAt(x, y);
        foreach (var h in mine) if (h != IntPtr.Zero && h == at) return true;
        return false;
    }

    /// <summary>在屏幕坐标处真按一下左键（down/up 分两段，中间让 UI 线程转一圈）。</summary>
    private static async Task ClickAt(int x, int y)
    {
        SetCursorPos(x, y);
        await Task.Delay(100);
        mouse_event(MouseLeftDown, 0, 0, 0, IntPtr.Zero);
        await Task.Delay(60);
        mouse_event(MouseLeftUp, 0, 0, 0, IntPtr.Zero);
    }

    private static string HwndText(IntPtr h)
    {
        if (h == IntPtr.Zero) return "(none)";
        var t = new StringBuilder(256);
        GetWindowTextW(h, t, t.Capacity);
        var s = t.ToString();
        return s.Length == 0 ? "(无标题)" : s;
    }

    private static string HwndClass(IntPtr h)
    {
        if (h == IntPtr.Zero) return "(none)";
        var t = new StringBuilder(256);
        GetClassNameW(h, t, t.Capacity);
        return t.ToString();
    }

    /// <summary>把一个窗口/元素渲染成 PNG（不依赖 DWM，任何环境都能出图）。</summary>
    private static void SaveVisual(FrameworkElement el, string path)
    {
        var w = (int)Math.Ceiling(el.ActualWidth);
        var h = (int)Math.Ceiling(el.ActualHeight);
        if (w <= 0 || h <= 0) return;

        var rtb = new RenderTargetBitmap(w, h, 96, 96, PixelFormats.Pbgra32);
        rtb.Render(el);

        var enc = new PngBitmapEncoder();
        enc.Frames.Add(BitmapFrame.Create(rtb));
        using var fs = File.Create(path);
        enc.Save(fs);
    }

    /// <summary>
    /// 截图专用：现画一张「样例广告图」（真机上的广告图由后台下发，这里只为让副屏的广告位有东西看）。
    /// 不入视觉树 —— Measure/Arrange 之后直接渲染，是 RenderTargetBitmap 的标准用法。
    /// </summary>
    private static void ShotWriteSampleAd(string path)
    {
        var root = new System.Windows.Controls.Grid { Width = 1120, Height = 660 };
        root.Background = new System.Windows.Media.LinearGradientBrush(
            (Color)ColorConverter.ConvertFromString("#FF8A3D"),
            (Color)ColorConverter.ConvertFromString("#E85D04"), 35);

        var txt = new System.Windows.Controls.StackPanel { HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        txt.Children.Add(new System.Windows.Controls.TextBlock
        {
            Text = "米粒生活超市",
            FontSize = 96, FontWeight = FontWeights.Bold, Foreground = Brushes.White,
            HorizontalAlignment = HorizontalAlignment.Center,
        });
        txt.Children.Add(new System.Windows.Controls.TextBlock
        {
            Text = "新鲜 · 实惠 · 就在楼下",
            FontSize = 40, Foreground = new SolidColorBrush(Color.FromArgb(0xE6, 0xFF, 0xFF, 0xFF)),
            Margin = new Thickness(0, 26, 0, 0), HorizontalAlignment = HorizontalAlignment.Center,
        });
        root.Children.Add(txt);

        root.Measure(new Size(1120, 660));
        root.Arrange(new Rect(0, 0, 1120, 660));
        SaveVisual(root, path);
    }

    /// <summary>
    /// ★ 截图模式（--shot=）标志（v1.0.77 修）。
    ///
    /// 为什么必须有：截图流程会 new 多个 MainWindow（30 号购物车会员卡、61 号商品区搜索）
    /// 拍完就 Close —— 而真实 MainWindow.Window_Closing 会拦下没确认退出的关闭并弹
    /// 「结束营业」确认窗（ExitDialog.ShowDialog）。截图流程里没人点它 → 模态泵永远挂着，
    /// 整个出图流程卡死在 61/62 之间（2026-10-09 实测卡 30 分钟；上一版那次是需求方
    /// 手动把弹窗点了才续上 —— 目录里 61→62 两张图之间留了 7 分钟空档）。
    /// 置位后 Window_Closing 直接放行，主界面拍完即真关，不再弹确认。
    /// </summary>
    public static bool IsShotMode { get; private set; }

    // ---------------- 顾客副屏（客显，v1.0.66，需求方 2026-10-08） ----------------
    //
    // 一块独立的窗口，铺在第二块屏上，只给顾客看（本单明细 / 广告图 / 猜您喜欢 / 广告语）。
    // 三条规矩：
    //   ① **单屏静默**：这台机只有一块屏（或没开「启用双屏」）就什么都不做，不弹窗不报错；
    //   ② 它抢不到主屏的焦点（ShowActivated=False），收银员该干嘛干嘛；
    //   ③ 设置里改配色/会员条/推荐开关，**不用重启**，见 RefreshCustomerScreen。

    private static CustomerScreenWindow? _custScreen;

    /// <summary>拿已经建好的那个副屏窗（没有就是 null）。</summary>
    internal static CustomerScreenWindow? PeekCustomerScreen => _custScreen;

    /// <summary>
    /// 登录成功、主界面出来后调一次：开了「启用双屏」且确实有第二块屏，就把副屏铺上去。
    /// 任何一步不满足都**安静地什么都不做**（需求方确认：单屏机不显示副屏）。
    /// </summary>
    internal static void StartCustomerScreen(MainWindow main, UiSettings? ui = null)
    {
        try
        {
            if (_custScreen != null) return;

            ui ??= MiLiCashier.UiSettings.Load();
            if (!ui.DualScreenOn) return;
            if (CustomerScreenWindow.PickSecondaryScreen() == null) return;   // 单屏：静默不显示

            MiLiCashier.Data.ScreenAdStore.LoadCache();   // 先用本机缓存把内容垫上（不等联网）
            var w = new CustomerScreenWindow(main, ui);
            w.Show();
            _custScreen = w;
        }
        catch
        {
            // 副屏起不来绝不能连累收银主流程
            _custScreen = null;
        }
    }

    /// <summary>主界面关了 / 程序退出：把副屏一起收掉。</summary>
    internal static void StopCustomerScreen()
    {
        try { _custScreen?.Close(); } catch { }
        _custScreen = null;
    }

    /// <summary>设置里改了副屏相关项：已经开着的副屏**即时**跟着变（配色 / 会员条 / 推荐开关）。</summary>
    internal static void RefreshCustomerScreen(UiSettings? ui = null)
    {
        try
        {
            if (_custScreen == null) return;
            _custScreen.ApplySettings(ui ?? MiLiCashier.UiSettings.Load());
        }
        catch { }
    }

    /// <summary>
    /// 把副屏拉到「设置说的那个状态」—— 设置窗保存后调一次就够。
    ///   没开 → 收掉；开了但没在跑 → 起一块；一直在跑 → 只刷配色/显隐（不重启窗口，免得顾客眼前的屏闪一下）。
    /// 单屏机上「开了」也不会起（StartCustomerScreen 自己会判），不弹窗不报错。
    /// </summary>
    internal static void SyncCustomerScreen(MainWindow? main, UiSettings? ui = null)
    {
        try
        {
            ui ??= MiLiCashier.UiSettings.Load();

            if (!ui.DualScreenOn) { StopCustomerScreen(); return; }
            if (_custScreen == null) { if (main != null) StartCustomerScreen(main, ui); }
            else RefreshCustomerScreen(ui);
        }
        catch { }
    }
}
