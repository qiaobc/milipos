using System;
using System.Windows;
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 升级提示（v85 / 1.0.02；v1.7.4 改自动升级）。
///
/// 三个选择（需求方定的：可以手动不升级）：
///   · 立即升级 —— 没下好就先下载（带进度条），下载好静默安装，装完自动重新打开收银台；
///   · 暂不升级 —— 包留着，下次打开还提示（默认焦点，Esc 也走这条）；
///   · 忽略此版本 —— 记住版本号，这个版本不再提示、也不再静默下载。
/// 另有「以后有新版本自动升级，不再询问」勾选：勾上后启动直接静默升级，不再弹本窗。
/// </summary>
public partial class UpdateDialog : Window
{
    private readonly UpdateInfo _info;
    private bool _busy;

    /// <summary>true = 安装程序已接管，App 启动流程应就此打住（本进程退出）。</summary>
    public bool QuitForUpdate { get; private set; }

    public UpdateDialog(UpdateInfo info)
    {
        InitializeComponent();
        _info = info;

        TitleText.Text = "发现新版本 " + info.Version;
        SubText.Text = info.SizeText.Length > 0
            ? "当前版本 " + LoginConfig.ClientVersion + " · " + info.SizeText
              + (info.DownloadedAt.Length > 0 ? " · 已于 " + info.DownloadedAt + " 自动下载完成" : "")
            : "当前版本 " + LoginConfig.ClientVersion;
        NotesText.Text = string.IsNullOrWhiteSpace(info.Notes) ? "（没写更新说明）" : info.Notes.Trim();

        // 勾选状态沿用上次的选择
        ChkAlways.IsChecked = (AppConfig.Update ?? new UpdatePref()).AutoUpdate;

        // 服务器上没包（只填了网盘）：给网盘信息，不给「立即升级」
        if (!info.HasFile && !string.IsNullOrWhiteSpace(info.DiskUrl))
        {
            PanDisk.Visibility = Visibility.Visible;
            DiskUrlText.Text = "链接：" + info.DiskUrl;
            DiskPwdText.Text = info.DiskPwd.Length > 0 ? "提取码：" + info.DiskPwd : "";
            BtnNow.Visibility = Visibility.Collapsed;
            BtnLater.Content = "关 闭";
            AlwaysBox.Visibility = Visibility.Collapsed;
        }
        else if (!info.HasFile)
        {
            NotesText.Text += "\n\n（安装包文件已不在服务器上，请联系管理员重新上传。）";
            BtnNow.Visibility = Visibility.Collapsed;
            BtnLater.Content = "关 闭";
            AlwaysBox.Visibility = Visibility.Collapsed;
        }
        else
        {
            BtnLater.Focus();
        }
    }

    private async void BtnNow_Click(object sender, RoutedEventArgs e)
    {
        if (_busy) return;
        _busy = true;
        BtnNow.IsEnabled = false;
        BtnLater.IsEnabled = false;
        BtnIgnore.IsEnabled = false;

        try
        {
            // 勾了「不再询问」就记下来（点哪个按钮都算这次的选择）
            if (ChkAlways.IsChecked == true && !(AppConfig.Update ?? new UpdatePref()).AutoUpdate)
                AppConfig.SaveAutoUpdate(true);

            // 1) 包还没落盘：先下载（带进度）
            if (string.IsNullOrWhiteSpace(_info.FilePath) || !System.IO.File.Exists(_info.FilePath))
            {
                DownloadBox.Visibility = Visibility.Visible;
                DownloadText.Text = "正在下载升级包…";
                DownloadBar.Value = 0;

                var progress = new Progress<double>(p =>
                {
                    DownloadBar.Value = p * 100;
                    DownloadText.Text = "正在下载升级包… " + (int)(p * 100) + "%";
                });

                var path = await UpdateService.DownloadAsync(_info, progress);
                if (string.IsNullOrWhiteSpace(path))
                {
                    DownloadText.Text = "下载失败：" + (UpdateService.LastError.Length > 0 ? UpdateService.LastError : "网络不通");
                    DownloadBox.Visibility = Visibility.Collapsed;
                    MessageBox.Show(this,
                        "升级包下载失败：" + (UpdateService.LastError.Length > 0 ? UpdateService.LastError : "网络不通")
                        + "\n\n可以稍后重试，或联系管理员手动安装。",
                        "升级", MessageBoxButton.OK, MessageBoxImage.Warning);
                    return;
                }
                _info.FilePath = path;
                DownloadText.Text = "下载完成，正在安装…";
            }

            // 2) 静默安装 + 装完自动拉起新版本
            if (!UpdateService.InstallAndRestart(_info))
            {
                MessageBox.Show(this,
                    "启动安装程序失败：" + UpdateService.LastError
                    + "\n\n可以手动双击安装包：" + _info.FilePath,
                    "升级", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }

            QuitForUpdate = true;
            Close();
        }
        finally
        {
            _busy = false;
            BtnNow.IsEnabled = true;
            BtnLater.IsEnabled = true;
            BtnIgnore.IsEnabled = true;
        }
    }

    private void BtnLater_Click(object sender, RoutedEventArgs e)
    {
        if (_busy) return;   // 下载中不许点掉，避免半截状态
        // 包留着，下次打开还提示
        if (ChkAlways.IsChecked == true && !(AppConfig.Update ?? new UpdatePref()).AutoUpdate)
            AppConfig.SaveAutoUpdate(true);
        Close();
    }

    private void BtnIgnore_Click(object sender, RoutedEventArgs e)
    {
        if (_busy) return;
        AppConfig.SaveIgnoredVersion(_info.Version);
        Close();
    }

    /// <summary>截图模式（--shotupdate=）用：把「以后自动升级」勾上再拍一张，只动控件不写配置。</summary>
    internal void ShotCheckAlways() => ChkAlways.IsChecked = true;

    /// <summary>截图模式（--shotupdate=）用：摆出「正在下载 46%」的样子。</summary>
    internal void ShotShowDownloading(double ratio)
    {
        DownloadBox.Visibility = Visibility.Visible;
        DownloadText.Text = "正在下载升级包… " + (int)(ratio * 100) + "%";
        DownloadBar.Value = ratio * 100;
    }
}
