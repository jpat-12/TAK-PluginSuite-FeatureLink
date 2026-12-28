package com.featurelink.takx.arcgis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.sun.net.httpserver.HttpServer;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** A made-up ArcGIS layer that, like a real one, never sends more than 1,000 features at once. */
class DownloadTest {

    private final List<String> queries = new CopyOnWriteArrayList<>();
    private final ArcGISRestClient client = new ArcGISRestClient();
    private volatile int total = 2500;
    private volatile boolean tellsWhenThereIsMore = true;
    private volatile String meta = "\"maxRecordCount\":1000,\"displayField\":\"SITE\",\"objectIdField\":\"OBJECTID\"";
    private volatile String geometry = "{\"x\":1,\"y\":2}";
    private volatile String updateResults = "[{\"success\":true}]";
    private volatile long rowsLeft = 1;
    private HttpServer server;
    private String layer;

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", exchange -> {
            String path = exchange.getRequestURI().getPath();
            String query = String.valueOf(exchange.getRequestURI().getQuery());
            exchange.getRequestBody().readAllBytes();
            String body;
            if (path.endsWith("/applyEdits")) body = "{\"updateResults\":" + updateResults + "}";
            else if (query.contains("returnCountOnly")) body = "{\"count\":" + rowsLeft + "}";
            else if (path.endsWith("/query")) {
                queries.add(query);
                body = page(query);
            } else body = "{" + meta + "}";
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        server.start();
        layer = "http://127.0.0.1:" + server.getAddress().getPort() + "/rest/services/Many/FeatureServer/0";
    }

    private String page(String query) {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("resultOffset=(\\d{1,9})").matcher(query);
        int from = m.find() ? Integer.parseInt(m.group(1)) : 0;
        int to = Math.min(total, from + 1000);
        JSONArray features = new JSONArray();
        for (int i = from; i < to; i++) {
            features.put(new JSONObject()
                    .put("attributes", new JSONObject().put("OBJECTID", i + 1).put("SITE", "Site " + (i + 1)))
                    .put("geometry", new JSONObject(geometry)));
        }
        JSONObject out = new JSONObject().put("features", features);
        if (tellsWhenThereIsMore && to < total) out.put("exceededTransferLimit", true);
        return out.toString();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void everyPageIsDownloaded() throws Exception {
        ArcGISRestClient.DownloadResult r = client.downloadLayer(layer, null, null);
        assertEquals(2500, r.features.size());
        assertEquals(2500, r.features.stream().map(f -> f.uid).distinct().count());
        assertFalse(r.truncated);
        assertEquals(3, queries.size());

        tellsWhenThereIsMore = false;
        assertEquals(2500, client.downloadLayer(layer, null, null).features.size());
    }

    @Test
    void aLayerThatIsTooBigSaysSo() throws Exception {
        total = 12_345;
        ArcGISRestClient.DownloadResult r = client.downloadLayer(layer, null, null);
        assertEquals(ArcGISRestClient.MAX_FEATURES, r.features.size());
        assertTrue(r.truncated);
        total = ArcGISRestClient.MAX_FEATURES;
        assertFalse(client.downloadLayer(layer, null, null).truncated, "exactly the most is complete");
    }

    @Test
    void aServiceWithoutPagesIsAskedOnce() throws Exception {
        meta += ",\"advancedQueryCapabilities\":{\"supportsPagination\":false}";
        ArcGISRestClient.DownloadResult r = client.downloadLayer(layer, null, null);
        assertEquals(1000, r.features.size());
        assertTrue(r.truncated);
        assertFalse(queries.get(0).contains("resultOffset"));
    }

    @Test
    void pointsHaveTheirNameAndKeepTheirId() throws Exception {
        total = 2;
        ArcGISRestClient.DownloadedFeature first = client.downloadLayer(layer, null, null).features.get(0);
        assertEquals("Site 1", first.callsign);
        assertEquals(first.uid, client.downloadLayer(layer, null, null).features.get(0).uid);
        String other = client.downloadLayer(layer.replaceAll("0$", "1"), null, null).features.get(0).uid;
        assertNotEquals(first.uid, other, "another layer's feature 1");
    }

    @Test
    void namesFallBackLikeInWinTak() {
        JSONObject a = new JSONObject("{\"OBJECTID\":7,\"Name\":\"Shelter 4\",\"SITE\":\" \"}");
        assertEquals("Shelter 4", ArcGISRestClient.featureName(a, "SITE", 3));
        assertEquals("Shelter 4", ArcGISRestClient.featureName(a, "OBJECTID", 3));
        assertEquals("Feature-3", ArcGISRestClient.featureName(new JSONObject("{\"name\":null}"), "", 3));
    }

    @Test
    void multipointsAreCountedAsNotShown() throws Exception {
        total = 4;
        geometry = "{\"points\":[[1,2],[3,4]]}";
        ArcGISRestClient.DownloadResult r = client.downloadLayer(layer, null, null);
        assertEquals(0, r.features.size());
        assertEquals(4, r.skipped);
    }

    @Test
    void aLayerNobodyMayReadSaysWhy() {
        meta = "\"capabilities\":\"Create,Editing\"";
        Exception e = assertThrows(ArcGISRestClient.CantShowException.class, () -> client.downloadLayer(layer, null, null));
        assertTrue(e.getMessage().contains("only takes new entries"), e.getMessage());
    }

    private boolean update() throws Exception {
        return client.updatePliFeature(layer, null, 42, "uid", "a-f-G-U-C", "VIPER", "", "", "m-g", "", "", "",
                1, 2, 0, 0, 0, 0, 0, 0, "");
    }

    @Test
    void onlyADeletedRowCountsAsGone() throws Exception {
        assertTrue(update());
        updateResults = "[{\"success\":false,\"error\":{\"code\":1000,\"description\":\"Layer is locked\"}}]";
        assertEquals("Layer is locked", assertThrows(java.io.IOException.class, this::update).getMessage());
        rowsLeft = 0;
        assertFalse(update());
        server.stop(0);
        assertThrows(java.io.IOException.class, this::update);
    }
}
