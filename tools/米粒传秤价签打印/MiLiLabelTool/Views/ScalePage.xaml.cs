using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using MiLiLabelTool.Models;
using MiLiLabelTool.Services;
using Microsoft.Win32;

namespace MiLiLabelTool.Views
{
    public class ScaleRow
    {
        public string 条码 { get; set; } = "";
        public string 名称 { get; set; } = "";
        public string 计量 { get; set; } = "500g";
        public string 零售价 { get; set; } = "";
        public string 传秤价 { get; set; } = "";
        public string 会员价 { get; set; } = "";
        public string 单位 { get; set; } = "";
        public string 状态 { get; set; } = "待传送";
        public double RawPrice { get; set; }
        public double RawMember { get; set; }
    }

    public partial class ScalePage : UserControl, IRefreshable
    {
        private List<LabelData> _products = new();
        private List<ScaleDevice> _devices = new();
        private readonly List<ScaleRow> _rows = new();
        private readonly Dictionary<string, CheckBox> _deviceChecks = new();

        public ScalePage()
        {
            InitializeComponent();
            Loaded += (_, _) => Refresh();
        }

        public void Refresh()
        {
            _products = Store.LoadProducts();
            _devices = Store.LoadDevices();
            BuildDeviceList();
            Recalc();
            UpdateFoot();
        }

        private void BuildDeviceList()
        {
            panelDevices.Children.Clear();
            _deviceChecks.Clear();
            if (_devices.Count == 0)
            {
                panelDevices.Children.Add(new TextBlock
                {
                    Text = "还没有配置电子秤。到「电子秤管理」里新增型号与 IP 后，这里才会出现可选的秤。",
                    TextWrapping = TextWrapping.Wrap, FontSize = 12, Foreground = (System.Windows.Media.Brush)FindResource("Muted")
                });
                return;
            }
            foreach (var d in _devices)
            {
                var card = new Border
                {
                    Background = System.Windows.Media.Brushes.White,
                    BorderBrush = (System.Windows.Media.Brush)FindResource("Border"),
                    BorderThickness = new Thickness(1),
                    CornerRadius = new CornerRadius(5),
                    Padding = new Thickness(10, 9, 10, 9),
                    Margin = new Thickness(0, 0, 0, 8)
                };
                var g = new Grid();
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
                g.ColumnDefinitions.Add(new ColumnDefinition());
                var chk = new CheckBox { IsChecked = d.Enabled, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 2, 8, 0) };
                chk.Checked += (_, _) => UpdateFoot();
                chk.Unchecked += (_, _) => UpdateFoot();
                Grid.SetColumn(chk, 0);
                g.Children.Add(chk);

                var info = new StackPanel();
                info.Children.Add(new TextBlock { Text = d.Name, FontWeight = FontWeights.SemiBold, FontSize = 12.5 });
                info.Children.Add(new TextBlock
                {
                    Text = $"{d.Brand} {d.Model} · {(d.Comm == "网口" ? $"{d.Ip}:{d.Port}" : $"{d.SerialPort} {d.BaudRate}")}",
                    FontSize = 11, Foreground = (System.Windows.Media.Brush)FindResource("Muted"), Margin = new Thickness(0, 3, 0, 0)
                });
                info.Children.Add(new TextBlock
                {
                    Text = d.Protocol, FontSize = 11,
                    Foreground = (System.Windows.Media.Brush)FindResource("PrimaryInk"), Margin = new Thickness(0, 3, 0, 0)
                });
                Grid.SetColumn(info, 1);
                g.Children.Add(info);

                card.Child = g;
                panelDevices.Children.Add(card);
                _deviceChecks[d.Id] = chk;
            }
        }

        private void btnManageDevices_Click(object sender, RoutedEventArgs e)
        {
            var win = Window.GetWindow(this) as MainWindow;
            if (win == null) return;
            // 通过导航切到设备管理
            var nav = win.FindName("navDevice") as RadioButton;
            if (nav != null) nav.IsChecked = true;
        }

        // ---------------- 取数 ----------------
        private double Divisor => cbUnit.SelectedIndex switch { 1 => 1.0, 2 => 10.0, _ => 2.0 };
        private string UnitName => cbUnit.SelectedIndex switch { 1 => "1kg", 2 => "100g", _ => "500g" };

