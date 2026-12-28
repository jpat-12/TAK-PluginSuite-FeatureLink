package com.atakmap.android.featurelink.arcgis;

import org.json.JSONObject;

public class ArcGISLayer {

    public String name;
    public String url;
    public String type;           // "private" or "public"
    /** ArcGIS portal sharing scope for a "My ArcGIS Layers" item: "public" (shared to
     * Everyone), "org", or "private". Only meaningful for items returned by
     * ArcGISRestClient.searchUserLayers() — layers added via URL (page_add_layer) or received
     * via a share default to "org" since there's no portal item to ask. */
    public String access = "org";
    /** Owner username of the portal item — only meaningful for a "Shared with me" item
     * (see ArcGISRestClient.searchSharedWithMeLayers()). Empty for owned/public/URL-added layers. */
    public String sharedBy = "";
    /** Raw Esri geometryType of the layer ("esriGeometryPoint"/"esriGeometryPolyline"/
     * "esriGeometryPolygon"), resolved lazily via a layer metadata fetch and cached here so it's
     * only fetched once per layer. Empty until resolved. */
    public String geometryType = "";
    public long featureCount = 0;
    public long lastSync = 0;
    public boolean downloadEnabled = false;
    public int recurrenceInterval = 180;  // 0 = disabled; >0 = auto-refresh every N units
    public String recurrenceUnit = "s";   // "s", "min", "hr" — UI only edits in seconds now,
                                           // "min"/"hr" only still occur on layers carried over
                                           // from before that change (recurrenceMillis() still
                                           // handles all three correctly either way)
    public boolean isPliLayer = false;
    public boolean visible = true;        // whether this layer's markers show on the map
    /**
     * C-08: which sublayer of the parent FeatureServer this row addresses. {@link #url} is
     * always fully qualified (it already ends in {@code /<layerId>}) so every URL-keyed
     * structure in the plugin keeps working unchanged; this field exists so the UI can show
     * "layer 3 of 5" and so a service root can be re-enumerated later. -1 = not yet resolved.
     */
    public int layerId = -1;

    /**
     * Portal item ID, when this layer was discovered through portal search. Empty for a layer added
     * by pasting a raw FeatureServer URL, which has no item behind it.
     *
     * <p>Needed because a layer's symbology can live in <b>either</b> of two documents. Styling
     * applied on the item's Visualization tab in ArcGIS Online is saved as an item-level override
     * at {@code /sharing/rest/content/items/{itemId}/data}, and does <b>not</b> alter the service's
     * own {@code drawingInfo}. Reading only the service therefore returns whatever the layer was
     * originally published with — typically one default symbol — and the operator sees a single
     * repeated marker in place of the styling they configured.
     */
    public String itemId = "";

    /**
     * Which browse section this layer came from when it was downloaded, so removing it can send it
     * back there rather than making it vanish.
     *
     * <p>{@code "mine"} for "My ArcGIS Layers", {@code "shared"} for "Shared with me", empty for a
     * layer that never came from the browse list (a pasted URL, or one received in a Mission
     * Package). Only a layer with a non-empty value is restored on removal; anything else is
     * genuinely gone, because there is no list for it to return to.
     */
    public String browseOrigin = "";

    /** True when this layer originated in the operator's own ArcGIS account browse list. */
    public boolean isFromBrowseList() {
        return browseOrigin != null && !browseOrigin.isEmpty();
    }

    /**
     * Returns this layer to its pre-download state so it reads as "available to download" again in
     * the browse list. Keeps identity ({@code name}/{@code url}/{@code itemId}) and drops
     * everything that only describes an on-device copy.
     */
    public void resetToBrowseState() {
        lastSync = 0;
        featureCount = 0;
        onMapCount = -1;
        hiddenCount = 0;
        notDrawnCount = 0;
        problem = "";
        lastTry = 0;
        downloadEnabled = false;
        lastDownloadTruncated = false;
        largeDownloadAccepted = false;
        visible = true;
        browseOrigin = "";
        where = "";
    }
    /** The service's advertised {@code maxRecordCount} (C-06). 0 = unknown. Surfaced in the UI
     * so an operator can tell a genuinely small layer from a paginated one. */
    public int maxRecordCount = 0;
    /** True when the last download hit the pagination cap and the on-map picture is incomplete
     * (C-06). Never present a truncated download as a complete one. */
    public boolean lastDownloadTruncated = false;
    /** The operator said yes to downloading this layer despite its size (owner decision 4:
     * layers over the large-layer threshold prompt first). Persisted so a scheduled refresh does
     * not ask again; cleared with the on-device copy so a re-added layer asks afresh. */
    public boolean largeDownloadAccepted = false;
    /** Per-layer attribute filter (T-600): an ArcGIS {@code where} clause sent with every query
     * for this layer, so only matching features are downloaded. Empty = no filter. Always held
     * in {@link LayerFilter#normalize} form. Kept on this device only; it is not part of a
     * shared config. */
    public String where = "";

