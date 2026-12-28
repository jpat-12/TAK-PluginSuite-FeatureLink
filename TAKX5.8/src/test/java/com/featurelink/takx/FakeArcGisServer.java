package com.featurelink.takx;

import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/** Tiny stand-in for an ArcGIS FeatureServer, enough for layer info, query and applyEdits. */
final class FakeArcGisServer implements AutoCloseable {

    final HttpServer server;
    final List<String> requests = new CopyOnWriteArrayList<>();
    final List<String> postBodies = new CopyOnWriteArrayList<>();
    volatile String featuresJson;
    volatile String deleteJson = "{\"deleteResults\":[{\"objectId\":42,\"success\":true}]}";
    volatile String layerInfoJson = "{\"name\":\"Hydrants\",\"objectIdField\":\"OBJECTID\"}";

    FakeArcGisServer(String featuresJson) throws IOException {
        this.featuresJson = featuresJson;
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", exchange -> {
            String path = exchange.getRequestURI().getPath();
            String query = exchange.getRequestURI().getRawQuery();
            requests.add(exchange.getRequestMethod() + " " + path + (query == null ? "" : "?" + query));
            String body;
            if ("POST".equals(exchange.getRequestMethod())) {
                postBodies.add(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            }
            if (path.endsWith("/applyEdits")) {
                body = "{\"addResults\":[{\"objectId\":42,\"success\":true}],"
                        + "\"updateResults\":[{\"objectId\":42,\"success\":true}]}";
            } else if (path.endsWith("/deleteFeatures")) {
                body = this.deleteJson;
            } else if (path.endsWith("/query") && query != null && query.contains("returnCountOnly=true")) {
                body = "{\"count\":2}";
            } else if (path.endsWith("/query")) {
                body = this.featuresJson;
            } else {
                body = this.layerInfoJson;
            }
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.start();
    }

    String layerUrl() {
        return "http://127.0.0.1:" + server.getAddress().getPort() + "/arcgis/rest/services/Hydrants/FeatureServer/0";
    }

    @Override
    public void close() {
        server.stop(0);
    }
}
