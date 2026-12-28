package com.atakmap.android.featurelink;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * C-14 / C-23 (#7) — {@link DisplayConfig} is a wire format: {@code toCompactJson()} output is
 * persisted to SharedPreferences and travels inside every {@code .featurelinkshare}, and
 * {@code fromJson()} reads it back. Every field written must survive
 * {@code fromJson(toCompactJson(x))}, or styling silently disappears on reload or share.
 *
 * <p>Plain JVM test against the standalone org.json artifact (see app/build.gradle
 * testOptions). Like Android's org.json, it refuses NaN/Infinity on put(), which is the
 * behaviour the class-breaks tests depend on.
 */
public class DisplayConfigTest {

    private static final String URL =
            "https://services.arcgis.com/abc/arcgis/rest/services/Sar/FeatureServer/0";

    // ---------------------------------------------------------------- round trip

    @Test
    public void fullyPopulatedConfig_everyFieldSurvivesRoundTrip() throws Exception {
        DisplayConfig original = parse(fullConfigJson());
        DisplayConfig copy = roundTrip(original);

        assertEquals(URL, copy.url);
        assertEquals("Search Segments", copy.name);
        assertEquals(0.75f, copy.opacity, 0.0001f);
        assertFalse(copy.visible);
        assertEquals(30, copy.freqInterval);
        assertEquals("m", copy.freqUnit);
        assertTrue(copy.isPrivate);
        assertNotNull(copy.rendererOverride);
        assertEquals("iconset-uid-1", copy.rendererOverride.getString("uid"));
        assertEquals("simple",
                copy.rendererOverride.getJSONObject("renderer").getString("type"));

        assertSymEquals(original.sym, copy.sym);
        assertLabelEquals(original.lbl, copy.lbl);
        assertPopupEquals(original.popup, copy.popup);
        assertCotMappingEquals(original.cotMapping, copy.cotMapping);

        assertEquals("status", copy.shapeField);
        assertEquals(original.singleShapeStyle, copy.singleShapeStyle);
        assertEquals(original.shapeStyleByValue, copy.shapeStyleByValue);
        assertEquals(2, copy.shapeStyleByValue.size());
        // Translucent fills are the common ArcGIS polygon case — shp must keep alpha.
        assertEquals(0x4000ff00, copy.shapeStyleByValue.get("Cleared").fillColor);
    }

    @Test
    public void fullyPopulatedConfig_serializationIsStable() throws Exception {
        // A second save of a reloaded config must write exactly what the first save wrote;
        // anything else means a field is drifting on every persist/share hop.
        JSONObject first = parse(fullConfigJson()).toCompactJson();
        JSONObject second = parse(first).toCompactJson();
        assertEquals(canonical(first), canonical(second));
    }

    @Test
    public void minimalConfig_keepsDefaultsAndEmitsNoEmptyBlocks() throws Exception {
        DisplayConfig original = parse(new JSONObject().put("url", URL));
        JSONObject out = original.toCompactJson();

        for (String absent : new String[]{"sym", "lbl", "popup", "cm", "freq", "private",
                "rendererOverride", "shp"}) {
            assertFalse("unexpected key " + absent + " in " + out, out.has(absent));
        }

        DisplayConfig copy = parse(out);
        assertEquals(URL, copy.url);
        assertEquals(1.0f, copy.opacity, 0.0f);
        assertTrue(copy.visible);
        assertNull(copy.sym);
        assertNull(copy.lbl);
        assertNull(copy.popup);
        assertEquals(0, copy.freqInterval);
        assertFalse(copy.isPrivate);
        assertNull(copy.rendererOverride);
        assertNull(copy.singleShapeStyle);
        assertTrue(copy.shapeStyleByValue.isEmpty());
    }

    @Test
    public void emptyCotMapping_isNotWritten() throws Exception {
        JSONObject in = new JSONObject().put("url", URL).put("cm", new JSONObject());
        assertFalse(parse(in).toCompactJson().has("cm"));
    }

    @Test
    public void autoIconConfig_keepsPerValueIconPaths() throws Exception {
        // forAutoIcons() configs are the ones paste-a-URL adds produce on the device; their
        // icon paths are how sendLayerShare() finds the iconset zips to bundle.
        Map<String, String> pathByValue = new LinkedHashMap<>();
        pathByValue.put("Hasty", "uid-9/sar-teams/hasty.png");
        pathByValue.put("Grid", "uid-9/sar-teams/grid.png");
        DisplayConfig original = DisplayConfig.forAutoIcons(URL, "team_type", null, pathByValue);

        DisplayConfig copy = roundTrip(original);

        assertSymEquals(original.sym, copy.sym);
        assertEquals(original.referencedIconsetGroups(), copy.referencedIconsetGroups());
        assertEquals(Collections.singleton("sar-teams"), copy.referencedIconsetGroups());
    }

    // ---------------------------------------------------------------- class breaks

    @Test
    public void compactClassBreaks_openEndedRange_survivesRoundTrip() throws Exception {
        // A first break with no lower bound and a last break with no upper bound parse to
        // -Infinity / +Infinity. Android's org.json refuses non-finite numbers, so writing
        // them back threw — and saveDisplayConfigs() wraps its whole loop in one try, so one
        // such layer stopped EVERY layer's styling from being saved.
        JSONObject sym = new JSONObject()
                .put("t", "cb").put("f", "age_hours")
                .put("cb", new JSONArray()
                        .put(new JSONObject().put("mx", 6).put("c", "#00ff00"))
                        .put(new JSONObject().put("mn", 6).put("mx", 24).put("c", "#ffff00"))
                        .put(new JSONObject().put("mn", 24).put("c", "#ff0000")));
        DisplayConfig original = parse(new JSONObject().put("url", URL).put("sym", sym));

        DisplayConfig copy = roundTrip(original);

        List<DisplayConfig.CbBreak> b = copy.sym.cbBreaks;
        assertEquals(3, b.size());
        assertEquals(Double.NEGATIVE_INFINITY, b.get(0).min, 0.0);
        assertEquals(6.0, b.get(0).max, 0.0);
        assertEquals(6.0, b.get(1).min, 0.0);
        assertEquals(24.0, b.get(1).max, 0.0);
        assertEquals(24.0, b.get(2).min, 0.0);
        assertEquals(Double.POSITIVE_INFINITY, b.get(2).max, 0.0);
        assertSymEquals(original.sym, copy.sym);
    }

    @Test
    public void esriClassBreaksRenderer_withoutClassMinValue_canBeSavedAndShared() throws Exception {
        // Esri's classBreakInfos routinely omit classMinValue (it is optional in the REST
        // renderer spec), so a Mode 3 config built from a real class-breaks renderer hits the
        // same non-finite bound as above.
        JSONObject renderer = new JSONObject()
                .put("type", "classBreaks").put("field", "age_hours")
                .put("classBreakInfos", new JSONArray()
                        .put(new JSONObject().put("classMaxValue", 6)
                                .put("symbol", esriSms(0, 255, 0)))
                        .put(new JSONObject().put("classMaxValue", 24)
                                .put("symbol", esriSms(255, 0, 0))));
        DisplayConfig v3 = DisplayConfig.fromJsonV3(new JSONObject()
                .put("featureLayerUrl", URL).put("symbology", renderer));
        assertNotNull(v3);

        DisplayConfig copy = roundTrip(v3);

        assertEquals(2, copy.sym.cbBreaks.size());
        assertEquals(Double.NEGATIVE_INFINITY, copy.sym.cbBreaks.get(0).min, 0.0);
        assertEquals(24.0, copy.sym.cbBreaks.get(1).max, 0.0);
    }

    // ---------------------------------------------------------------- compatibility

    @Test
    public void shapeBlockFromNewerSchema_readsTheV1Subset() throws Exception {
        JSONObject shp = new JSONObject()
                .put("sv", DisplayConfig.SHAPE_SCHEMA_VERSION + 1)
                .put("f", "status")
                .put("futureKey", "ignored")
                .put("s", style("#ff112233", 3, "dash", "#80445566", "solid"));
        DisplayConfig cfg = parse(new JSONObject().put("url", URL).put("shp", shp));

        assertEquals("status", cfg.shapeField);
        assertNotNull(cfg.singleShapeStyle);
        assertEquals(0xff112233, cfg.singleShapeStyle.strokeColor);
        assertEquals(0x80445566, cfg.singleShapeStyle.fillColor);
        assertEquals("dash", cfg.singleShapeStyle.strokeDash);
    }

    @Test
    public void malformedConfig_returnsNullInsteadOfThrowing() throws Exception {
        // A "uv" entry that is not an object makes getJSONObject() throw inside the parser.
        JSONObject in = new JSONObject().put("url", URL)
                .put("sym", new JSONObject().put("t", "uv").put("uv", new JSONArray().put(1)));
        assertNull(DisplayConfig.fromJson(in));
    }

    @Test
    public void compactSymColours_areSixDigit_soAlphaIsDropped() throws Exception {
        // Documents current behaviour, not an endorsement: the cross-platform "sym" schema
        // writes #RRGGBB, so a translucent symbol colour comes back opaque. Changing this is an
        // open owner decision (QUESTIONS-FOR-OWNER.md, "8-digit #AARRGGBB colours") because
        // the other four FeatureLink implementations read the same schema. If this test starts
        // failing, that decision was made — update it deliberately.
        JSONObject sym = new JSONObject().put("t", "s").put("c", "#80ff0000");
        DisplayConfig original = parse(new JSONObject().put("url", URL).put("sym", sym));
        assertEquals(0x80ff0000, original.sym.color);

        JSONObject written = original.toCompactJson().getJSONObject("sym");
        assertEquals("#ff0000", written.getString("c"));
        assertEquals(0xffff0000, roundTrip(original).sym.color);
    }

    // ---------------------------------------------------------------- fixtures

    /** One config that sets every key toCompactJson() can write. */
    private static JSONObject fullConfigJson() throws Exception {
        JSONObject sym = new JSONObject()
                .put("t", "adv").put("c", "#3388ff").put("oc", "#101010").put("sz", 18)
                .put("sh", "square").put("op", 0.9).put("f", "status")
                .put("is", "legacy-iconset").put("ic", "default.png")
                .put("up", "uid-1/sar/default.png").put("dc", "#999999")
                .put("vs", new JSONArray()
                        .put(new JSONObject().put("v", "Assigned").put("m", "icon")
                                .put("c", "#ff8800").put("up", "uid-1/sar/assigned.png"))
                        .put(new JSONObject().put("v", "Cleared").put("m", "shape")
                                .put("c", "#00ff00").put("sh", "diamond")))
                .put("r", new JSONArray()
                        .put(new JSONObject().put("f", "pod").put("o", ">=").put("v", "70")
                                .put("c", "#0000ff").put("sh", "triangle").put("m", "shape"))
                        .put(new JSONObject().put("f", "pod").put("o", "<").put("v", "30")
                                .put("c", "#ff0000").put("m", "icon").put("is", "set-b")
                                .put("ic", "low.png").put("up", "uid-2/low/low.png")));

        JSONObject lbl = new JSONObject()
                .put("f", "segment_id").put("sz", 14).put("c", "#ffff00")
                .put("b", true).put("i", false);

        JSONObject popup = new JSONObject().put("t", "segment_id")
                .put("flds", new JSONArray()
                        .put("status")
                        .put(new JSONArray().put("pod").put("Probability of Detection")));

        JSONObject cm = new JSONObject()
                .put("uf", new JSONArray().put("globalid").put("objectid"))
                .put("tf", new JSONArray().put("cot_type"))
                .put("cf", new JSONArray().put("segment_id"))
                .put("rf", new JSONArray().put("notes"));

        JSONObject shp = new JSONObject()
                .put("sv", 1).put("f", "status")
                .put("s", style("#ff000000", 2, "solid", "#00000000", "none"))
                .put("byv", new JSONObject()
                        .put("Assigned", style("#ffff8800", 3, "dash", "#40ff8800", "solid"))
                        .put("Cleared", style("#ff00ff00", 1.5, "dot", "#4000ff00", "solid")));

        JSONObject override = new JSONObject()
                .put("renderer", new JSONObject().put("type", "simple"))
                .put("uid", "iconset-uid-1").put("group", "sar");

        return new JSONObject()
                .put("url", URL)
                .put("layer", new JSONObject().put("name", "Search Segments")
                        .put("opacity", 0.75).put("visible", false))
                .put("sym", sym).put("lbl", lbl).put("popup", popup).put("cm", cm)
                .put("freq", new JSONObject().put("iv", 30).put("u", "m"))
                .put("private", true)
                .put("rendererOverride", override)
                .put("shp", shp);
    }

    private static JSONObject style(String sc, double sw, String sd, String fc, String fs)
            throws Exception {
        return new JSONObject().put("sc", sc).put("sw", sw).put("sd", sd)
                .put("fc", fc).put("fs", fs);
    }

    private static JSONObject esriSms(int r, int g, int b) throws Exception {
        return new JSONObject().put("type", "esriSMS").put("style", "esriSMSCircle")
                .put("color", new JSONArray().put(r).put(g).put(b).put(255));
    }

    // ---------------------------------------------------------------- helpers

    private static DisplayConfig parse(JSONObject o) {
        DisplayConfig cfg = DisplayConfig.fromJson(o);
        assertNotNull("fromJson rejected " + o, cfg);
        return cfg;
    }

    /** The persist/share hop: serialize, then parse what was written. */
    private static DisplayConfig roundTrip(DisplayConfig cfg) throws Exception {
        return parse(cfg.toCompactJson());
    }

    private static void assertSymEquals(DisplayConfig.SymConfig a, DisplayConfig.SymConfig b) {
        assertNotNull(a);
        assertNotNull(b);
        assertEquals(a.type, b.type);
        assertEquals(a.color, b.color);
        assertEquals(a.outlineColor, b.outlineColor);
        assertEquals(a.sizePx, b.sizePx);
        assertEquals(a.shape, b.shape);
        assertEquals(a.opacity, b.opacity, 0.0001f);
        assertEquals(a.fieldName, b.fieldName);
        assertEquals(a.iconset, b.iconset);
        assertEquals(a.iconFile, b.iconFile);
        assertEquals(a.usericonPath, b.usericonPath);
        assertEquals(a.defaultColor, b.defaultColor);

        assertEquals(a.uvEntries.size(), b.uvEntries.size());
        for (int i = 0; i < a.uvEntries.size(); i++) {
            assertEquals(a.uvEntries.get(i).value, b.uvEntries.get(i).value);
            assertEquals(a.uvEntries.get(i).color, b.uvEntries.get(i).color);
        }
        assertEquals(a.advValues.size(), b.advValues.size());
        for (int i = 0; i < a.advValues.size(); i++) {
            DisplayConfig.UvEntry x = a.advValues.get(i), y = b.advValues.get(i);
            assertEquals(x.value, y.value);
            assertEquals(x.color, y.color);
            assertEquals(x.shape, y.shape);
            assertEquals(x.isIcon, y.isIcon);
            assertEquals(x.iconset, y.iconset);
            assertEquals(x.iconFile, y.iconFile);
            assertEquals(x.usericonPath, y.usericonPath);
        }
        assertEquals(a.rbRules.size(), b.rbRules.size());
        for (int i = 0; i < a.rbRules.size(); i++) {
            DisplayConfig.RbRule x = a.rbRules.get(i), y = b.rbRules.get(i);
            assertEquals(x.field, y.field);
            assertEquals(x.op, y.op);
            assertEquals(x.value, y.value);
            assertEquals(x.color, y.color);
            assertEquals(x.shape, y.shape);
            assertEquals(x.isIcon, y.isIcon);
            assertEquals(x.iconset, y.iconset);
            assertEquals(x.iconFile, y.iconFile);
            assertEquals(x.usericonPath, y.usericonPath);
        }
        assertEquals(a.cbBreaks.size(), b.cbBreaks.size());
        for (int i = 0; i < a.cbBreaks.size(); i++) {
            assertEquals(a.cbBreaks.get(i).min, b.cbBreaks.get(i).min, 0.0);
            assertEquals(a.cbBreaks.get(i).max, b.cbBreaks.get(i).max, 0.0);
            assertEquals(a.cbBreaks.get(i).color, b.cbBreaks.get(i).color);
        }
    }

    private static void assertLabelEquals(DisplayConfig.LabelConfig a, DisplayConfig.LabelConfig b) {
        assertNotNull(a);
        assertNotNull(b);
        assertEquals(a.field, b.field);
        assertEquals(a.sizeSp, b.sizeSp);
        assertEquals(a.color, b.color);
        assertEquals(a.bold, b.bold);
        assertEquals(a.italic, b.italic);
    }

    private static void assertPopupEquals(DisplayConfig.PopupConfig a, DisplayConfig.PopupConfig b) {
        assertNotNull(a);
        assertNotNull(b);
        assertEquals(a.titleField, b.titleField);
        assertEquals(a.fields.size(), b.fields.size());
        for (int i = 0; i < a.fields.size(); i++) {
            assertEquals(a.fields.get(i)[0], b.fields.get(i)[0]);
            assertEquals(a.fields.get(i)[1], b.fields.get(i)[1]);
        }
    }

    private static void assertCotMappingEquals(DisplayConfig.CotMapping a, DisplayConfig.CotMapping b) {
        assertNotNull(a);
        assertNotNull(b);
        assertEquals(a.uidFields, b.uidFields);
        assertEquals(a.typeFields, b.typeFields);
        assertEquals(a.callsignFields, b.callsignFields);
        assertEquals(a.remarksFields, b.remarksFields);
    }

    /** JSON → sorted maps/lists with numbers as doubles, so key order and int-vs-double
     * representation don't count as differences. */
    private static Object canonical(Object v) throws Exception {
        if (v instanceof JSONObject) {
            JSONObject o = (JSONObject) v;
            Map<String, Object> m = new TreeMap<>();
            Iterator<String> keys = o.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                m.put(k, canonical(o.get(k)));
            }
            return m;
        }
        if (v instanceof JSONArray) {
            JSONArray a = (JSONArray) v;
            List<Object> l = new ArrayList<>();
            for (int i = 0; i < a.length(); i++) l.add(canonical(a.get(i)));
            return l;
        }
        if (v instanceof Number) return ((Number) v).doubleValue();
        return v;
    }
}
