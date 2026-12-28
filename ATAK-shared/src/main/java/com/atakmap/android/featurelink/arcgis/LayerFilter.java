package com.atakmap.android.featurelink.arcgis;

import java.util.Locale;

/**
 * A per-layer attribute filter: an ArcGIS {@code where} clause that limits which features a
 * layer downloads (T-600).
 *
 * <p>The clause is sent as the {@code where} parameter of the layer's {@code /query} requests,
 * both the feature-count pre-check and every download page, so the server does the filtering.
 * That is what makes it useful on a large layer: an operator who only needs the open incidents
 * pulls those, rather than every feature in the service followed by the truncation warning.
 *
 * <p>Pure Java with no Android types, so it is unit-tested on the JVM. The checks here are for
 * the operator's benefit: they catch the common typing mistakes (an unclosed quote, a stray
 * semicolon) before a round trip that would come back as ArcGIS's generic "Unable to complete
 * operation". They are not a security boundary. The clause is URL-encoded as a single parameter
 * and only ever sent to the layer's own server, which applies its own SQL validation (and, on
 * ArcGIS Online and most Enterprise deployments, standardized-queries restrictions).
 */
public final class LayerFilter {

    /** The clause that matches everything; what an unfiltered layer sends. */
    public static final String ALL = "1=1";

    /** Longest clause accepted. Long enough for a real multi-condition filter; short enough
     * that a pasted blob is caught rather than sent in a GET query string. */
    public static final int MAX_LENGTH = 1000;

    private LayerFilter() {
    }

    /**
     * The stored form of a clause: trimmed, line breaks and tabs folded to single spaces, and
     * empty when it filters nothing ({@code null}, blank, or {@code 1=1}).
     */
    public static String normalize(String raw) {
        if (raw == null) return "";
        StringBuilder sb = new StringBuilder(raw.length());
        boolean lastSpace = false;
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c == '\r' || c == '\n' || c == '\t') c = ' ';
            if (c == ' ') {
                if (lastSpace) continue;
                lastSpace = true;
            } else {
                lastSpace = false;
            }
            sb.append(c);
        }
        String s = sb.toString().trim();
        if (isMatchAll(s)) return "";
        return s;
    }

    /** True when the stored clause actually restricts the download. */
    public static boolean isActive(String stored) {
        return !normalize(stored).isEmpty();
    }

    /** The {@code where} parameter to send: the clause, or {@link #ALL} when there is none. */
    public static String effectiveWhere(String stored) {
        String s = normalize(stored);
        return s.isEmpty() ? ALL : s;
    }

    /**
     * Checks a clause the operator typed. Returns {@code null} when it can be sent, otherwise a
     * short message saying what to fix. An empty clause is valid (it clears the filter).
     */
    public static String validate(String raw) {
        String s = normalize(raw);
        if (s.isEmpty()) return null;
        if (s.length() > MAX_LENGTH) {
            return "The filter is too long (" + s.length() + " characters; the limit is "
                    + MAX_LENGTH + ").";
        }

        boolean inString = false;
        int depth = 0;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (Character.isISOControl(c)) {
                return "The filter contains a control character.";
            }
            if (inString) {
                if (c == '\'') {
                    // '' inside a string is an escaped quote, not the end of the string.
                    if (i + 1 < s.length() && s.charAt(i + 1) == '\'') {
                        i++;
                    } else {
                        inString = false;
                    }
                }
                continue;
            }
            switch (c) {
                case '\'':
                    inString = true;
                    break;
                case '(':
                    depth++;
                    break;
                case ')':
                    depth--;
                    if (depth < 0) return "The filter has a ')' with no matching '('.";
                    break;
                case ';':
                    return "Remove the ';'. A filter is a single condition, not a statement.";
                case '-':
                    if (i + 1 < s.length() && s.charAt(i + 1) == '-') {
                        return "Remove the '--'. Comments are not allowed in a filter.";
                    }
                    break;
                case '/':
                    if (i + 1 < s.length() && s.charAt(i + 1) == '*') {
                        return "Remove the '/*'. Comments are not allowed in a filter.";
                    }
                    break;
                default:
                    break;
            }
        }
        if (inString) return "The filter has a text value with no closing quote (').";
        if (depth > 0) return "The filter has a '(' with no matching ')'.";
        if (!containsComparison(s)) {
            return "The filter needs a condition, for example STATUS = 'Open'.";
        }
        return null;
    }

    /**
     * A one-line form for the layer row, cut to {@code max} characters with an ellipsis.
     * Empty when the layer is unfiltered.
     */
    public static String summary(String stored, int max) {
        String s = normalize(stored);
        if (s.isEmpty() || max <= 0) return "";
        if (s.length() <= max) return s;
        if (max == 1) return "…";
        return s.substring(0, max - 1) + "…";
    }

    /** {@code 1=1}, with any spacing, is the "everything" clause. */
    private static boolean isMatchAll(String s) {
        return s.replace(" ", "").equals(ALL);
    }

    /**
     * Whether the clause has something that can be true or false: a comparison operator, or one
     * of the SQL keywords that form a predicate. Catches a bare field name or value typed on its
     * own, which ArcGIS rejects with an unhelpful error.
     */
    private static boolean containsComparison(String s) {
        String outside = stripStrings(s);
        if (outside.indexOf('=') >= 0 || outside.indexOf('<') >= 0 || outside.indexOf('>') >= 0) {
            return true;
        }
        String upper = " " + outside.toUpperCase(Locale.ROOT).replace('(', ' ').replace(')', ' ')
                + " ";
        return upper.contains(" LIKE ") || upper.contains(" IN ") || upper.contains(" IS ")
                || upper.contains(" BETWEEN ");
    }

    /** The clause with every quoted text value replaced by a space. */
    private static String stripStrings(String s) {
        StringBuilder out = new StringBuilder(s.length());
        boolean inString = false;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\'') {
                if (inString && i + 1 < s.length() && s.charAt(i + 1) == '\'') {
                    i++;
                    continue;
                }
                inString = !inString;
                out.append(' ');
                continue;
            }
            if (!inString) out.append(c);
        }
        return out.toString();
    }
}
