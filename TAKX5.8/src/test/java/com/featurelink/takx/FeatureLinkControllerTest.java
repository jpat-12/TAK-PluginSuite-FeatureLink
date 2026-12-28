package com.featurelink.takx;

import com.featurelink.takx.arcgis.ArcGISAuthManager;
import com.featurelink.takx.arcgis.ArcGISLayer;
import com.featurelink.takx.arcgis.ArcGISRestClient;
import com.featurelink.takx.config.SettingsStore;
import com.featurelink.takx.map.MapBridge;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class FeatureLinkControllerTest {

    static final String TWO_FEATURES = "{\"features\":["
            + "{\"attributes\":{\"OBJECTID\":1,\"uid\":\"hyd-1\",\"tak_callsign\":\"Hydrant 1\",\"status\":\"ok\",\"note\":\"north\"},"
            + "\"geometry\":{\"x\":-84.5,\"y\":38.05}},"
            + "{\"attributes\":{\"OBJECTID\":2,\"uid\":\"hyd-2\",\"tak_callsign\":\"Hydrant 2\",\"status\":\"broken\",\"note\":\"south\"},"
            + "\"geometry\":{\"paths\":[[[-84.6,38.1],[-84.7,38.2]]]}}]}";

    @TempDir Path dir;
    FakeArcGisServer server;
    FakeMapBridge map;
    SettingsStore store;
    FeatureLinkController controller;

    @BeforeEach
    void setUp() throws Exception {
        server = new FakeArcGisServer(TWO_FEATURES);
        map = new FakeMapBridge();
        store = new SettingsStore(dir);
        controller = new FeatureLinkController(store, new ArcGISAuthManager(store), new ArcGISRestClient(), map);
        controller.start();
        controller.awaitIdle();
    }

    @AfterEach
    void tearDown() {
        controller.stop();
        server.close();
    }

    @Test
    void aLayerThatNeverRefreshesComesBackAfterAStartWithoutAConnection() throws Exception {
        controller.addLayerByUrl(server.layerUrl());
        controller.awaitIdle();
        ArcGISLayer added = controller.layersSnapshot().get(0);
        controller.setRecurrenceSeconds(added, 0);
        controller.awaitIdle();
        controller.stop();

        map = new FakeMapBridge();
        server.featuresJson = "{\"error\":{\"code\":500,\"message\":\"busy\"}}";
        store = new SettingsStore(dir);
        controller = new FeatureLinkController(store, new ArcGISAuthManager(store), new ArcGISRestClient(), map);
        controller.start();
        controller.awaitIdle();
        ArcGISLayer layer = controller.layersSnapshot().get(0);
        assertTrue(map.markers.isEmpty());

        server.featuresJson = TWO_FEATURES;
        controller.checkLayerRecurrence();
        assertTrue(map.markers.isEmpty(), "not on every tick");
        layer.lastTry -= 180_000;
        controller.checkLayerRecurrence();
        assertEquals(2, map.markers.size());

        layer.lastTry = 0;
        assertFalse(layer.isRefreshDue(System.currentTimeMillis(), false), "back, and it never refreshes");
        layer.onMapCount = -1;
        layer.type = "private";
        assertFalse(layer.isRefreshDue(System.currentTimeMillis(), false), "needs a sign-in first");
        assertTrue(layer.isRefreshDue(System.currentTimeMillis(), true));
    }

    @Test
    void oneLayerIsAddedOnceHoweverItsLinkIsWritten() throws Exception {
        controller.addLayerByUrl(server.layerUrl());
        controller.addLayerByUrl(server.layerUrl() + "/");
        controller.addLayerByUrl(server.layerUrl().replaceAll("/0$", ""));
        controller.awaitIdle();
        assertEquals(1, controller.layersSnapshot().size());
    }

    @Test
    void addLayerByUrlPutsFeaturesOnTheMap() throws Exception {
        controller.addLayerByUrl(server.layerUrl());
        controller.awaitIdle();

        List<ArcGISLayer> layers = controller.layersSnapshot();
        assertEquals(1, layers.size());
        assertEquals("Hydrants", layers.get(0).name);
        assertEquals("public", layers.get(0).type);
        assertTrue(layers.get(0).downloadEnabled);
        assertEquals(2, layers.get(0).featureCount);

        MapBridge.Marker m1 = map.markers.get("hyd-1");
        assertNotNull(m1);
        assertEquals("Hydrant 1", m1.label);
        assertEquals("a-f-G", m1.cotType);
        assertEquals(38.05, m1.lat, 1e-9);
        assertNull(m1.icon, "no display config means the CoT-type icon is kept");
        // Polyline features use their first vertex, as on ATAK/WinTAK.
        assertEquals(38.1, map.markers.get("hyd-2").lat, 1e-9);
    }

    @Test
    void layerWithoutDisplayConfigGetsItsArcGisSymbology() throws Exception {
        java.awt.image.BufferedImage png = new java.awt.image.BufferedImage(4, 4, java.awt.image.BufferedImage.TYPE_INT_ARGB);
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(png, "png", out);
        String b64 = java.util.Base64.getEncoder().encodeToString(out.toByteArray());
        server.layerInfoJson = "{\"name\":\"Hydrants\",\"objectIdField\":\"OBJECTID\",\"drawingInfo\":{\"renderer\":"
                + "{\"type\":\"uniqueValue\",\"field1\":\"status\",\"uniqueValueGroups\":[{\"classes\":["
                + "{\"values\":[[\"ok\"]],\"symbol\":{\"type\":\"esriPMS\",\"imageData\":\"" + b64 + "\",\"width\":15,\"height\":15}},"
                + "{\"values\":[[\"broken\"]],\"symbol\":{\"type\":\"esriSMS\",\"style\":\"esriSMSSquare\",\"color\":[255,0,0,255],\"size\":9}}"
                + "]}]}}}";
        controller.addLayerByUrl(server.layerUrl());
        controller.awaitIdle();

        MapBridge.Marker ok = map.markers.get("hyd-1");
        MapBridge.Marker broken = map.markers.get("hyd-2");
        assertNotNull(ok.icon, "picture marker from the renderer");
        assertEquals(40, ok.icon.getWidth(), "15 pt at the 2x render scale");
        assertNotNull(broken.icon, "simple marker from the renderer");
        assertNotEquals(ok.iconKey, broken.iconKey);
        assertEquals(0xFFFF0000, broken.icon.getRGB(broken.icon.getWidth() / 2, broken.icon.getHeight() / 2));
    }

    @Test
    void refreshRemovesFeaturesDeletedOnTheServer() throws Exception {
        controller.addLayerByUrl(server.layerUrl());
        controller.awaitIdle();
        server.featuresJson = "{\"features\":[{\"attributes\":{\"uid\":\"hyd-1\"},\"geometry\":{\"x\":1,\"y\":2}}]}";
        controller.downloadLayer(controller.layersSnapshot().get(0));
        controller.awaitIdle();
        assertEquals(1, map.markers.size());
        assertTrue(map.markers.containsKey("hyd-1"));
    }

    @Test
    void mode2ConfigAddsLayerWithStylingLabelsAndPopup() throws Exception {
        String config = "{\"v\":2,\"url\":\"" + server.layerUrl() + "\","
                + "\"layer\":{\"name\":\"Hydrants (styled)\",\"opacity\":1,\"visible\":true},"
                + "\"sym\":{\"t\":\"uv\",\"f\":\"status\",\"c\":\"#3388ff\",\"oc\":\"#000000\",\"sz\":14,\"sh\":\"diamond\","
                + "\"uv\":[{\"v\":\"broken\",\"c\":\"#ff0000\"}]},"
                + "\"lbl\":{\"f\":\"note\"},"
                + "\"popup\":{\"t\":\"note\",\"flds\":[[\"status\",\"Status\"]]},"
                + "\"freq\":{\"iv\":60,\"u\":\"s\"}}";
        controller.importConfig(config, null);
        controller.awaitIdle();

        ArcGISLayer layer = controller.layersSnapshot().get(0);
        assertEquals("Hydrants (styled)", layer.name);
        assertEquals(60_000, layer.recurrenceMillis());
        assertNotNull(layer.displayConfigJson);

        MapBridge.Marker broken = map.markers.get("hyd-2");
        assertEquals("south", broken.label);
        assertEquals("Status: broken", broken.remarks);
        assertNotNull(broken.icon);
        assertTrue(broken.iconKey.startsWith("diamond:ffff0000"), broken.iconKey);
        assertTrue(map.markers.get("hyd-1").iconKey.startsWith("diamond:ff3388ff"));

        // Styling survives a restart.
        controller.stop();
        SettingsStore reloaded = new SettingsStore(dir);
        reloaded.load();
        assertEquals(layer.displayConfigJson, reloaded.layers().get(0).displayConfigJson);
    }

    @Test
    void mode1ConfigAsksWhichLayer() throws Exception {
        controller.addLayerByUrl(server.layerUrl());
        controller.awaitIdle();
        String displayOnly = "{\"v\":1,\"sym\":{\"t\":\"s\",\"c\":\"#00ff00\",\"sh\":\"square\"}}";
        controller.importConfig(displayOnly, (prompt, candidates) -> candidates.get(0));
        controller.awaitIdle();
        assertTrue(map.markers.get("hyd-1").iconKey.startsWith("square:ff00ff00"));
    }

    @Test
    void shareJsonRoundTripsIntoAnotherInstance(@TempDir Path other) throws Exception {
        controller.importConfig("{\"v\":2,\"url\":\"" + server.layerUrl() + "\",\"layer\":{\"name\":\"Shared\"},"
                + "\"sym\":{\"t\":\"s\",\"c\":\"#123456\",\"sh\":\"triangle\"}}", null);
        controller.awaitIdle();
        String share = controller.buildShareJson(controller.layersSnapshot().get(0));
        assertTrue(share.contains("\"v\":2"));

        FakeMapBridge map2 = new FakeMapBridge();
        SettingsStore store2 = new SettingsStore(other);
        FeatureLinkController c2 = new FeatureLinkController(store2, new ArcGISAuthManager(store2), new ArcGISRestClient(), map2);
        c2.start();
        try {
            c2.importConfig(share, null);
            c2.awaitIdle();
            assertEquals("Shared", c2.layersSnapshot().get(0).name);
            assertTrue(map2.markers.get("hyd-1").iconKey.startsWith("triangle:ff123456"));
        } finally {
            c2.stop();
        }
    }

    @Test
    void layerConfigQrAndPliEndpointQr() throws Exception {
        controller.importConfig("{\"v\":1,\"type\":\"layer_config\",\"name\":\"From QR\",\"url\":\""
                + server.layerUrl() + "\",\"private\":false}", null);
        controller.importConfig("{\"v\":1,\"type\":\"pli_endpoint\",\"url\":\"" + server.layerUrl() + "\"}", null);
        controller.awaitIdle();
        assertEquals("From QR", controller.layersSnapshot().get(0).name);
        assertEquals(server.layerUrl(), controller.getPliLayerUrl());
    }

    @Test
    void hideAndRemoveLayer() throws Exception {
        controller.addLayerByUrl(server.layerUrl());
        controller.awaitIdle();
        ArcGISLayer layer = controller.layersSnapshot().get(0);
        controller.setLayerVisible(layer, false);
        controller.awaitIdle();
        assertEquals(Boolean.FALSE, map.visibility.get("hyd-1"));
        controller.removeLayer(layer);
        controller.awaitIdle();
        assertTrue(map.markers.isEmpty());
        assertTrue(controller.layersSnapshot().isEmpty());
    }

    @Test
    void pliAddsOnceThenUpdatesSameRow() throws Exception {
        controller.setPliLayerUrl(server.layerUrl());
        map.self = new MapBridge.MapPoint("ANDROID-self", "a-f-G-U-C", "VIPER", "", "m-g", "Cyan", "Team Member",
                38.0, -84.5, 300, 5, 5);
        controller.sendPliNow();
        controller.awaitIdle();
        assertEquals(42, store.pli().objectId);
        String add = server.postBodies.get(server.postBodies.size() - 1);
        assertTrue(add.startsWith("adds="), add);
        assertTrue(add.contains("VIPER") && add.contains("TAKX") && add.contains("Cyan"));

        controller.sendPliNow();
        controller.awaitIdle();
        assertTrue(server.postBodies.get(server.postBodies.size() - 1).startsWith("updates="));
        assertTrue(controller.getLastPliStatus().startsWith("Position sent"), controller.getLastPliStatus());
    }

    @Test
    void positionCanBeKeptOrDeleted() throws Exception {
        controller.setPliLayerUrl(server.layerUrl());
        map.self = new MapBridge.MapPoint("O'Brien", "a-f-G-U-C", "VIPER", "", "m-g", "", "", 38.0, -84.5, 300, 5, 5);
        controller.setPliAutoSend(true);
        controller.awaitIdle();

        int posts = server.postBodies.size();
        controller.stopAndKeepPosition();
        controller.awaitIdle();
        assertFalse(controller.isPliAutoSend());
        assertEquals(posts, server.postBodies.size(), "keeping must not touch the layer");
        assertEquals(42, store.pli().objectId);

        controller.stopAndDeletePosition();
        controller.awaitIdle();
        assertEquals("where=uid+%3D+%27O%27%27Brien%27&f=json", server.postBodies.get(server.postBodies.size() - 1));
        assertEquals(-1, store.pli().objectId);
        assertEquals("Your position was deleted from the layer.", controller.getLastPliStatus());

        server.deleteJson = "{\"error\":{\"code\":400,\"message\":\"Delete is not allowed\"}}";
        controller.stopAndDeletePosition();
        controller.awaitIdle();
        assertEquals("Your position was NOT deleted: Delete is not allowed", controller.getLastPliStatus());
    }

    @Test
    void pliWithoutSelfPositionSaysSo() throws Exception {
        controller.setPliLayerUrl(server.layerUrl());
        controller.sendPliNow();
        controller.awaitIdle();
        assertTrue(controller.getLastPliStatus().startsWith("No position yet"));
    }

    @Test
    void sendSelectedItem() throws Exception {
        controller.setPliLayerUrl(server.layerUrl());
        map.selected = new MapBridge.MapPoint("marker-1", "a-h-G", "Bad guy", "seen at noon", "h-g-i-g-o",
                "", "", 38.2, -84.4, 0, 0, 0);
        controller.sendSelectedItemToLayer();
        controller.awaitIdle();
        String body = server.postBodies.get(server.postBodies.size() - 1);
        assertTrue(body.startsWith("adds=") && body.contains("marker-1"), body);
    }

    @Test
    void urlHelpers() {
        assertTrue(FeatureLinkController.looksLikeServiceUrl("https://x/arcgis/rest/services/A/FeatureServer"));
        assertTrue(FeatureLinkController.looksLikeServiceUrl("https://x/arcgis/rest/services/A/FeatureServer/3/"));
        assertFalse(FeatureLinkController.looksLikeServiceUrl("https://portal.example.com/featurelink-configs/configurator?load=7"));
        assertEquals(FeatureLinkController.normalizeUrl("https://X/FeatureServer/"),
                FeatureLinkController.normalizeUrl("https://x/FeatureServer/0"));
    }

    @Test
    void failedUpdateKeepsTheMarkersAndSaysSo() throws Exception {
        List<String> problems = new java.util.concurrent.CopyOnWriteArrayList<>();
        List<String> solved = new java.util.concurrent.CopyOnWriteArrayList<>();
        controller.addListener(new FeatureLinkController.Listener() {
            @Override public void onStateChanged() { }
            @Override public void onStatus(String message) { }
            @Override public void onProblem(String message) { problems.add(message); }
            @Override public void onProblemSolved(String message) { solved.add(message); }
        });
        controller.addLayerByUrl(server.layerUrl());
        controller.awaitIdle();
        ArcGISLayer layer = controller.layersSnapshot().get(0);
        long synced = layer.lastSync;
        assertEquals(List.of(), problems);

        server.featuresJson = "{\"error\":{\"code\":498,\"message\":\"Invalid token.\"}}";
        controller.downloadLayer(layer);
        controller.awaitIdle();
        assertEquals(2, map.markers.size());
        assertEquals(2, layer.onMapCount);
        assertEquals(synced, layer.lastSync);
        assertEquals(1, problems.size());
        assertTrue(problems.get(0).contains("Invalid token."), problems.get(0));

        server.featuresJson = "{\"features\":[]}";
        controller.downloadLayer(layer);
        controller.awaitIdle();
        assertEquals(0, map.markers.size(), "a real empty answer still clears the layer");
        assertEquals(problems, solved, "the problem is over once the layer updates again");
    }

    @Test
    void updateAllNamesEveryLayerThatFailed() throws Exception {
        controller.addLayerByUrl(server.layerUrl());
        controller.addLayerByUrl(server.layerUrl().replaceAll("/0$", "/1"));
        controller.awaitIdle();
        List<ArcGISLayer> layers = controller.layersSnapshot();
        assertEquals(2, layers.size());
        layers.get(0).name = "Test Shelters";
        layers.get(1).name = "Test Hydrants";
        List<String> problems = new java.util.concurrent.CopyOnWriteArrayList<>();
        controller.addListener(new FeatureLinkController.Listener() {
            @Override public void onStateChanged() { }
            @Override public void onStatus(String message) { }
            @Override public void onProblem(String message) { problems.add(message); }
        });

        server.featuresJson = "{\"error\":{\"code\":498,\"message\":\"Invalid token.\"}}";
        controller.updateAllLayers();
        controller.awaitIdle();
        assertEquals(List.of("2 layers had problems: Test Shelters, Test Hydrants. Update one of them to see why."),
                problems);
    }

    @Test
    void updateAllDownloadsOnlyLayersOnThisDevice() throws Exception {
        controller.addLayerByUrl(server.layerUrl());
        controller.awaitIdle();
        controller.clearLayerFromMap(controller.layersSnapshot().get(0));
        controller.updateAllLayers();
        controller.awaitIdle();
        assertEquals(0, map.markers.size());
        controller.downloadLayer(controller.layersSnapshot().get(0));
        controller.awaitIdle();
        map.markers.clear();
        controller.updateAllLayers();
        controller.awaitIdle();
        assertEquals(2, map.markers.size());
    }

    @Test
    void layerSymbolsAreTheIconsOnTheMap() throws Exception {
        server.layerInfoJson = "{\"name\":\"Hydrants\",\"drawingInfo\":{\"renderer\":{\"type\":\"uniqueValue\","
                + "\"field1\":\"status\",\"uniqueValueInfos\":["
                + "{\"value\":\"ok\",\"symbol\":{\"type\":\"esriSMS\",\"style\":\"esriSMSCircle\",\"color\":[0,0,255,255]}},"
                + "{\"value\":\"unused\",\"symbol\":{\"type\":\"esriSMS\",\"style\":\"esriSMSSquare\",\"color\":[0,255,0,255]}}"
                + "]}}}";
        controller.addLayerByUrl(server.layerUrl());
        controller.awaitIdle();
        List<java.awt.image.BufferedImage> symbols = controller.layerSymbols(controller.layersSnapshot().get(0));
        assertEquals(1, symbols.size(), "only symbols a marker really has");
        java.awt.image.BufferedImage s = symbols.get(0);
        assertEquals(0xFF0000FF, s.getRGB(s.getWidth() / 2, s.getHeight() / 2));
    }
}
