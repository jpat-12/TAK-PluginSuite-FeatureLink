using System.Xml.Linq;

namespace FeatureLink.Models
{
    /// <summary>
    /// PLI (Position Location Information) auto-send configuration — mirrors the
    /// PREF_PLI_LAYER_URL / PREF_PLI_OBJECT_ID / PREF_PLI_AUTO_SEND SharedPreferences keys from
    /// FeatureLinkDropDownReceiver.java.
    /// </summary>
    public class PliSettings
    {
        public string PliLayerUrl { get; set; }

        /// <summary>ObjectID of this device's own PLI row once the first add succeeds; -1 = not
        /// yet created, so the next send does an add rather than an update.</summary>
        public long PliObjectId { get; set; } = -1;

        public bool AutoSendEnabled { get; set; }

        public XElement ToXElement()
        {
            return new XElement("Pli",
                new XElement("PliLayerUrl", PliLayerUrl ?? string.Empty),
                new XElement("PliObjectId", PliObjectId),
                new XElement("AutoSendEnabled", AutoSendEnabled));
        }

        public static PliSettings FromXElement(XElement el)
        {
            if (el == null) return new PliSettings();
            // Tolerant reads, as in ArcGisLayer.FromXElement: an explicit (long?)/(bool?) cast
            // throws on a hand-edited or truncated value, and SettingsStore.Load() then discards
            // every layer along with the PLI block.
            string url = el.Element("PliLayerUrl")?.Value;
            return new PliSettings
            {
                PliLayerUrl = string.IsNullOrEmpty(url) ? null : url,
                PliObjectId = ParseLong(el.Element("PliObjectId")?.Value, -1),
                AutoSendEnabled = ParseBool(el.Element("AutoSendEnabled")?.Value, false),
            };
        }

        private static long ParseLong(string raw, long fallback)
        {
            long v;
            return raw != null && long.TryParse(raw.Trim(), System.Globalization.NumberStyles.Integer,
                System.Globalization.CultureInfo.InvariantCulture, out v) ? v : fallback;
        }

        private static bool ParseBool(string raw, bool fallback)
        {
            bool v;
            return raw != null && bool.TryParse(raw.Trim(), out v) ? v : fallback;
        }
    }
}
