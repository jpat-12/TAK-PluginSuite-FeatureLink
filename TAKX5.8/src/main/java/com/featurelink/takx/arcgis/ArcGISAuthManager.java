package com.featurelink.takx.arcgis;

import com.featurelink.takx.config.SettingsStore;
import com.featurelink.takx.util.Log;

import java.util.function.Consumer;

/**
 * Holds the ArcGIS session: username, short-lived access token, and the refresh token used to
 * renew it silently. TAKX port of {@code ATAK5.6/.../arcgis/ArcGISAuthManager.java}, with
 * SharedPreferences replaced by {@link SettingsStore} and the WebView flow replaced by
 * {@link LoopbackOAuthFlow}.
 */
public class ArcGISAuthManager {

    private static final String TAG = "ArcGISAuthManager";

    /** OAuth client ID of the FeatureLink ArcGIS app (shared with the ATAK/WinTAK builds). */
    public static final String DEFAULT_CLIENT_ID = "RXtGmClVuYd1Sp7d";

    private final SettingsStore store;

    private String accessToken;
    private long tokenExpiry;

    public ArcGISAuthManager(SettingsStore store) {
        this.store = store;
    }

    public synchronized boolean isAuthenticated() {
        String user = store.auth().username;
        return user != null && !user.isEmpty();
    }

    public synchronized String getUsername() {
        return store.auth().username;
    }

    public synchronized String getPortalUrl() {
        String p = store.auth().portalUrl;
        return p == null || p.isEmpty() ? "https://www.arcgis.com" : p;
    }

    public synchronized String getClientId() {
        String c = store.auth().clientId;
        return c == null || c.isEmpty() ? DEFAULT_CLIENT_ID : c;
    }

    /** Blocking. Opens the browser via {@code browserOpener} and waits for the redirect. */
    public void signIn(String portalUrl, String clientId, Consumer<String> browserOpener) throws Exception {
        String portal = normalize(portalUrl);
        String client = clientId == null || clientId.trim().isEmpty() ? DEFAULT_CLIENT_ID : clientId.trim();
        OAuthHelper.OAuthTokens tokens = LoopbackOAuthFlow.signIn(portal, client, browserOpener);
        synchronized (this) {
            SettingsStore.AuthState auth = store.auth();
            auth.portalUrl = portal;
            auth.clientId = client;
            apply(tokens);
        }
        Log.i(TAG, "Signed in as " + tokens.username);
    }

    /**
     * Returns a valid access token, silently refreshing if expired. Returns null when the user
     * is signed out or the refresh token is no longer accepted. Blocking.
     */
    public synchronized String getToken() {
        if (accessToken != null && System.currentTimeMillis() < tokenExpiry) return accessToken;
        String refresh = store.auth().refreshToken;
        if (refresh == null || refresh.isEmpty()) return null;
        try {
            OAuthHelper.OAuthTokens tokens = OAuthHelper.refreshAccessToken(getPortalUrl(), getClientId(), refresh);
            apply(tokens);
            return accessToken;
        } catch (Exception e) {
            Log.w(TAG, "Silent token refresh failed; sign in again", e);
            return null;
        }
    }

    public synchronized void logout() {
        accessToken = null;
        tokenExpiry = 0;
        SettingsStore.AuthState auth = store.auth();
        auth.username = null;
        auth.refreshToken = null;
        auth.approvedTokenHosts.clear();
        store.saveAuth();
    }

    /**
     * True when the access token may be attached to a request for {@code url}: the signed-in
     * portal's host, the arcgis.com family when signed in to ArcGIS Online, or a host the operator
     * approved by name. See {@link TokenHostPolicy}.
     */
    public synchronized boolean holdsCredentialsFor(String url) {
        return TokenHostPolicy.allows(url, getPortalUrl(), store.auth().approvedTokenHosts);
    }

    /**
     * True when {@code url} is an https URL whose host would need the operator's explicit
     * approval before the token is sent there. False for trusted or already-approved hosts and
     * for URLs that can never receive a token (http, user-info).
     */
    public synchronized boolean needsHostApproval(String url) {
        return isAuthenticated() && TokenHostPolicy.tokenHostOf(url) != null
                && !holdsCredentialsFor(url);
    }

    /**
     * The signed-in portal URL when {@code url}'s host needs the operator's approval, else null.
     * One atomic read, so the prompt names the portal the decision was made against.
     */
    public synchronized String portalNeedingApprovalFor(String url) {
        return needsHostApproval(url) ? getPortalUrl() : null;
    }

    /**
     * Records the operator's approval to send the token to {@code url}'s host, but only if the
     * session the prompt was shown for is still the live one: still signed in to
     * {@code promptedPortal} and the host still unapproved. A sign-out (which clears approvals)
     * or portal switch while the prompt was open therefore cannot carry the approval over.
     *
     * @return true when the approval was recorded
     */
    public synchronized boolean approveTokenHost(String url, String promptedPortal) {
        String host = TokenHostPolicy.tokenHostOf(url);
        if (host == null || !needsHostApproval(url) || !getPortalUrl().equals(promptedPortal)) {
            return false;
        }
        store.auth().approvedTokenHosts.add(host);
        store.saveAuth();
        return true;
    }

    /**
     * Sets the portal to {@code portal} unless a session for a different portal is live (its
     * refresh token must never be sent to another portal). Atomic with sign-in and sign-out.
     *
     * @return false when refused because a different portal is signed in
     */
    public synchronized boolean setPortalUrlUnlessSignedInElsewhere(String portal) {
        if (isAuthenticated() && !portal.equals(getPortalUrl())) return false;
        store.auth().portalUrl = portal;
        store.saveAuth();
        return true;
    }

    private void apply(OAuthHelper.OAuthTokens tokens) {
        accessToken = tokens.accessToken;
        // Renew a minute early so a request never goes out with a token about to expire.
        // expires_in comes from the server: clamp it (2 min .. 14 days) before doing arithmetic.
        long lifetime = Math.min(Math.max(tokens.expiresInSeconds, 120L), 1_209_600L);
        tokenExpiry = System.currentTimeMillis() + (lifetime - 60L) * 1000L;
        SettingsStore.AuthState auth = store.auth();
        if (tokens.username != null && !tokens.username.isEmpty()) auth.username = tokens.username;
        if (tokens.refreshToken != null && !tokens.refreshToken.isEmpty()) auth.refreshToken = tokens.refreshToken;
        store.saveAuth();
    }

    static String normalize(String url) {
        if (url == null || url.trim().isEmpty()) return "https://www.arcgis.com";
        return UrlUtil.stripTrailingSlashes(url.trim());
    }
}
