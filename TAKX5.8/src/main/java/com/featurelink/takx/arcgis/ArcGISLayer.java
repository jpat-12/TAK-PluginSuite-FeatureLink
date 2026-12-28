package com.featurelink.takx.arcgis;

import org.json.JSONObject;

/**
 * One browsed/subscribed ArcGIS Feature Service layer. TAKX port of
 * {@code ATAK5.6/.../arcgis/ArcGISLayer.java}; the extra fields ({@code symJson} and
 * friends) hold the layer's display config the same way WinTAK's ArcGisLayer does, so a
 * restart keeps the styling a share/QR/config file brought in.
 */
public class ArcGISLayer {

    public String name;
    public String url;
    public String type;           // "private" or "public"
    /** ArcGIS portal sharing scope for a "My ArcGIS Layers" item: "public" (shared to
     * Everyone), "org", or "private". Only meaningful for items returned by
     * ArcGISRestClient.searchUserLayers() — layers added via URL (page_add_layer) or received
     * via a share default to "org" since there's no portal item to ask. */
    public String access = "org";
    public long featureCount = 0;
    /** Markers actually placed by the last download in this session; -1 = not downloaded yet. Not persisted. */
    public transient long onMapCount = -1;
    /** Features of the last download that are of a kind we can't show. Not persisted. */
    public transient int cantShowCount = 0;
    public long lastSync = 0;
    /** When a download last started, also if it failed. Not persisted. */
    public transient long lastTry = 0;
    public boolean downloadEnabled = false;
    public int recurrenceInterval = 180;  // 0 = disabled; >0 = auto-refresh every N units
    public String recurrenceUnit = "s";   // "s", "min", "hr" — UI only edits in seconds now,
                                           // "min"/"hr" only still occur on layers carried over
                                           // from before that change (recurrenceMillis() still
                                           // handles all three correctly either way)
    public boolean isPliLayer = false;
    public boolean visible = true;        // whether this layer's markers show on the map
    /** Raw compact display config JSON ({@code sym}/{@code lbl}/{@code popup}/{@code cm}
     * object, see CONFIG-FORMAT.md), or null when the layer uses default styling. */
    public String displayConfigJson = null;
    /** Portal item ID (from the "My ArcGIS" search), so styling saved on the item can be found. */
    public String itemId = null;

    public ArcGISLayer(String name, String url, String type) {
        this.name = name;
        this.url  = url;
        this.type = type;
    }

    /** A layer that isn't back on the map since TAKX started is tried again after this long. */
    static final long RETRY_MILLIS = 180_000;

    /**
     * Whether the timer should download this layer now: on its interval, and until the first
     * download since TAKX started works, also for a layer that never refreshes.
     */
    public boolean isRefreshDue(long now, boolean signedIn) {
        if (!downloadEnabled) return false;
        long period = recurrenceMillis();
        if (onMapCount < 0 && (signedIn || !"private".equals(type))) {
            return now - lastTry >= (period > 0 ? Math.min(period, RETRY_MILLIS) : RETRY_MILLIS);
        }
        return period > 0 && now - Math.max(lastSync, lastTry) >= period;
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
        obj.put("featureCount",       featureCount);
        obj.put("lastSync",           lastSync);
        obj.put("downloadEnabled",    downloadEnabled);
        obj.put("recurrenceInterval", recurrenceInterval);
        obj.put("recurrenceUnit",     recurrenceUnit);
        obj.put("isPliLayer",         isPliLayer);
        obj.put("visible",            visible);
        if (displayConfigJson != null) obj.put("displayConfig", displayConfigJson);
        if (itemId != null) obj.put("itemId", itemId);
        return obj;
    }

    public static ArcGISLayer fromJson(JSONObject obj) throws Exception {
        ArcGISLayer layer = new ArcGISLayer(
                obj.optString("name", "Unknown"),
                obj.optString("url",  ""),
                obj.optString("type", "public"));
        layer.access           = obj.optString("access", "org");
        layer.featureCount    = obj.optLong("featureCount", 0);
        layer.lastSync        = obj.optLong("lastSync", 0);
        layer.downloadEnabled = obj.optBoolean("downloadEnabled", false);
        layer.isPliLayer      = obj.optBoolean("isPliLayer", false);
        layer.visible         = obj.optBoolean("visible", true);
        layer.displayConfigJson = obj.has("displayConfig") && !obj.isNull("displayConfig")
                ? obj.optString("displayConfig") : null;
        layer.itemId = obj.has("itemId") && !obj.isNull("itemId") ? obj.optString("itemId") : null;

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
