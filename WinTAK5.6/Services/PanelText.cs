using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using FeatureLink.Models;

namespace FeatureLink.Services
{
    /// <summary>One entry of a layer's "Refresh every" list.</summary>
    public sealed class RefreshChoice
    {
        /// <summary>Marks the entry that lets the operator type the seconds.</summary>
        public const int OtherSeconds = -1;

        public RefreshChoice(int seconds)
        {
            Seconds = seconds;
            Label = seconds == OtherSeconds ? "Other" : PanelText.Interval(seconds);
        }

        public int Seconds { get; }
        public string Label { get; }

        /// <summary>The list is rebuilt whenever the interval changes, and WPF finds the selected
        /// entry in it by equality.</summary>
        public override bool Equals(object obj) => obj is RefreshChoice other && other.Seconds == Seconds;
        public override int GetHashCode() => Seconds;

        /// <summary>What a screen reader says for the entry.</summary>
        public override string ToString() => Label;
    }

    /// <summary>The panel's short lines, worked out from what is really known about a layer or team.
    /// No WPF and no WinTAK types, so they are tested.</summary>
    public static class PanelText
    {
        private static readonly int[] UsualIntervals = { 0, 30, 60, 180, 300, 900, 1800, 3600 };

        /// <summary>The line under a layer's name.
        ///
        /// <para>"On map" is only said for markers plotted since WinTAK started. After a restart the
        /// saved count is a number of features, not a promise that their markers are there.</para></summary>
        public static string LayerSummary(ArcGisLayer layer, DateTime nowUtc)
        {
            if (layer.IsUpdating) return "Updating";

            var parts = new List<string>();
            if (layer.IsPrivate) parts.Add("private");

            int plotted = layer.AllFeatures == null ? 0 : layer.AllFeatures.Count;
            if (plotted > 0) parts.Add(Number(plotted) + (layer.Visible ? " on map" : " hidden"));
            else if (layer.FeatureCountKnown)
                parts.Add(Number(layer.FeatureCount) + (layer.FeatureCount == 1 ? " feature" : " features"));

            if (layer.LastSyncTicks <= 0) parts.Add("not on this device");
            else parts.Add((layer.IsPrivate ? "" : "updated ") + Ago(nowUtc - layer.LastSync));

            string line = string.Join(", ", parts);
            return char.ToUpperInvariant(line[0]) + line.Substring(1);
        }

        /// <summary>The line above the list. Same rule as <see cref="LayerSummary"/>: until a layer is
        /// updated after a restart, its markers are not claimed to be on the map.</summary>
        public static string LayerCount(int onMap, int onDevice)
        {
            if (onMap > 0) return Count(onMap, "layer") + " on the map";
            return onDevice > 0 ? Count(onDevice, "layer") : "No layers yet";
        }

        /// <summary>Whether the position really goes out, in one line. It never says "Sending" for a
        /// layer that was deleted or refuses the position.</summary>
        public static string PositionHeadline(string team, bool switchedOn, bool signedIn, int failures, bool everSent)
        {
            if (!switchedOn || !signedIn) return "Not sending to " + team;
            if (failures > 0) return "Can't reach " + team;
            return (everSent ? "Sending to " : "Starting to send to ") + team;
        }

        public static string PositionDetail(bool switchedOn, bool signedIn, int seconds)
        {
            string every = seconds == 1 ? "every second" : "every " + Interval(seconds);
            if (!signedIn) return "Sign in to ArcGIS to send your position.";
            return switchedOn ? "E" + every.Substring(1) : "Switch on to send your position " + every + ".";
        }

