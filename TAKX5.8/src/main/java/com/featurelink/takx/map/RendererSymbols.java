package com.featurelink.takx.map;

import com.featurelink.takx.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.stream.ImageInputStream;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Turns a layer's ArcGIS renderer ({@code drawingInfo.renderer}) into the marker image each
 * feature should get, so a layer shows on TAKX with the symbology it has in ArcGIS.
 *
 * <p>ATAK and WinTAK have to translate the renderer into an iconset or a tinted default marker.
 * TAKX takes an arbitrary image per marker, so here the renderer's own symbols are used as they
 * are: picture markers (esriPMS, and CIM picture markers carrying an embedded image) are decoded
 * from their image data, and simple markers (esriSMS) are drawn with {@link MarkerIconFactory}.
 *
 * <p>Renderers: simple, uniqueValue (classic {@code uniqueValueInfos} and the newer
 * {@code uniqueValueGroups}, up to three fields), and classBreaks, each with
 * {@code defaultSymbol} as the fallback. Symbols this cannot draw (vector CIM symbols, line and
 * fill symbols) yield no image, and the marker keeps its CoT-type icon.
 */
public final class RendererSymbols {

    private static final String TAG = "RendererSymbols";

    /** Points to pixels (ArcGIS sizes symbols in points), times the icon render scale. */
    private static final double PT_TO_PX = 4.0 / 3.0;
    private static final int RENDER_SCALE = 2;
    private static final int MAX_ICON_PX = 128;
    private static final double MAX_SYMBOL_PT = 96;
    private static final int MAX_IMAGE_B64 = 4 * 1024 * 1024;
    private static final long MAX_IMAGE_PIXELS = 1024L * 1024L;

    /** One image ready for a marker, with a key that changes only when the image would. */
    public static final class Icon {
        public final BufferedImage image;
        public final String key;

        Icon(BufferedImage image, String key) {
            this.image = image;
            this.key = key;
        }
    }

    private final String[] fields;
    private final String delimiter;
    private final boolean classBreaks;
    private final Map<String, Icon> byValue = new LinkedHashMap<>();
    private final List<double[]> breakRanges = new ArrayList<>();
    private final List<Icon> breakIcons = new ArrayList<>();
    private final Icon fallback;

    private RendererSymbols(String[] fields, String delimiter, boolean classBreaks, Icon fallback) {
        this.fields = fields;
        this.delimiter = delimiter;
        this.classBreaks = classBreaks;
        this.fallback = fallback;
    }

    /** Parses a renderer; returns null when it has nothing that can be drawn as a marker. */
    public static RendererSymbols from(JSONObject renderer, MarkerIconFactory shapes) {
        if (renderer == null) return null;
        String id = Integer.toHexString(renderer.toString().hashCode());
        String type = renderer.optString("type", "simple");
        RendererSymbols r;
        if (type.startsWith("uniqueValue")) {
            List<String> f = new ArrayList<>();
            for (String k : new String[] {"field1", "field2", "field3"}) {
                String v = renderer.optString(k, "");
                if (!v.isEmpty()) f.add(v);
            }
            if (f.isEmpty() && !renderer.optString("field", "").isEmpty()) f.add(renderer.optString("field"));
            r = new RendererSymbols(f.toArray(new String[0]), renderer.optString("fieldDelimiter", ","), false,
                    icon(renderer.optJSONObject("defaultSymbol"), shapes, id + ":default"));
            int n = 0;
            JSONArray infos = renderer.optJSONArray("uniqueValueInfos");
            if (infos != null) {
                for (int i = 0; i < infos.length(); i++) {
                    JSONObject info = infos.optJSONObject(i);
                    if (info == null || !info.has("value") || info.isNull("value")) continue;
                    r.put(info.optString("value", ""), icon(info.optJSONObject("symbol"), shapes, id + ":" + n++));
                }
            }
            JSONArray groups = renderer.optJSONArray("uniqueValueGroups");
            if (groups != null) {
                for (int g = 0; g < groups.length(); g++) {
                    JSONObject group = groups.optJSONObject(g);
                    JSONArray classes = group == null ? null : group.optJSONArray("classes");
                    if (classes == null) continue;
                    for (int c = 0; c < classes.length(); c++) {
                        JSONObject cls = classes.optJSONObject(c);
                        if (cls == null) continue;
                        Icon ic = icon(cls.optJSONObject("symbol"), shapes, id + ":" + n++);
                        JSONArray values = cls.optJSONArray("values");
                        if (values == null) continue;
                        for (int v = 0; v < values.length(); v++) {
                            r.put(composeValue(values, v, r.delimiter), ic);
                        }
                    }
                }
            }
        } else if (type.startsWith("classBreaks")) {
            String field = renderer.optString("field", "");
            r = new RendererSymbols(field.isEmpty() ? new String[0] : new String[] {field}, ",", true,
                    icon(renderer.optJSONObject("defaultSymbol"), shapes, id + ":default"));
            double min = renderer.optDouble("minValue", Double.NEGATIVE_INFINITY);
            JSONArray infos = renderer.optJSONArray("classBreakInfos");
            if (infos != null) {
                for (int i = 0; i < infos.length(); i++) {
                    JSONObject info = infos.optJSONObject(i);
                    if (info == null) continue;
                    double lo = info.has("classMinValue") ? info.optDouble("classMinValue", min) : min;
                    double hi = info.optDouble("classMaxValue", Double.POSITIVE_INFINITY);
                    Icon ic = icon(info.optJSONObject("symbol"), shapes, id + ":" + i);
                    if (ic != null) {
                        r.breakRanges.add(new double[] {lo, hi, i == 0 ? 1 : 0});
                        r.breakIcons.add(ic);
                    }
                    min = hi;
                }
            }
        } else {
            r = new RendererSymbols(new String[0], ",", false,
                    icon(renderer.optJSONObject("symbol"), shapes, id + ":single"));
        }
        return r.isEmpty() ? null : r;
    }

