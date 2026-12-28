using System;
using System.Globalization;
using System.IO;
using System.Windows;
using System.Windows.Data;
using System.Windows.Media.Imaging;
using FeatureLink.Services;

namespace FeatureLink.Views
{
    /// <summary>Inverse of the built-in <see cref="System.Windows.Controls.BooleanToVisibilityConverter"/>
    /// — WPF ships the forward direction but not this one. Used for "visible only when signed
    /// out" bindings.</summary>
    public sealed class InverseBooleanToVisibilityConverter : IValueConverter
    {
        public object Convert(object value, Type targetType, object parameter, CultureInfo culture) =>
            (value is bool b && b) ? Visibility.Collapsed : Visibility.Visible;

        public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
            (value is Visibility v) && v != Visibility.Visible;
    }

    /// <summary>True when a bound <see cref="int"/> is <c>ConverterParameter</c> (an int, supplied as a
    /// XAML string). Tells each tab whether it is the one <c>CurrentTabIndex</c> names.</summary>
    public sealed class IntEqualsConverter : IValueConverter
    {
        public object Convert(object value, Type targetType, object parameter, CultureInfo culture) =>
            value is int index
            && int.TryParse(parameter as string, NumberStyles.None, CultureInfo.InvariantCulture, out int target)
            && index == target;

        public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
            throw new NotSupportedException();
    }

    /// <summary>True when a width is less than <c>ConverterParameter</c>, so a style can drop what no
    /// longer fits in a narrow pane.</summary>
    public sealed class LessThanConverter : IValueConverter
    {
        public object Convert(object value, Type targetType, object parameter, CultureInfo culture) =>
            value is double width
            && double.TryParse(parameter as string, NumberStyles.Float, CultureInfo.InvariantCulture, out double limit)
            && width < limit;

        public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
            throw new NotSupportedException();
    }

    /// <summary>A layer's own picture symbol, from the PNG bytes its renderer carried.</summary>
    public sealed class PictureConverter : IValueConverter
    {
        public object Convert(object value, Type targetType, object parameter, CultureInfo culture)
        {
            if (!(value is byte[] png)) return null;
            try
            {
                using (var stream = new MemoryStream(png))
                {
                    var image = new BitmapImage();
                    image.BeginInit();
                    image.CacheOption = BitmapCacheOption.OnLoad;
                    // Twice the size on screen, so it stays sharp at 200 % and a huge picture costs nothing.
                    image.DecodePixelWidth = 56;
                    image.StreamSource = stream;
                    image.EndInit();
                    image.Freeze();
                    return image;
                }
            }
            catch (Exception ex)
            {
                // The bytes come from the layer; a broken picture only costs the symbol in the list.
                Log.Info("Could not show a layer's picture symbol: " + ex.Message);
                return null;
            }
        }

        public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
            throw new NotSupportedException();
    }
}
