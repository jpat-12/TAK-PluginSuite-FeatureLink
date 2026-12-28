using System;
using System.Collections.Generic;
using System.Linq;
using FeatureLink.Models;
using FeatureLink.Services;
using Xunit;

namespace FeatureLink.Tests
{
    /// <summary>The panel's short lines may only say what is known. All data here is made up.</summary>
    public class PanelTextTests
    {
        private static readonly DateTime Now = new DateTime(2026, 1, 2, 12, 0, 0, DateTimeKind.Utc);

        private static ArcGisLayer Layer(string type, int plotted, double minutesAgo)
        {
            var layer = new ArcGisLayer("L", "https://h/a/rest/services/X/FeatureServer/0", type);
            layer.LastSyncTicks = Now.AddMinutes(-minutesAgo).Ticks;
            layer.AllFeatures = Enumerable.Range(0, plotted).Select(i => new LayerFeature()).ToList();
            return layer;
        }

        [Fact]
        public void A_plotted_layer_says_how_many_and_how_old()
        {
            Assert.Equal("48 on map, updated 1 min ago", PanelText.LayerSummary(Layer("public", 48, 1.5), Now));
            Assert.Equal("Private, 9 on map, 2 min ago", PanelText.LayerSummary(Layer("private", 9, 2), Now));
        }

        [Fact]
        public void A_hidden_layer_is_not_said_to_be_on_the_map()
        {
            var layer = Layer("public", 48, 1);
            layer.Visible = false;
            Assert.Equal("48 hidden, updated 1 min ago", PanelText.LayerSummary(layer, Now));
        }

        [Fact]
        public void After_a_restart_the_saved_count_is_not_said_to_be_on_the_map()
        {
            var layer = Layer("public", 0, 120);
            layer.FeatureCount = 1;
            Assert.Equal("1 feature, updated 2 hours ago", PanelText.LayerSummary(layer, Now));
        }

        [Fact]
        public void A_running_download_says_so()
        {
            var layer = Layer("public", 5, 1);
            layer.IsUpdating = true;
            Assert.Equal("Updating", PanelText.LayerSummary(layer, Now));
        }

        [Theory]
        [InlineData(3, 4, "3 layers on the map")]
        [InlineData(1, 1, "1 layer on the map")]
        [InlineData(0, 2, "2 layers")]
        [InlineData(0, 0, "No layers yet")]
        public void The_line_above_the_list(int onMap, int onDevice, string expected) =>
            Assert.Equal(expected, PanelText.LayerCount(onMap, onDevice));

        [Theory]
        [InlineData(-5, "just now")]
        [InlineData(0.5, "just now")]
        [InlineData(59, "59 min ago")]
        [InlineData(60, "1 hour ago")]
        [InlineData(60 * 49, "2 days ago")]
        public void Ages(double minutes, string expected) =>
            Assert.Equal(expected, PanelText.Ago(TimeSpan.FromMinutes(minutes)));

        [Fact]
        public void Sending_is_only_said_while_it_works()
        {
            Assert.Equal("Sending to T", PanelText.PositionHeadline("T", true, true, 0, true));
            Assert.Equal("Starting to send to T", PanelText.PositionHeadline("T", true, true, 0, false));
            Assert.Equal("Can't reach T", PanelText.PositionHeadline("T", true, true, 1, true));
            Assert.Equal("Not sending to T", PanelText.PositionHeadline("T", false, true, 0, true));
            Assert.Equal("Not sending to T", PanelText.PositionHeadline("T", true, false, 0, true));
        }

        [Theory]
        [InlineData(true, true, 30, "Every 30 seconds")]
        [InlineData(true, true, 1, "Every second")]
        [InlineData(false, true, 60, "Switch on to send your position every 1 minute.")]
        [InlineData(true, false, 30, "Sign in to ArcGIS to send your position.")]
        public void The_line_under_it(bool on, bool signedIn, int seconds, string expected) =>
            Assert.Equal(expected, PanelText.PositionDetail(on, signedIn, seconds));

        [Fact]
        public void The_interval_list_keeps_an_unusual_interval_and_ends_with_other()
        {
            var seconds = PanelText.RefreshChoices(47).Select(c => c.Seconds).ToList();
            Assert.Contains(47, seconds);
            Assert.Equal(RefreshChoice.OtherSeconds, seconds.Last());
            Assert.Equal(seconds.Take(seconds.Count - 1).OrderBy(s => s), seconds.Take(seconds.Count - 1));
            Assert.Equal(PanelText.RefreshChoices(30).Count, seconds.Count - 1);

            // WPF finds the selected entry by equality, and shows and reads out ToString.
            Assert.Equal(new RefreshChoice(180), new RefreshChoice(180));
            Assert.Equal("3 minutes", new RefreshChoice(180).ToString());
            Assert.Equal("Never", new RefreshChoice(0).ToString());
        }

        [Theory]
        [InlineData("https://h/a/rest/services/Alpha_Team/FeatureServer/0", "Alpha Team")]
        [InlineData("https://h/a/rest/services/Alpha%20Team/FeatureServer?token=x", "Alpha Team")]
        [InlineData("https://h/elsewhere", "your team")]
        [InlineData(null, "your team")]
        public void Team_names_come_from_the_address(string url, string expected) =>
            Assert.Equal(expected, PanelText.TeamName(url));

        [Fact]
        public void A_team_name_can_not_carry_control_characters_or_run_on()
        {
            string name = PanelText.TeamName("https://h/services/a%0Ab%E2%80%AE" + new string('x', 300) + "/FeatureServer/0");
            Assert.DoesNotContain(name, c => char.IsControl(c) || c == '\u202E');
            Assert.True(name.Length <= 81, name.Length + " characters");
        }
    }
}
