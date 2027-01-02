using System;
using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using MiLiLabelTool.Services;

namespace MiLiLabelTool.Views
{
    public partial class SettingsPage : UserControl, IRefreshable
    {
        public SettingsPage()
        {
            InitializeComponent();
            Loaded += (_, _) => Refresh();
        }

        public void Refresh()
        {
            txtStore.Text = Store.Get("store_name", "临沂旗舰店");
            txtUser.Text = Store.Get("user_name", Environment.UserName);
            txtServer.Text = Store.Get("server_url", "");
            txtSrvUser.Text = Store.Get("server_user", "");
            txtSrvPwd.Password = Store.Get("server_pwd", "");
            txtNet.Text = Store.Get("label_printer_net", "192.168.1.88:9100");
            txtVer.Text = $"版本 {App.Version} · 数据文件 {Store.DbPath}";
        }

        private async void btnSync_Click(object sender, RoutedEventArgs e)
        {
            Store.Set("server_url", txtServer.Text.Trim().TrimEnd('/'));
            Store.Set("server_user", txtSrvUser.Text.Trim());
            if (!ServerApi.HasServer) { txtSyncTip.Text = "先填后台服务器地址"; return; }
            txtSyncTip.Text = "正在登录后台…";
            var err = await ServerApi.LoginAsync(txtSrvUser.Text.Trim(), txtSrvPwd.Password);
            if (err.Length > 0) { txtSyncTip.Text = err; return; }
            Store.Set("server_pwd", txtSrvPwd.Password);
            txtSyncTip.Text = "登录成功，正在拉生鲜商品…";
            try
            {
                var list = await ServerApi.FreshItemsAsync();
                if (list == null) { txtSyncTip.Text = "拉商品失败：接口没返回数据"; return; }
                Store.SaveProducts(list);
                txtSyncTip.Text = $"同步完成：{list.Count} 款生鲜商品已存本机（{Store.DbPath}）";
                MainWindow.Instance?.Status($"已从后台同步 {list.Count} 款生鲜商品");
            }
            catch (Exception ex) { txtSyncTip.Text = "同步失败：" + ex.Message; }
        }

        private void btnSave_Click(object sender, RoutedEventArgs e)
        {
            Store.Set("store_name", txtStore.Text.Trim());
            Store.Set("user_name", txtUser.Text.Trim());
            Store.Set("server_url", txtServer.Text.Trim().TrimEnd('/'));
            Store.Set("label_printer_net", txtNet.Text.Trim());
            MainWindow.Instance?.ReloadStoreInfo();
            MainWindow.Instance?.Status("设置已保存");
            txtTip.Text = "已保存";
        }

        private void btnOpenDir_Click(object sender, RoutedEventArgs e)
        {
            Directory.CreateDirectory(Store.DataDir);
            Process.Start(new ProcessStartInfo { FileName = Store.DataDir, UseShellExecute = true });
        }
    }
}
