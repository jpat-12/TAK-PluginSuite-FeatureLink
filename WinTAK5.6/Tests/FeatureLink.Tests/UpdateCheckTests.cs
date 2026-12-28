using FeatureLink.Services;
using Xunit;

namespace FeatureLink.Tests
{
    public class UpdateCheckTests
    {
        private const string Release = "{\"tag_name\":\"v2.12.11\",\"body\":\"- `wintak5.6 2.12.10`\\n"
            + "- `wintak5.7 2.12.11` (new in this release)\"}";

        [Fact]
        public void PicksTheVersionOfThisAppOnly()
        {
            var check = UpdateCheck.FromBuild("2.12.9+wintak5.6.0.151");
            Assert.True(check.ReadRelease(Release));
            Assert.Equal("FeatureLink 2.12.10 is out for WinTAK 5.6. You have 2.12.9.", check.Message);
            Assert.EndsWith("/releases/latest", check.ReleaseUrl);
        }

        [Theory]
        [InlineData("2.12.10+wintak5.6.0.151")]
        [InlineData("2.13.0+wintak5.6.0.151")]
        [InlineData("2.12.9+wintak5.8.0.150")]
        public void SaysNothingWhenUpToDate(string build) => Assert.False(UpdateCheck.FromBuild(build).ReadRelease(Release));

        [Theory]
        [InlineData(null)]
        [InlineData("2.12.9")]
        public void IgnoresABuildWithoutAWinTakVersion(string build) => Assert.Null(UpdateCheck.FromBuild(build));
    }
}