    private void put(String value, Icon icon) {
        if (icon != null) byValue.putIfAbsent(value, icon);
    }

    boolean isEmpty() {
        return fallback == null && byValue.isEmpty() && breakIcons.isEmpty();
    }

    /** The image for a feature with these attributes, or null to keep the CoT-type icon. */
    public Icon iconFor(Map<String, String> attrs) {
        if (classBreaks) {
            Double v = fields.length == 0 ? null : number(value(attrs, fields[0]));
            if (v != null) {
                for (int i = 0; i < breakRanges.size(); i++) {
                    double[] b = breakRanges.get(i);
                    boolean aboveMin = b[2] == 1 ? v >= b[0] : v > b[0];
                    if (aboveMin && v <= b[1]) return breakIcons.get(i);
                }
            }
            return fallback;
        }
        if (fields.length > 0 && !byValue.isEmpty()) {
            StringBuilder key = new StringBuilder();
            for (int i = 0; i < fields.length; i++) {
                if (i > 0) key.append(delimiter);
                String v = value(attrs, fields[i]);
                key.append(v == null ? "" : v);
            }
            Icon hit = byValue.get(key.toString());
            if (hit == null && fields.length == 1) hit = lenientMatch(key.toString());
            if (hit != null) return hit;
        }
        return fallback;
    }

    /** Numbers written differently ("1" vs "1.0"), and case differences in text. */
    private Icon lenientMatch(String value) {
        Double n = number(value);
        for (Map.Entry<String, Icon> e : byValue.entrySet()) {
            if (n != null) {
                Double m = number(e.getKey());
                if (m != null && m.doubleValue() == n.doubleValue()) return e.getValue();
            } else if (e.getKey().equalsIgnoreCase(value)) {
                return e.getValue();
            }
        }
        return null;
    }

    /** Field names in renderer JSON don't always match the attribute's case. */
    private static String value(Map<String, String> attrs, String field) {
        if (attrs == null) return null;
        String v = attrs.get(field);
        if (v != null) return v;
        for (Map.Entry<String, String> e : attrs.entrySet()) {
            if (e.getKey().equalsIgnoreCase(field)) return e.getValue();
        }
        return null;
    }

