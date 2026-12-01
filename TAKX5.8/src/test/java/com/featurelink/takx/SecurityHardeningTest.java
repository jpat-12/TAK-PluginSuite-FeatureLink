package com.featurelink.takx;

import com.featurelink.takx.arcgis.ArcGISRestClient;
import com.featurelink.takx.arcgis.UrlUtil;
import com.featurelink.takx.util.Color;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/** Regression tests for the CodeQL findings on the TAKX port (ReDoS, log redaction, colour parsing). */
class SecurityHardeningTest {

    @Test
    void trailingSlashStripIsLinearOnHostileInput() {
        // "/".repeat(n) + "x" made replaceAll("/+$", "") backtrack quadratically.
        String hostile = "https://h/" + "/".repeat(200_000) + "x";
        long t0 = System.nanoTime();
        assertEquals(hostile, UrlUtil.stripTrailingSlashes(hostile));
        assertFalse(UrlUtil.isServiceUrl(hostile));
        assertEquals(hostile, UrlUtil.ensureLayerIndex(hostile));
        assertTrue(System.nanoTime() - t0 < 2_000_000_000L, "should be linear time");
        assertEquals("https://h/a", UrlUtil.stripTrailingSlashes("https://h/a///"));
    }

    @Test
    void serviceUrlRecognitionMatchesTheOldRegex() {
        String base = "https://services.arcgis.com/x/arcgis/rest/services/S/";
        assertTrue(UrlUtil.isServiceUrl(base + "FeatureServer"));
        assertTrue(UrlUtil.isServiceUrl(base + "featureserver/3"));
        assertTrue(UrlUtil.isServiceUrl(base + "MapServer/12/"));
        assertTrue(UrlUtil.isServiceUrl(base + "FeatureServer/0?token=abc"));
        assertFalse(UrlUtil.isServiceUrl(base + "ImageServer"));
        assertFalse(UrlUtil.isServiceUrl(base + "FeatureServer/0/query"));
        assertFalse(UrlUtil.isServiceUrl("https://example.com/"));
        assertEquals(base + "FeatureServer/0", UrlUtil.ensureLayerIndex(base + "FeatureServer//"));
        assertEquals(base + "FeatureServer/2", UrlUtil.ensureLayerIndex(base + "FeatureServer/2/"));
    }

    @Test
    void redactMasksCredentialsAndFlattensLines() {
        String r = ArcGISRestClient.redact("https://h/q?f=json&token=SECRET&x=1\r\nINJECTED&refresh_token=R2");
        assertFalse(r.contains("SECRET"));
        assertFalse(r.contains("R2"));
        assertFalse(r.contains("\n") || r.contains("\r"));
        assertTrue(r.contains("token=<redacted>&x=1"));
    }

    @Test
    void logFlattensEveryKindOfLineBreak() throws Exception {
        java.lang.reflect.Method m = com.featurelink.takx.util.Log.class.getDeclaredMethod("oneLine", String.class);
        m.setAccessible(true);
        assertEquals("a b c d", m.invoke(null, "a\nb\r\nc\u2028d"));
    }

    @Test
    void colorParsingRejectsSignsAndOddLengths() {
        assertEquals(0xFFFF0000, Color.parseColor("#FF0000"));
        assertEquals(0x80FF0000, Color.parseColor("#80FF0000"));
        assertThrows(IllegalArgumentException.class, () -> Color.parseColor("#-FF000"));
        assertThrows(IllegalArgumentException.class, () -> Color.parseColor("#+FF0000"));
        assertThrows(IllegalArgumentException.class, () -> Color.parseColor("#FFF"));
        assertThrows(IllegalArgumentException.class, () -> Color.parseColor("#FFFFFFFFFF"));
    }
}
