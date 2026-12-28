package com.featurelink.takx.ui;

import com.featurelink.takx.arcgis.ArcGISLayer;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/** What the panel says about layers, times and teams. Only says what the last download really showed. */
final class LayerText {

    private LayerText() { }

    static boolean isPrivate(ArcGISLayer l) {
        return "private".equals(l.type);
    }

    /** Layers on this device first; otherwise in the order they were added. */
    static List<ArcGISLayer> sorted(List<ArcGISLayer> layers) {
        List<ArcGISLayer> out = new ArrayList<>(layers);
        out.sort(Comparator.comparing(l -> !l.downloadEnabled));
        return out;
    }

    static int onMap(List<ArcGISLayer> layers) {
        return (int) layers.stream().filter(l -> l.downloadEnabled && l.visible && l.onMapCount >= 0).count();
    }

    /** The line under a layer's name: in full first, then shorter for a narrow panel. */
    static String[] detail(ArcGISLayer l, long now) {
        String who = isPrivate(l) ? "Private, " : "";
        String count = plural(Math.max(0, l.featureCount), "feature");
        if (!l.downloadEnabled) {
            // Never counted (0), or the count failed (below 0).
            if (l.featureCount <= 0) return new String[] {capital(who + "not on this device"), "Not on this device"};
            return new String[] {capital(who + count + ", not on this device"), capital(who + count), count};
        }
        String ago = l.lastSync > 0 ? ago(now - l.lastSync) : null;
        if (!l.visible) {
            return new String[] {capital(who + "hidden, " + count), "Hidden, " + count, "Hidden"};
        }
        if (l.onMapCount < 0) {
            // Kept from the last session; nothing is on the map until its download works.
            return ago == null ? new String[] {capital(who + count)}
                    : new String[] {capital(who + count + ", updated " + ago), count + ", " + ago, count};
        }
        String placed = l.featureCount <= l.onMapCount ? number(l.onMapCount) + " on map"
                : number(l.onMapCount) + " of " + number(l.featureCount) + " on map";
        String full = who + placed + (ago == null ? "" : (isPrivate(l) ? ", " : ", updated ") + ago);
        return new String[] {full, isPrivate(l) || ago == null ? who + placed : placed + ", " + ago, placed};
    }

    /** The same line on the layer's own page, which has room to say why features are missing. */
    static String onPage(ArcGISLayer l, long now) {
        String text = detail(l, now)[0];
        if (!l.downloadEnabled || l.onMapCount < 0 || l.cantShowCount <= 0) return text;
        return text + ". " + plural(l.cantShowCount, "feature")
                + (l.cantShowCount == 1 ? " is" : " are") + " of a kind FeatureLink can't show.";
    }

    static String ago(long ms) {
        long minutes = ms / 60_000;
        if (minutes < 1) return "just now";
        if (minutes < 60) return minutes + " min ago";
        long hours = minutes / 60;
        if (hours < 24) return hours + " h ago";
        return plural(hours / 24, "day") + " ago";
    }

    /** A problem, with its age once it is no longer new. */
    static String problem(String text, long ageMs) {
        return ageMs < 60_000 ? text : capital(ago(ageMs)) + ": " + text;
    }

    static String interval(long seconds) {
        if (seconds <= 0) return "Off";
        if (seconds < 60) return plural(seconds, "second");
        if (seconds < 3600) {
            return seconds % 60 == 0 ? plural(seconds / 60, "minute") : seconds / 60 + " min " + seconds % 60 + " s";
        }
        if (seconds % 3600 == 0) return plural(seconds / 3600, "hour");
        return seconds / 3600 + " h " + seconds % 3600 / 60 + " min"
                + (seconds % 60 == 0 ? "" : " " + seconds % 60 + " s");
    }

    /** A team is an ArcGIS layer; its service's name is the only name this app has for it. */
    static String team(String layerUrl) {
        String[] parts = (layerUrl == null ? "" : layerUrl).split("[?#]", 2)[0].split("/");
        for (int i = parts.length - 1; i > 0; i--) {
            if (!parts[i].equalsIgnoreCase("FeatureServer")) continue;
            String name = parts[i - 1];
            try {
                name = URLDecoder.decode(name, StandardCharsets.UTF_8);
            } catch (IllegalArgumentException ignored) {
                // Not encoded after all: show it as it is.
            }
            name = name.replace('_', ' ').trim();
            if (!name.isEmpty()) return name;
        }
        return "your team";
    }

    /** The number typed, or null when it isn't a whole number in range. */
    static Integer wholeNumber(String typed, int min, int max) {
        try {
            int n = Integer.parseInt(typed.trim());
            return n < min || n > max ? null : n;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    static String plural(long n, String one) {
        return number(n) + " " + one + (n == 1 ? "" : "s");
    }

    private static String number(long n) {
        return String.format(Locale.US, "%,d", n);
    }

    private static String capital(String s) {
        return s.substring(0, 1).toUpperCase(Locale.ROOT) + s.substring(1);
    }
}
