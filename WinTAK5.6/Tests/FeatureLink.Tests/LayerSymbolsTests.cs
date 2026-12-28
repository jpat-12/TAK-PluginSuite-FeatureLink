using System.Linq;
using FeatureLink.Models;
using FeatureLink.Services;
using Newtonsoft.Json.Linq;
using Xunit;

namespace FeatureLink.Tests
{
    /// <summary>The symbols beside a layer's name are the ones it really uses, or none.</summary>
    public class LayerSymbolsTests
    {
        private static string Show(System.Collections.Generic.IEnumerable<LayerSymbol> symbols) =>
            string.Join(" ", symbols.Select(s => s.Picture != null ? "picture" : s.Shape + s.Fill));

        [Fact]
        public void A_config_shows_its_shapes_and_colors_once_each()
        {
            Assert.Equal("triangle#D9301F square#156DC4", Show(LayerSymbols.FromConfig(
                "{\"t\":\"uv\",\"sh\":\"square\",\"uv\":[{\"sh\":\"triangle\",\"c\":\"#d9301f\"},"
                + "{\"c\":\"156dc4\"},{\"c\":\"#156DC4\"}]}")));
        }

        [Fact]
        public void At_most_three_are_shown()
        {
            Assert.Equal(LayerSymbols.MaxShown, LayerSymbols.FromConfig(
                "{\"uv\":[{\"c\":\"#000001\"},{\"c\":\"#000002\"},{\"c\":\"#000003\"},{\"c\":\"#000004\"}]}").Count);
        }

        [Theory]
        [InlineData(null)]
        [InlineData("not json")]
        [InlineData("[]")]
        [InlineData("{}")]
        [InlineData("{\"c\":\"red; anything\"}")]
        [InlineData("{\"c\":{\"x\":1},\"uv\":\"y\"}")]
        [InlineData("{\"t\":\"ic\",\"c\":\"#112233\"}")]
        [InlineData("{\"uv\":[{\"m\":\"icon\",\"c\":\"#112233\"}]}")]
        public void What_is_not_a_known_symbol_shows_nothing(string sym) =>
            Assert.Empty(LayerSymbols.FromConfig(sym));

        [Fact]
        public void An_unknown_shape_is_drawn_as_a_circle() =>
            Assert.Equal("circle#112233", Show(LayerSymbols.FromConfig("{\"sh\":\"../x\",\"c\":\"#112233\"}")));

        [Fact]
        public void A_layers_own_renderer_is_used()
        {
            var renderer = JObject.Parse(@"{ ""type"": ""uniqueValue"", ""field1"": ""F"", ""uniqueValueInfos"": [
                { ""value"": ""a"", ""symbol"": { ""type"": ""esriSMS"", ""style"": ""esriSMSDiamond"", ""color"": [240,180,0,255], ""size"": 8 } },
                { ""value"": ""b"", ""symbol"": { ""type"": ""esriSMS"", ""style"": ""esriSMSSquare"", ""color"": [176,36,28,255], ""size"": 8 } } ] }");
            Assert.Equal("diamond#F0B400 square#B0241C", Show(LayerSymbols.FromRenderer(renderer, null)));
            Assert.Empty(LayerSymbols.FromRenderer(null, null));
        }

        [Fact]
        public void A_config_wins_over_the_layers_own_symbols()
        {
            var layer = new ArcGisLayer("L", "https://h/a/rest/services/X/FeatureServer/0", "public")
            {
                OwnSymbols = new[] { new LayerSymbol { Shape = "star", Fill = "#000000" } },
            };
            Assert.Equal("star#000000", Show(layer.Symbols));
            layer.SymJson = "{\"sh\":\"square\",\"c\":\"#112233\"}";
            Assert.Equal("square#112233", Show(layer.Symbols));
        }
    }
}
