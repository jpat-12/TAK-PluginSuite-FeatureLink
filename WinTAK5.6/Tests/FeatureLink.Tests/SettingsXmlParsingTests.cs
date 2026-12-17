using System.Xml.Linq;
using FeatureLink.Models;
using Xunit;

namespace FeatureLink.Tests
{
    /// <summary>
    /// Reading the per-layer and PLI blocks of settings.xml. A hand-edited or truncated value must
    /// fall back to its default for that field only: <c>SettingsStore.Load()</c> treats any
    /// exception as a corrupt file and starts the operator over with no layers. Values are
    /// synthetic.
    /// </summary>
    public class SettingsXmlParsingTests
    {
        private const string LayerUrl = "https://services.example.com/arcgis/rest/services/Demo/FeatureServer/0";

        // ---- PLI block ----------------------------------------------------------------------

        [Fact]
        public void Pli_missing_block_gives_defaults()
        {
            var pli = PliSettings.FromXElement(null);
            Assert.Null(pli.PliLayerUrl);
            Assert.Equal(-1, pli.PliObjectId);
            Assert.False(pli.AutoSendEnabled);
        }

        [Fact]
        public void Pli_round_trips()
        {
            var original = new PliSettings { PliLayerUrl = LayerUrl, PliObjectId = 4242, AutoSendEnabled = true };
            var reloaded = PliSettings.FromXElement(XElement.Parse(original.ToXElement().ToString()));
            Assert.Equal(LayerUrl, reloaded.PliLayerUrl);
            Assert.Equal(4242, reloaded.PliObjectId);
            Assert.True(reloaded.AutoSendEnabled);
        }

        [Fact]
        public void Pli_unset_url_reloads_as_unset()
        {
            // ToXElement writes an empty element for a null URL; it must not come back as a
            // configured-but-empty layer URL.
            var reloaded = PliSettings.FromXElement(new PliSettings().ToXElement());
            Assert.Null(reloaded.PliLayerUrl);
            Assert.Equal(-1, reloaded.PliObjectId);
        }

        [Theory]
        [InlineData("<Pli><PliObjectId>abc</PliObjectId><AutoSendEnabled>true</AutoSendEnabled></Pli>", -1, true)]
        [InlineData("<Pli><PliObjectId>12</PliObjectId><AutoSendEnabled>yes</AutoSendEnabled></Pli>", 12, false)]
        [InlineData("<Pli><PliObjectId></PliObjectId><AutoSendEnabled></AutoSendEnabled></Pli>", -1, false)]
        [InlineData("<Pli><PliObjectId> 7 </PliObjectId><AutoSendEnabled> True </AutoSendEnabled></Pli>", 7, true)]
        [InlineData("<Pli><PliObjectId>99999999999999999999999</PliObjectId></Pli>", -1, false)]
        [InlineData("<Pli />", -1, false)]
        public void Pli_bad_values_fall_back_per_field(string xml, long objectId, bool autoSend)
        {
            var pli = PliSettings.FromXElement(XElement.Parse(xml));
            Assert.Equal(objectId, pli.PliObjectId);
            Assert.Equal(autoSend, pli.AutoSendEnabled);
        }

        // ---- Layer block --------------------------------------------------------------------

        [Fact]
        public void Layer_empty_element_gives_defaults()
        {
            var layer = ArcGisLayer.FromXElement(new XElement("Layer"));
            Assert.Equal("Unknown", layer.Name);
            Assert.Equal(string.Empty, layer.Url);
            Assert.Equal("public", layer.Type);
            Assert.Equal("org", layer.Access);
            Assert.Null(layer.OwnerAccountKey);
            Assert.Null(layer.SymJson);
            Assert.False(layer.HasDisplayConfig);
            Assert.True(layer.Visible);
            Assert.False(layer.DownloadEnabled);
            Assert.Equal(0, layer.FeatureCount);
            Assert.Equal(ArcGisLayer.DefaultRecurrenceUnit, layer.RecurrenceUnit);
        }

        [Fact]
        public void Layer_bad_values_fall_back_without_losing_the_rest()
        {
            var el = XElement.Parse(@"<Layer>
                <Name>Demo</Name>
                <Url>" + LayerUrl + @"</Url>
                <Type>private</Type>
                <Visible>maybe</Visible>
                <DownloadEnabled>1</DownloadEnabled>
                <FeatureCount>lots</FeatureCount>
                <LastSyncTicks>-</LastSyncTicks>
                <RecurrenceInterval>ten</RecurrenceInterval>
                <HasDisplayConfig>true</HasDisplayConfig>
                <SymJson>{""t"":""s""}</SymJson>
            </Layer>");

            var layer = ArcGisLayer.FromXElement(el);

            Assert.Equal("Demo", layer.Name);
            Assert.Equal(LayerUrl, layer.Url);
            Assert.Equal("private", layer.Type);
            Assert.True(layer.Visible);
            Assert.False(layer.DownloadEnabled);
            Assert.Equal(0, layer.FeatureCount);
            Assert.Equal(0, layer.LastSyncTicks);
            Assert.Equal(0, layer.RecurrenceInterval);
            Assert.True(layer.HasDisplayConfig);
            Assert.Equal("{\"t\":\"s\"}", layer.SymJson);
        }

        [Fact]
        public void Layer_empty_style_elements_read_as_no_style()
        {
            var el = XElement.Parse("<Layer><SymJson/><LblJson></LblJson><PopupJson/><ShpJson/><ItemId/></Layer>");
            var layer = ArcGisLayer.FromXElement(el);
            Assert.Null(layer.SymJson);
            Assert.Null(layer.LblJson);
            Assert.Null(layer.PopupJson);
            Assert.Null(layer.ShpJson);
            Assert.Null(layer.ItemId);
        }

        [Fact]
        public void Layer_unknown_elements_are_ignored()
        {
            var el = XElement.Parse("<Layer><Name>Demo</Name><AddedInAFutureVersion>x</AddedInAFutureVersion></Layer>");
            Assert.Equal("Demo", ArcGisLayer.FromXElement(el).Name);
        }
    }
}
