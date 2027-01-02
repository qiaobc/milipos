using System.Windows;
using System.Windows.Controls;
using MiLiLabelTool.Services;

namespace MiLiLabelTool.Views
{
    public partial class LogPage : UserControl, IRefreshable
    {
        public LogPage()
        {
            InitializeComponent();
            Loaded += (_, _) => Refresh();
        }

        public void Refresh() => grid.ItemsSource = Store.LoadTasks();

        private void btnRefresh_Click(object sender, RoutedEventArgs e) => Refresh();
    }
}
