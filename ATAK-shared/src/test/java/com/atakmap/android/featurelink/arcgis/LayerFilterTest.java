package com.atakmap.android.featurelink.arcgis;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

/** T-600: the per-layer where-clause filter. Plain JVM, synthetic values only. */
public class LayerFilterTest {

    @Test
    public void emptyAndMatchAllAreNoFilter() {
        assertEquals("", LayerFilter.normalize(null));
        assertEquals("", LayerFilter.normalize("   "));
        assertEquals("", LayerFilter.normalize("1=1"));
        assertEquals("", LayerFilter.normalize(" 1 = 1 "));
        assertFalse(LayerFilter.isActive("1=1"));
        assertEquals("1=1", LayerFilter.effectiveWhere(null));
        assertEquals("1=1", LayerFilter.effectiveWhere(""));
    }

    @Test
    public void normalizeFoldsLineBreaksAndRepeatedSpaces() {
        assertEquals("STATUS = 'Open' AND PRIORITY >= 2",
                LayerFilter.normalize("  STATUS = 'Open'\r\n  AND\tPRIORITY >= 2 "));
    }

    @Test
    public void activeFilterIsSentAsIs() {
        assertTrue(LayerFilter.isActive("STATUS = 'Open'"));
        assertEquals("STATUS = 'Open'", LayerFilter.effectiveWhere(" STATUS = 'Open' "));
    }

    @Test
    public void validAcceptsTypicalClauses() {
        assertNull(LayerFilter.validate(""));
        assertNull(LayerFilter.validate("STATUS = 'Open'"));
        assertNull(LayerFilter.validate("PRIORITY >= 2 AND (TYPE = 'A' OR TYPE = 'B')"));
        assertNull(LayerFilter.validate("NAME LIKE 'Station%'"));
        assertNull(LayerFilter.validate("TYPE IN ('A','B')"));
        assertNull(LayerFilter.validate("CLOSED_DATE IS NULL"));
        assertNull(LayerFilter.validate("COUNT BETWEEN 1 AND 5"));
        assertNull(LayerFilter.validate("NOTE = 'it''s ok'"));          // escaped quote
        assertNull(LayerFilter.validate("NOTE = 'a;b -- c /* d'"));    // inside a string
        assertNull(LayerFilter.validate("ELEV <> -5"));
    }

    @Test
    public void validateRejectsCommonMistakes() {
        assertNotNull(LayerFilter.validate("STATUS = 'Open"));          // unclosed quote
        assertNotNull(LayerFilter.validate("(STATUS = 'Open'"));        // unclosed paren
        assertNotNull(LayerFilter.validate("STATUS = 'Open')"));        // stray paren
        assertNotNull(LayerFilter.validate("STATUS = 'Open'; DROP"));   // statement separator
        assertNotNull(LayerFilter.validate("STATUS = 'Open' -- x"));    // comment
        assertNotNull(LayerFilter.validate("STATUS = 'Open' /* x */")); // comment
        assertNotNull(LayerFilter.validate("STATUS"));                  // no condition
        assertNotNull(LayerFilter.validate("'a = b'"));                 // operator only in text
        assertNotNull(LayerFilter.validate("A = \u0007 1"));            // control character
    }

    @Test
    public void validateRejectsOverlongClause() {
        StringBuilder sb = new StringBuilder("A = '");
        while (sb.length() < LayerFilter.MAX_LENGTH + 10) sb.append('x');
        sb.append('\'');
        assertNotNull(LayerFilter.validate(sb.toString()));
    }

    @Test
    public void summaryEllipsizes() {
        assertEquals("", LayerFilter.summary("", 10));
        assertEquals("A = 1", LayerFilter.summary("A = 1", 10));
        assertEquals("A = 1 AND…", LayerFilter.summary("A = 1 AND B = 2", 10));
        assertEquals(10, LayerFilter.summary("A = 1 AND B = 2", 10).length());
    }

    @Test
    public void layerPersistsFilter() throws Exception {
        ArcGISLayer layer = new ArcGISLayer("Synthetic", "https://example.com/arcgis/rest/services/X/FeatureServer/0", "public");
        layer.where = "STATUS = 'Open'";
        ArcGISLayer back = ArcGISLayer.fromJson(new JSONObject(layer.toJson().toString()));
        assertEquals("STATUS = 'Open'", back.where);
    }

    @Test
    public void layerFromOlderSettingsHasNoFilter() throws Exception {
        JSONObject old = new JSONObject();
        old.put("name", "Synthetic");
        old.put("url", "https://example.com/arcgis/rest/services/X/FeatureServer/0");
        assertEquals("", ArcGISLayer.fromJson(old).where);
        old.put("where", JSONObject.NULL);
        assertEquals("", ArcGISLayer.fromJson(old).where);
    }

    @Test
    public void resetToBrowseStateClearsFilter() {
        ArcGISLayer layer = new ArcGISLayer("Synthetic", "https://example.com/x/FeatureServer/0", "private");
        layer.where = "A = 1";
        layer.resetToBrowseState();
        assertEquals("", layer.where);
    }
}
