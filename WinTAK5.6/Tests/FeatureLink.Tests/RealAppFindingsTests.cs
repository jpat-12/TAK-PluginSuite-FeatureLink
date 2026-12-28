using System.Linq;
using FeatureLink.Services;
using Xunit;

namespace FeatureLink.Tests
{
    /// <summary>What running the plugin in WinTAK showed on 2026-12-28.</summary>
    public class RealAppFindingsTests
    {
        private const string Layer = "https://services.example.com/arcgis/rest/services/Demo/FeatureServer/0";

        [Theory]
        [InlineData("https://services.example.com/arcgis/rest/services/Demo/FeatureServer")]
        [InlineData("https://services.example.com/arcgis/rest/services/Demo/FeatureServer/")]
        [InlineData("https://SERVICES.example.com/arcgis/rest/services/Demo/FeatureServer/0/")]
        [InlineData(" https://services.example.com/arcgis/rest/services/Demo/FeatureServer/0?f=json ")]
        public void Links_to_one_layer_have_one_key(string link) =>
            Assert.Equal(AutoIconset.LayerKey(Layer), AutoIconset.LayerKey(link));

        [Fact]
        public void Other_layers_and_unreadable_links_have_their_own_key()
        {
            Assert.NotEqual(AutoIconset.LayerKey(Layer), AutoIconset.LayerKey(Layer.Replace("/0", "/1")));
            Assert.Equal("not a link", AutoIconset.LayerKey(" not a link "));
            Assert.Equal("", AutoIconset.LayerKey(null));
        }

        [Fact]
        public void The_same_icons_are_recognized_in_a_zip_written_later()
        {
            AutoIconset.PictureSymbol Icon(string name, byte last) =>
                new AutoIconset.PictureSymbol { FileName = name, Png = new byte[] { 1, 2, last } };
            byte[] Zip(params AutoIconset.PictureSymbol[] icons) => AutoIconset.BuildZipBytes("u", "g", icons);

            var installed = Zip(Icon("A.png", 3), Icon("B.png", 4));
            System.Threading.Thread.Sleep(2100);    // zip times have steps of two seconds
            var again = Zip(Icon("A.png", 3), Icon("B.png", 4));
            Assert.False(installed.SequenceEqual(again));
            Assert.True(AutoIconset.SameContents(installed, again));

            Assert.False(AutoIconset.SameContents(installed, Zip(Icon("A.png", 3), Icon("B.png", 5))));
            Assert.False(AutoIconset.SameContents(installed, Zip(Icon("A.png", 3))));
            Assert.False(AutoIconset.SameContents(installed, Zip(Icon("A.png", 3), Icon("C.png", 4))));
            Assert.False(AutoIconset.SameContents(installed.Take(40).ToArray(), again));
            Assert.False(AutoIconset.SameContents(null, again));
        }

        [Fact]
        public void Errors_are_in_plain_words()
        {
            Assert.StartsWith("There is no layer at that link.",
                ErrorText.ForOperator(new ArcGisServiceException("Invalid URL", 400)));
            Assert.Contains("rejected", ErrorText.ForOperator(new ArcGisServiceException("Bad where", 400)));
            string cutOff = ErrorText.ForOperator(Record.Exception(() => SafeJson.ParseObject("{\"a\":")));
            Assert.DoesNotContain("JObject", cutOff);
            Assert.StartsWith("The answer could not be read.", cutOff);
        }

        [Fact]
        public void An_invite_names_both_teams_and_the_server()
        {
            string other = Layer.Replace("Demo", "Team_B");
            Assert.Equal("The file invites you to Team B, on services.example.com. You will leave Demo. "
                + "Your position goes to the new team from then on.",
                PanelText.TeamInviteQuestion(other, Layer, sending: true, ownPortal: true));
            string strange = PanelText.TeamInviteQuestion(other, null, sending: false, ownPortal: false);
            Assert.Contains("is not your ArcGIS portal", strange);
            Assert.EndsWith("Your position is not sent until you switch it on.", strange);
        }

        [Fact]
        public void Adding_several_layers_says_what_happened_to_each()
        {
            Assert.Equal("Added 2 layers.", PanelText.AddedLayers(2, 0, new string[0]));
            Assert.Equal("1 layer was already in your list.", PanelText.AddedLayers(0, 1, new string[0]));
            Assert.Equal("Added 1 layer. 2 layers were already in your list. 1 layer could not be added: Roads.",
                PanelText.AddedLayers(1, 2, new[] { "Roads" }));
        }
    }
}
