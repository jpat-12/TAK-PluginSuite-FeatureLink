using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using FeatureLink.Models;
using FeatureLink.Services;
using Newtonsoft.Json.Linq;
using Xunit;

namespace FeatureLink.Tests
{
    /// <summary>Layers styled by number ranges (ArcGIS classBreaks), from the renderer to what one feature
    /// is drawn with. All data is made up.</summary>
    public class NumberRangeStyleTests
    {
        private const string Dot = "'type':'esriSMS','style':'esriSMSCircle','size':8,'color':";
        private const string Points = @"{ 'type':'classBreaks', 'field':'N', 'minValue':0, 'classBreakInfos':[
            { 'classMaxValue':10, 'symbol':{ " + Dot + @"[0,255,0,255] } },
            { 'classMaxValue':20.5, 'symbol':{ " + Dot + @"[255,0,0,255] } } ] }";

        private static JObject J(string text) => JObject.Parse(text.Replace('\'', '"'));

        private static Dictionary<string, string> N(string value) => new Dictionary<string, string> { ["N"] = value };

        /// <summary>Through text and back, as the plugin keeps it.</summary>
        private static JObject Kept(JObject config) => JObject.Parse(config.ToString(Newtonsoft.Json.Formatting.None));

        [Theory]
        [InlineData("0", "#00FF00")]
        [InlineData("10", "#00FF00")]        // ArcGIS puts a boundary in the lower class
        [InlineData("10.0001", "#FF0000")]
        [InlineData("20.5", "#FF0000")]
        [InlineData("20.6", "#3388FF")]      // outside every range: never a range's color
        [InlineData("-1", "#3388FF")]
        [InlineData("", "#3388FF")]
        public void A_point_gets_the_color_of_its_range(string value, string color)
        {
            var sym = Kept(DisplayStyleResolver.BuildMarkerSymConfigJson(AutoSymbology.Extract(J(Points))));
            Assert.Equal(color, DisplayStyleResolver.ToHex6(DisplayStyleResolver.ResolveColor(sym, N(value)).Value));
        }

        [Fact]
        public void Ranges_below_zero_keep_their_boundaries()
        {
            var sym = Kept(DisplayStyleResolver.BuildMarkerSymConfigJson(AutoSymbology.Extract(J(
                Points.Replace("'minValue':0", "'minValue':-20").Replace("'classMaxValue':10", "'classMaxValue':-5")
                    .Replace("20.5", "0")))));
            Color At(string v) => DisplayStyleResolver.ResolveColor(sym, N(v)).Value;
            Assert.Equal(255, At("-20").G);
            Assert.Equal(255, At("-5").G);
            Assert.Equal(255, At("-4.9").R);
            Assert.Equal("#FF0000", DisplayStyleResolver.ToHex6(At("0")));
        }

        [Fact]
        public void A_line_or_area_gets_the_style_of_its_range_and_the_default_outside()
        {
            var extracted = AutoSymbology.Extract(J(@"{ 'type':'classBreaks', 'field':'N',
                'defaultSymbol':{ 'type':'esriSLS', 'color':[9,9,9,255], 'width':1 },
                'classBreakInfos':[
                  { 'classMinValue':0, 'classMaxValue':5, 'symbol':{ 'type':'esriSLS', 'color':[1,2,3,255], 'width':3 } },
                  { 'classMinValue':5, 'classMaxValue':9, 'symbol':{ 'type':'esriSFS', 'color':[4,5,6,128],
                    'outline':{ 'type':'esriSLS', 'color':[7,8,9,255], 'width':4 } } } ] }"));
            Assert.True(extracted.HasShapeStyling);
            Assert.Null(DisplayStyleResolver.BuildMarkerSymConfigJson(extracted));

            var shp = Kept(DisplayStyleResolver.BuildShapeConfigJson(extracted));
            Assert.Equal(3f, DisplayStyleResolver.ResolveShapeStyle(shp, N("5")).StrokeWidthPx);
            var area = DisplayStyleResolver.ResolveShapeStyle(shp, N("6"));
            Assert.Equal(4f, area.StrokeWidthPx);
            Assert.Equal(128, area.FillColor.A);
            Assert.Equal(1f, DisplayStyleResolver.ResolveShapeStyle(shp, N("50")).StrokeWidthPx);
        }

        [Fact]
        public void Pictures_go_only_to_their_own_range()
        {
            var renderer = J(Points.Replace("{ 'classMaxValue':20.5, 'symbol':{ " + Dot + "[255,0,0,255] }",
                "{ 'classMaxValue':20.5, 'label':'High', 'symbol':{ 'type':'esriPMS', 'imageData':'iVBORw0KGgo=' }"));
            var pictures = AutoIconset.ExtractPictureSymbols(renderer);
            var colors = DisplayStyleResolver.BuildMarkerSymConfigJson(AutoSymbology.Extract(renderer));
            var sym = Kept(AutoIconset.MergeIconAndColorConfig("u", "g", pictures, colors));

            Assert.Null(DisplayStyleResolver.ResolveIconsetPath(sym, N("3")));
            Assert.Equal("#00FF00", DisplayStyleResolver.ToHex6(DisplayStyleResolver.ResolveColor(sym, N("3")).Value));
            Assert.Equal("u/g/" + pictures.Symbols[0].FileName, DisplayStyleResolver.ResolveIconsetPath(sym, N("15")));
            Assert.Null(DisplayStyleResolver.ResolveIconsetPath(sym, N("99")));

            var shown = LayerSymbols.FromRenderer(renderer, pictures);
            Assert.Equal("#00FF00", shown[0].Fill);
            Assert.NotNull(shown[1].Picture);
        }

        [Theory]
        [InlineData("'normalizationField':'AREA','normalizationType':'esriNormalizeByField'")]
        [InlineData("'normalizationType':'esriNormalizeByPercentOfTotal'")]
        [InlineData("'valueExpression':'$feature.A / $feature.B'")]
        public void Ranges_over_a_calculated_number_are_not_guessed(string extra)
        {
            var renderer = J(Points.Replace("'minValue'", extra + ",'minValue'"));
            Assert.True(AutoSymbology.RangesNeedCalculation(renderer));
            Assert.True(AutoSymbology.Extract(renderer).IsEmpty);
            Assert.Empty(LayerSymbols.FromRenderer(renderer, null));

            // Their pictures must not become the icon of the whole layer either.
            var picture = J(Points.Replace("'minValue'", extra + ",'minValue'")
                .Replace(Dot + "[255,0,0,255]", "'type':'esriPMS','imageData':'iVBORw0KGgo='"));
            Assert.Null(AutoIconset.MergeIconAndColorConfig("u", "g", AutoIconset.ExtractPictureSymbols(picture), null));
        }

        [Fact]
        public void The_page_says_when_a_layers_own_colors_are_missing()
        {
            Assert.False(AutoSymbology.RangesNeedCalculation(J(Points)));
            Assert.False(AutoSymbology.RangesNeedCalculation(J(Points.Replace("'minValue'", "'normalizationType':'esriNormalizeNone','minValue'"))));
            var layer = new ArcGisLayer { HasDisplayConfig = true };
            Assert.Equal("Drawn with the layer's own symbols.", layer.SymbolsNote);
            layer.ColorsNeedCalculation = true;
            Assert.Contains("a calculation", layer.SymbolsNote);
            layer.SymJson = "{}";
            Assert.Equal("Drawn with the symbols it was shared with.", layer.SymbolsNote);
        }
    }
}
