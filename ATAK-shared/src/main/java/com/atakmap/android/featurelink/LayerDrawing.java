package com.atakmap.android.featurelink;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * What each layer has on the map, and which of it is showing.
 *
 * <p>ATAK hides an item the moment it is added when the item's category (such as Markers, Friendly
 * Markers, Other) is switched off in Overlay Manager. A refresh adds everything again, so without
 * care a layer vanishes at each one while its own switch says it is on. Here the layer's switch
 * decides, and it is applied after the item was added. What someone hid by hand since the last
 * refresh stays hidden.
 *
 * <p>Has no Android or ATAK types, so it is tested on the plain JVM. Use it on the UI thread only.
 *
 * @param <T> a map item
 */
final class LayerDrawing<T> {

    /** The map, as far as a layer needs it. */
    interface Surface<T> {
        void add(T item);
        void remove(T item);
        String uid(T item);
        boolean isShown(T item);
        void setShown(T item, boolean shown);
    }

    private static final class Drawn<T> {
        /** One list per feature: a line or area with several parts has several items. */
        final List<List<T>> features;
        /** The layer's switch when it was last applied. */
        boolean on;

        Drawn(List<List<T>> features, boolean on) {
            this.features = features;
            this.on = on;
        }
    }

    private final Surface<T> surface;
    private final Map<String, Drawn<T>> layers = new HashMap<>();

    LayerDrawing(Surface<T> surface) {
        this.surface = surface;
    }

    /** Takes off what the layer had on the map and draws these features instead. */
    void replace(String url, boolean on, List<List<T>> features) {
        Drawn<T> old = layers.get(url);
        Map<String, Boolean> shownBefore = new HashMap<>();
        // While the layer was off everything was hidden, which says nothing about single items.
        if (old != null && old.on) {
            for (T item : items(old)) shownBefore.put(surface.uid(item), surface.isShown(item));
        }
        boolean showNew = shownBefore.isEmpty() || shownBefore.containsValue(true);
        remove(url);

        for (List<T> feature : features) {
            for (T item : feature) {
                surface.add(item);
                Boolean before = shownBefore.get(surface.uid(item));
                surface.setShown(item, on && (before == null ? showNew : before));
            }
        }
        if (!features.isEmpty()) layers.put(url, new Drawn<>(features, on));
    }

    void remove(String url) {
        Drawn<T> old = layers.remove(url);
        if (old == null) return;
        for (T item : items(old)) surface.remove(item);
    }

    /** Applies the layer's switch to everything it has on the map. */
    void setShown(String url, boolean on) {
        Drawn<T> drawn = layers.get(url);
        if (drawn == null) return;
        drawn.on = on;
        for (T item : items(drawn)) surface.setShown(item, on);
    }

    /** How many of the layer's features are showing on the map right now. */
    int shownCount(String url) {
        Drawn<T> drawn = layers.get(url);
        if (drawn == null) return 0;
        int count = 0;
        for (List<T> feature : drawn.features) {
            for (T item : feature) {
                if (surface.isShown(item)) {
                    count++;
                    break;
                }
            }
        }
        return count;
    }

    /** The layers that have something on the map. */
    Collection<String> urls() {
        return Collections.unmodifiableCollection(new ArrayList<>(layers.keySet()));
    }

    private static <T> List<T> items(Drawn<T> drawn) {
        List<T> items = new ArrayList<>();
        for (List<T> feature : drawn.features) items.addAll(feature);
        return items;
    }
}
