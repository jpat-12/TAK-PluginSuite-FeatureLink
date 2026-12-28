package com.featurelink.takx.arcgis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.sun.net.httpserver.HttpServer;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** A made-up service whose only layer is number 3, as ArcGIS answers for one. */
class FirstLayerTest {

    private final List<String> paths = new CopyOnWriteArrayList<>();
    private volatile boolean down;
    private HttpServer server;
    private String root;

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", exchange -> {
            String path = exchange.getRequestURI().getPath();
            paths.add(path);
            String body;
            if (down) body = "{\"error\":{\"code\":500,\"message\":\"busy\"}}";
            else if (path.endsWith("/FeatureServer")) body = "{\"layers\":[{\"id\":3,\"name\":\"Shelters\"}]}";
            else if (path.endsWith("/3/query")) body = "{\"count\":7}";
            else body = "{\"error\":{\"code\":400,\"message\":\"Invalid URL\"}}";
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        server.start();
        root = "http://127.0.0.1:" + server.getAddress().getPort() + "/rest/services/Shelters/FeatureServer";
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void countsTheLayerTheServiceReallyHas() throws Exception {
        ArcGISRestClient client = new ArcGISRestClient();
        assertEquals(7, client.queryFeatureCount(root, null));
        assertEquals(7, client.queryFeatureCount(root + "/", null));
        assertEquals(1, paths.stream().filter(p -> p.endsWith("/FeatureServer")).count(), "looked up once");
    }

    @Test
    void anAddressWithALayerNumberIsLeftAlone() throws Exception {
        assertEquals(root + "/3", new ArcGISRestClient().layerUrl(root + "/3", null));
        assertEquals(List.of(), paths);
    }

    @Test
    void aFailedLookupIsTriedAgain() throws Exception {
        ArcGISRestClient client = new ArcGISRestClient();
        down = true;
        assertEquals(root + "/0", client.layerUrl(root, null));
        down = false;
        assertEquals(root + "/3", client.layerUrl(root, null));
    }

    @Test
    void aServiceWithoutLayersSaysSo() throws Exception {
        assertEquals(-1, ArcGISRestClient.firstLayerId(new org.json.JSONObject("{\"layers\":[],\"tables\":[{\"id\":0}]}")));
        assertEquals(0, ArcGISRestClient.firstLayerId(new org.json.JSONObject("{}")));
    }

    @Test
    void aRefusedCountIsNotZeroFeatures() {
        assertThrows(java.io.IOException.class, () -> new ArcGISRestClient().queryFeatureCount(root + "/0", null));
    }
}
