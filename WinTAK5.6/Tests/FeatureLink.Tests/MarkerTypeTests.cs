using FeatureLink.Services;
using Xunit;

namespace FeatureLink.Tests
{
    /// <summary>WinTAK 5.6 drew every point of a colored layer as its yellow "unknown" symbol: it only
    /// uses an event's color for types that are not military symbols (seen 2026-12-28).</summary>
    public class MarkerTypeTests
    {
        [Theory]
        [InlineData(null)]
        [InlineData("")]
        [InlineData("hello")]
        [InlineData("a-u-G\n")]
        public void A_colored_feature_without_a_usable_type_is_a_spot_marker(string own)
            => Assert.Equal("b-m-p-s-m", MarkerType.ForFeature(own, hasColor: true, hasIcon: false));

        [Theory]
        [InlineData(false, false)]
        [InlineData(false, true)]
        [InlineData(true, true)]
        public void Without_a_color_or_with_a_picture_it_stays_unknown(bool hasColor, bool hasIcon)
        {
            Assert.Equal("a-u-G", MarkerType.ForFeature("", hasColor, hasIcon));
            Assert.Equal("a-u-G", MarkerType.ForFeature("a-" + new string('x', 63), hasColor, hasIcon));
        }

        [Theory]
        [InlineData("a-f-G-U-C")]
        [InlineData("a-u-G")]
        [InlineData("b-m-p-w")]
        public void A_type_of_its_own_is_never_replaced(string own)
        {
            Assert.Equal(own, MarkerType.ForFeature(own, hasColor: true, hasIcon: false));
            Assert.Equal(own, MarkerType.ForFeature(own, hasColor: false, hasIcon: false));
            Assert.Equal(own, MarkerType.ForFeature(own, hasColor: true, hasIcon: true));
        }
    }
}
