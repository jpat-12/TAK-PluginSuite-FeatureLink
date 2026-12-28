package com.atakmap.android.featurelink.arcgis;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

/** Which layer a whole service's address stands for. Plain JVM, made-up services. */
public class FirstLayerIdTest {

    private static int idOf(String layers) throws Exception {
        return ArcGISRestClient.firstLayerId(new JSONObject("{\"layers\":" + layers + "}"));
    }

    @Test
    public void layerZeroWinsWhereverItIsListed() throws Exception {
        assertEquals(0, idOf("[{\"id\":0},{\"id\":1}]"));
        assertEquals(0, idOf("[{\"id\":3},{\"id\":0}]"));
    }

    @Test
    public void serviceThatDoesNotStartAtZero() throws Exception {
        assertEquals(2, idOf("[{\"id\":2},{\"id\":5}]"));
    }

    @Test
    public void groupLayersHoldNoFeatures() throws Exception {
        assertEquals(1, idOf("[{\"id\":0,\"subLayerIds\":[1]},{\"id\":1,\"subLayerIds\":null}]"));
    }

    @Test
    public void serviceWithoutLayersHasNone() throws Exception {
        assertEquals(-1, idOf("[]"));
        assertEquals(-1, idOf("[{\"id\":0,\"subLayerIds\":[]}]"));
        // One that doesn't say may still have a layer 0.
        assertEquals(0, ArcGISRestClient.firstLayerId(new JSONObject()));
    }

    @Test
    public void noPermissionIsNotAnExpiredSession() {
        assertFalse(new ArcGISRestClient.ArcGisException(403, "").isAuthFailure());
        assertTrue(new ArcGISRestClient.ArcGisException(403, "").isNoAccess());
        assertTrue(new ArcGISRestClient.ArcGisException(498, "").isAuthFailure());
        assertTrue(new ArcGISRestClient.ArcGisException(499, "").isAuthFailure());
    }

    @Test
    public void surveyFormLayersOnlyTakeEntries() throws Exception {
        ArcGISRestClient.checkReadable(new JSONObject());
        ArcGISRestClient.checkReadable(new JSONObject("{\"capabilities\":\"\"}"));
        ArcGISRestClient.checkReadable(new JSONObject("{\"capabilities\":\"Create,Query\"}"));
        try {
            ArcGISRestClient.checkReadable(new JSONObject("{\"capabilities\":\"Create,Editing\"}"));
        } catch (ArcGISRestClient.ArcGisException e) {
            assertTrue(e.cantShowReason().contains("only takes new entries"));
            return;
        }
        throw new AssertionError("a layer without Query was accepted");
    }

    @Test
    public void onlyLastingProblemsMeanALayerCantBeShown() {
        assertTrue(new ArcGISRestClient.ArcGisException(400, "Invalid URL").cantShowReason() != null);
        assertEquals(null, new ArcGISRestClient.ArcGisException(400, "Bad where").cantShowReason());
        assertEquals(null, new ArcGISRestClient.ArcGisException(498, "Invalid token").cantShowReason());
        assertEquals(null, new ArcGISRestClient.ArcGisException(-1, "No response").cantShowReason());
    }

    @Test
    public void featuresAreCalledWhatArcGisCallsThem() throws Exception {
        JSONObject shelter = new JSONObject("{\"OBJECTID\":7,\"SITE\":\"Gym\",\"Name\":\"Shelter 4\"}");
        assertEquals("Gym", ArcGISRestClient.featureName(shelter, "site", 3));
        assertEquals("Shelter 4", ArcGISRestClient.featureName(shelter, "OBJECTID", 3));
        assertEquals("Shelter 4", ArcGISRestClient.featureName(shelter, "", 3));
        assertEquals("Feature-3", ArcGISRestClient.featureName(
                new JSONObject("{\"SITE\":\" \",\"name\":null}"), "SITE", 3));
    }

    @Test
    public void aFailedLayerIsNotTriedOnEveryTick() {
        ArcGISLayer layer = new ArcGISLayer("Shelters", "https://example.org/FeatureServer/0", "public");
        long now = 1_000_000_000L;
        assertTrue(layer.isRefreshDue(now));
        layer.lastTry = now;
        layer.problem = "No network";
        assertFalse(layer.isRefreshDue(now + 30_000));
        assertTrue(layer.isRefreshDue(now + 180_000));
        layer.recurrenceInterval = 3600;
        assertTrue("sooner than its hour", layer.isRefreshDue(now + 180_000));
        layer.problem = "";
        layer.lastSync = now;
        layer.onMapCount = 4;
        assertFalse(layer.isRefreshDue(now + 180_000));
        assertTrue(layer.isRefreshDue(now + 3_600_000));
        layer.recurrenceInterval = 0;
        assertFalse(layer.isRefreshDue(now + 9_000_000));
    }

    @Test
    public void aLayerFromBeforeTheStartIsTriedUntilItIsBack() {
        ArcGISLayer layer = new ArcGISLayer("Shelters", "https://example.org/FeatureServer/0", "public");
        long now = 1_000_000_000L;
        layer.recurrenceInterval = 0;
        assertFalse("never on this device", layer.isRefreshDue(now));
        layer.lastSync = now - 1000;
        assertTrue(layer.isRefreshDue(now));
        layer.lastTry = now;
        layer.problem = "No network";
        assertFalse(layer.isRefreshDue(now + 30_000));
        assertTrue(layer.isRefreshDue(now + 180_000));
        layer.problem = "";
        layer.onMapCount = 0;
        assertFalse("back, and it never refreshes", layer.isRefreshDue(now + 9_000_000));
    }
}
