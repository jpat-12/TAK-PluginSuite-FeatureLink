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
    public void nothingListedKeepsLayerZero() throws Exception {
        assertEquals(0, idOf("[]"));
        assertEquals(0, ArcGISRestClient.firstLayerId(new JSONObject()));
    }

    @Test
    public void noPermissionIsNotAnExpiredSession() {
        assertFalse(new ArcGISRestClient.ArcGisException(403, "").isAuthFailure());
        assertTrue(new ArcGISRestClient.ArcGisException(403, "").isNoAccess());
        assertTrue(new ArcGISRestClient.ArcGisException(498, "").isAuthFailure());
        assertTrue(new ArcGISRestClient.ArcGisException(499, "").isAuthFailure());
    }
}