        private void txtScan_KeyDown(object sender, KeyEventArgs e)
        {
            if (e.Key != Key.Enter) return;
            var q = (txtScan.Text ?? "").Trim();
            if (q.Length == 0) return;
            var hit = _products.FirstOrDefault(p => p.条码 == q) ??
                      _products.FirstOrDefault(p => p.货号.Equals(q, StringComparison.OrdinalIgnoreCase)) ??
                      _products.FirstOrDefault(p => p.商品名称.Contains(q));
            if (hit == null)
            {
                MainWindow.Instance?.Status("没有找到商品：" + q);
                return;
            }
            AddRow(hit);
            txtScan.Clear();
        }

        private void AddRow(LabelData p)
        {
            if (_rows.Any(r => r.条码 == p.条码)) return;
            _rows.Add(MakeRow(p));
            Recalc();
            gridScale.ItemsSource = null;
            gridScale.ItemsSource = _rows;
            UpdateFoot();
        }

        private ScaleRow MakeRow(LabelData p)
        {
            double retail = double.TryParse(p.零售价, out var v) ? v : 0;
            double member = double.TryParse(p.会员价, out var m) ? m : 0;
            return new ScaleRow
            {
                条码 = p.条码, 名称 = p.商品名称, 单位 = p.单位,
                零售价 = retail.ToString("0.00"),
                RawPrice = retail, RawMember = member,
                计量 = UnitName
            };
        }

        private void cbParam_Changed(object sender, SelectionChangedEventArgs e)
        {
            if (!IsLoaded) return;
            Recalc();
            UpdateFoot();
        }

        /// <summary>截图/演示：一键把生鲜商品灌进列表</summary>
        public void ShotFillAll() => btnAllFresh_Click(null!, null!);

        private void Recalc()
        {
            double div = Divisor;
            foreach (var r in _rows)
            {
                double price = r.RawPrice / div;
                r.传秤价 = price.ToString("0.00");
                r.计量 = UnitName;
                r.会员价 = (r.RawMember / div).ToString("0.00");
            }
            gridScale.ItemsSource = null;
            gridScale.ItemsSource = _rows;
            txtParamHint.Text = $"传秤价 = {(cbPriceFrom.SelectedIndex == 2 ? "调价单价格" : cbPriceFrom.SelectedIndex == 1 ? "门店价" : "商品档案零售价")} ÷ {div:0.##}　" +
                                $"（计量单位 {UnitName}）{(cbMember.SelectedIndex == 0 ? "；会员价一并下发" : "；只传零售价")}";
        }

        private async void btnAllFresh_Click(object sender, RoutedEventArgs e)
        {
            // 配了后台先拉一次全量生鲜，避免拿本机种子数据往真秤上灌
            if (ServerApi.HasServer)
            {
                MainWindow.Instance?.Status("正在从后台同步生鲜商品…");
                try
                {
                    var fresh = await ServerApi.FreshItemsAsync();
                    if (fresh != null && fresh.Count > 0)
                    {
                        Store.SaveProducts(fresh);
                        _products = Store.LoadProducts();
                    }
                    else
                    {
                        MainWindow.Instance?.Status("后台没取到生鲜商品，改用本机缓存");
                    }
                }
                catch (Exception ex)
                {
                    MainWindow.Instance?.Status("同步失败，改用本机缓存：" + ex.Message);
                }
            }
            var list = _products.Where(p => p.单位 == "kg" || p.单位 == "件").ToList();
            foreach (var p in list) if (_rows.All(r => r.条码 != p.条码)) _rows.Add(MakeRow(p));
            Recalc();
            UpdateFoot();
            MainWindow.Instance?.Status($"已加入 {_rows.Count} 条生鲜商品（称重 + 计件）");
        }

        private void btnClear_Click(object sender, RoutedEventArgs e)
        {
            _rows.Clear();
            Recalc();
            UpdateFoot();
        }

        private async void btnRefOrder_Click(object sender, RoutedEventArgs e)
        {
            var no = (txtOrderNo.Text ?? "").Trim();
            if (no.Length == 0) { txtOrderHint.Text = "请输入调价单号"; return; }
            await ImportDocAsync(no);
        }

