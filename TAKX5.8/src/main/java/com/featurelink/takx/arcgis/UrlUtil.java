package com.featurelink.takx.arcgis;

import java.util.Locale;

/**
 * Small URL string helpers (same as ATAK's {@code UrlUtil}).
 *
 * <p>Trailing slashes are stripped with a character loop rather than
 * {@code replaceAll("/+$", "")}: on input with a long run of {@code /} that does not end the
 * string, that regex backtracks quadratically (CodeQL java/polynomial-redos). Every URL here can
 * come from an operator-typed address, a pasted config or a remote server's JSON.
 */
public final class UrlUtil {

    private UrlUtil() { }

    /** {@code s} without trailing {@code '/'} characters; {@code null} stays {@code null}. */
    public static String stripTrailingSlashes(String s) {
        if (s == null) return null;
        int end = s.length();
        while (end > 0 && s.charAt(end - 1) == '/') end--;
        return s.substring(0, end);
    }

    /** True when {@code s} ends with {@code suffix}, ignoring case, with no regex. */
    public static boolean endsWithIgnoreCase(String s, String suffix) {
        return s != null && s.length() >= suffix.length()
                && s.regionMatches(true, s.length() - suffix.length(), suffix, 0, suffix.length());
    }

    /** A FeatureServer root ({@code …/FeatureServer}, any trailing slashes) gets {@code /0}. */
    public static String ensureLayerIndex(String url) {
        if (url == null) return "";
        String u = stripTrailingSlashes(url.trim());
        return endsWithIgnoreCase(u, "/FeatureServer") ? u + "/0" : u;
    }

    /**
     * True for {@code …/FeatureServer} or {@code …/MapServer}, optionally followed by
     * {@code /<layer index>}, a trailing slash and a query string.
     */
    public static boolean isServiceUrl(String url) {
        if (url == null) return false;
        String u = url.trim();
        int q = u.indexOf('?');
        if (q >= 0) u = u.substring(0, q);
        if (u.endsWith("/")) u = u.substring(0, u.length() - 1);
        int end = u.length();
        while (end > 0 && Character.isDigit(u.charAt(end - 1))) end--;
        if (end < u.length() && end > 0 && u.charAt(end - 1) == '/') u = u.substring(0, end - 1);
        String lower = u.toLowerCase(Locale.ROOT);
        return lower.endsWith("/featureserver") || lower.endsWith("/mapserver");
    }
}
