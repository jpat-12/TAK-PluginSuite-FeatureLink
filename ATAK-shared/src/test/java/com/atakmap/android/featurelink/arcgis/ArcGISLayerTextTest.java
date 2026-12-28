package com.atakmap.android.featurelink.arcgis;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

import org.junit.Test;

/** The words the panel uses for a layer's count, age and refresh interval. Made-up URLs only. */
public class ArcGISLayerTextTest {

    private static final long NOW = 1_800_000_000_000L;

    private static String ago(long seconds) {
        return ArcGISLayer.agoText(NOW - seconds * 1000, NOW);
    }

    @Test
    public void agoCountsInTheLargestFullUnit() {
        assertEquals("just now", ago(0));
        assertEquals("just now", ago(59));
        assertEquals("1 min ago", ago(60));
        assertEquals("59 min ago", ago(3599));
        assertEquals("1 h ago", ago(3600));
        assertEquals("23 h ago", ago(86_399));
        assertEquals("1 day ago", ago(86_400));
        assertEquals("3 days ago", ago(3 * 86_400));
    }

    @Test
    public void aSyncInTheFutureIsJustNow() {
        assertEquals("just now", ago(-7200));
    }

    @Test
    public void countsHaveAPluralAndSeparators() {
        assertEquals("0 layers", ArcGISLayer.countText(0, "layer"));
        assertEquals("1 layer", ArcGISLayer.countText(1, "layer"));
        assertEquals("1,204 features", ArcGISLayer.countText(1204, "feature"));
    }

    @Test
    public void refreshIsSaidInTheLargestFullUnit() {
        ArcGISLayer layer = new ArcGISLayer("Road closures", "https://gis.example.org/0", "public");
        assertEquals("3 minutes", layer.refreshText());
        layer.recurrenceInterval = 0;
        assertEquals("Off", layer.refreshText());
        layer.recurrenceInterval = 90;
        assertEquals("90 seconds", layer.refreshText());
        layer.recurrenceInterval = 1;
        layer.recurrenceUnit = "hr";
        assertEquals("1 hour", layer.refreshText());
        layer.recurrenceUnit = "min";
        assertEquals("1 minute", layer.refreshText());
    }

    @Test
    public void serviceNameIsReadable() {
        String base = "https://gis.example.org/arcgis/rest/services/";
        assertEquals("Alpha Team", ArcGISLayer.serviceName(base + "Alpha_Team/FeatureServer/0"));
        assertEquals("Alpha Team", ArcGISLayer.serviceName(base + "sar/Alpha%20Team/FeatureServer"));
        assertEquals("Roads", ArcGISLayer.serviceName(base + "Roads/MapServer?f=json"));
        assertEquals("50%", ArcGISLayer.serviceName(base + "50%/FeatureServer/0"));
        assertEquals("", ArcGISLayer.serviceName("https://gis.example.org/other"));
        assertEquals("", ArcGISLayer.serviceName(null));
    }

    @Test
    public void whatIsOnTheMapIsNotSaved() throws Exception {
        ArcGISLayer layer = new ArcGISLayer("Shelters", "https://gis.example.org/0", "private");
        layer.onMapCount = 9;
        assertFalse(layer.toJson().has("onMapCount"));
        assertEquals(-1, ArcGISLayer.fromJson(layer.toJson()).onMapCount);
    }
}
