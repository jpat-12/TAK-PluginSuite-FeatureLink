using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Reflection;
using System.Text;
using FeatureLink.Models;
using Newtonsoft.Json.Linq;

namespace FeatureLink.Services
{
    /// <summary>What a FeatureLink marker looks like on the map right now, as far as it could be
    /// read.</summary>
    public sealed class MarkerSnapshot
    {
        public bool HasPosition { get; set; }
        public double Lat { get; set; } = double.NaN;
        public double Lon { get; set; } = double.NaN;

        /// <summary>The marker's name, or null when it could not be read.</summary>
        public string Callsign { get; set; }

        /// <summary>The marker's remarks, or null when they could not be read.</summary>
        public string Remarks { get; set; }
    }

    /// <summary>The changes to send for one feature, and what could not be sent and why.</summary>
    public sealed class FeatureEditPlan
    {
        public bool MovePosition { get; set; }
        public double NewLat { get; set; }
        public double NewLon { get; set; }

        /// <summary>Column to write the new name to, or null when the name is not being sent.</summary>
        public string CallsignField { get; set; }
        public string NewCallsign { get; set; }

        /// <summary>Column to write the new remarks to, or null when they are not being sent.</summary>
        public string RemarksField { get; set; }
        public string NewRemarks { get; set; }

        /// <summary>Changes seen on the marker that will not be sent, each with the reason.</summary>
        public List<string> NotSent { get; } = new List<string>();

        public bool HasChanges => MovePosition || CallsignField != null || RemarksField != null;

        /// <summary>The confirmation text: what will change on which layer, plus anything left
        /// out.</summary>
        public string Describe(string layerName, string featureName)
        {
            var sb = new StringBuilder();
            sb.Append("Send these edits to \"").Append(layerName).Append("\"?\n\n");
            sb.Append("Feature: ").Append(featureName).Append('\n');
            if (MovePosition)
                sb.Append(string.Format(CultureInfo.InvariantCulture,
                    "  • Move to {0:0.000000}, {1:0.000000}\n", NewLat, NewLon));
            if (CallsignField != null)
                sb.Append("  • ").Append(CallsignField).Append(" = \"").Append(NewCallsign).Append("\"\n");
            if (RemarksField != null)
                sb.Append("  • ").Append(RemarksField).Append(" = \"").Append(Truncate(NewRemarks, 200)).Append("\"\n");
            if (NotSent.Count > 0)
            {
                sb.Append("\nNot sent:\n");
                foreach (var n in NotSent) sb.Append("  • ").Append(n).Append('\n');
            }
            sb.Append("\nThis changes the feature in ArcGIS for everyone who uses the layer.");
            return sb.ToString();
        }

        private static string Truncate(string s, int max) =>
            s == null || s.Length <= max ? s : s.Substring(0, max - 1) + "…";
    }

    /// <summary>
    /// Sending an operator's edit to a downloaded marker back to the feature-layer row it came
    /// from (T-618).
    ///
    /// <para>SDK-free so it can be tested: the dock pane hands in the marker object it got from
    /// WinTAK and the <see cref="LayerFeature"/> it plotted, and gets back the exact
    /// <c>applyEdits</c> payload. What is written is deliberately narrow — the point position,
    /// and the name/remarks only when each came from exactly one column — because writing a
    /// display string into the wrong column would corrupt shared data for every user of the
    /// layer.</para>
    /// </summary>
    public static class FeatureEdits
    {
        /// <summary>A position change smaller than this (about 0.1 m) is rounding, not a move.</summary>
        public const double PositionToleranceDegrees = 1e-6;

        /// <summary>
        /// Records, on a newly plotted feature, the facts needed later to send an edit back: its
        /// object id, geometry kind, the name and remarks it was plotted with, and the single
        /// column each of those came from (when there is one).
        /// </summary>
        public static void CaptureSource(LayerFeature lf, IReadOnlyDictionary<string, string> attributes,
            string geometryKind, string objectIdField, string displayField, string downloadedRemarks)
        {
            if (lf == null) return;
            lf.GeometryKind = string.IsNullOrEmpty(geometryKind) ? "point" : geometryKind;
            lf.PlottedCallsign = !string.IsNullOrEmpty(lf.Label) ? lf.Label : lf.Callsign;
            lf.PlottedRemarks = lf.Remarks ?? downloadedRemarks ?? string.Empty;

            // The layer metadata names the object-id column; when that fetch failed, fall back to
            // the conventional names. The send re-reads the real column name before writing.
            string oid = null;
            if (!string.IsNullOrEmpty(objectIdField)) TryGet(attributes, objectIdField, out oid);
            if (oid == null)
                foreach (var name in FallbackObjectIdFields)
                    if (TryGet(attributes, name, out oid)) break;
            lf.ObjectId = string.IsNullOrEmpty(oid) ? null : oid;

            lf.CallsignField = SourceField(attributes, lf.PlottedCallsign,
                CallsignCandidates(displayField), objectIdField);
            lf.RemarksField = SourceField(attributes, lf.PlottedRemarks,
                new[] { "tak_remarks" }, objectIdField);
        }

