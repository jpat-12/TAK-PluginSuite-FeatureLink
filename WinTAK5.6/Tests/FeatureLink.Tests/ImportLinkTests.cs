using System;
using FeatureLink.Services;
using Xunit;

namespace FeatureLink.Tests
{
    /// <summary>T-617: the WinTAK receiving end of TAK Portal's per-layer handoff. Synthetic
    /// configs and example.com URLs only.</summary>
    public class ImportLinkTests
    {
        private const string Config =
            "{\"v\":2,\"url\":\"https://example.com/arcgis/rest/services/X/FeatureServer/0\",\"layer\":{\"name\":\"Hydrants & Valves\"}}";

        [Fact]
        public void DecodesTakPortalLink()
        {
            // What TAK Portal's buildImportUri() produces: encodeURIComponent(JSON.stringify(config)).
            string link = "featurelink://import?config=" + Uri.EscapeDataString(Config);
            string json, error;
            Assert.True(ImportLink.TryDecode(link, out json, out error), error);
            Assert.Equal(Config, json);
        }

        [Fact]
        public void AcceptsSurroundingWhitespaceAndOtherParams()
        {
            string link = "  FeatureLink://import?x=1&config=" + Uri.EscapeDataString(Config) + "#frag  ";
            string json, error;
            Assert.True(ImportLink.TryDecode(link, out json, out error), error);
            Assert.Equal(Config, json);
        }

        [Theory]
        [InlineData("https://example.com/arcgis/rest/services/X/FeatureServer/0")]
        [InlineData("featurelink://import")]
        [InlineData("featurelink://import?other=1")]
        [InlineData("featurelink://import?config=")]
        [InlineData("featurelink://import?config=not-json")]
        [InlineData("featurelink://import?config=%ZZ")]
        [InlineData(null)]
        public void RejectsWhatIsNotAConfigLink(string text)
        {
            string json, error;
            Assert.False(ImportLink.TryDecode(text, out json, out error));
            Assert.Null(json);
            Assert.False(string.IsNullOrEmpty(error));
        }

        [Fact]
        public void RejectsOversizedLink()
        {
            string link = "featurelink://import?config=" + new string('a', ImportLink.MaxLinkLength);
            string json, error;
            Assert.False(ImportLink.TryDecode(link, out json, out error));
        }

        [Fact]
        public void RecognisesImportLinks()
        {
            Assert.True(ImportLink.IsImportLink("featurelink://import?config=%7B%7D"));
            Assert.False(ImportLink.IsImportLink("featurelink://auth?code=x"));
            Assert.False(ImportLink.IsImportLink(null));
        }

        [Theory]
        [InlineData(@"C:\Users\op\Downloads\Hydrants.featurelinkshare", true)]
        [InlineData(@"C:\Users\op\Downloads\Hydrants.FEATURELINKSHARE", true)]
        [InlineData(@"C:\Users\op\Downloads\Hydrants.featurelinkshare.crdownload", false)]
        [InlineData(@"C:\Users\op\Downloads\Hydrants.json", false)]
        [InlineData("", false)]
        [InlineData(null, false)]
        public void HandoffFilesAreFinishedFeatureLinkShares(string path, bool expected)
        {
            Assert.Equal(expected, ImportLink.IsHandoffFile(path));
        }
    }
}
