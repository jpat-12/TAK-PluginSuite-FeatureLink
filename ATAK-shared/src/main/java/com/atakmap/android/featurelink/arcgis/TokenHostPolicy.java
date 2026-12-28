package com.atakmap.android.featurelink.arcgis;

import java.net.URI;
import java.util.Collection;
import java.util.Locale;

/**
 * Decides which hosts may receive the operator's ArcGIS access token.
 *
 * <p>A layer URL can come from a shared config, a QR code or a pasted link, so its host is chosen
 * by whoever wrote that config, not by the operator. The token is only attached when the target
 * is:
 * <ul>
 *   <li>the host of the portal the operator signed in to;</li>
 *   <li>an {@code arcgis.com} host, when the signed-in portal is ArcGIS Online itself (ArcGIS
 *       Online signs you in at {@code www.arcgis.com} or {@code <org>.maps.arcgis.com} and serves
 *       hosted layers from {@code services*.arcgis.com});</li>
 *   <li>a host the operator explicitly approved by name.</li>
 * </ul>
 * and only over {@code https}, with no user-info in the URL. Everything else gets no token.
 *
 * <p>Pure Java with no Android dependency so the same rules can be unit-tested and kept
 * identical to the TAKX and WinTAK builds.
 */
public final class TokenHostPolicy {

    private static final String ARCGIS_ONLINE = "arcgis.com";

    private TokenHostPolicy() { }

    /** Lower-cased host of {@code url} (any scheme), without a trailing dot; null when unparseable. */
    public static String hostOf(String url) {
        if (url == null) return null;
        try {
            URI u = new URI(url.trim());
            String h = u.getHost();
            if (h == null || h.isEmpty()) return null;
            h = h.toLowerCase(Locale.ROOT);
            while (h.endsWith(".")) h = h.substring(0, h.length() - 1);
            return h.isEmpty() ? null : h;
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * Host of {@code url} if a token could ever be sent there: {@code https} only, and no
     * {@code user:pass@} part (which is how {@code https://www.arcgis.com@evil.example/} hides
     * its real host from a reader). Null otherwise.
     */
    public static String tokenHostOf(String url) {
        if (url == null) return null;
        try {
            URI u = new URI(url.trim());
            if (!"https".equalsIgnoreCase(u.getScheme())) return null;
            if (u.getRawUserInfo() != null) return null;
        } catch (Exception e) {
            return null;
        }
        return hostOf(url);
    }

    /** True for {@code arcgis.com} and any {@code *.arcgis.com} host. */
    public static boolean isArcGisOnline(String host) {
        return host != null && (host.equals(ARCGIS_ONLINE) || host.endsWith("." + ARCGIS_ONLINE));
    }

    /** True when the token may go to {@code host} without asking (see class comment). */
    public static boolean isTrustedHost(String host, String portalUrl) {
        if (host == null) return false;
        String portal = hostOf(portalUrl);
        if (portal == null) return false;
        if (host.equals(portal)) return true;
        return isArcGisOnline(portal) && isArcGisOnline(host);
    }

    /**
     * True when the operator's token may be attached to a request for {@code targetUrl}.
     *
     * @param approvedHosts hosts the operator approved by name (lower-case); may be null
     */
    public static boolean allows(String targetUrl, String portalUrl, Collection<String> approvedHosts) {
        String target = tokenHostOf(targetUrl);
        if (target == null) return false;
        if (isTrustedHost(target, portalUrl)) return true;
        return approvedHosts != null && approvedHosts.contains(target);
    }
}