    private static Double number(String s) {
        if (s == null || s.isEmpty()) return null;
        try {
            return Double.parseDouble(s.trim());
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static String composeValue(JSONArray values, int index, String delimiter) {
        JSONArray parts = values.optJSONArray(index);
        if (parts == null) return values.isNull(index) ? "" : values.optString(index, "");
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < parts.length(); i++) {
            if (i > 0) sb.append(delimiter);
            if (!parts.isNull(i)) sb.append(parts.optString(i, ""));
        }
        return sb.toString();
    }

    // -------------------------------------------------------------------------
    // Symbols
    // -------------------------------------------------------------------------

    static Icon icon(JSONObject symbol, MarkerIconFactory shapes, String key) {
        if (symbol == null) return null;
        try {
            String type = symbol.optString("type", "");
            switch (type) {
                case "esriPMS": {
                    BufferedImage img = decodeImage(symbol.optString("imageData", ""), symbol.optString("url", ""));
                    if (img == null) return null;
                    return new Icon(scale(img, symbol.optDouble("width", 0), symbol.optDouble("height", 0)), key);
                }
                case "esriSMS": {
                    String shape = smsShape(symbol.optString("style", "esriSMSCircle"));
                    int fill = color(symbol.optJSONArray("color"), 0xFF3388FF);
                    JSONObject outline = symbol.optJSONObject("outline");
                    int stroke = outline == null ? 0xFF000000 : color(outline.optJSONArray("color"), 0xFF000000);
                    int sizePx = (int) Math.round(clampPt(symbol.optDouble("size", 12)) * PT_TO_PX);
                    return new Icon(shapes.icon(shape, fill, stroke, sizePx),
                            MarkerIconFactory.key(shape, fill, stroke, sizePx));
                }
                case "CIMSymbolReference":
                    return icon(symbol.optJSONObject("symbol"), shapes, key);
                case "CIMPointSymbol": {
                    JSONArray layers = symbol.optJSONArray("symbolLayers");
                    if (layers == null) return null;
                    for (int i = 0; i < layers.length(); i++) {
                        JSONObject l = layers.optJSONObject(i);
                        if (l == null || !"CIMPictureMarker".equals(l.optString("type"))) continue;
                        if (!l.optBoolean("enable", true)) continue;
                        BufferedImage img = decodeImage("", l.optString("url", ""));
                        if (img != null) {
                            double size = l.optDouble("size", 0);
                            return new Icon(scale(img, size, size), key);
                        }
                    }
                    return null;
                }
                default:
                    return null;
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "Skipping a renderer symbol that could not be drawn: " + e.getClass().getSimpleName());
            return null;
        }
    }

    /** Base64 image data, or a {@code data:} URL. Remote image URLs are not fetched. */
    static BufferedImage decodeImage(String imageData, String url) {
        String b64 = imageData;
        if ((b64 == null || b64.isEmpty()) && url != null && url.startsWith("data:")) {
            int comma = url.indexOf(',');
            if (comma > 0 && url.substring(0, comma).contains(";base64")) b64 = url.substring(comma + 1);
        }
        if (b64 == null || b64.isEmpty() || b64.length() > MAX_IMAGE_B64) return null;
        try {
            byte[] bytes = Base64.getMimeDecoder().decode(b64);
            // Check the declared size before decoding, so a tiny file claiming huge dimensions
            // can't exhaust memory.
            try (ImageInputStream in = ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))) {
                Iterator<ImageReader> readers = ImageIO.getImageReaders(in);
                if (!readers.hasNext()) return null;
                ImageReader reader = readers.next();
                try {
                    reader.setInput(in, true, true);
                    long w = reader.getWidth(0), h = reader.getHeight(0);
                    if (w <= 0 || h <= 0 || w * h > MAX_IMAGE_PIXELS) return null;
                    return reader.read(0);
                } finally {
                    reader.dispose();
                }
            }
        } catch (Exception e) {
            return null;
        }
    }

    /** Scales to the symbol's declared size (points), keeping aspect ratio, at the render scale. */
    static BufferedImage scale(BufferedImage src, double widthPt, double heightPt) {
        double w = widthPt > 0 ? widthPt : heightPt;
        double h = heightPt > 0 ? heightPt : widthPt;
        if (w <= 0 || h <= 0) {
            w = src.getWidth() / PT_TO_PX;
            h = src.getHeight() / PT_TO_PX;
        }
        h = clampPt(h);
        double ratio = (double) src.getWidth() / Math.max(1, src.getHeight());
        int outH = (int) Math.round(Math.min(MAX_ICON_PX, h * PT_TO_PX * RENDER_SCALE));
        int outW = (int) Math.round(Math.min(MAX_ICON_PX, outH * ratio));
        outW = Math.max(8, outW);
        outH = Math.max(8, outH);
        BufferedImage out = new BufferedImage(outW, outH, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = out.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.drawImage(src, 0, 0, outW, outH, null);
        } finally {
            g.dispose();
        }
        return out;
    }

    /** Symbol sizes come from the layer's JSON: keep them finite and in a sane range. */
    static double clampPt(double pt) {
        if (Double.isNaN(pt) || pt < 1) return 1;
        if (pt > MAX_SYMBOL_PT) return MAX_SYMBOL_PT;
        return pt;
    }

    static String smsShape(String style) {
        switch (style) {
            case "esriSMSSquare": return "square";
            case "esriSMSDiamond": return "diamond";
            case "esriSMSTriangle": return "triangle";
            case "esriSMSCross": return "cross";
            case "esriSMSX": return "x";
            default: return "circle";
        }
    }

    /** ArcGIS colors are [r, g, b, a] with a in 0–255. */
    static int color(JSONArray c, int fallback) {
        if (c == null || c.length() < 3) return fallback;
        int a = c.length() > 3 ? c.optInt(3, 255) : 255;
        return ((clamp(a) & 0xFF) << 24) | (clamp(c.optInt(0)) << 16) | (clamp(c.optInt(1)) << 8) | clamp(c.optInt(2));
    }

    private static int clamp(int v) {
        return Math.max(0, Math.min(255, v));
    }

    @Override
    public String toString() {
        return String.format(Locale.ROOT, "RendererSymbols[fields=%d, values=%d, breaks=%d, fallback=%s]",
                fields.length, byValue.size(), breakIcons.size(), fallback != null);
    }
}