        /// <summary>What an invite in a file asks. It names the server, because positions go there.</summary>
        public static string TeamInviteQuestion(string url, string currentUrl, bool sending, bool ownPortal)
        {
            Uri uri;
            string server = Uri.TryCreate(url, UriKind.Absolute, out uri) ? uri.Host : url;
            string text = $"The file invites you to {TeamName(url)}, on {server}.";
            if (!string.IsNullOrEmpty(currentUrl)) text += $" You will leave {TeamName(currentUrl)}.";
            if (!ownPortal)
                text += $" {server} is not your ArcGIS portal, and it gets your ArcGIS sign-in when you send. Join only if you trust it.";
            return text + (sending ? " Your position goes to the new team from then on."
                : " Your position is not sent until you switch it on.");
        }

        /// <summary>What came of adding several layers of one service.</summary>
        public static string AddedLayers(int added, int already, IReadOnlyList<string> failed)
        {
            var parts = new List<string>();
            if (added > 0 || already == 0) parts.Add("Added " + Count(added, "layer") + ".");
            if (already > 0) parts.Add(Count(already, "layer") + (already == 1 ? " was" : " were") + " already in your list.");
            if (failed.Count > 0)
                parts.Add(Count(failed.Count, "layer") + " could not be added: "
                    + string.Join(", ", failed.Take(3)) + (failed.Count > 3 ? " and others." : "."));
            return string.Join(" ", parts);
        }

        public static string Ago(TimeSpan age)
        {
            // A clock set back after a sync must not show a negative age.
            if (age.TotalMinutes < 1) return "just now";
            if (age.TotalHours < 1) return (int)age.TotalMinutes + " min ago";
            if (age.TotalDays < 1) return Count((int)age.TotalHours, "hour") + " ago";
            return Count((int)age.TotalDays, "day") + " ago";
        }

        public static string Interval(int seconds)
        {
            if (seconds <= 0) return "Never";
            if (seconds % 3600 == 0) return Count(seconds / 3600, "hour");
            if (seconds % 60 == 0) return Count(seconds / 60, "minute");
            return Count(seconds, "second");
        }

        /// <summary>The usual intervals plus the layer's own when it is another one, so opening the list
        /// can't lose it.</summary>
        public static IReadOnlyList<RefreshChoice> RefreshChoices(int currentSeconds) =>
            UsualIntervals.Concat(new[] { Math.Max(0, currentSeconds) }).Distinct().OrderBy(s => s)
                .Concat(new[] { RefreshChoice.OtherSeconds })
                .Select(s => new RefreshChoice(s)).ToList();

        /// <summary>The service's own name out of <c>…/services/&lt;Name&gt;/FeatureServer/0</c>, or null
        /// when the address isn't shaped like that.</summary>
        public static string ServiceName(string url)
        {
            string path = (url ?? string.Empty).Trim();
            int query = path.IndexOf('?');
            if (query >= 0) path = path.Substring(0, query);

            var parts = path.TrimEnd('/').Split('/');
            for (int i = parts.Length - 1; i > 0; i--)
                if (parts[i].Equals("FeatureServer", StringComparison.OrdinalIgnoreCase)
                    || parts[i].Equals("MapServer", StringComparison.OrdinalIgnoreCase))
                    return parts[i - 1];
            return null;
        }

        /// <summary>What to call the team a position goes to. FeatureLink stores only the layer's
        /// address, and ArcGIS writes the name in it with underscores for spaces.</summary>
        public static string TeamName(string url)
        {
            string name = ServiceName(url);
            if (string.IsNullOrEmpty(name)) return "your team";
            // Someone else chose this address. Format characters could turn the text around on screen.
            name = string.Concat(Uri.UnescapeDataString(name).Replace('_', ' ')
                .Where(c => char.GetUnicodeCategory(c) != UnicodeCategory.Format));
            name = UrlGuard.SanitizeDisplayName(name, 80);
            return string.IsNullOrEmpty(name) ? "your team" : name;
        }

        private static string Count(int n, string unit) => Number(n) + " " + unit + (n == 1 ? "" : "s");

        private static string Number(long n) => n.ToString("N0", CultureInfo.CurrentCulture);
    }
}