        private static readonly string[] FallbackObjectIdFields = { "OBJECTID", "FID", "OID" };

        /// <summary>Columns a marker name is conventionally read from, in the order the download
        /// tries them (see <c>ArcGisFeatureService.DeriveCallsign</c>).</summary>
        public static IEnumerable<string> CallsignCandidates(string displayField)
        {
            yield return "tak_callsign";
            if (!string.IsNullOrEmpty(displayField) && !ArcGisFeatureService.LooksLikeObjectId(displayField))
                yield return displayField;
            foreach (var f in ArcGisFeatureService.ConventionalNameFields) yield return f;
        }

        /// <summary>
        /// The one attribute column whose value is exactly <paramref name="value"/>: the first
        /// matching preferred column, else the only other column holding that value. Null when
        /// the value is empty, matches no column, or matches several non-preferred columns (the
        /// source is then ambiguous and nothing should be written).
        /// </summary>
        public static string SourceField(IReadOnlyDictionary<string, string> attributes, string value,
            IEnumerable<string> preferred, string objectIdField)
        {
            if (attributes == null || string.IsNullOrEmpty(value)) return null;

            foreach (var name in preferred ?? Enumerable.Empty<string>())
            {
                string v;
                if (TryGet(attributes, name, out v) && string.Equals(v, value, StringComparison.Ordinal))
                    return ActualKey(attributes, name);
            }

            string only = null;
            foreach (var kv in attributes)
            {
                if (!string.Equals(kv.Value, value, StringComparison.Ordinal)) continue;
                if (IsObjectIdColumn(kv.Key, objectIdField)) continue;
                if (only != null) return null;   // ambiguous
                only = kv.Key;
            }
            return only;
        }

        /// <summary>Compares the marker with what was plotted and decides what to send.</summary>
        public static FeatureEditPlan Plan(LayerFeature baseline, MarkerSnapshot current)
        {
            var plan = new FeatureEditPlan();
            if (baseline == null || current == null) return plan;

            if (current.HasPosition && GeoMath.IsUsable(current.Lat, current.Lon)
                && (Math.Abs(current.Lat - baseline.Lat) > PositionToleranceDegrees
                    || Math.Abs(current.Lon - baseline.Lon) > PositionToleranceDegrees))
            {
                if (string.Equals(baseline.GeometryKind ?? "point", "point", StringComparison.Ordinal))
                {
                    plan.MovePosition = true;
                    plan.NewLat = current.Lat;
                    plan.NewLon = current.Lon;
                }
                else
                {
                    plan.NotSent.Add("the new position: only a point feature can be moved from its "
                                     + "marker, and this one is a " + baseline.GeometryKind + ".");
                }
            }

            if (current.Callsign != null
                && !string.Equals(current.Callsign.Trim(), (baseline.PlottedCallsign ?? string.Empty).Trim(),
                    StringComparison.Ordinal))
            {
                if (baseline.CallsignField != null)
                {
                    plan.CallsignField = baseline.CallsignField;
                    plan.NewCallsign = current.Callsign.Trim();
                }
                else
                {
                    plan.NotSent.Add("the new name: the marker's name did not come from a single "
                                     + "column of the layer.");
                }
            }

            if (current.Remarks != null
                && !string.Equals(NormalizeText(current.Remarks), NormalizeText(baseline.PlottedRemarks),
                    StringComparison.Ordinal))
            {
                if (baseline.RemarksField != null)
                {
                    plan.RemarksField = baseline.RemarksField;
                    plan.NewRemarks = current.Remarks.Trim();
                }
                else
                {
                    plan.NotSent.Add("the new remarks: they were built from several columns (a popup "
                                     + "config), so there is no single column to write them to.");
                }
            }

            return plan;
        }

        /// <summary>The <c>updates</c> parameter of an <c>applyEdits</c> call for one feature.
        /// Geometry is sent in WGS84 with its spatial reference stated, so the server projects it
        /// into the layer's own coordinate system.</summary>
        public static JArray BuildUpdates(string objectIdField, long objectId, FeatureEditPlan plan)
        {
            if (string.IsNullOrEmpty(objectIdField)) throw new ArgumentException("objectIdField is required");
            if (plan == null || !plan.HasChanges) throw new ArgumentException("nothing to send");

            var attributes = new JObject { [objectIdField] = objectId };
            if (plan.CallsignField != null) attributes[plan.CallsignField] = plan.NewCallsign ?? string.Empty;
            if (plan.RemarksField != null) attributes[plan.RemarksField] = plan.NewRemarks ?? string.Empty;

            var feature = new JObject { ["attributes"] = attributes };
            if (plan.MovePosition)
            {
                feature["geometry"] = new JObject
                {
                    ["x"] = plan.NewLon,
                    ["y"] = plan.NewLat,
                    ["spatialReference"] = new JObject { ["wkid"] = 4326 },
                };
            }
            return new JArray { feature };
        }

