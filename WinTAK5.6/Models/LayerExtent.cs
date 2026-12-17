using System;
using System.Collections.Generic;
using System.Globalization;
using System.Xml.Linq;

namespace FeatureLink.Models
{
    /// <summary>
    /// The geographic bounds of a layer's plotted features, and the camera settings needed to
    /// frame them.
    ///
    /// <para>Computed from the DOWNLOADED features rather than from the service's published
    /// <c>extent</c>, for two reasons. The published extent is in the layer's native spatial
    /// reference — usually Web Mercator — and would need reprojecting, whereas downloaded features
    /// are already WGS84 because the query asks for <c>outSR=4326</c>. And the published extent
    /// describes the whole source layer, while this describes what is actually on the operator's
    /// map, which is what "zoom to this layer" should mean when a download was capped or
    /// filtered.</para>
    /// </summary>
    public sealed class LayerExtent
    {
        public double MinLat { get; set; }
        public double MinLon { get; set; }
        public double MaxLat { get; set; }
        public double MaxLon { get; set; }

        public bool IsValid =>
            !double.IsNaN(MinLat) && !double.IsNaN(MinLon)
            && !double.IsNaN(MaxLat) && !double.IsNaN(MaxLon)
            && MinLat <= MaxLat && MinLon <= MaxLon;

        public double CenterLat => (MinLat + MaxLat) / 2.0;
        public double CenterLon => (MinLon + MaxLon) / 2.0;

        /// <summary>North–south span in degrees.</summary>
        public double LatSpan => MaxLat - MinLat;

        /// <summary>East–west span in degrees.</summary>
        public double LonSpan => MaxLon - MinLon;

        /// <summary>Metres per degree of latitude. Constant enough for framing a viewport.</summary>
        private const double MetresPerDegreeLat = 111_320.0;

        /// <summary>Assumed map viewport width in pixels. The real one is not reachable from a
        /// plugin, and being wrong here only means the layer is framed slightly loose or tight —
        /// the padding below absorbs it.</summary>
        private const double AssumedViewportPixels = 1200.0;

        /// <summary>Extra room around the data so the outermost markers are not against the edge.</summary>
        private const double PaddingFactor = 1.25;

        /// <summary>Floor for the computed resolution, so a single feature — or several at the
        /// same position — does not zoom to a metre per pixel and lose all context.</summary>
        private const double MinMetresPerPixel = 2.0;

        /// <summary>
        /// Ground resolution, in metres per pixel, that frames this extent.
        ///
        /// <para>Longitude degrees shrink with latitude, so the east–west span is scaled by
        /// <c>cos(latitude)</c>; without that, a wide extent at high latitude frames far too
        /// loosely. The larger of the two axes wins, so the whole extent fits rather than only
        /// its narrower dimension.</para>
        /// </summary>
        public double ResolutionMetresPerPixel()
        {
            double latMetres = Math.Abs(LatSpan) * MetresPerDegreeLat;

            double cos = Math.Cos(CenterLat * Math.PI / 180.0);
            if (cos < 0.01) cos = 0.01;   // guard the poles
            double lonMetres = Math.Abs(LonSpan) * MetresPerDegreeLat * cos;

            double widest = Math.Max(latMetres, lonMetres);
            if (widest <= 0) return MinMetresPerPixel;

            return Math.Max(MinMetresPerPixel, widest * PaddingFactor / AssumedViewportPixels);
        }

