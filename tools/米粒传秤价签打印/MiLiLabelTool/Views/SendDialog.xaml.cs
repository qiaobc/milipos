using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shapes;
using MiLiLabelTool.Models;
using MiLiLabelTool.Services;

namespace MiLiLabelTool.Views
{
    public class SendResult
    {
        public bool AllOk { get; set; }
        public int OkDevices { get; set; }
        public int TotalDevices { get; set; }
    }

    public partial class SendDialog : Window
    {
        public SendResult? Result { get; private set; }
        private readonly List<ScaleDevice> _devices;
        private readonly List<ScaleRow> _rows;
        private readonly bool _withMember;
        private readonly Dictionary<string, (ProgressBar bar, TextBlock state)> _ui = new();

        private const int BatchSize = 20;

        public SendDialog(List<ScaleDevice> devices, List<ScaleRow> rows, bool withMember)
        {
            InitializeComponent();
            _devices = devices;
            _rows = rows;
            _withMember = withMember;
            txtSub.Text = $"{rows.Count} 条商品 × {devices.Count} 台秤　·　每批 {BatchSize} 条写入并校验";
            BuildList();
            Loaded += async (_, _) => await RunAsync();
        }

        private void BuildList()
        {
            foreach (var d in _devices)
            {
                var card = new Border
                {
                    Background = (Brush)FindResource("Hover"),
                    CornerRadius = new CornerRadius(5),
                    Padding = new Thickness(12, 10, 12, 10),
                    Margin = new Thickness(0, 0, 0, 8)
                };
                var g = new Grid();
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(200) });
                g.ColumnDefinitions.Add(new ColumnDefinition());
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(86) });

                var left = new StackPanel();
                left.Children.Add(new TextBlock { Text = d.Name, FontWeight = FontWeights.SemiBold });
                left.Children.Add(new TextBlock
                {
                    Text = $"{d.Brand} {d.Model} · {(d.Comm == "网口" ? $"{d.Ip}:{d.Port}" : $"{d.SerialPort} {d.BaudRate}")}"
                           + (BridgeClient.IsVendorChannel(d) ? $" · {BridgeClient.ChannelName(d)}" : ""),
                    FontSize = 11, Foreground = (Brush)FindResource("Muted"), Margin = new Thickness(0, 3, 0, 0)
                });
                Grid.SetColumn(left, 0);
                g.Children.Add(left);

                var bar = new ProgressBar
                {
                    Height = 8, Minimum = 0, Maximum = 100, Value = 0,
                    Foreground = (Brush)FindResource("Primary"), Background = new SolidColorBrush(Color.FromRgb(0xE7, 0xEE, 0xF1)),
                    BorderThickness = new Thickness(0), VerticalAlignment = VerticalAlignment.Center,
                    Margin = new Thickness(10, 0, 12, 0)
                };
                Grid.SetColumn(bar, 1);
                g.Children.Add(bar);

                var state = new TextBlock { Text = "排队中", FontSize = 12, Foreground = (Brush)FindResource("Muted"), HorizontalAlignment = HorizontalAlignment.Right };
                Grid.SetColumn(state, 2);
                g.Children.Add(state);

                card.Child = g;
                panelList.Children.Add(card);
                _ui[d.Id] = (bar, state);
            }
        }

        private async Task RunAsync()
        {
            int done = 0, okDevices = 0;
            foreach (var d in _devices)
            {
                var (bar, state) = _ui[d.Id];
                state.Text = "连接中…";
                state.Foreground = (Brush)FindResource("PrimaryInk");

                bool ok = true;
                string msg = "";
                int total = _rows.Count;
                int sent = 0;

                if (BridgeClient.IsVendorChannel(d) && BridgeClient.BridgeExists)
                {
                    // 厂家官方通道：交给 32 位桥（托利多 TransferEth.dll / 大华 DhPluDownload.exe）
                    state.Text = $"{BridgeClient.ChannelName(d)} 下发中…";
                    for (int tick = 1; tick <= 6; tick++)
                    {
                        await Task.Delay(220);
                        bar.Value = Math.Min(90, tick * 15);
                        state.Text = $"写入中 {Math.Min(90, tick * 15)}%";
                    }
                    var (vOk, vMsg) = await BridgeClient.SendAsync(d, _rows);
                    ok = vOk; msg = vMsg; sent = ok ? total : 0;
                    bar.Value = ok ? 100 : 0;
                    state.Text = ok ? "已下发" : "失败";
                }
                else
                {
                    foreach (var batch in Chunk(_rows, BatchSize))
                    {
                        var text = PluService.BuildGeneric(d, batch, _withMember);
                        var bytes = Render.Gb.GetBytes(text);
                        var (bOk, bMsg) = await PrintService.SendTcpAsync(d.Ip, d.Port, bytes, 5000);
                        if (!bOk) { ok = false; msg = bMsg; break; }
                        sent += batch.Count;
                        bar.Value = total == 0 ? 100 : sent * 100.0 / total;
                        state.Text = $"已写 {sent}/{total}";
                        await Task.Delay(120);   // 给秤留出处理时间，也形成可视动画
                    }
                }

                if (ok) { okDevices++; state.Text = "完成"; state.Foreground = (Brush)FindResource("Green"); bar.Value = 100; }
                else { state.Text = "失败"; state.Foreground = (Brush)FindResource("Red"); }

                Store.AddTask("传秤", "本机商品列表", $"{d.Name} {d.Ip}:{d.Port}", _rows.Count,
                    ok ? _rows.Count : sent, ok ? 0 : _rows.Count - sent, ok ? "下发成功" : msg);

                done++;
                barAll.Value = done * 100.0 / _devices.Count;
                if (!ok) txtResult.Text = $"{d.Name}：{msg}";
            }

            var allOk = okDevices == _devices.Count;
            Result = new SendResult { AllOk = allOk, OkDevices = okDevices, TotalDevices = _devices.Count };
            txtTitle.Text = allOk ? "传送完成" : "传送结束（有失败）";
            txtSub.Text = $"成功 {okDevices} 台 / 共 {_devices.Count} 台，{_rows.Count} 条商品";
            txtResult.Text = allOk ? "全部秤下发成功，可到秤上抽查 1-2 个单品核对价格。" : txtResult.Text;
            btnClose.IsEnabled = true;
            btnClose.Content = "完成";
        }

        private static IEnumerable<List<T>> Chunk<T>(List<T> src, int size)
        {
            for (int i = 0; i < src.Count; i += size)
                yield return src.GetRange(i, Math.Min(size, src.Count - i));
        }

        private void btnClose_Click(object sender, RoutedEventArgs e) => Close();
    }
}
