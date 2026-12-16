package com.featurelink.takx.arcgis;

import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.OutputStream;
import java.net.BindException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Consumer;

/**
 * Desktop OAuth2 PKCE sign-in: opens the system browser to the portal's authorize page and
 * captures the redirect on a short-lived loopback HTTP listener.
 *
 * <p>Same approach (and the same {@code http://localhost:{51000-51050}/callback/} redirect
 * URIs) as the WinTAK port's {@code ArcGisAuthService}, so one ArcGIS OAuth app registration
 * covers both desktop clients. ATAK instead intercepts {@code featurelink://auth} inside its
 * own WebView, which a TAKX plugin has no equivalent for.
 */
public final class LoopbackOAuthFlow {

    public static final int MIN_PORT = 51000;
    public static final int MAX_PORT = 51050;
    public static final long TIMEOUT_MINUTES = 5;

    private LoopbackOAuthFlow() {}

    /**
     * Runs the whole flow and blocks until tokens are returned or it fails. Call off the EDT.
     *
     * @param browserOpener opens the authorize URL; typically {@code Desktop.browse}. Receives
     *                      the URL so the UI can also show it for manual copy/paste.
     */
    public static OAuthHelper.OAuthTokens signIn(String portalUrl, String clientId,
            Consumer<String> browserOpener) throws Exception {
        String[] pkce = OAuthHelper.generatePkce();
        String codeVerifier = pkce[0];
        String codeChallenge = pkce[1];
        String state = OAuthHelper.generateState();

        CompletableFuture<Map<String, String>> callback = new CompletableFuture<>();
        HttpServer server = bind(callback, state);
        try {
            int port = server.getAddress().getPort();
            String redirectUri = "http://localhost:" + port + "/callback/";
            String authUrl = OAuthHelper.buildAuthUrl(portalUrl, clientId, codeChallenge, redirectUri, state);
            browserOpener.accept(authUrl);

            Map<String, String> query;
            try {
                query = callback.get(TIMEOUT_MINUTES, TimeUnit.MINUTES);
            } catch (TimeoutException e) {
                throw new Exception("Sign-in timed out waiting for the browser redirect.");
            }

            String error = query.get("error");
            if (error != null) {
                throw new Exception("OAuth error: " + query.getOrDefault("error_description", error));
            }
            String code = query.get("code");
            if (code == null || code.isEmpty()) {
                throw new Exception("No authorization code received.");
            }
            return OAuthHelper.exchangeCode(portalUrl, clientId, code, codeVerifier, redirectUri);
        } finally {
            server.stop(0);
        }
    }

    private static HttpServer bind(CompletableFuture<Map<String, String>> callback, String expectedState)
            throws IOException {
        InetAddress loopback = InetAddress.getLoopbackAddress();
        for (int port = MIN_PORT; port <= MAX_PORT; port++) {
            try {
                HttpServer server = HttpServer.create(new InetSocketAddress(loopback, port), 0);
                server.createContext("/callback", exchange -> {
                    Map<String, String> query = parseQuery(exchange.getRequestURI());
                    // Any local process or web page can hit this port. Only a redirect carrying
                    // the state this flow generated may complete (or fail) the sign-in; anything
                    // else is answered 400 and the flow keeps waiting for the real one.
                    boolean stateOk = OAuthHelper.stateMatches(expectedState, query.get("state"));
                    boolean ok = stateOk && query.containsKey("code") && !query.containsKey("error");
                    byte[] body = (stateOk ? page(ok) : page(false)).getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().add("Content-Type", "text/html; charset=utf-8");
                    exchange.sendResponseHeaders(stateOk ? 200 : 400, body.length);
                    try (OutputStream os = exchange.getResponseBody()) {
                        os.write(body);
                    }
                    if (stateOk) callback.complete(query);
                });
                server.start();
                return server;
            } catch (BindException inUse) {
                // try the next port
            }
        }
        throw new IOException("No free loopback port between " + MIN_PORT + " and " + MAX_PORT
                + " for the OAuth redirect.");
    }

    static Map<String, String> parseQuery(URI uri) {
        Map<String, String> out = new HashMap<>();
        String raw = uri.getRawQuery();
        if (raw == null || raw.isEmpty()) return out;
        for (String pair : raw.split("&")) {
            int eq = pair.indexOf('=');
            String k = eq < 0 ? pair : pair.substring(0, eq);
            String v = eq < 0 ? "" : pair.substring(eq + 1);
            out.put(URLDecoder.decode(k, StandardCharsets.UTF_8), URLDecoder.decode(v, StandardCharsets.UTF_8));
        }
        return out;
    }

    private static String page(boolean ok) {
        String title = ok ? "Signed in to FeatureLink" : "Sign-in failed";
        return "<html><body style='font-family:sans-serif;text-align:center;margin-top:80px'>"
                + "<h2>" + title + "</h2><p>You can close this browser tab and return to TAKX.</p>"
                + "</body></html>";
    }
}