    /** Features drawn by the last download since ATAK started, or -1. Not saved: the drawn
     * features don't outlive ATAK either. */
    public int onMapCount = -1;

    /** Of those, how many ATAK is not showing although this layer is switched on. Not saved. */
    public int hiddenCount = 0;

    /** Features of the last download that could not be drawn. Not saved. */
    public int notDrawnCount = 0;

    /** Why this layer can't be shown at all, or empty. Found by the last count; not saved. */
    public String cantShow = "";
    /** What went wrong with the last download, or empty when it worked. Not saved. */
    public String problem = "";
    /** When a download last started, also if it failed. Not saved. */
    public long lastTry = 0;

    /** A layer that failed is tried again after this long, or sooner if it refreshes faster. */
    static final long RETRY_MILLIS = 180_000L;

    /**
     * Whether this layer should be downloaded now. What it drew is gone when ATAK closes, so a
     * layer that was on this device is downloaded once after a start, also when it never refreshes
     * or isn't due yet, and tried again until that works.
     */
    public boolean isRefreshDue(long now) {
        long period = recurrenceMillis();
        if (onMapCount < 0 && lastSync > 0) {
            return now - lastTry >= (period > 0 ? Math.min(period, RETRY_MILLIS) : RETRY_MILLIS);
        }
        if (period <= 0 || now - lastSync < period) return false;
        return now - lastTry >= (problem.isEmpty() ? period : Math.min(period, RETRY_MILLIS));
    }

    public ArcGISLayer(String name, String url, String type) {
        this.name = name;
        this.url  = url;
        this.type = type;
    }

    /**
     * Canonical form of {@link #url} used for identity. {@code https://x/FeatureServer/0},
     * {@code .../0/} and {@code https://X/FeatureServer/0} are the same layer; without this they
     * were three distinct layers to the plugin, producing duplicate rows, orphaned map items and
     * display configs that silently never applied (Appendix A §9).
     */
    public String canonicalUrl() {
        return canonicalUrl(url);
    }

    public static String canonicalUrl(String raw) {
        if (raw == null) return "";
        String u = raw.trim();
        int end = u.length();
        while (end > 0 && u.charAt(end - 1) == '/') end--;
        u = u.substring(0, end);
        int scheme = u.indexOf("://");
        if (scheme < 0) return u.toLowerCase(java.util.Locale.ROOT);
        int hostEnd = u.indexOf('/', scheme + 3);
        if (hostEnd < 0) return u.toLowerCase(java.util.Locale.ROOT);
        // scheme + authority are case-insensitive; the path is not.
        return u.substring(0, hostEnd).toLowerCase(java.util.Locale.ROOT) + u.substring(hostEnd);
    }

    /**
     * The layers of {@code found} that {@code held} doesn't have, each address once. An account can
     * hold several items with the same address, and those would share one set of markers.
     */
    public static java.util.List<ArcGISLayer> notListedYet(java.util.Collection<ArcGISLayer> found,
            java.util.Collection<ArcGISLayer> held) {
        java.util.Set<ArcGISLayer> seen = new java.util.HashSet<>(held);
        java.util.List<ArcGISLayer> out = new java.util.ArrayList<>();
        for (ArcGISLayer l : found) if (seen.add(l)) out.add(l);
        return out;
    }

    /**
     * Identity is the canonical URL. Without this, every {@code contains}/{@code remove}/
     * {@code indexOf} call in the drop-down receiver was reference equality, so a layer object
     * captured in a listener stopped matching the list contents after a reload and
     * {@code saveLayerOfSection} fell through to writing a private layer into the public
     * preference list (Appendix A §9 — a real data-corruption path).
     */
    @Override
    public boolean equals(Object o) {
        if (this == o) return true;
        if (!(o instanceof ArcGISLayer)) return false;
        return canonicalUrl().equals(((ArcGISLayer) o).canonicalUrl());
    }

    @Override
    public int hashCode() {
        return canonicalUrl().hashCode();
    }

    /** {@code 1 layer}, {@code 1,204 features}. */
    public static String countText(long count, String noun) {
        return String.format(java.util.Locale.ROOT, "%,d %s%s", count, noun, count == 1 ? "" : "s");
    }

    /** How long ago {@code then} was: "just now", "1 min ago", "3 h ago", "2 days ago". */
    public static String agoText(long then, long now) {
        long minutes = (now - then) / 60_000L;
        if (minutes < 1) return "just now";     // also when the clock was set back
        if (minutes < 60) return minutes + " min ago";
        long hours = minutes / 60;
        return hours < 24 ? hours + " h ago" : countText(hours / 24, "day") + " ago";
    }