        /// <summary>按调价单号从后台带出商品（后台按钮唤起时也走这里；replace=true 表示以该单为准，先清空）</summary>
        public async Task ImportDocAsync(string no, bool replace = false)
        {
            no = (no ?? "").Trim();
            if (no.Length == 0) return;
            if (!ServerApi.HasServer)
            {
                txtOrderHint.Text = "还没配置后台服务器地址（系统设置里填），暂时可以先用「从文件导入调价单明细」。";
                return;
            }
            txtOrderHint.Text = $"正在取调价单 {no} …";
            List<LabelData>? list;
            try { list = await ServerApi.DocItemsAsync(no); }
            catch (Exception ex) { txtOrderHint.Text = "取单失败：" + ex.Message; return; }
            if (list == null)
            {
                txtOrderHint.Text = "取单失败：登录失效或后台没开这个接口，到「系统设置」点一下「测试连接」。";
                return;
            }
            if (list.Count == 0) { txtOrderHint.Text = $"调价单 {no} 里没有可传秤的商品。"; return; }
            if (replace) _rows.Clear();
            int added = 0;
            foreach (var p in list) if (_rows.All(r => r.条码 != p.条码)) { _rows.Add(MakeRow(p)); added++; }
            Recalc(); UpdateFoot();
            txtOrderNo.Text = no;
            txtOrderHint.Text = $"已带出调价单 {no} 的 {list.Count} 款商品（新增 {added} 条）。";
            MainWindow.Instance?.Status($"调价单 {no}：{list.Count} 款商品已进传秤列表");
        }

        private void btnImport_Click(object sender, RoutedEventArgs e)
        {
            var dlg = new OpenFileDialog { Filter = "CSV 文件 (*.csv)|*.csv|所有文件 (*.*)|*.*" };
            if (dlg.ShowDialog() != true) return;
            try
            {
                var lines = File.ReadAllLines(dlg.FileName, Encoding.UTF8);
                int n = 0;
                foreach (var line in lines.Skip(1))
                {
                    var c = line.Split(',');
                    if (c.Length < 3) continue;
                    var p = new LabelData
                    {
                        条码 = c[0].Trim(), 商品名称 = c[1].Trim(),
                        零售价 = c.Length > 2 ? c[2].Trim() : "0",
                        会员价 = c.Length > 3 ? c[3].Trim() : "0",
                        单位 = c.Length > 5 ? c[5].Trim() : "kg"
                    };
                    if (_rows.All(r => r.条码 != p.条码)) { _rows.Add(MakeRow(p)); n++; }
                }
                Recalc(); UpdateFoot();
                txtOrderHint.Text = $"已从文件导入 {n} 条商品。";
            }
            catch (Exception ex)
            {
                txtOrderHint.Text = "导入失败：" + ex.Message;
            }
        }

        private void btnExportCsv_Click(object sender, RoutedEventArgs e)
        {
            if (_rows.Count == 0) { MessageBox.Show("传秤列表是空的"); return; }
            var dlg = new SaveFileDialog { Filter = "CSV 文件 (*.csv)|*.csv", FileName = "传秤商品_" + DateTime.Now.ToString("yyyyMMdd_HHmm") + ".csv" };
            if (dlg.ShowDialog() != true) return;
            var sb = new StringBuilder();
            sb.AppendLine("条码,商品名称,传秤价,单位,会员价,计量");
            foreach (var r in _rows) sb.AppendLine($"{r.条码},{r.名称},{r.传秤价},{r.单位},{r.会员价},{r.计量}");
            File.WriteAllText(dlg.FileName, sb.ToString(), Encoding.UTF8);
            MainWindow.Instance?.Status("已导出：" + dlg.FileName);
        }

        private void UpdateFoot()
        {
            txtScaleCount.Text = $"{_rows.Count} 条 · 计量 {UnitName}";
            txtScaleFoot.Text = $"{_rows.Count} 条待传送 · 已选 {_deviceChecks.Count(x => x.Value.IsChecked == true)} 台秤";
            btnSend.IsEnabled = _rows.Count > 0;
            emptyHint.Visibility = _rows.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
            txtSendInfo.Text = _deviceChecks.Count(x => x.Value.IsChecked == true) == 0
                ? "未选择电子秤"
                : $"已选 {_deviceChecks.Count(x => x.Value.IsChecked == true)} 台秤 · 本次下发 {_rows.Count} 条 PLU";
        }

        private void btnSend_Click(object sender, RoutedEventArgs e)
        {
            if (_rows.Count == 0) { MessageBox.Show("传秤列表是空的"); return; }
            var targets = _devices.Where(d => _deviceChecks.TryGetValue(d.Id, out var c) && c.IsChecked == true).ToList();
            if (targets.Count == 0) { MessageBox.Show("先在右侧勾选要传的电子秤"); return; }

            var win = new SendDialog(targets, _rows.ToList(), cbMember.SelectedIndex == 0) { Owner = Window.GetWindow(this) };
            win.ShowDialog();
            if (win.Result != null)
            {
                foreach (var r in _rows) r.状态 = win.Result.AllOk ? "已发送" : "部分失败";
                gridScale.ItemsSource = null;
                gridScale.ItemsSource = _rows;
            }
        }
    }
}