        /// <summary>Object ids arrive as attribute strings; accept only a whole number.</summary>
        public static bool TryParseObjectId(string text, out long objectId)
        {
            objectId = 0;
            if (string.IsNullOrWhiteSpace(text)) return false;
            string t = text.Trim();
            if (long.TryParse(t, NumberStyles.Integer, CultureInfo.InvariantCulture, out objectId)) return true;
            // An integer that went through a double ("12.0") is still an id.
            double d;
            if (double.TryParse(t, NumberStyles.Float, CultureInfo.InvariantCulture, out d)
                && !double.IsNaN(d) && !double.IsInfinity(d) && Math.Floor(d) == d
                && d >= long.MinValue && d <= long.MaxValue)
            {
                objectId = (long)d;
                return true;
            }
            return false;
        }

        // ── Reading the marker ───────────────────────────────────────────────────────────

        private static readonly string[] PositionProperties =
            { "Position", "Location", "GeoPosition", "GeoPoint", "Point", "Coordinate" };
        private static readonly string[] LatitudeProperties = { "Latitude", "Lat" };
        private static readonly string[] LongitudeProperties = { "Longitude", "Lon", "Lng" };
        private static readonly string[] CallsignProperties = { "Callsign", "Title", "Name", "Label" };
        private static readonly string[] RemarksProperties = { "Remarks", "Description" };

        /// <summary>
        /// Reads a map item's current position, name and remarks by property name.
        ///
        /// <para>By reflection because no reviewed WinTAK SDK sample reads a marker's state, so
        /// the member names are not confirmed against the 5.6 assemblies (the same approach
        /// <c>IconsetInstaller</c> takes). Whatever cannot be found is left null and reported as
        /// "could not be read" rather than guessed: sending a wrong position is worse than
        /// sending nothing.</para>
        /// </summary>
        public static MarkerSnapshot ReadMarker(object item)
        {
            var snap = new MarkerSnapshot();
            if (item == null) return snap;

            foreach (var name in PositionProperties)
            {
                object pos = GetProperty(item, name);
                if (pos == null) continue;
                double lat, lon;
                if (TryGetDouble(pos, LatitudeProperties, out lat)
                    && TryGetDouble(pos, LongitudeProperties, out lon)
                    && GeoMath.IsUsable(lat, lon))
                {
                    snap.HasPosition = true;
                    snap.Lat = lat;
                    snap.Lon = lon;
                    break;
                }
            }

            snap.Callsign = FirstString(item, CallsignProperties);
            snap.Remarks = FirstString(item, RemarksProperties);
            return snap;
        }

        private static object GetProperty(object target, string name)
        {
            try
            {
                var p = target.GetType().GetProperty(name, BindingFlags.Public | BindingFlags.Instance);
                if (p == null || !p.CanRead || p.GetIndexParameters().Length > 0) return null;
                return p.GetValue(target, null);
            }
            catch (Exception)
            {
                // A property getter on a disposed SDK object can throw; that is "unknown".
                return null;
            }
        }

        private static bool TryGetDouble(object target, string[] names, out double value)
        {
            value = double.NaN;
            foreach (var name in names)
            {
                object v = GetProperty(target, name);
                if (v is double d) { value = d; return true; }
                if (v is float f) { value = f; return true; }
                if (v is decimal m) { value = (double)m; return true; }
            }
            return false;
        }

        private static string FirstString(object target, string[] names)
        {
            foreach (var name in names)
            {
                if (GetProperty(target, name) is string s) return s;
            }
            return null;
        }

        // ── Helpers ──────────────────────────────────────────────────────────────────────

        private static bool TryGet(IReadOnlyDictionary<string, string> attributes, string name, out string value)
        {
            value = null;
            if (attributes == null || string.IsNullOrEmpty(name)) return false;
            if (attributes.TryGetValue(name, out value)) return true;
            foreach (var kv in attributes)
            {
                if (string.Equals(kv.Key, name, StringComparison.OrdinalIgnoreCase))
                {
                    value = kv.Value;
                    return true;
                }
            }
            return false;
        }

        /// <summary>The column name as the layer spells it, which is what applyEdits needs.</summary>
        private static string ActualKey(IReadOnlyDictionary<string, string> attributes, string name)
        {
            if (attributes.ContainsKey(name)) return name;
            foreach (var kv in attributes)
                if (string.Equals(kv.Key, name, StringComparison.OrdinalIgnoreCase)) return kv.Key;
            return name;
        }

        private static bool IsObjectIdColumn(string column, string objectIdField) =>
            (!string.IsNullOrEmpty(objectIdField)
             && string.Equals(column, objectIdField, StringComparison.OrdinalIgnoreCase))
            || ArcGisFeatureService.LooksLikeObjectId(column);

        private static string NormalizeText(string s) =>
            (s ?? string.Empty).Replace("\r\n", "\n").Trim();
    }
}
