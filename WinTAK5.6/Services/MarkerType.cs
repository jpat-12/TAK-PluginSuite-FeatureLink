using System.Text.RegularExpressions;

namespace FeatureLink.Services
{
    /// <summary>
    /// The CoT type a downloaded feature is drawn, and packaged, with. The feature's own type is
    /// never changed: an edit sent back to ArcGIS must not write a type the row didn't have.
    /// </summary>
    public static class MarkerType
    {
        /// <summary>Unknown, not friendly: the data never claimed an affiliation.</summary>
        public const string Unknown = "a-u-G";

        /// <summary>TAK's spot marker, a plain dot in the color of the event's <c>color</c> detail.
        /// It has no affiliation either.</summary>
        public const string Spot = "b-m-p-s-m";

        private const int MaxLength = 64;

        private static readonly Regex Grammar =
            new Regex(@"^[a-z](-[a-zA-Z0-9]+)+\z", RegexOptions.Compiled);

        public static bool IsValid(string cotType) =>
            !string.IsNullOrEmpty(cotType) && cotType.Length <= MaxLength && Grammar.IsMatch(cotType);

        /// <summary>
        /// A valid type of the feature's own always wins. Without one, a colored feature is a spot
        /// marker: WinTAK draws every military symbol, <see cref="Unknown"/> included, in its
        /// standard colors and ignores the event's color, so the layer's colors were lost. A picture
        /// icon carries its own colors and stays <see cref="Unknown"/>.
        /// </summary>
        public static string ForFeature(string cotType, bool hasColor, bool hasIcon)
        {
            if (IsValid(cotType)) return cotType;
            return hasColor && !hasIcon ? Spot : Unknown;
        }
    }
}
