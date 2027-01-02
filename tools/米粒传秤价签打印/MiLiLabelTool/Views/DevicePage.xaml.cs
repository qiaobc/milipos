using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Sockets;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using MiLiLabelTool.Models;
using MiLiLabelTool.Services;

namespace MiLiLabelTool.Views
{
    public partial class DevicePage : UserControl, IRefreshable
    {
        private List<ScaleDevice> _devices = new();
        private ScaleDevice? _cur;
        private bool _suspend;

        public DevicePage()
        {
            InitializeComponent();
            Loaded += (_, _) =>
            {
                cbBaud.ItemsSource = new[] { "9600", "4800", "19200", "38400", "115200" };
                Refresh();
                txtCatalogue.Text = $"型号库：{ScaleCatalog.Brands.Count()} 个品牌 / {ScaleCatalog.All.Count} 个型号";
            };
        }

        public void Refresh()
        {
            _suspend = true;
            _devices = Store.LoadDevices();
            lstDevices.ItemsSource = null;
            lstDevices.ItemsSource = _devices;
            _suspend = false;
            if (_devices.Count > 0)
            {
                lstDevices.SelectedIndex = Math.Min(Math.Max(lstDevices.SelectedIndex, 0), _devices.Count - 1);
                FillForm(lstDevices.SelectedItem as ScaleDevice ?? _devices[0]);
            }
            else FillForm(null);
        }

        private void lstDevices_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (_suspend) return;
            if (lstDevices.SelectedItem is ScaleDevice d) FillForm(d);
        }

        private void FillForm(ScaleDevice? d)
        {
            _suspend = true;
            _cur = d;
            cbBrand.ItemsSource = ScaleCatalog.Brands.ToList();
            if (d == null)
            {
                txtName.Text = "";
                cbBrand.SelectedIndex = 0;
                FillModels();
                txtIp.Text = "192.168.1.200";
                txtPort.Text = "5002";
                cbCom.Text = "COM1";
                cbBaud.Text = "9600";
                txtStoreNo.Text = "1";
                rbNet.IsChecked = true;
                txtTest.Text = "";
            }
            else
            {
                txtName.Text = d.Name;
                cbBrand.SelectedItem = d.Brand;
                FillModels();
                cbModel.SelectedItem = d.Model;
                cbProtocol.Text = d.Protocol;
                txtIp.Text = d.Ip;
                txtPort.Text = d.Port.ToString();
                cbCom.Text = d.SerialPort;
                cbBaud.Text = d.BaudRate.ToString();
                txtStoreNo.Text = d.StoreNo.ToString();
                rbNet.IsChecked = d.Comm != "串口";
                rbSerial.IsChecked = d.Comm == "串口";
                txtTest.Text = d.LastTest;
                var cat = ScaleCatalog.Find(d.Brand, d.Model);
                txtModelNote.Text = cat == null ? "" : $"【{cat.Level}】{cat.Note}";
            }
            netPanel.Visibility = rbNet.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
            serialPanel.Visibility = rbSerial.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
            _suspend = false;
        }

        private void FillModels()
        {
            var brand = cbBrand.SelectedItem?.ToString() ?? "大华";
            var models = ScaleCatalog.ByBrand(brand).Select(m => m.Model).ToList();
            cbModel.ItemsSource = models;
            if (models.Count > 0) cbModel.SelectedIndex = 0;
        }