        /// <summary>Builds an extent from plotted coordinates, or null when none are usable.</summary>
        public static LayerExtent FromPoints(IEnumerable<Tuple<double, double>> latLonPairs)
        {
            if (latLonPairs == null) return null;

            double minLat = double.MaxValue, minLon = double.MaxValue;
            double maxLat = double.MinValue, maxLon = double.MinValue;
            bool any = false;

            foreach (var p in latLonPairs)
            {
                double lat = p.Item1, lon = p.Item2;
                if (double.IsNaN(lat) || double.IsNaN(lon)) continue;
                if (lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;

                if (lat < minLat) minLat = lat;
                if (lat > maxLat) maxLat = lat;
                if (lon < minLon) minLon = lon;
                if (lon > maxLon) maxLon = lon;
                any = true;
            }

            if (!any) return null;
            return new LayerExtent { MinLat = minLat, MinLon = minLon, MaxLat = maxLat, MaxLon = maxLon };
        }

        public XElement ToXElement() => new XElement("Extent",
            new XAttribute("minLat", MinLat.ToString("R", CultureInfo.InvariantCulture)),
            new XAttribute("minLon", MinLon.ToString("R", CultureInfo.InvariantCulture)),
            new XAttribute("maxLat", MaxLat.ToString("R", CultureInfo.InvariantCulture)),
            new XAttribute("maxLon", MaxLon.ToString("R", CultureInfo.InvariantCulture)));

        public static LayerExtent FromXElement(XElement el)
        {
            if (el == null) return null;
            var extent = new LayerExtent
            {
                MinLat = Attr(el, "minLat"),
                MinLon = Attr(el, "minLon"),
                MaxLat = Attr(el, "maxLat"),
                MaxLon = Attr(el, "maxLon"),
            };
            return extent.IsValid ? extent : null;
        }

        private static double Attr(XElement el, string name)
        {
            var a = el.Attribute(name);
            double v;
            return a != null && double.TryParse(a.Value, NumberStyles.Float,
                CultureInfo.InvariantCulture, out v) ? v : double.NaN;
        }
    }

    /// <summary>One plotted feature, as the layer's feature list shows it.</summary>
    public sealed class LayerFeature
    {
        public string Uid { get; set; }
        public string Callsign { get; set; }
        public double Lat { get; set; }
        public double Lon { get; set; }

        // ── Style resolved at plot time, retained so a data package can rebuild this feature's
        //    CoT exactly as the map drew it.
        //
        //    The alternative was keeping each feature's full ArcGIS attribute dictionary and
        //    re-resolving at package time. That is the same answer at many times the memory — a
        //    50,000-feature layer would hold 50,000 dictionaries — and it would re-run resolution
        //    against a display config that may have been refreshed since, so a package could
        //    disagree with the markers the operator is looking at. These five fields ARE the
        //    resolution result, captured when it was applied.

        /// <summary>Altitude in metres HAE, or NaN when the source had none.</summary>
        public double Hae { get; set; } = double.NaN;

        /// <summary>CoT type as plotted.</summary>
        public string CotType { get; set; }

        /// <summary>Resolved <c>uid/group/file.png</c> iconset path, or null for no custom icon.</summary>
        public string IconsetPath { get; set; }

        /// <summary>Resolved marker colour as a 32-bit ARGB value, or null when unstyled.</summary>
        public int? ColorArgb { get; set; }

        /// <summary>Resolved label, which is the marker's callsign on the map.</summary>
        public string Label { get; set; }

        /// <summary>Resolved remarks, from the popup config.</summary>
        public string Remarks { get; set; }

        // ── Where the feature came from, kept so an operator's edit to the marker can be sent
        //    back to the same row (T-618). Strings only, set once at plot time: the full
        //    attribute dictionary is still not retained (see above).

        /// <summary>The feature's object id as ArcGIS returned it, or null when the layer did not
        /// return one. Without it an edit cannot be matched to a row.</summary>
        public string ObjectId { get; set; }

        /// <summary>"point" | "polyline" | "polygon" | "multipoint". Only a point can be moved by
        /// sending its marker position back.</summary>
        public string GeometryKind { get; set; }

        /// <summary>The attribute column the marker's name was read from, or null when it was not
        /// a single column (a derived "Feature-7", or a label config that joins several).</summary>
        public string CallsignField { get; set; }

        /// <summary>The attribute column the marker's remarks were read from, or null when they
        /// were built from several (a popup config).</summary>
        public string RemarksField { get; set; }

        /// <summary>The name the marker was plotted with: the baseline an edit is measured from.</summary>
        public string PlottedCallsign { get; set; }

        /// <summary>The remarks the marker was plotted with: the baseline an edit is measured from.</summary>
        public string PlottedRemarks { get; set; }

        /// <summary>Position shown beside the name, in the degrees-and-minutes form the rest of
        /// WinTAK uses for a readout.</summary>
        public string PositionText => string.Format(CultureInfo.InvariantCulture,
            "{0:0.00000}, {1:0.00000}", Lat, Lon);
    }
}
