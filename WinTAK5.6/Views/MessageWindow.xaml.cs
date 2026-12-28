using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using FeatureLink.Services;

namespace FeatureLink.Views
{
    /// <summary>
    /// Asks one question in FeatureLink's own look. Opened only by <see cref="DialogService"/>.
    ///
    /// <para>Enter answers with the safe button: the accepting one, or Cancel when accepting is
    /// marked risky. Escape and the window's X always cancel.</para>
    /// </summary>
    public partial class MessageWindow : Window
    {
        public MessageWindow(DialogService.Question question)
        {
            InitializeComponent();

            TitleText.Text = question.Title;
            MessageText.Text = question.Message;
            AutomationProperties.SetName(this, question.Title);
            AutomationProperties.SetHelpText(this, question.Message);

            SetUp(AcceptButton, question.Accept, question.AcceptIsRisky);
            SetUp(DeclineButton, question.Decline, question.DeclineIsRisky);
            if (question.Decline == null) DeclineButton.Visibility = Visibility.Collapsed;

            var enter = question.AcceptIsRisky ? CancelButton : AcceptButton;
            enter.IsDefault = true;
            Loaded += (s, e) => enter.Focus();
        }

        /// <summary>True for the accepting button, false for the other one, null for Cancel.</summary>
        public bool? Answer { get; private set; }

        private void SetUp(Button button, string text, bool risky)
        {
            button.Content = text;
            button.Style = (Style)FindResource(
                risky ? "DangerButton" : button == AcceptButton ? "MainButton" : "Button");
        }

        private void Accept_Click(object sender, RoutedEventArgs e) => Finish(true);
        private void Decline_Click(object sender, RoutedEventArgs e) => Finish(false);

        private void Finish(bool answer)
        {
            Answer = answer;
            DialogResult = true;
        }
    }
}
