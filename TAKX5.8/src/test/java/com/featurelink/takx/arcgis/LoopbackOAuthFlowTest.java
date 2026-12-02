package com.featurelink.takx.arcgis;

import org.junit.jupiter.api.Test;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

class LoopbackOAuthFlowTest {

    @Test
    void parsesCallbackQuery() {
        Map<String, String> q = LoopbackOAuthFlow.parseQuery(URI.create("http://localhost:51000/callback/?code=a%2Fb&state=x"));
        assertEquals("a/b", q.get("code"));
        assertEquals("x", q.get("state"));
    }

    @Test
    void redirectWithErrorFailsSignInCleanly() throws Exception {
        CompletableFuture<Exception> result = new CompletableFuture<>();
        Thread t = new Thread(() -> {
            try {
                LoopbackOAuthFlow.signIn("https://www.arcgis.com", "client", authUrl -> {
                    // Simulate the browser: follow the redirect_uri with an error.
                    String redirect = java.net.URLDecoder.decode(
                            authUrl.replaceAll(".*redirect_uri=([^&]+).*", "$1"), java.nio.charset.StandardCharsets.UTF_8);
                    assertTrue(redirect.matches("http://localhost:510\\d\\d/callback/"), redirect);
                    assertTrue(authUrl.contains("code_challenge_method=S256"));
                    CompletableFuture.runAsync(() -> {
                        try {
                            HttpClient.newHttpClient().send(HttpRequest.newBuilder(
                                    URI.create(redirect + "?error=access_denied&error_description=User+cancelled")).build(),
                                    HttpResponse.BodyHandlers.ofString());
                        } catch (Exception e) {
                            throw new RuntimeException(e);
                        }
                    });
                });
                result.complete(null);
            } catch (Exception e) {
                result.complete(e);
            }
        });
        t.start();
        Exception e = result.get(20, TimeUnit.SECONDS);
        assertNotNull(e);
        assertEquals("OAuth error: User cancelled", e.getMessage());
    }
}
