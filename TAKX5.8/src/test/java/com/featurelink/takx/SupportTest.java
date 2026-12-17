package com.featurelink.takx;

import com.featurelink.takx.arcgis.ArcGISLayer;
import com.featurelink.takx.config.DisplayConfig;
import com.featurelink.takx.config.QrHelper;
import com.featurelink.takx.config.SettingsStore;
import com.featurelink.takx.map.MarkerIconFactory;
import com.featurelink.takx.util.Color;
import org.json.JSONObject;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.awt.image.BufferedImage;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class SupportTest {

    @Test
    void colorShimMatchesAndroid() {
        assertEquals(0xFF3388FF, Color.parseColor("#3388ff"));
        assertEquals(0x803388FF, Color.parseColor("#803388ff"));
        assertThrows(IllegalArgumentException.class, () -> Color.parseColor("blue"));
        assertEquals(0xFF010203, Color.rgb(1, 2, 3));
    }

    @Test
    void ruleBasedShapeAndMode3Renderer() throws Exception {
        DisplayConfig rb = DisplayConfig.fromJson(new JSONObject("{\"v\":2,\"url\":\"u\",\"sym\":{\"t\":\"rb\",\"sh\":\"circle\","
                + "\"dc\":\"#999999\",\"rules\":[{\"f\":\"n\",\"o\":\">\",\"v\":\"5\",\"c\":\"#ff0000\",\"sh\":\"x\"}]}}"));
        assertEquals("x", rb.resolveShape(Map.of("n", "9")));
        assertEquals("circle", rb.resolveShape(Map.of("n", "1")));
        assertEquals(0xFF999999, rb.resolveColor(Map.of("n", "1")));

        String mode3 = "{\"_version\":\"1.1\",\"featureLayerUrl\":\"https://x/FeatureServer/0\",\"layer\":{\"name\":\"M3\"},"
                + "\"symbology\":{\"type\":\"simple\",\"symbol\":{\"type\":\"esriSMS\",\"style\":\"esriSMSSquare\","
                + "\"color\":[10,20,30,255],\"size\":10}}}";
        DisplayConfig dc = QrHelper.parseDisplayConfig(mode3);
        assertNotNull(dc, "Mode 3 configs keyed by _version are accepted");
        assertEquals("square", dc.resolveShape(Map.of()));
        assertEquals(0xFF0A141E, dc.resolveColor(Map.of()));
    }

    @Test
    void iconFactoryDrawsEveryShape() {
        MarkerIconFactory f = new MarkerIconFactory();
        for (String shape : new String[]{"circle", "square", "diamond", "triangle", "cross", "x", "bogus"}) {
            BufferedImage img = f.icon(shape, 0xFFFF0000, 0xFF000000, 12);
            int cx = img.getWidth() / 2;
            assertNotEquals(0, img.getRGB(cx, img.getHeight() / 2) >>> 24, shape + " has a painted center");
        }
        assertSame(f.icon("circle", 1, 2, 12), f.icon("circle", 1, 2, 12));
    }

    @Test
    void qrImage() throws Exception {
        BufferedImage img = QrHelper.generateImage(QrHelper.buildLayerPayload("n", "https://x/FeatureServer/0", false), 200);
        assertEquals(200, img.getWidth());
    }

    @Test
    void settingsRoundTripKeepsAuthSeparate(@TempDir Path dir) throws Exception {
        SettingsStore s = new SettingsStore(dir);
        ArcGISLayer l = new ArcGISLayer("A", "https://x/FeatureServer/0", "private");
        l.displayConfigJson = "{\"sym\":{\"t\":\"s\"}}";
        s.layers().add(l);
        s.pli().layerUrl = "https://x/pli/FeatureServer/0";
        s.pli().objectId = 7;
        s.excludedPrivateUrls().add("https://gone");
        s.auth().username = "jdoe";
        s.auth().refreshToken = "secret-refresh";
        s.save();
        s.saveAuth();

        assertFalse(Files.readString(dir.resolve("settings.json")).contains("secret-refresh"));
        SettingsStore r = new SettingsStore(dir);
        r.load();
        assertEquals("A", r.layers().get(0).name);
        assertEquals(l.displayConfigJson, r.layers().get(0).displayConfigJson);
        assertEquals(7, r.pli().objectId);
        assertTrue(r.excludedPrivateUrls().contains("https://gone"));
        assertEquals("secret-refresh", r.auth().refreshToken);
    }
}
