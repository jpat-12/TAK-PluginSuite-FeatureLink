using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace FeatureLink.Services
{
    /// <summary>One symbol a layer uses, as the panel draws it beside the layer's name: a marker
    /// shape with a fill, or the layer's own picture.</summary>
    public sealed class LayerSymbol
    {
        /// <summary>"circle" | "square" | "diamond" | "triangle" | "star" | "cross" | "x".</summary>
        public string Shape { get; set; }

        /// <summary><c>#RRGGBB</c>, always written by this class and never copied from the layer.</summary>
        public string Fill { get; set; }

        /// <summary>PNG bytes of a picture symbol, or null for a shape.</summary>
        public byte[] Picture { get; set; }
    }

    /// <summary>
    /// Which symbols stand beside a layer's name. They come from what the layer really uses: its
    /// display config when it has one, otherwise the renderer ArcGIS publishes for it. A layer whose
    /// symbols are not known gets none, rather than a made-up marker.
    /// </summary>
    public static class LayerSymbols
    {
        /// <summary>More than this no longer fits beside the name in a narrow pane.</summary>
        public const int MaxShown = 3;

        private static readonly HashSet<string> Shapes = new HashSet<string>(StringComparer.Ordinal)
            { "circle", "square", "diamond", "triangle", "star", "cross", "x" };

        /// <summary>Symbols of a display config's compact <c>sym</c> block. Entries that name an icon
        /// are left out: the config holds the icon's path, not its picture.</summary>
        public static IReadOnlyList<LayerSymbol> FromConfig(string symJson)
        {
            var found = new List<LayerSymbol>();
            JObject sym = SafeJson.ParseObjectOrNull(symJson);
            if (sym == null) return found;

            string shape = Text(sym, "sh");
            foreach (var key in new[] { "uv", "vs", "r", "rules", "cb" })
            {
                var entries = sym[key] as JArray;
                if (entries == null) continue;
                foreach (var entry in entries.OfType<JObject>().Where(e => Text(e, "m") != "icon"))
                    AddShape(found, Text(entry, "sh") ?? shape, Text(entry, "c"));
            }

            string type = Text(sym, "t") ?? "s";
            if (type != "ic") AddShape(found, shape, Text(sym, "c") ?? Text(sym, "dc"));
            return Shown(found);
        }

        /// <summary>Symbols of the layer's own renderer, in the order ArcGIS lists them.</summary>
        /// <param name="pictures">The picture symbols already decoded from the same renderer, or null.</param>
        public static IReadOnlyList<LayerSymbol> FromRenderer(JObject renderer, AutoIconset.Extraction pictures)
        {
            var found = new List<LayerSymbol>();
            if (renderer == null) return found;

            var pngs = pictures == null ? new List<AutoIconset.PictureSymbol>() : pictures.Symbols;
            foreach (var entry in AutoSymbology.EnumerateValueEntries(renderer))
            {
                var picture = pngs.FirstOrDefault(p => !p.IsDefault && p.Value != null && p.Value == entry.Value);
                AddSymbol(found, entry.Symbol, picture);
            }

            foreach (var range in AutoSymbology.EnumerateRanges(renderer))
                AddSymbol(found, range.Symbol, pngs.FirstOrDefault(p => p.Range != null
                    && ReferenceEquals(p.Range.Symbol, range.Symbol)));

            AddSymbol(found, renderer["defaultSymbol"] as JObject ?? renderer["symbol"] as JObject,
                pngs.FirstOrDefault(p => p.IsDefault || (p.Value == null && !p.IsForRange)));
            return Shown(found);
        }

        private static void AddSymbol(List<LayerSymbol> found, JObject symbol, AutoIconset.PictureSymbol picture)
        {
            if (picture != null && picture.Png != null && picture.Png.Length > 0)
            {
                if (!found.Any(s => s.Picture != null && s.Picture.SequenceEqual(picture.Png)))
                    found.Add(new LayerSymbol { Picture = picture.Png });
                return;
            }

            var marker = AutoSymbology.MarkerFrom(symbol);
            if (marker != null)
            {
                AddShape(found, marker.Shape, DisplayStyleResolver.ToHex6(marker.Color));
                return;
            }

            // WinTAK draws a line or an area as one marker in its line color, so that is what is shown.
            var fill = AutoSymbology.FillFrom(symbol);
            var stroke = fill != null ? fill.Outline : AutoSymbology.StrokeFrom(symbol);
            if (stroke != null) AddShape(found, null, DisplayStyleResolver.ToHex6(stroke.Color));
        }

        private static void AddShape(List<LayerSymbol> found, string shape, string color)
        {
            string fill = NormalColor(color);
            if (fill == null) return;
            if (shape == null || !Shapes.Contains(shape)) shape = "circle";
            if (!found.Any(s => s.Shape == shape && s.Fill == fill))
                found.Add(new LayerSymbol { Shape = shape, Fill = fill });
        }

        /// <summary>Rewrites a config's color as <c>#RRGGBB</c>, or null when it isn't one. The value
        /// comes from whoever made the config, so only the parsed number reaches the screen.</summary>
        private static string NormalColor(string color)
        {
            string hex = (color ?? string.Empty).Trim().TrimStart('#');
            int rgb;
            if (hex.Length != 6 || !int.TryParse(hex, NumberStyles.AllowHexSpecifier,
                    CultureInfo.InvariantCulture, out rgb)) return null;
            return "#" + rgb.ToString("X6", CultureInfo.InvariantCulture);
        }

        private static IReadOnlyList<LayerSymbol> Shown(List<LayerSymbol> found) =>
            found.Take(MaxShown).ToList();

        private static string Text(JObject o, string key)
        {
            var value = o[key];
            return value != null && value.Type == JTokenType.String ? (string)value : null;
        }
    }
}
