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
                    String state = authUrl.replaceAll(".*[?&]state=([^&]+).*", "$1");
                    assertFalse(state.isEmpty());
                    CompletableFuture.runAsync(() -> {
                        try {
                            HttpClient client = HttpClient.newHttpClient();
                            // A callback without the right state is refused and does not end the flow.
                            HttpResponse<String> forged = client.send(HttpRequest.newBuilder(
                                    URI.create(redirect + "?code=forged&state=wrong")).build(),
                                    HttpResponse.BodyHandlers.ofString());
                            assertEquals(400, forged.statusCode());
                            client.send(HttpRequest.newBuilder(
                                    URI.create(redirect + "?code=forged")).build(),
                                    HttpResponse.BodyHandlers.ofString());
                            client.send(HttpRequest.newBuilder(
                                    URI.create(redirect + "?error=access_denied&error_description=User+cancelled"
                                            + "&state=" + state)).build(),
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

    @Test
    void authUrlCarriesStateAndStateComparisonIsStrict() {
        String state = OAuthHelper.generateState();
        assertTrue(state.length() >= 40);
        assertNotEquals(state, OAuthHelper.generateState());
        String url = OAuthHelper.buildAuthUrl("https://www.arcgis.com", "c", "ch", "http://localhost:51000/callback/", state);
        assertTrue(url.contains("&state=" + state));
        assertTrue(OAuthHelper.stateMatches(state, state));
        assertFalse(OAuthHelper.stateMatches(state, null));
        assertFalse(OAuthHelper.stateMatches(state, state + "x"));
        assertFalse(OAuthHelper.stateMatches(null, null));
        assertThrows(IllegalArgumentException.class,
                () -> OAuthHelper.buildAuthUrl("https://www.arcgis.com", "c", "ch", "http://localhost/", ""));
    }
}
