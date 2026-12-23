using FeatureLink.Services;
using Xunit;

namespace FeatureLink.Tests
{
    public class UpdateCheckTests
    {
        private const string Tags = "[{\"ref\":\"refs/tags/wintak5.6-v2.12.9\"},{\"ref\":\"refs/tags/wintak5.6-v2.12.10\"},"
            + "{\"ref\":\"refs/tags/wintak5.6-v3.0.0-rc1\"},{\"ref\":\"refs/tags/wintak5.7-v9.0.0\"}]";

        [Fact]
        public void PicksTheHighestVersionOfThisAppOnly()
        {
            var check = UpdateCheck.FromBuild("2.12.9+wintak5.6.0.151");
            Assert.True(check.ReadTags(Tags));
            Assert.Equal("FeatureLink 2.12.10 is out for WinTAK 5.6. You have 2.12.9.", check.Message);
            Assert.EndsWith("/releases/tag/wintak5.6-v2.12.10", check.ReleaseUrl);
        }

        [Theory]
        [InlineData("2.12.10+wintak5.6.0.151")]
        [InlineData("2.13.0+wintak5.6.0.151")]
        [InlineData("2.12.9+wintak5.8.0.150")]
        public void SaysNothingWhenUpToDate(string build) => Assert.False(UpdateCheck.FromBuild(build).ReadTags(Tags));

        [Theory]
        [InlineData(null)]
        [InlineData("2.12.9")]
        public void IgnoresABuildWithoutAWinTakVersion(string build) => Assert.Null(UpdateCheck.FromBuild(build));
    }
}
