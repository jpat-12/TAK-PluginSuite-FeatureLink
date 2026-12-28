using System.ComponentModel.Composition;
using System.Windows.Controls;

namespace FeatureLink.Views
{
    /// <summary>
    /// Code-behind for the FeatureLink dock-pane view. All logic lives in
    /// <see cref="ViewModels.FeatureLinkDockPane"/>; this class exists so MEF can construct and
    /// export the XAML UserControl.
    /// </summary>
    [Export]
    public partial class FeatureLinkView : UserControl
    {
        public FeatureLinkView()
        {
            InitializeComponent();
        }
    }
}
