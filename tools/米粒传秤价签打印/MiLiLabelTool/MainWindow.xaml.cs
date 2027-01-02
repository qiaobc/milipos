using System;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using MiLiLabelTool.Services;
using MiLiLabelTool.Views;

namespace MiLiLabelTool;

public partial class MainWindow : Window
{
    private object? _current;
    private LabelPrintPage? _label;
    private ScalePage? _scale;
    private DesignerPage? _designer;
    private DevicePage? _device;
    private LogPage? _log;
    private SettingsPage? _setting;

    public static MainWindow? Instance { get; private set; }

    public MainWindow()
    {
        InitializeComponent();
        Instance = this;
        try
        {
            Store.Init();
        }
        catch (Exception ex)
        {
            MessageBox.Show("本机数据初始化失败：" + ex.Message, "提示", MessageBoxButton.OK, MessageBoxImage.Warning);
        }

        txtVersion.Text = "v" + (App.Version);
        txtStore.Text = Store.Get("store_name", "临沂旗舰店");
        txtUser.Text = Store.Get("user_name", Environment.UserName);
        txtDataDir.Text = "数据目录 " + Store.DataDir + "　·　SQLite 本机存储";
        Loaded += (_, _) =>
        {
            ShowPage(navLabel);
            // 后台「传秤 / 价签」按钮唤起：直接落到对应页并把调价单商品带出来
            if (!string.IsNullOrEmpty(App.PendingDoc))
            {
                var doc = App.PendingDoc;
                var mode = App.PendingMode == "label" ? "label" : "scale";
                Dispatcher.BeginInvoke(new Action(() => OpenDoc(doc, mode)));
            }

            // 后台连点「传秤/价签」时，第二个实例会把参数写到接力文件，这里定时取
            var handoff = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromMilliseconds(800) };
            handoff.Tick += (_, _) => App.ConsumeHandoff();
            handoff.Start();
        };
    }

    /// <summary>按调价单号打开对应工作页并取数（外部唤起 / 手动传参都用它）</summary>
    public async void OpenDoc(string no, string mode)
    {
        try
        {
            if (mode == "label")
            {
                ShowPage(navLabel);   // 保证价签页已创建并刷新
                var items = await ServerApi.DocItemsAsync(no);
                if (items == null) { Status($"调价单 {no} 取数失败，先到系统设置里点「测试连接」"); return; }
                _label?.ShowDocItems(items, no);
                Status($"价签打印：调价单 {no} 的 {items.Count} 款商品已选中");
            }
            else
            {
                ShowPage(navScale);
                if (_scale != null) await _scale.ImportDocAsync(no, replace: true);
                Status($"传秤：调价单 {no} 已带入");
            }
        }
        catch (Exception ex)
        {
            Status("唤起取数失败：" + ex.Message);
        }
    }

    /// <summary>截图模式：切到传秤页并把调价单商品取回来（返回可等待的任务）</summary>
    public System.Threading.Tasks.Task ImportDocForShot(string no)
    {
        ShowPage(navScale);
        return _scale != null ? (System.Threading.Tasks.Task)_scale.ImportDocAsync(no, replace: true) : System.Threading.Tasks.Task.CompletedTask;
    }

    /// <summary>截图模式：切到价签页并把调价单商品带进列表</summary>
    public async System.Threading.Tasks.Task ImportLabelForShot(string no)
    {
        ShowPage(navLabel);
        var items = await ServerApi.DocItemsAsync(no);
        if (items != null) _label?.ShowDocItems(items, no);
    }

    private void nav_Checked(object sender, RoutedEventArgs e)
    {
        if (!IsLoaded) return;
        ShowPage(sender as RadioButton);
    }

    private void btnSettings_Click(object sender, RoutedEventArgs e)
    {
        navSetting.IsChecked = true;
    }

    private void ShowPage(RadioButton? btn)
    {
        if (btn == null) return;
        object page;
        if (btn == navLabel)
            page = _label ??= new LabelPrintPage();
        else if (btn == navScale)
            page = _scale ??= new ScalePage();
        else if (btn == navDesigner)
            page = _designer ??= new DesignerPage();
        else if (btn == navDevice)
            page = _device ??= new DevicePage();
        else if (btn == navLog)
            page = _log ??= new LogPage();
        else
            page = _setting ??= new SettingsPage();

        // 每次进入重新读取本机数据，保证多页同步
        if (ReferenceEquals(page, _current)) return;
        _current = page;
        host.Content = page;
        if (page is IRefreshable r) r.Refresh();
        Status("已切换到：" + btn.Content);
    }

    public void Status(string text) => txtStatus.Text = text;

    public void ReloadStoreInfo()
    {
        txtStore.Text = Store.Get("store_name", "临沂旗舰店");
        txtUser.Text = Store.Get("user_name", Environment.UserName);
    }

    /// <summary>切到模板设计并打开指定模板</summary>
    public void OpenDesigner(string? templateId)
    {
        navDesigner.IsChecked = true;
        _designer ??= new DesignerPage();
        if (!ReferenceEquals(host.Content, _designer))
        {
            _current = _designer;
            host.Content = _designer;
            _designer.Refresh();
        }
        if (!string.IsNullOrEmpty(templateId)) _designer.LoadTemplateById(templateId);
    }

    public void NotifyTemplatesChanged() => _label?.Refresh();

    /// <summary>截图模式切换页面</summary>
    public void ShotSwitch(string key)
    {
        switch (key)
        {
            case "scale": navScale.IsChecked = true; break;
            case "scale2":
                navScale.IsChecked = true;
                _scale?.ShotFillAll();
                break;
            case "designer": navDesigner.IsChecked = true; break;
            case "designer2":
                navDesigner.IsChecked = true;
                _designer?.SelectFirst();
                break;
            case "device": navDevice.IsChecked = true; break;
            case "log": navLog.IsChecked = true; break;
            case "setting": navSetting.IsChecked = true; break;
            default: navLabel.IsChecked = true; break;
        }
    }
}

public interface IRefreshable
{
    void Refresh();
}

