package com.atakmap.android.featurelink.arcgis;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;

import org.json.JSONObject;
import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;

/** The marker ID of a feature whose layer has no {@code uid} column. The addresses are made up. */
public class FeatureIdTest {
    private static final String LAYER = "https://services.example.com/arcgis/rest/services/A/FeatureServer/0";

    @Test
    public void sameFeatureKeepsItsIdOnEveryRefresh() throws Exception {
        JSONObject feature = new JSONObject().put("OBJECTID", 7);
        assertEquals(ArcGISRestClient.syntheticUid(feature, LAYER, 0),
                ArcGISRestClient.syntheticUid(feature, LAYER.replace("services.", "SERVICES.") + "/", 5));
    }

    @Test
    public void featureOneOfTwoLayersAreTwoMarkers() throws Exception {
        JSONObject feature = new JSONObject().put("OBJECTID", 1);
        String other = LAYER.replace("/0", "/1");
        assertNotEquals(ArcGISRestClient.syntheticUid(feature, LAYER, 0),
                ArcGISRestClient.syntheticUid(feature, other, 0));
        assertNotEquals(ArcGISRestClient.syntheticUid(new JSONObject(), LAYER, 0),
                ArcGISRestClient.syntheticUid(new JSONObject(), other, 0));
    }

    @Test
    public void accountListsAnAddressOnceAndNotWhenItIsOnTheDevice() {
        ArcGISLayer units = layer("Units", LAYER);
        ArcGISLayer twin = layer("Units, April update", LAYER + "/");
        ArcGISLayer roads = layer("Roads", LAYER.replace("/0", "/1"));
        assertEquals(Arrays.asList(units, roads), ArcGISLayer.notListedYet(
                Arrays.asList(units, twin, roads), Collections.<ArcGISLayer>emptyList()));
        assertEquals(Collections.singletonList(roads), ArcGISLayer.notListedYet(
                Arrays.asList(twin, roads), Collections.singletonList(units)));
    }

    private static ArcGISLayer layer(String name, String url) {
        return new ArcGISLayer(name, url, "private");
    }
}