    /** The refresh interval in words: "Off", "30 seconds", "3 minutes", "1 hour". */
    public String refreshText() {
        return refreshText(recurrenceMillis() / 1000L);
    }

    public static String refreshText(long seconds) {
        if (seconds <= 0) return "Off";
        if (seconds % 3600 == 0) return countText(seconds / 3600, "hour");
        if (seconds % 60 == 0) return countText(seconds / 60, "minute");
        return countText(seconds, "second");
    }

    /**
     * The service's name out of a layer URL, as people wrote it: {@code Alpha Team} for
     * {@code https://x/services/Alpha_Team/FeatureServer/0}. Empty when the URL has none.
     */
    public static String serviceName(String url) {
        if (url == null) return "";
        java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("/([^/?#]+)/(?:Feature|Map)Server(?:[/?#]|$)").matcher(url);
        if (!m.find()) return "";
        String name = m.group(1);
        try {
            name = java.net.URLDecoder.decode(name, "UTF-8");
        } catch (java.io.UnsupportedEncodingException | IllegalArgumentException e) {
            // Not URL-encoded after all: use it as it is.
        }
        return name.replace('_', ' ').trim();
    }

    /** Returns the auto-refresh period in milliseconds, or 0 if disabled. */
    public long recurrenceMillis() {
        if (recurrenceInterval <= 0) return 0;
        switch (recurrenceUnit != null ? recurrenceUnit : "min") {
            case "s":  return recurrenceInterval * 1_000L;
            case "hr": return recurrenceInterval * 3_600_000L;
            default:   return recurrenceInterval * 60_000L;
        }
    }

    public JSONObject toJson() throws Exception {
        JSONObject obj = new JSONObject();
        obj.put("name",               name);
        obj.put("url",                url);
        obj.put("type",               type);
        obj.put("access",             access);
        obj.put("sharedBy",           sharedBy);
        obj.put("geometryType",       geometryType);
        obj.put("featureCount",       featureCount);
        obj.put("lastSync",           lastSync);
        obj.put("downloadEnabled",    downloadEnabled);
        obj.put("recurrenceInterval", recurrenceInterval);
        obj.put("recurrenceUnit",     recurrenceUnit);
        obj.put("isPliLayer",         isPliLayer);
        obj.put("visible",            visible);
        obj.put("layerId",            layerId);
        obj.put("maxRecordCount",     maxRecordCount);
        obj.put("itemId",             itemId);
        obj.put("browseOrigin",       browseOrigin);
        obj.put("largeDownloadAccepted", largeDownloadAccepted);
        obj.put("where",              LayerFilter.normalize(where));
        return obj;
    }

    public static ArcGISLayer fromJson(JSONObject obj) throws Exception {
        ArcGISLayer layer = new ArcGISLayer(
                obj.optString("name", "Unknown"),
                obj.optString("url",  ""),
                obj.optString("type", "public"));
        layer.access           = obj.optString("access", "org");
        layer.sharedBy         = obj.optString("sharedBy", "");
        layer.geometryType     = obj.optString("geometryType", "");
        layer.featureCount    = obj.optLong("featureCount", 0);
        layer.lastSync        = obj.optLong("lastSync", 0);
        layer.downloadEnabled = obj.optBoolean("downloadEnabled", false);
        layer.isPliLayer      = obj.optBoolean("isPliLayer", false);
        layer.visible         = obj.optBoolean("visible", true);
        layer.layerId         = obj.optInt("layerId", -1);
        layer.maxRecordCount  = obj.optInt("maxRecordCount", 0);
        layer.itemId          = obj.optString("itemId", "");
        layer.browseOrigin    = obj.optString("browseOrigin", "");
        layer.largeDownloadAccepted = obj.optBoolean("largeDownloadAccepted", false);
        layer.where           = obj.isNull("where") ? ""
                : LayerFilter.normalize(obj.optString("where", ""));

        if (obj.has("recurrenceInterval")) {
            layer.recurrenceInterval = obj.optInt("recurrenceInterval", 0);
            layer.recurrenceUnit     = obj.optString("recurrenceUnit", "min");
        } else {
            // Migrate from old "recurrence" string field
            switch (obj.optString("recurrence", "never")) {
                case "daily":  layer.recurrenceInterval = 24;  layer.recurrenceUnit = "hr";  break;
                case "weekly": layer.recurrenceInterval = 168; layer.recurrenceUnit = "hr";  break;
                default:       layer.recurrenceInterval = 0;   layer.recurrenceUnit = "min"; break;
            }
        }
        return layer;
    }
}
