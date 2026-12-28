package com.featurelink.takx.ui;

import com.featurelink.takx.arcgis.ArcGISLayer;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class LayerTextTest {

    private static final long NOW = 1_000_000_000_000L;

    private static ArcGISLayer layer(String type, long features, boolean onDevice, long onMap) {
        ArcGISLayer l = new ArcGISLayer("Test layer", "https://example.org/FeatureServer/0", type);
        l.featureCount = features;
        l.downloadEnabled = onDevice;
        l.onMapCount = onMap;
        if (onDevice) l.lastSync = NOW - 61_000;
        return l;
    }

    private static String full(ArcGISLayer l) {
        return LayerText.detail(l, NOW)[0];
    }

    @Test
    void saysWhatIsOnTheMapAndSinceWhen() {
        assertEquals("48 on map, updated 1 min ago", full(layer("public", 48, true, 48)));
        assertEquals("40 of 48 on map, updated 1 min ago", full(layer("public", 48, true, 40)));
        assertEquals("Private, 9 on map, 1 min ago", full(layer("private", 9, true, 9)));
        assertEquals("48 on map, updated 1 min ago", full(layer("public", 0, true, 48)), "a failed count reads 0");
    }

    @Test
    void aProblemSaysItsAgeOnceItIsNotNew() {
        assertEquals("Could not update A.", LayerText.problem("Could not update A.", 59_999));
        assertEquals("3 min ago: Could not update A.", LayerText.problem("Could not update A.", 180_000));
    }

    @Test
    void doesNotClaimMarkersFromTheLastSessionAreOnTheMap() {
        ArcGISLayer l = layer("public", 48, true, -1);
        assertEquals("48 features, updated 1 min ago", full(l));
        assertEquals(0, LayerText.onMap(List.of(l)));
    }

    @Test
    void theLayersPageSaysWhyFeaturesAreMissing() {
        ArcGISLayer l = layer("public", 3, true, 0);
        assertEquals("0 of 3 on map, updated 1 min ago", LayerText.onPage(l, NOW));
        l.cantShowCount = 3;
        assertEquals("0 of 3 on map, updated 1 min ago. 3 features can't be drawn: no position, or a kind FeatureLink can't show.",
                LayerText.onPage(l, NOW));
        l.onMapCount = -1;
        assertEquals("3 features, updated 1 min ago", LayerText.onPage(l, NOW));
    }

    @Test
    void saysWhenALayerIsHiddenOrNotHere() {
        ArcGISLayer hidden = layer("public", 48, true, 48);
        hidden.visible = false;
        assertEquals("Hidden, 48 features", full(hidden));
        assertEquals("1,204 features, not on this device", full(layer("public", 1204, false, -1)));
        assertEquals("Private, 1 feature, not on this device", full(layer("private", 1, false, -1)));
        assertEquals("Not on this device", full(layer("public", 0, false, -1)));
        assertEquals(1, LayerText.onMap(List.of(hidden, layer("public", 3, true, 3))));
    }

    @Test
    void layersOnThisDeviceComeFirst() {
        ArcGISLayer a = layer("private", 1, false, -1);
        ArcGISLayer b = layer("public", 1, true, 1);
        ArcGISLayer c = layer("public", 1, true, 1);
        assertEquals(List.of(b, c, a), LayerText.sorted(List.of(a, b, c)));
    }

    @Test
    void tellsTime() {
        assertEquals("just now", LayerText.ago(59_999));
        assertEquals("just now", LayerText.ago(-5));
        assertEquals("59 min ago", LayerText.ago(59 * 60_000L));
        assertEquals("2 h ago", LayerText.ago(2 * 3_600_000L));
        assertEquals("1 day ago", LayerText.ago(25 * 3_600_000L));
    }

    @Test
    void namesEveryInterval() {
        assertEquals("Off", LayerText.interval(0));
        assertEquals("30 seconds", LayerText.interval(30));
        assertEquals("1 minute", LayerText.interval(60));
        assertEquals("1 min 30 s", LayerText.interval(90));
        assertEquals("1 hour", LayerText.interval(3600));
        assertEquals("1 h 30 min", LayerText.interval(5400));
        assertEquals("1 h 1 min 1 s", LayerText.interval(3661));
    }

    @Test
    void namesATeamAfterItsService() {
        assertEquals("Alpha Team",
                LayerText.team("https://example.org/arcgis/rest/services/Alpha_Team/FeatureServer/0"));
        assertEquals("Équipe 1", LayerText.team("https://example.org/services/%C3%89quipe%201/featureserver?f=json"));
        assertEquals("100%", LayerText.team("https://example.org/services/100%/FeatureServer"));
        assertEquals("your team", LayerText.team("something else"));
        assertEquals("your team", LayerText.team(null));
    }

    @Test
    void takesOnlyWholeNumbersInRange() {
        assertEquals(90, LayerText.wholeNumber(" 90 ", 5, 3600));
        for (String wrong : new String[] {"4", "3601", "1.5", "", "99999999999"}) {
            assertNull(LayerText.wholeNumber(wrong, 5, 3600), wrong);
        }
    }
}
