package com.featurelink.takx.arcgis;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;

/**
 * ArcGIS OAuth2 PKCE helpers. TAKX port of {@code ATAK5.6/.../arcgis/OAuthHelper.java}: same
 * token endpoints and PKCE math, with {@code android.util.Base64} swapped for
 * {@link java.util.Base64} and the redirect URI passed in by the caller, because a desktop
 * plugin captures the redirect on a loopback listener ({@link LoopbackOAuthFlow}) instead of
 * ATAK's in-app WebView intercepting {@code featurelink://auth}.
 */
public class OAuthHelper {

    private static final SecureRandom RANDOM = new SecureRandom();

    public static class OAuthTokens {
        public final String accessToken;
        public final String refreshToken;
        public final String username;
        public final long   expiresInSeconds;

        public OAuthTokens(String accessToken, String refreshToken,
                           String username, long expiresInSeconds) {
            this.accessToken      = accessToken;
            this.refreshToken     = refreshToken;
            this.username         = username;
            this.expiresInSeconds = expiresInSeconds;
        }
    }

    /** Returns [codeVerifier, codeChallenge]. */
    public static String[] generatePkce() throws Exception {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        String codeVerifier = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);

        byte[] digest = MessageDigest.getInstance("SHA-256")
                .digest(codeVerifier.getBytes(StandardCharsets.US_ASCII));
        String codeChallenge = Base64.getUrlEncoder().withoutPadding().encodeToString(digest);

        return new String[]{codeVerifier, codeChallenge};
    }

    public static String buildAuthUrl(String portalUrl, String clientId, String codeChallenge,
                                      String redirectUri) {
        return normalizePortal(portalUrl)
                + "/sharing/rest/oauth2/authorize"
                + "?client_id="             + enc(clientId)
                + "&response_type=code"
                + "&redirect_uri="          + enc(redirectUri)
                + "&code_challenge="        + enc(codeChallenge)
                + "&code_challenge_method=S256";
    }

    /** Must be called on a background thread. */
    public static OAuthTokens exchangeCode(String portalUrl, String clientId,
                                           String code, String codeVerifier,
                                           String redirectUri) throws Exception {
        String endpoint = normalizePortal(portalUrl) + "/sharing/rest/oauth2/token";
        String body = "grant_type=authorization_code"
                + "&client_id="     + enc(clientId)
                + "&code="          + enc(code)
                + "&redirect_uri="  + enc(redirectUri)
                + "&code_verifier=" + enc(codeVerifier);
        return postForTokens(endpoint, body);
    }

    /** Must be called on a background thread. */
    public static OAuthTokens refreshAccessToken(String portalUrl, String clientId,
                                                 String refreshToken) throws Exception {
        String endpoint = normalizePortal(portalUrl) + "/sharing/rest/oauth2/token";
        String body = "grant_type=refresh_token"
                + "&client_id="     + enc(clientId)
                + "&refresh_token=" + enc(refreshToken);
        return postForTokens(endpoint, body);
    }

    private static OAuthTokens postForTokens(String endpoint, String body) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(endpoint).openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(15_000);
        conn.setReadTimeout(15_000);
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");

        try (OutputStream os = conn.getOutputStream()) {
            os.write(body.getBytes(StandardCharsets.UTF_8));
        }

        int status = conn.getResponseCode();
        java.io.InputStream in = status >= 200 && status < 300
                ? conn.getInputStream() : conn.getErrorStream();
        if (in == null) throw new Exception("Token endpoint returned HTTP " + status);
        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(
                new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
        }

        JSONObject json = new JSONObject(sb.toString());
        if (json.has("error")) {
            Object err = json.opt("error");
            String msg = err instanceof JSONObject
                    ? ((JSONObject) err).optString("message", err.toString())
                    : json.optString("error_description", String.valueOf(err));
            throw new Exception("OAuth error: " + msg);
        }
        return new OAuthTokens(
                json.getString("access_token"),
                json.optString("refresh_token", null),
                json.optString("username", null),
                json.optLong("expires_in", 3600)
        );
    }

    private static String normalizePortal(String url) {
        return url == null ? "https://www.arcgis.com" : UrlUtil.stripTrailingSlashes(url);
    }

    private static String enc(String s) {
        try { return URLEncoder.encode(s, "UTF-8"); }
        catch (Exception e) { return s; }
    }
}
