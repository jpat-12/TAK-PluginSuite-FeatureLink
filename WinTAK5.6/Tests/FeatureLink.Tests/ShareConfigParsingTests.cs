using System;
using FeatureLink.Models;
using FeatureLink.Services;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace FeatureLink.Tests
{
    /// <summary>
    /// Parsing of a received <c>.featurelinkshare</c> file (CONFIG-FORMAT.md), as the dock pane's
    /// share import applies it. Payloads are synthetic and modelled on what each client writes:
    /// ATAK/WinTAK's v2 share, TAK Portal's compact Mode-2 export, and a v1 file with no "v".
    /// </summary>
    public class ShareConfigParsingTests
    {
        private const string LayerUrl = "https://services.example.com/arcgis/rest/services/Demo/FeatureServer/0";

        private static string J(string singleQuoted) => singleQuoted.Replace('\'', '"');

        [Fact]
        public void Full_v2_share_maps_every_field()
        {
            var s = ShareConfig.Parse(J(@"{
              'v': 2, 'url': '" + LayerUrl + @"',
              'layer': { 'name': 'Demo Layer', 'opacity': 1.0, 'visible': true },
              'private': true,
              'freq': { 'iv': 5, 'u': 'm' },
              'sym': { 't':'s', 'c':'#3388ff' },
              'lbl': { 'f':'NAME' },
              'popup': { 't':'NAME', 'flds':['NAME'] },
              'shp': { 's': { 'sc':'#FF808080', 'sw':2 } }
            }"));

            Assert.True(s.Ok);
            Assert.Null(s.Error);
            Assert.Equal(2, s.Version);
            Assert.Equal(LayerUrl, s.Url);
            Assert.True(s.IsPrivate);
            Assert.Equal("Demo Layer", s.Name);
            Assert.Equal(5, s.RecurrenceInterval);
            Assert.Equal("m", s.RecurrenceUnit);
            Assert.True(s.HasDisplayConfig);
            Assert.Equal("{\"t\":\"s\",\"c\":\"#3388ff\"}", s.SymJson);
            Assert.Equal("{\"f\":\"NAME\"}", s.LblJson);
            Assert.Equal("{\"t\":\"NAME\",\"flds\":[\"NAME\"]}", s.PopupJson);
            Assert.Equal("{\"s\":{\"sc\":\"#FF808080\",\"sw\":2}}", s.ShpJson);
        }

        [Fact]
        public void Minimal_share_gets_defaults()
        {
            var s = ShareConfig.Parse(J("{ 'url': '" + LayerUrl + "' }"));

            Assert.True(s.Ok);
            Assert.Equal(ShareConfig.SchemaVersion, s.Version); // no "v" reads as current
            Assert.False(s.IsPrivate);
            Assert.Null(s.Name);
            Assert.Equal(0, s.RecurrenceInterval);
            Assert.Equal(ArcGisLayer.DefaultRecurrenceUnit, s.RecurrenceUnit);
            Assert.False(s.HasDisplayConfig);
            Assert.Null(s.SymJson);
            Assert.Null(s.LblJson);
            Assert.Null(s.PopupJson);
            Assert.Null(s.ShpJson);
        }

        [Fact]
        public void Share_written_by_older_version_is_read()
        {
            var s = ShareConfig.Parse(J("{ 'v': 1, 'url': '" + LayerUrl + "', 'layer': { 'name': 'Old' } }"));
            Assert.True(s.Ok);
            Assert.Equal(1, s.Version);
            Assert.Equal("Old", s.Name);
        }

        [Theory]
        [InlineData("3")]
        [InlineData("99")]
        [InlineData("'3'")]
        public void Newer_schema_is_refused_naming_the_version(string v)
        {
            var s = ShareConfig.Parse(J("{ 'v': " + v + ", 'url': '" + LayerUrl + "' }"));
            Assert.False(s.Ok);
            Assert.Contains("schema v", s.Error);
            Assert.Null(s.Url);
        }

        [Theory]
        [InlineData("{ }")]
        [InlineData("{ 'url': '' }")]
        [InlineData("{ 'url': null }")]
        [InlineData("{ 'url': 42 }")]
        [InlineData("{ 'url': { 'href': 'x' } }")]
        public void Missing_or_non_string_url_is_refused(string json)
        {
            var s = ShareConfig.Parse(J(json));
            Assert.False(s.Ok);
            Assert.Equal("That FeatureLink file has no layer in it.", s.Error);
            Assert.Null(s.UrlRejectReason);
        }

        [Theory]
        [InlineData("http://services.example.com/arcgis/rest/services/Demo/FeatureServer/0")]
        [InlineData("https://127.0.0.1/arcgis/rest/services/Demo/FeatureServer/0")]
        [InlineData("https://10.1.2.3/arcgis/rest/services/Demo/FeatureServer/0")]
        [InlineData("https://services.example.com@10.0.0.1/arcgis/rest/services/Demo/FeatureServer/0")]
        [InlineData("https://services.example.com/not/a/service")]
        [InlineData("file:///C:/Windows/win.ini")]
        public void Unsafe_url_is_refused_with_the_guard_reason(string url)
        {
            var s = ShareConfig.Parse(new JObject { ["url"] = url }.ToString());
            Assert.False(s.Ok);
            Assert.NotNull(s.UrlRejectReason);
            Assert.Equal("That shared layer can't be used. " + s.UrlRejectReason, s.Error);
            Assert.Equal(url, s.Url);
        }

        [Theory]
        [InlineData("true", true)]
        [InlineData("false", false)]
        [InlineData("'true'", true)]
        [InlineData("'False'", false)]
        [InlineData("'yes'", false)]
        [InlineData("1", false)]
        [InlineData("null", false)]
        [InlineData("{}", false)]
        public void Private_flag_is_read_tolerantly(string value, bool expected)
        {
            var s = ShareConfig.Parse(J("{ 'url': '" + LayerUrl + "', 'private': " + value + " }"));
            Assert.True(s.Ok);
            Assert.Equal(expected, s.IsPrivate);
        }

        [Theory]
        [InlineData("180", 180)]
        [InlineData("'45'", 45)]
        [InlineData("30.9", 30)]
        [InlineData("99999999999999", 0)]
        [InlineData("-99999999999999", 0)]
        [InlineData("'soon'", 0)]
        [InlineData("null", 0)]
        [InlineData("[]", 0)]
        public void Refresh_interval_is_read_tolerantly(string value, int expected)
        {
            var s = ShareConfig.Parse(J("{ 'url': '" + LayerUrl + "', 'freq': { 'iv': " + value + ", 'u': 's' } }"));
            Assert.True(s.Ok);
            Assert.Equal(expected, s.RecurrenceInterval);
            Assert.Equal("s", s.RecurrenceUnit);
        }

        [Theory]
        [InlineData("{ 'url': 'U', 'freq': 'hourly' }")]
        [InlineData("{ 'url': 'U', 'freq': [1, 2] }")]
        [InlineData("{ 'url': 'U', 'freq': { 'iv': 60, 'u': 5 } }")]
        public void Malformed_freq_block_falls_back_to_defaults(string json)
        {
            var s = ShareConfig.Parse(J(json.Replace("'U'", "'" + LayerUrl + "'")));
            Assert.True(s.Ok);
            Assert.Equal(ArcGisLayer.DefaultRecurrenceUnit, s.RecurrenceUnit);
        }

        [Theory]
        [InlineData("'layer': 'Demo'")]
        [InlineData("'layer': { 'name': 12 }")]
        [InlineData("'layer': [ 'Demo' ]")]
        public void Malformed_layer_block_leaves_the_name_unset(string fragment)
        {
            var s = ShareConfig.Parse(J("{ 'url': '" + LayerUrl + "', " + fragment + " }"));
            Assert.True(s.Ok);
            Assert.Null(s.Name);
        }

        [Fact]
        public void Name_has_control_characters_removed_and_is_capped()
        {
            string longName = new string('x', 300);
            var o = new JObject
            {
                ["url"] = LayerUrl,
                ["layer"] = new JObject { ["name"] = "  Line1\r\nLine2\u0007  " },
            };
            Assert.Equal("Line1  Line2", ShareConfig.Parse(o.ToString()).Name);

            o["layer"]["name"] = longName;
            Assert.Equal(128, ShareConfig.Parse(o.ToString()).Name.Length);
        }

        [Theory]
        [InlineData("sym")]
        [InlineData("lbl")]
        [InlineData("popup")]
        [InlineData("shp")]
        public void Any_one_display_block_counts_as_display_config(string key)
        {
            var o = new JObject { ["url"] = LayerUrl, [key] = new JObject { ["x"] = 1 } };
            Assert.True(ShareConfig.Parse(o.ToString()).HasDisplayConfig);
        }

        [Fact]
        public void Custom_marker_block_counts_as_display_config_without_being_stored()
        {
            var s = ShareConfig.Parse(J("{ 'url': '" + LayerUrl + "', 'cm': { 'OPEN': 'a.png' } }"));
            Assert.True(s.HasDisplayConfig);
            Assert.Null(s.SymJson);
        }

        [Fact]
        public void Display_blocks_that_are_not_objects_are_ignored()
        {
            var s = ShareConfig.Parse(J("{ 'url': '" + LayerUrl + "', 'sym': 'red', 'lbl': [1], 'popup': 3, 'shp': null }"));
            Assert.True(s.Ok);
            Assert.False(s.HasDisplayConfig);
            Assert.Null(s.SymJson);
            Assert.Null(s.LblJson);
            Assert.Null(s.PopupJson);
            Assert.Null(s.ShpJson);
        }

        [Fact]
        public void Portal_mode2_compact_export_round_trips_its_style_blocks()
        {
            var s = ShareConfig.Parse(J(@"{
              'v': 2, 'url': '" + LayerUrl + @"',
              'layer': { 'name': 'Demo Layer' },
              'sym': { 't':'uv', 'c':'#3388ff', 'f':'STATUS', 'uv':[{'v':'OPEN','c':'#00ff00'}] },
              'shp': { 'f':'STATUS', 'bv':{'OPEN':{'sc':'#FF00FF00','sw':4}} },
              'freq': { 'iv': 180, 'u': 's' },
              'private': false
            }"));

            Assert.True(s.Ok);
            var sym = JObject.Parse(s.SymJson);
            Assert.Equal("uv", (string)sym["t"]);
            Assert.Equal("#00ff00", (string)sym["uv"][0]["c"]);
            var shp = JObject.Parse(s.ShpJson);
            Assert.Equal(4, (int)shp["bv"]["OPEN"]["sw"]);
            Assert.Equal(180, s.RecurrenceInterval);
        }

        [Fact]
        public void Unknown_keys_are_ignored()
        {
            var s = ShareConfig.Parse(J("{ 'url': '" + LayerUrl + "', 'future': { 'a': 1 }, 'x': [1,2] }"));
            Assert.True(s.Ok);
        }

        [Theory]
        [InlineData("not json")]
        [InlineData("[1,2,3]")]
        [InlineData("{ 'url': ")]
        public void Malformed_json_says_what_to_do_instead_of_the_parsers_words(string json)
        {
            Assert.Equal("That file is damaged or is not a FeatureLink file. Ask for it to be sent again.",
                ShareConfig.Parse(J(json)).Error);
        }

        [Fact]
        public void Deeply_nested_payload_is_refused_by_the_depth_limit()
        {
            string nested = new string('[', 500) + new string(']', 500);
            string json = "{\"url\":\"" + LayerUrl + "\",\"sym\":" + nested + "}";
            Assert.False(ShareConfig.Parse(json).Ok);
        }

        [Theory]
        [InlineData("pli_endpoint")]
        [InlineData("pli_config")]
        public void A_team_invite_is_not_a_layer(string type)
        {
            var s = ShareConfig.Parse(J("{ 'v': 1, 'type': '" + type + "', 'url': '" + LayerUrl + "' }"));
            Assert.True(s.Ok);
            Assert.True(s.IsTeamInvite);
            Assert.Equal(LayerUrl, s.Url);
            Assert.False(ShareConfig.Parse(J("{ 'url': '" + LayerUrl + "' }")).IsTeamInvite);
        }

        [Fact]
        public void A_team_invite_with_an_unsafe_link_is_refused()
        {
            var s = ShareConfig.Parse(J("{ 'type': 'pli_endpoint', 'url': 'https://10.1.2.3/arcgis/rest/services/T/FeatureServer/0' }"));
            Assert.StartsWith("That team invite can't be used.", s.Error);
        }

        [Fact]
        public void A_layer_code_keeps_its_name_and_sign_in_settings_are_refused()
        {
            var s = ShareConfig.Parse(J("{ 'v': 1, 'type': 'layer_config', 'url': '" + LayerUrl + "', 'name': 'Hydrants', 'private': true }"));
            Assert.True(s.Ok);
            Assert.False(s.IsTeamInvite);
            Assert.Equal("Hydrants", s.Name);
            Assert.True(s.IsPrivate);
            Assert.False(ShareConfig.Parse(J("{ 'type': 'credentials', 'portal': 'https://example.com' }")).Ok);
        }
    }
}
