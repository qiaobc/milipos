using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Threading;
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 「同步数据」（v111 新增）。
///
/// 需求方原话：「工作台同步商品，同步设置，合并一个同步数据。」
///
/// 为什么合并：原来工作台上是「同步商品」「同步设置」两个按钮，收银员点的时候
/// 从来分不清该点哪个、也记不住点过没点过 —— 结果就是"以为同步了其实只同步了一半"，
/// 现场表现为"付款方式少一个"或"新商品扫不出来"。合成一个按钮，一次把
/// **商品档案 + 收银设置 + 字段字典 + 消息通知** 全拉一遍，结果一句话说清。
///
/// ★ 同步是网络动作，**绝不能卡住收银界面**：全部丢到后台线程，主线程照常扫码收钱。
/// ★ 任何一项失败都不影响其它项，也不弹崩溃对话框 —— 失败那一句写进汇总里给人看。
/// </summary>
public static class SyncService
{
    /// <summary>
    /// 手动同步入口（主界面工作台「同步数据」与顶栏「同步设置」都走它）。
    /// </summary>
    public static void RunSyncData(Window owner, UiSettings ui)
    {
        try
        {
            var disp = owner?.Dispatcher ?? Application.Current?.Dispatcher;

            _ = Task.Run(() =>
            {
                var lines = new List<string>();
                var okCount = 0;
                var failCount = 0;

                // ① 收银设置（付款方式开关 / 巨彩付参数 / 品牌）
                try
                {
                    var cfg = CashierConfigStore.FetchOrCached();
                    if (cfg == null)
                    {
                        failCount++;
                        lines.Add("收银设置：没取到（检查网络 / 后端地址），沿用本机配置");
                    }
                    else
                    {
                        okCount++;
                        var m = cfg.Methods ?? new MethodSwitches();
                        var on = new List<string>();
                        if (m.WeChat) on.Add("微信");
                        if (m.AliPay) on.Add("支付宝");
                        if (m.UnionPay) on.Add("银联");
                        if (m.Aggregate) on.Add("巨彩付");
                        if (m.Balance) on.Add("会员余额");
                        if (m.Cash) on.Add("现金");
                        lines.Add("收银设置：已同步　可用方式 " + (on.Count == 0 ? "（后台全关，已兜底全开）" : string.Join(" / ", on)));
                    }
                }
                catch (Exception ex) { failCount++; lines.Add("收银设置：" + Short(ex.Message)); }

                // ② 商品档案
                try
                {
                    var r = ProductStore.Sync(true);
                    if (r.Ok) { okCount++; lines.Add("商品档案：" + r.Msg); }
                    else { failCount++; lines.Add("商品档案：" + r.Msg); }
                }
                catch (Exception ex) { failCount++; lines.Add("商品档案：" + Short(ex.Message)); }

                // ③ 字段字典（收支 / 出入库的类型下拉）
                try
                {
                    var d = DictStore.Refresh();
                    if (d.Ok) { okCount++; lines.Add("字段管理：" + d.Msg); }
                    else { failCount++; lines.Add("字段管理：" + (d.Msg.Length == 0 ? "未取到，沿用本机缓存" : d.Msg)); }
                }
                catch (Exception ex) { failCount++; lines.Add("字段管理：" + Short(ex.Message)); }

                // ④ 消息通知（铃铛红点）
                try
                {
                    var n = NoticeStore.Refresh();
                    if (n.Ok)
                    {
                        okCount++;
                        lines.Add("消息通知：" + (n.Unread > 0 ? $"{n.Unread} 条未读（点右上角铃铛查看）" : "暂无新通知"));
                    }
                    else { failCount++; lines.Add("消息通知：" + n.Msg); }
                }
                catch (Exception ex) { failCount++; lines.Add("消息通知：" + Short(ex.Message)); }

                // ⑤ 促销活动（v1.0.67）：本店此刻生效的促销清单
                try
                {
                    PromoStore.Refresh();
                    okCount++;
                    lines.Add("促销活动：" + (PromoStore.Bills.Count > 0
                        ? $"本店生效 {PromoStore.Bills.Count} 条"
                        : "暂无生效中的活动"));
                }
                catch (Exception ex) { failCount++; lines.Add("促销活动：" + Short(ex.Message)); }

                return (okCount, failCount, lines);
            }).ContinueWith(t =>
            {
                void Show()
                {
                    try
                    {
                        if (t.IsFaulted)
                        {
                            ConfirmDialog.Info(owner ?? Application.Current?.MainWindow,
                                "同步数据出错",
                                Short(t.Exception?.InnerException?.Message ?? ""),
                                "检查网络与后台地址后重试；收银不受影响，仍可用本机缓存继续收款。",
                                warn: true);
                            return;
                        }

                        var (ok, fail, lines) = t.Result;

                        // 让主界面把新配置/新商品落到位（刷新付款方式、重读商品）
                        try { (owner as MainWindow)?.AfterSyncData(); } catch { }

                        var head = fail == 0 ? "同步完成" : (ok == 0 ? "同步失败" : "部分同步成功");
                        ConfirmDialog.Info(owner ?? Application.Current?.MainWindow,
                            head,
                            string.Join(Environment.NewLine + Environment.NewLine, lines),
                            fail == 0
                                ? "付款方式与小票模板已按后台更新。"
                                : "有失败项：可稍后重试；收银不受影响。",
                            warn: fail != 0);
                    }
                    catch { }
                }

                if (disp != null) disp.BeginInvoke((Action)Show);
                else Show();
            }, TaskScheduler.Default);
        }
        catch (Exception ex)
        {
            FileLog.Device("同步数据失败", ex.Message);
            try
            {
                ConfirmDialog.Info(owner, "同步数据出错", Short(ex.Message),
                    "可稍后重试；收银不受影响。", warn: true);
            }
            catch { }
        }
    }

    /// <summary>启动时的静默同步：不弹窗、不打扰（任何失败都当没发生）。</summary>
    public static void RunSilent()
    {
        try
        {
            _ = Task.Run(() =>
            {
                // v1.0.20：先校正「门店归属 + 出货仓库」，订单上报才落到本店
                try { BackendActivator.HealStoreBinding(); } catch { }
                try { CashierConfigStore.FetchOrCached(); } catch { }
                try { ProductStore.Sync(false); } catch { }
                try { DictStore.RefreshQuiet(); } catch { }
                try { NoticeStore.RefreshQuiet(); } catch { }
            });
        }
        catch { }
    }

    private static string Short(string s)
    {
        var t = (s ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
        return t.Length <= 80 ? t : t.Substring(0, 80) + "…";
    }
}