        private void cbBrand_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (_suspend) return;
            FillModels();
        }

        private void cbModel_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (_suspend) return;
            var brand = cbBrand.SelectedItem?.ToString() ?? "";
            var model = cbModel.SelectedItem?.ToString() ?? "";
            var m = ScaleCatalog.Find(brand, model);
            if (m == null) return;
            cbProtocol.Text = m.Protocol;
            txtModelNote.Text = $"【{m.Level}】{m.Note}";
            if (m.Comm == "串口") { rbSerial.IsChecked = true; }
            else { rbNet.IsChecked = true; if (m.DefaultPort > 0) txtPort.Text = m.DefaultPort.ToString(); }
            netPanel.Visibility = rbNet.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
            serialPanel.Visibility = rbSerial.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
        }

        private void rbComm_Checked(object sender, RoutedEventArgs e)
        {
            if (netPanel == null || serialPanel == null) return;
            netPanel.Visibility = rbNet.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
            serialPanel.Visibility = rbSerial.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
        }

        private void btnAdd_Click(object sender, RoutedEventArgs e)
        {
            var d = new ScaleDevice { Name = $"{(lstDevices.Items.Count + 1)}号秤 · 未命名区域" };
            _devices.Add(d);
            Store.SaveDevice(d);
            Refresh();
            lstDevices.SelectedItem = _devices.FirstOrDefault(x => x.Id == d.Id);
            txtName.Focus();
            txtName.SelectAll();
        }

        private void btnDelete_Click(object sender, RoutedEventArgs e)
        {
            if (_cur == null) return;
            if (MessageBox.Show($"确定删除「{_cur.Name}」？", "删除", MessageBoxButton.YesNo, MessageBoxImage.Question) != MessageBoxResult.Yes) return;
            Store.DeleteDevice(_cur.Id);
            Refresh();
        }

        private ScaleDevice Collect()
        {
            var brand = cbBrand.SelectedItem?.ToString() ?? "";
            var model = cbModel.SelectedItem?.ToString() ?? cbModel.Text;
            var d = _cur?.Clone() ?? new ScaleDevice();
            d.Name = txtName.Text.Trim();
            d.Brand = brand;
            d.Model = model;
            d.Protocol = cbProtocol.Text.Trim();
            d.Comm = rbSerial.IsChecked == true ? "串口" : "网口";
            d.Ip = txtIp.Text.Trim();
            d.Port = int.TryParse(txtPort.Text, out var p) ? p : 5002;
            d.SerialPort = cbCom.Text.Trim();
            d.BaudRate = int.TryParse(cbBaud.Text, out var b) ? b : 9600;
            d.StoreNo = int.TryParse(txtStoreNo.Text, out var s) ? s : 1;
            return d;
        }

        private void btnSave_Click(object sender, RoutedEventArgs e)
        {
            if (string.IsNullOrWhiteSpace(txtName.Text)) { MessageBox.Show("先填秤位名称，例如「1号秤 · 水果区」"); txtName.Focus(); return; }
            var d = Collect();
            Store.SaveDevice(d);
            Refresh();
            lstDevices.SelectedItem = _devices.FirstOrDefault(x => x.Id == d.Id);
            MainWindow.Instance?.Status($"已保存电子秤：{d.Name}（{d.Brand} {d.Model}）");
        }

        private async void btnTest_Click(object sender, RoutedEventArgs e)
        {
            var d = Collect();
            txtTest.Text = "测试中…";
            btnTest.IsEnabled = false;
            try
            {
                if (d.Comm == "串口")
                {
                    var ports = System.IO.Ports.SerialPort.GetPortNames();
                    txtTest.Text = ports.Contains(d.SerialPort)
                        ? $"串口 {d.SerialPort} 存在，可用"
                        : $"未找到串口 {d.SerialPort}，本机现有：{string.Join("、", ports)}";
                    return;
                }
                using var client = new TcpClient();
                var task = client.ConnectAsync(d.Ip, d.Port);
                var done = await Task.WhenAny(task, Task.Delay(3000));
                if (done == task && client.Connected)
                {
                    txtTest.Text = $"连接成功 {d.Ip}:{d.Port}";
                    d.LastTestOk = true;
                }
                else
                {
                    txtTest.Text = $"连不上 {d.Ip}:{d.Port}，检查秤是否开机、IP 是否同网段";
                    d.LastTestOk = false;
                }
                d.LastTest = txtTest.Text;
                Store.SaveDevice(d);
            }
            catch (Exception ex)
            {
                txtTest.Text = "测试失败：" + ex.Message;
            }
            finally
            {
                btnTest.IsEnabled = true;
            }
        }
    }
}
