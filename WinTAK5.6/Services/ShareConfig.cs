using System;
using System.Globalization;
using System.IO;
using FeatureLink.Models;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace FeatureLink.Services
{
    /// <summary>
    /// Parses a received <c>.featurelinkshare</c> file (CONFIG-FORMAT.md) into the values the dock
    /// pane applies. Kept free of WinTAK types so the parsing rules can be unit-tested without the
    /// SDK; the dock pane still owns consent, duplicate detection and the download.
    ///
    /// Every field read here comes from another TAK user, so reads are type-tolerant:
    /// <c>"private":"yes"</c> or <c>"iv":99999999999999</c> fall back to a default instead of
    /// throwing out of an implicit <c>JToken</c> conversion.
    /// </summary>
    public sealed class ShareConfig
    {
        /// <summary>Highest share schema version this build writes and reads.</summary>
        public const int SchemaVersion = 2;

        public int Version { get; private set; }
        public string Url { get; private set; }
        /// <summary>The file invites to a team: <see cref="Url"/> is where the team's positions go, not a
        /// layer to draw. ATAK and TAKX write these (<c>"type":"pli_endpoint"</c>).</summary>
        public bool IsTeamInvite { get; private set; }
        public bool IsPrivate { get; private set; }
        /// <summary>Sanitized display name, or null when the share names none.</summary>
        public string Name { get; private set; }
        public int RecurrenceInterval { get; private set; }
        public string RecurrenceUnit { get; private set; }
        public string SymJson { get; private set; }
        public string LblJson { get; private set; }
        public string PopupJson { get; private set; }
        public string ShpJson { get; private set; }
        public bool HasDisplayConfig { get; private set; }

        /// <summary>Why the share was refused, phrased for the status line. Null on success.</summary>
        public string Error { get; private set; }
        /// <summary><see cref="UrlGuard"/>'s reason when the layer URL was refused (the caller logs
        /// those); null otherwise.</summary>
        public string UrlRejectReason { get; private set; }

        public bool Ok => Error == null;

        /// <summary>Parses with <see cref="SafeJson"/>'s size and depth limits. Every problem, a cut-off
        /// file included, is returned in <see cref="Error"/>.</summary>
        public static ShareConfig Parse(string json)
        {
            JObject parsed;
            try { parsed = SafeJson.ParseObject(json); }
            catch (Exception ex) when (ex is JsonException || ex is InvalidDataException)
            {
                Log.Warn("Could not read a FeatureLink share: " + ex.Message);
                return new ShareConfig().Fail(
                    "That file is damaged or is not a FeatureLink file. Ask for it to be sent again.");
            }
            return FromJObject(parsed);
        }

        public static ShareConfig FromJObject(JObject o)
        {
            var result = new ShareConfig();

            result.Version = ToInt(o["v"]) ?? SchemaVersion;
            if (result.Version > SchemaVersion)
                return result.Fail($"This FeatureLink share uses schema v{result.Version}, which this build cannot read.");

            string type = o["type"]?.Type == JTokenType.String ? (string)o["type"] : null;
            if (type == "credentials")
                return result.Fail("That file holds sign-in settings, not a layer or a team.");
            result.IsTeamInvite = type == "pli_endpoint" || type == "pli_config";

            string url = o["url"]?.Type == JTokenType.String ? (string)o["url"] : null;
            if (string.IsNullOrEmpty(url))
                return result.Fail(result.IsTeamInvite ? "That team invite has no link in it."
                    : "That FeatureLink file has no layer in it.");
            result.Url = url;

            var check = UrlGuard.ValidateServiceUrl(url);
            if (!check.Ok)
            {
                result.UrlRejectReason = check.Reason;
                return result.Fail((result.IsTeamInvite ? "That team invite can't be used. "
                    : "That shared layer can't be used. ") + check.Reason);
            }

            result.IsPrivate = ToBool(o["private"]) ?? false;
            var layerObj = o["layer"] as JObject;
            // A layer code ("type":"layer_config") has its name beside the link.
            var nameToken = layerObj?["name"] ?? (type == null ? null : o["name"]);
            string rawName = nameToken?.Type == JTokenType.String ? (string)nameToken : null;
            result.Name = UrlGuard.SanitizeDisplayName(rawName);

            var freqObj = o["freq"] as JObject;
            result.RecurrenceInterval = ToInt(freqObj?["iv"]) ?? 0;
            result.RecurrenceUnit = freqObj?["u"]?.Type == JTokenType.String
                ? (string)freqObj["u"] : ArcGisLayer.DefaultRecurrenceUnit;

            var symObj = o["sym"] as JObject;
            var lblObj = o["lbl"] as JObject;
            var popupObj = o["popup"] as JObject;
            var shpObj = o["shp"] as JObject;
            result.HasDisplayConfig = symObj != null || lblObj != null
                || popupObj != null || shpObj != null || o["cm"] != null;
            result.SymJson = symObj?.ToString(Newtonsoft.Json.Formatting.None);
            result.LblJson = lblObj?.ToString(Newtonsoft.Json.Formatting.None);
            result.PopupJson = popupObj?.ToString(Newtonsoft.Json.Formatting.None);
            result.ShpJson = shpObj?.ToString(Newtonsoft.Json.Formatting.None);
            return result;
        }

        private ShareConfig Fail(string error)
        {
            Error = error;
            return this;
        }

        public static bool? ToBool(JToken t)
        {
            if (t == null || t.Type == JTokenType.Null) return null;
            if (t.Type == JTokenType.Boolean) return (bool)t;
            bool parsed;
            return bool.TryParse(t.ToString(), out parsed) ? parsed : (bool?)null;
        }

        public static int? ToInt(JToken t)
        {
            if (t == null || t.Type == JTokenType.Null) return null;
            if (t.Type == JTokenType.Integer || t.Type == JTokenType.Float)
            {
                double d = (double)t;
                if (double.IsNaN(d) || d < int.MinValue || d > int.MaxValue) return null;
                return (int)d;
            }
            int parsed;
            return int.TryParse(t.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed)
                ? parsed : (int?)null;
        }
    }
}
