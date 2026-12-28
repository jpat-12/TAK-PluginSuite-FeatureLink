package com.featurelink.takx.arcgis;

import com.featurelink.takx.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Handles all ArcGIS REST API communication using plain HttpURLConnection.
 * All methods are blocking — call from a background thread.
 *
 * <p>TAKX port: copied from {@code ATAK5.6/.../arcgis/ArcGISRestClient.java}. Only the logger
 * import and the {@code source_system}/item tags ("TAKX" instead of "ATAK") changed, so the
 * same hosted layers and PLI schema work across ATAK, WinTAK, CloudTAK and TAKX.
 */
public class ArcGISRestClient {

    private static final String TAG = "ArcGISRestClient";
    /** Written to the {@code source_system} column of every PLI / sent feature. */
    public static final String SOURCE_SYSTEM = "TAKX";
    private static final int TIMEOUT_MS = 15_000;
    /** Anything that looks like a credential in a query string (same as ATAK). */
    private static final java.util.regex.Pattern SECRET_PARAM = java.util.regex.Pattern.compile(
            "(?i)([?&](?:token|access_token|refresh_token|code|code_verifier)=)[^&]*");

    /** Decides whether the ArcGIS token may be sent to a URL (see {@link TokenHostPolicy}). */
    public interface TokenGate {
        boolean mayReceiveToken(String url);
    }

    /** Unset means no host is trusted, so no token is ever sent: fail closed. */
    private volatile TokenGate tokenGate;

    /** Installs the host check every token-bearing call goes through. */
    public void setTokenGate(TokenGate gate) {
        this.tokenGate = gate;
    }

    /**
     * Returns {@code token} only when {@code url}'s host may receive it; otherwise null, so the
     * request goes out unauthenticated. A layer URL can come from a config someone else wrote,
     * and the token must never follow it to a host the operator did not sign in to or approve.
     */
    String gate(String url, String token) {
        if (token == null || token.isEmpty()) return null;
        TokenGate g = tokenGate;
        if (g != null && g.mayReceiveToken(url)) return token;
        Log.w(TAG, "Not sending the ArcGIS token to untrusted host "
                + String.valueOf(TokenHostPolicy.hostOf(url)));
        return null;
    }

    /** A URL that is safe to log: one line, credentials in the query string masked. */
    public static String redact(String url) {
        if (url == null) return "";
        String oneLine = url.replaceAll("[\\r\\n]", " ");
        return SECRET_PARAM.matcher(oneLine).replaceAll("$1<redacted>");
    }

    // -------------------------------------------------------------------------
    // Layer search
    // -------------------------------------------------------------------------

    /**
     * Searches the portal for Feature Services owned by the authenticated user only.
     * Filters by owner so unrelated public services are excluded.
     */
    public List<ArcGISLayer> searchUserLayers(String portalUrl, String token, String username) {
        token = gate(portalUrl, token);
        List<ArcGISLayer> layers = new ArrayList<>();
        try {
            // owner: filter ensures we only see this user's content
            String q = "type:\"Feature Service\" AND owner:" + username;
            String endpoint = normalizePortalUrl(portalUrl)
                    + "/sharing/rest/search?q=" + enc(q)
                    + "&num=100&f=json&token=" + enc(token);
            String response = httpGet(endpoint, null);
            if (response == null) return layers;

            JSONObject json = new JSONObject(response);
            JSONArray results = json.optJSONArray("results");
            if (results == null) return layers;

            for (int i = 0; i < results.length(); i++) {
                JSONObject item = results.getJSONObject(i);
                String name = item.optString("title", "Unnamed");
                String url = item.optString("url", "");
                if (!url.isEmpty()) {
                    ArcGISLayer layer = new ArcGISLayer(name, url, "private");
                    // Portal item "access": "public" (shared to Everyone), "org", or "private" —
                    // used to decide which on-device section this layer lands in once downloaded.
                    layer.access = item.optString("access", "private");
                    String id = item.optString("id", "");
                    if (!id.isEmpty()) layer.itemId = id;
                    layers.add(layer);
                }
            }
        } catch (Exception e) {
            Log.e(TAG, "searchUserLayers failed", e);
        }
        return layers;
    }

    // -------------------------------------------------------------------------
    // Feature count
    // -------------------------------------------------------------------------

    /**
     * Returns the total feature count of a layer.
     */
    public long queryFeatureCount(String serviceUrl, String token) throws Exception {
        token = gate(serviceUrl, token);
        String layerUrl = layerUrl(serviceUrl, token);
        String params = "where=1%3D1&returnCountOnly=true&f=json"
                + (token != null ? "&token=" + enc(token) : "");
        String response = httpGet(layerUrl + "/query?" + params, null);
        if (response == null) throw new IOException("the server did not answer");
        JSONObject json = new JSONObject(response);
        JSONObject error = json.optJSONObject("error");
        if (error != null) throw new IOException(error.optString("message", "the server refused"));
        return json.optLong("count", 0);
    }

    // -------------------------------------------------------------------------
    // Layer info
    // -------------------------------------------------------------------------

    /**
     * Fetches a URL's raw JSON response with {@code f=json} (and the token, if given) appended.
     * Used (on ATAK) by AutoIconset to read a layer's {@code drawingInfo.renderer} for on-device
     * iconset generation. Blocking — call from a background thread. Returns null on transport
     * failure; the returned object may itself carry an ArcGIS {@code error} the caller must check.
     */
    public JSONObject fetchJson(String url, String token) throws Exception {
        token = gate(url, token);
        if (url == null || url.isEmpty()) return null;
        String full = url + (url.contains("?") ? "&" : "?") + "f=json"
                + (token != null && !token.isEmpty() ? "&token=" + enc(token) : "");
        String resp = httpGet(full, null);
        return resp == null ? null : new JSONObject(resp);
    }

    /**
     * The layer's renderer as the operator sees it in ArcGIS Online: styling saved on the portal
     * item (its Visualization tab) when there is any, otherwise the service's
     * {@code drawingInfo.renderer}. Returns null when neither exists or neither can be read.
     */
    public JSONObject fetchRenderer(String layerUrl, String token, String portalUrl, String itemId) {
        String canonical;
        try {
            canonical = layerUrl(layerUrl, token);
        } catch (CantShowException e) {
            return null;
        }
        if (itemId != null && !itemId.isEmpty() && itemId.matches("[0-9a-fA-F]{32}")) {
            int layerId = -1;
            int slash = canonical.lastIndexOf('/');
            try { layerId = Integer.parseInt(canonical.substring(slash + 1)); } catch (NumberFormatException ignored) { }
            try {
                JSONObject data = fetchJson(normalizePortalUrl(portalUrl == null || portalUrl.isEmpty()
                        ? "https://www.arcgis.com" : portalUrl) + "/sharing/rest/content/items/" + itemId + "/data", token);
                JSONArray layers = data == null ? null : data.optJSONArray("layers");
                if (layers != null) {
                    for (int i = 0; i < layers.length(); i++) {
                        JSONObject l = layers.optJSONObject(i);
                        if (l == null) continue;
                        if (layerId >= 0 && l.has("id") && l.optInt("id", -1) != layerId) continue;
                        JSONObject def = l.optJSONObject("layerDefinition");
                        JSONObject di = def == null ? null : def.optJSONObject("drawingInfo");
                        JSONObject r = di == null ? null : di.optJSONObject("renderer");
                        if (r != null) return r;
                    }
                }
            } catch (Exception e) {
                // An item without /data is normal; the service renderer is used instead.
                Log.d(TAG, "No item-level renderer: " + e.getClass().getSimpleName());
            }
        }
        try {
            JSONObject meta = fetchJson(canonical, token);
            JSONObject di = meta == null ? null : meta.optJSONObject("drawingInfo");
            return di == null ? null : di.optJSONObject("renderer");
        } catch (Exception e) {
            Log.w(TAG, "Renderer fetch failed: " + e.getClass().getSimpleName());
            return null;
        }
    }

    /**
     * Fetches basic metadata about a Feature Service layer.
     */
    public ArcGISLayer fetchLayerInfo(String serviceUrl) {
        try {
            String url = layerUrl(serviceUrl, null);
            String response = httpGet(url + "?f=json", null);
            if (response == null) return null;
            JSONObject json = new JSONObject(response);
            if (json.has("error")) return null;
            String name = json.optString("name", json.optString("serviceDescription", "Unknown Layer"));
            return new ArcGISLayer(name, serviceUrl, "public");
        } catch (Exception e) {
            Log.e(TAG, "fetchLayerInfo failed for " + redact(serviceUrl), e);
            return null;
        }
    }

    // -------------------------------------------------------------------------
    // Feature download → ATAK map injection
    // -------------------------------------------------------------------------

    /**
     * Which attribute column to read for each CoT part, overriding the hardcoded defaults
     * below (empty/null field = keep that one part's default). Deliberately its own small
     * struct rather than depending on the outer featurelink package's DisplayConfig — this
     * package doesn't otherwise know about display-config concepts, just field names.
     */
    public static final class CotFieldMapping {
        /** Candidate columns per part, tried in order — first one present with a non-empty
         * value on a given feature wins. Empty list = keep that part's hardcoded default. */
        public final List<String> uidFields, typeFields, callsignFields, remarksFields;

        public CotFieldMapping(List<String> uidFields, List<String> typeFields,
                List<String> callsignFields, List<String> remarksFields) {
            this.uidFields      = uidFields      != null ? uidFields      : Collections.emptyList();
            this.typeFields     = typeFields     != null ? typeFields     : Collections.emptyList();
            this.callsignFields = callsignFields != null ? callsignFields : Collections.emptyList();
            this.remarksFields  = remarksFields  != null ? remarksFields  : Collections.emptyList();
        }
    }

    /** Tries each candidate column in order against this feature's attributes; returns the
     * first non-empty value found, or "" if none of them (or the fallback) have one. */
    private static String resolveField(JSONObject attrs, List<String> candidates, String fallbackField) {
        for (String field : candidates) {
            String v = nullToEmpty(attrs.optString(field, null));
            if (!v.isEmpty()) return v;
        }
        return nullToEmpty(attrs.optString(fallbackField, null));
    }

    /** A layer that can't be shown however often it is tried; the message says why. */
    public static final class CantShowException extends IOException {
        CantShowException(String message) { super(message); }
    }

    /** What a download brought. */
    public static final class DownloadResult {
        public final List<DownloadedFeature> features = new ArrayList<>();
        /** True when the layer has more than {@link #MAX_FEATURES}. */
        public boolean truncated;
        /** Features without a point FeatureLink can show, such as those of a multipoint layer. */
        public int skipped;
    }

    /** Most features of one layer. Each is a marker of its own, placed one by one. */
    public static final int MAX_FEATURES = 10_000;
    private static final int DEFAULT_PAGE_SIZE = 1000;
    /** In case a server ignores the offset and keeps sending its first page. */
    private static final int MAX_PAGES = 200;

    /**
     * Downloads a layer page by page, because a service answers with at most its own
     * {@code maxRecordCount} features. Supports point, polyline and polygon geometry
     * (polyline/polygon uses the first vertex).
     *
     * @param serviceUrl Feature Service URL (with or without a layer number)
     * @param token      ArcGIS token, or null for public layers
     * @param mapping    field mapping to use, or null to use the hardcoded defaults for every part
     */
    public DownloadResult downloadLayer(String serviceUrl, String token, CotFieldMapping mapping)
            throws Exception {
        token = gate(serviceUrl, token);
        String layerUrl = layerUrl(serviceUrl, token);
        JSONObject meta = null;
        try {
            meta = fetchJson(layerUrl, token);
        } catch (Exception e) {
            Log.w(TAG, "Layer description lookup failed: " + e.getClass().getSimpleName());
        }
        if (meta == null || meta.has("error")) meta = new JSONObject();
        String can = meta.optString("capabilities", "");
        if (!can.isEmpty() && !can.toLowerCase(java.util.Locale.ROOT).contains("query")) {
            throw new CantShowException("It only takes new entries. Its owner doesn't let anyone read them.");
        }
        int pageSize = meta.optInt("maxRecordCount", 0) > 0
                ? Math.min(meta.optInt("maxRecordCount"), MAX_FEATURES) : DEFAULT_PAGE_SIZE;
        // A few old services refuse a request that names a page.
        JSONObject advanced = meta.optJSONObject("advancedQueryCapabilities");
        boolean pages = advanced == null || advanced.optBoolean("supportsPagination", true);

        DownloadResult result = new DownloadResult();
        int offset = 0;
        for (int page = 1; ; page++) {
            JSONObject json = queryPage(layerUrl, token, pages ? offset : -1, pageSize);
            JSONArray features = json.getJSONArray("features");
            addFeatures(result, features, offset, layerUrl, meta, mapping);
            offset += features.length();

            // At the top on ArcGIS Server, under "properties" on some hosted services. A full page
            // also counts as "there may be more": some services leave the flag out.
            JSONObject props = json.optJSONObject("properties");
            boolean exceeded = json.optBoolean("exceededTransferLimit", false)
                    || props != null && props.optBoolean("exceededTransferLimit", false);
            if (!pages) {
                result.truncated = exceeded;
                break;
            }
            if (features.length() == 0 || !exceeded && features.length() < pageSize) break;
            // At exactly the most, only the next page tells whether that was all.
            if (result.features.size() > MAX_FEATURES || exceeded && result.features.size() == MAX_FEATURES
                    || page >= MAX_PAGES) {
                result.truncated = true;
                break;
            }
        }
        if (result.features.size() > MAX_FEATURES) {
            result.features.subList(MAX_FEATURES, result.features.size()).clear();
            result.truncated = true;
        }
        Log.d(TAG, "downloadLayer: " + result.features.size() + " features" + (result.truncated ? " (truncated)" : "")
                + ", " + result.skipped + " skipped, from " + redact(serviceUrl));
        return result;
    }

    /** One page of features; {@code offset} below 0 asks for whatever the service sends at once. */
    private JSONObject queryPage(String layerUrl, String token, int offset, int pageSize) throws Exception {
        String params = "where=1%3D1&outFields=*&outSR=4326&f=json"
                + (offset < 0 ? "" : "&resultOffset=" + offset + "&resultRecordCount=" + pageSize)
                + (token != null ? "&token=" + enc(token) : "");
        String response = httpGet(layerUrl + "/query?" + params, null);
        // Not an empty list: the caller would take that for "every feature was deleted".
        if (response == null) throw new IOException("the server did not answer");
        JSONObject json = new JSONObject(response);
        if (json.optJSONArray("features") == null) {
            JSONObject error = json.optJSONObject("error");
            String message = error == null ? "the server sent no features" : error.optString("message", "the server refused");
            if (message.startsWith("Invalid URL")) {
                throw new CantShowException("ArcGIS has no layer at this address. It may have been deleted or moved.");
            }
            throw new IOException(message);
        }
        return json;
    }

    /** Name columns to try when a layer's {@code displayField} doesn't help. Same as WinTAK's. */
    private static final String[] NAME_FIELDS = {"name", "title", "label", "callsign", "description"};

    /**
     * What to call a feature that has no {@code tak_callsign}: the value of the field ArcGIS
     * itself labels the layer's features with, then a column that is usually a name, and only
     * then its place in the list. An object id is no name, so a display field with one is skipped.
     */
    static String featureName(JSONObject attrs, String displayField, int index) {
        if (!displayField.matches("(?i)objectid|fid|oid|globalid")) {
            String name = valueOf(attrs, displayField);
            if (!name.isEmpty()) return name;
        }
        for (String field : NAME_FIELDS) {
            String name = valueOf(attrs, field);
            if (!name.isEmpty()) return name;
        }
        return "Feature-" + index;
    }

    /** The attribute called {@code field}, whatever its case, or "" when there is nothing in it. */
    private static String valueOf(JSONObject attrs, String field) {
        for (String key : attrs.keySet()) {
            if (!key.equalsIgnoreCase(field) || attrs.isNull(key)) continue;
            String v = attrs.optString(key, "").trim();
            if (!v.isEmpty() && !v.equalsIgnoreCase("null") && !v.equalsIgnoreCase("<null>")) return v;
        }
        return "";
    }

    /**
     * An ID for a feature without a {@code uid} column. It stays the same on every refresh, so its
     * marker is updated instead of made again, and differs between layers that both have a feature 1.
     */
    static String featureUid(JSONObject attrs, String layerUrl, String objectIdField, int index) {
        String layer = "FL-" + Integer.toHexString(layerUrl.hashCode()) + "-";
        for (String field : new String[] {objectIdField, "objectid", "fid", "globalid"}) {
            String id = valueOf(attrs, field);
            if (!id.isEmpty()) return layer + id;
        }
        return layer + "idx-" + index;
    }

    private static void addFeatures(DownloadResult result, JSONArray features, int offset, String layerUrl,
            JSONObject meta, CotFieldMapping mapping) {
        String displayField = meta.optString("displayField", "");
        String objectIdField = meta.optString("objectIdField", "");
        for (int i = 0; i < features.length(); i++) {
            try {
                JSONObject feat  = features.getJSONObject(i);
                JSONObject attrs = feat.optJSONObject("attributes");
                JSONObject geom  = feat.optJSONObject("geometry");
                if (geom == null) {
                    result.skipped++;
                    continue;
                }

                double lat = Double.NaN, lon = Double.NaN, hae = Double.NaN;
                if (geom.has("x") && geom.has("y")) {
                    lon = geom.optDouble("x", Double.NaN);
                    lat = geom.optDouble("y", Double.NaN);
                } else {
                    double[] v = extractFirstVertex(geom);
                    if (v != null) { lon = v[0]; lat = v[1]; }
                }
                if (Double.isNaN(lat) || Double.isNaN(lon)) {
                    result.skipped++;
                    continue;
                }

                // Collect all attributes as strings for display config resolution
                Map<String, String> attrMap = new LinkedHashMap<>();
                String uid, cotType, callsign, remarks;
                int index = offset + i;
                if (attrs != null) {
                    Iterator<String> keys = attrs.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        Object v = attrs.opt(k);
                        if (v != null && v != JSONObject.NULL) attrMap.put(k, v.toString());
                    }
                    List<String> uidCandidates      = mapping != null ? mapping.uidFields      : Collections.emptyList();
                    List<String> typeCandidates     = mapping != null ? mapping.typeFields     : Collections.emptyList();
                    List<String> callsignCandidates = mapping != null ? mapping.callsignFields : Collections.emptyList();
                    List<String> remarksCandidates  = mapping != null ? mapping.remarksFields  : Collections.emptyList();

                    uid      = resolveField(attrs, uidCandidates,      "uid");
                    cotType  = resolveField(attrs, typeCandidates,     "cot_type");
                    callsign = resolveField(attrs, callsignCandidates, "tak_callsign");
                    remarks  = resolveField(attrs, remarksCandidates,  "tak_remarks");
                    hae      = attrs.optDouble("hae", Double.NaN);
                    if (uid.isEmpty())      uid      = featureUid(attrs, layerUrl, objectIdField, index);
                    if (cotType.isEmpty())  cotType  = "a-f-G";
                    if (callsign.isEmpty()) callsign = featureName(attrs, displayField, index);
                } else {
                    uid      = featureUid(new JSONObject(), layerUrl, "", index);
                    cotType  = "a-f-G";
                    callsign = "Feature-" + index;
                    remarks  = "";
                }
                result.features.add(new DownloadedFeature(uid, cotType, callsign, remarks, lat, lon, hae,
                        attrMap));
            } catch (Exception ex) {
                result.skipped++;
                Log.w(TAG, "Skipping malformed feature at index " + (offset + i), ex);
            }
        }
    }

    /** Returns the [x, y] of the first vertex of a polyline or polygon geometry, or null. */
    private static double[] extractFirstVertex(JSONObject geom) {
        JSONArray paths = geom.optJSONArray("paths");
        if (paths != null && paths.length() > 0) {
            JSONArray path = paths.optJSONArray(0);
            if (path != null && path.length() > 0) {
                JSONArray pt = path.optJSONArray(0);
                if (pt != null && pt.length() >= 2)
                    return new double[]{pt.optDouble(0, Double.NaN), pt.optDouble(1, Double.NaN)};
            }
        }
        JSONArray rings = geom.optJSONArray("rings");
        if (rings != null && rings.length() > 0) {
            JSONArray ring = rings.optJSONArray(0);
            if (ring != null && ring.length() > 0) {
                JSONArray pt = ring.optJSONArray(0);
                if (pt != null && pt.length() >= 2)
                    return new double[]{pt.optDouble(0, Double.NaN), pt.optDouble(1, Double.NaN)};
            }
        }
        return null;
    }

    private static String nullToEmpty(String s) { return s == null ? "" : s; }

    /** Immutable value object representing one downloaded ArcGIS feature. */
    public static final class DownloadedFeature {
        public final String uid, cotType, callsign, remarks;
        public final double lat, lon, hae;
        /** All ArcGIS attributes as strings — used by display config sym/lbl/popup resolution. */
        public final Map<String, String> attributes;

        public DownloadedFeature(String uid, String cotType, String callsign, String remarks,
                          double lat, double lon, double hae, Map<String, String> attributes) {
            this.uid        = uid;
            this.cotType    = cotType;
            this.callsign   = callsign;
            this.remarks    = remarks;
            this.lat        = lat;
            this.lon        = lon;
            this.hae        = hae;
            this.attributes = attributes != null ? attributes : Collections.emptyMap();
        }
    }

    // -------------------------------------------------------------------------
    // Add features (applyEdits)
    // -------------------------------------------------------------------------

    /**
     * PLI feature attributes, aligned to the CoT + team schema every consumer of this "TEST_NC"-
     * style PLI layer already expects (group_name/group_role match ATAK's own CoT &lt;__group
     * name="..." role="..."/&gt; detail — see MapView.getSelfMarker().getMetaString("team", ...)
     * / .getMetaString("atakRoleType", ...)).
     *
     * @param uid          CoT UID of the originating event
     * @param cotType      CoT type string (e.g. "a-f-G-U-C")
     * @param callsign     TAK callsign / display name
     * @param iconPath     TAK icon path (may be empty)
     * @param remarks      Free-text remarks (may be empty)
     * @param how          CoT "how" attribute (e.g. "m-g")
     * @param sentByUser   Username of the operator sending the feature
     * @param groupName    ATAK team/group color (e.g. "Cyan") — self marker meta "team"
     * @param groupRole    ATAK team role (e.g. "Team Member") — self marker meta "atakRoleType"
     * @param lat          WGS84 latitude
     * @param lon          WGS84 longitude
     * @param hae          Height above ellipsoid in metres
     * @param ce           Circular error in metres
     * @param le           Linear error in metres
     * @param timeMs       CoT "time" as Unix epoch ms
     * @param startMs      CoT "start" as Unix epoch ms
     * @param staleMs      CoT "stale" as Unix epoch ms
     * @param rawCotXml    Raw CoT XML string (may be empty)
     */
    private static JSONObject buildPliAttributes(
            String uid, String cotType, String callsign, String iconPath,
            String remarks, String how, String sentByUser,
            String groupName, String groupRole,
            double lat, double lon, double hae, double ce, double le,
            long timeMs, long startMs, long staleMs,
            String rawCotXml) throws Exception {
        long now = System.currentTimeMillis();

        JSONObject attributes = new JSONObject();
        attributes.put("uid",            uid            != null ? uid            : "");
        attributes.put("source_system",  SOURCE_SYSTEM);
        attributes.put("source_layer",   "");
        attributes.put("source_objectid","");
        attributes.put("cot_type",       cotType        != null ? cotType        : "");
        attributes.put("tak_callsign",   callsign       != null ? callsign       : "");
        attributes.put("tak_icon",       iconPath       != null ? iconPath       : "");
        attributes.put("tak_remarks",    remarks        != null ? remarks        : "");
        attributes.put("group_name",     groupName      != null ? groupName      : "");
        attributes.put("group_role",     groupRole      != null ? groupRole      : "");
        attributes.put("latitude",       safeDouble(lat));
        attributes.put("longitude",      safeDouble(lon));
        attributes.put("hae",            safeDouble(hae));
        attributes.put("ce",             safeDouble(ce));
        attributes.put("le",             safeDouble(le));
        attributes.put("time",           timeMs);
        attributes.put("start_time",     startMs);
        attributes.put("stale_time",     staleMs);
        attributes.put("sent_toFL_time", now);
        attributes.put("sent_by_user",   sentByUser     != null ? sentByUser     : "");
        attributes.put("how",            how            != null ? how            : "");
        attributes.put("sync_status",    "synced");
        attributes.put("last_synced",    now);
        attributes.put("raw_cot_xml",    rawCotXml      != null ? rawCotXml      : "");
        return attributes;
    }

    private static JSONObject buildPliGeometry(double lat, double lon) throws Exception {
        JSONObject sr = new JSONObject();
        sr.put("wkid", 4326);
        JSONObject geometry = new JSONObject();
        geometry.put("x", lon);
        geometry.put("y", lat);
        geometry.put("spatialReference", sr);
        return geometry;
    }

    /**
     * Adds a new PLI feature to the target layer. Returns the new feature's objectId (from
     * applyEdits' addResults), or -1 if the server didn't report one — callers should store
     * this and switch to {@link #updatePliFeature} for every subsequent send, rather than
     * calling this again and creating a duplicate row per send.
     */
    public long addPliFeature(String serviceUrl, String token,
            String uid, String cotType, String callsign, String iconPath,
            String remarks, String how, String sentByUser,
            String groupName, String groupRole,
            double lat, double lon, double hae, double ce, double le,
            long timeMs, long startMs, long staleMs,
            String rawCotXml) throws Exception {
        token = gate(serviceUrl, token);

        String layerUrl = layerUrl(serviceUrl, token);

        JSONObject feature = new JSONObject();
        feature.put("geometry", buildPliGeometry(lat, lon));
        feature.put("attributes", buildPliAttributes(uid, cotType, callsign, iconPath, remarks,
                how, sentByUser, groupName, groupRole, lat, lon, hae, ce, le,
                timeMs, startMs, staleMs, rawCotXml));

        JSONArray adds = new JSONArray();
        adds.put(feature);

        String body = "adds=" + enc(adds.toString())
                + "&f=json"
                + (token != null ? "&token=" + enc(token) : "");

        String response = httpPost(layerUrl + "/applyEdits", body, null);
        if (response == null) return -1;

        JSONObject json = new JSONObject(response);
        Log.d(TAG, "applyEdits (add) response: " + json.optString("addResults", "ok"));
        JSONArray addResults = json.optJSONArray("addResults");
        if (addResults == null || addResults.length() == 0) return -1;
        JSONObject result = addResults.getJSONObject(0);
        if (!result.optBoolean("success", false)) return -1;
        return result.optLong("objectId", -1);
    }

    /**
     * Deletes every row this device wrote to the layer, including ones left behind by a failed send.
     * Returns how many were deleted. Throws with the reason if the layer refuses.
     */
    public int deletePliFeatures(String serviceUrl, String token, String uid) throws Exception {
        if (uid == null || uid.trim().isEmpty()) throw new IllegalArgumentException("no device ID");
        token = gate(serviceUrl, token);
        String where = "uid = '" + uid.replace("'", "''") + "'";
        String response = httpPost(layerUrl(serviceUrl, token) + "/deleteFeatures", "where=" + enc(where) + "&f=json"
                + (token != null ? "&token=" + enc(token) : ""), null);
        if (response == null) throw new java.io.IOException("no answer from ArcGIS");
        JSONObject json = new JSONObject(response);
        JSONObject error = json.optJSONObject("error");
        if (error != null) throw new java.io.IOException(error.optString("message", "ArcGIS refused"));
        JSONArray results = json.optJSONArray("deleteResults");
        int deleted = 0;
        for (int i = 0; results != null && i < results.length(); i++) {
            JSONObject result = results.getJSONObject(i);
            if (!result.optBoolean("success", false)) {
                JSONObject err = result.optJSONObject("error");
                throw new java.io.IOException(err != null ? err.optString("description", "ArcGIS refused")
                        : "ArcGIS refused");
            }
            deleted++;
        }
        return deleted;
    }

    /**
     * Updates an existing PLI feature (by objectId, from a prior {@link #addPliFeature} call)
     * in place instead of adding a new row every send. Returns false if the server reports the
     * update didn't succeed (e.g. the feature no longer exists) — callers should treat that as
     * "start over": clear the remembered objectId and add a fresh feature next time.
     */
    public boolean updatePliFeature(String serviceUrl, String token, long objectId,
            String uid, String cotType, String callsign, String iconPath,
            String remarks, String how, String sentByUser,
            String groupName, String groupRole,
            double lat, double lon, double hae, double ce, double le,
            long timeMs, long startMs, long staleMs,
            String rawCotXml) throws Exception {
        token = gate(serviceUrl, token);

        String layerUrl = layerUrl(serviceUrl, token);
        String objectIdField = fetchObjectIdField(layerUrl);

        JSONObject attributes = buildPliAttributes(uid, cotType, callsign, iconPath, remarks,
                how, sentByUser, groupName, groupRole, lat, lon, hae, ce, le,
                timeMs, startMs, staleMs, rawCotXml);
        attributes.put(objectIdField, objectId);

        JSONObject feature = new JSONObject();
        feature.put("geometry", buildPliGeometry(lat, lon));
        feature.put("attributes", attributes);

        JSONArray updates = new JSONArray();
        updates.put(feature);

        String body = "updates=" + enc(updates.toString())
                + "&f=json"
                + (token != null ? "&token=" + enc(token) : "");

        String response = httpPost(layerUrl + "/applyEdits", body, null);
        if (response == null) throw new IOException("no answer from ArcGIS");

        JSONObject json = new JSONObject(response);
        Log.d(TAG, "applyEdits (update) response: " + json.optString("updateResults", "ok"));
        JSONArray updateResults = json.optJSONArray("updateResults");
        JSONObject result = updateResults == null ? null : updateResults.optJSONObject(0);
        if (result != null && result.optBoolean("success", false)) return true;
        if (json.optJSONObject("error") == null && isRowGone(layerUrl, token, objectIdField, objectId)) return false;
        JSONObject error = json.optJSONObject("error");
        if (error == null && result != null) error = result.optJSONObject("error");
        String why = error == null ? "" : error.optString("message", error.optString("description", ""));
        throw new IOException(why.isEmpty() ? "ArcGIS refused" : why);
    }

    /** True only when ArcGIS says so: a row taken for lost would be sent again beside the old one. */
    private boolean isRowGone(String layerUrl, String token, String objectIdField, long objectId) throws Exception {
        String response = httpGet(layerUrl + "/query?where=" + enc(objectIdField + "=" + objectId)
                + "&returnCountOnly=true&f=json" + (token != null ? "&token=" + enc(token) : ""), null);
        return response != null && new JSONObject(response).optLong("count", -1) == 0;
    }

    /** Layer's actual ObjectID field name (usually "OBJECTID", but not guaranteed) — needed to
     * key an applyEdits "updates" entry correctly. Cached per layer would be nicer, but PLI
     * sends are already throttled to once per scheduler tick, so a cheap metadata GET here
     * isn't worth the extra state to avoid. Falls back to "OBJECTID" if the server omits it. */
    private String fetchObjectIdField(String layerUrl) {
        try {
            String response = httpGet(layerUrl + "?f=json", null);
            if (response == null) return "OBJECTID";
            return new JSONObject(response).optString("objectIdField", "OBJECTID");
        } catch (Exception e) {
            return "OBJECTID";
        }
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    /** Returns JSONObject.NULL for NaN/Infinite so JSONObject.put() doesn't throw. */
    private static Object safeDouble(double v) {
        return (Double.isNaN(v) || Double.isInfinite(v)) ? JSONObject.NULL : v;
    }

    // -------------------------------------------------------------------------
    // Create Feature Service from CSV template
    // -------------------------------------------------------------------------

    // CSV schema template — one header row + one sample row so ArcGIS can infer geometry.
    // ISO-8601 dates cause ArcGIS to recognise date columns; publishParameters.layerInfo
    // then locks in the exact esriFieldType for every column.
    private static final String SCHEMA_CSV =
        "uid,source_system,source_layer,source_objectid,cot_type,tak_callsign,tak_icon," +
        "tak_remarks,latitude,longitude,hae,ce,le,time,start_time,stale_time," +
        "sent_toFL_time,sent_by_user,how,sync_status,last_synced,raw_cot_xml\n" +
        "SCHEMA_TEMPLATE,TAKX,,,a-f-G-U-C,EXAMPLE,,Schema row," +
        "34.052235,-117.307899,285.4,9.0,2.0," +
        "2025-01-01T00:00:00Z,2025-01-01T00:00:00Z,2025-01-01T00:00:30Z," +
        "2025-01-01T00:00:00Z,admin,m-g,synced,2025-01-01T00:00:00Z,\n";

    /**
     * Creates a hosted Feature Layer by uploading the schema CSV then publishing it.
     * Editing is explicitly enabled after the publish job completes.
     *
     * @return URL to layer 0 of the new service, or null on failure
     */
    public String createPliFeatureService(String portalUrl, String username, String token,
            String layerName) {
        token = gate(portalUrl, token);
        try {
            String portal = normalizePortalUrl(portalUrl);
            String displayName = (layerName != null && !layerName.trim().isEmpty())
                    ? layerName.trim() : "FeatureLink PLI " + username;

            // Step 1 — upload CSV as a Portal item
            String itemId = uploadCsvItem(portal, username, token, displayName);
            if (itemId == null) { Log.e(TAG, "CSV upload failed"); return null; }
            Log.d(TAG, "CSV item uploaded: " + itemId);

            // Step 2 — publish as hosted Feature Layer with explicit field types
            String[] svcInfo = publishCsvItem(portal, username, token, itemId, displayName);
            if (svcInfo == null) { Log.e(TAG, "CSV publish failed"); return null; }
            String serviceItemId = svcInfo[0];
            String serviceUrl    = UrlUtil.stripTrailingSlashes(svcInfo[1]);
            String jobId         = svcInfo[2];

            // Step 3 — wait for the async publish job
            if (jobId != null && !jobId.isEmpty()) {
                if (!waitForPublishJob(portal, username, token, serviceItemId, jobId)) {
                    Log.w(TAG, "Publish job did not complete cleanly — proceeding anyway");
                }
            }

            // Step 4 — ensure editing is on
            enableEditing(serviceUrl, token);

            return serviceUrl + "/0";

        } catch (Exception e) {
            Log.e(TAG, "createPliFeatureService failed", e);
            return null;
        }
    }

    private String uploadCsvItem(String portal, String username, String token,
            String title) throws Exception {
        String endpoint = portal + "/sharing/rest/content/users/" + enc(username) + "/addItem";
        byte[] csvBytes = SCHEMA_CSV.getBytes(StandardCharsets.UTF_8);

        Map<String, String> params = new LinkedHashMap<>();
        params.put("title",       title);
        params.put("type",        "CSV");
        params.put("tags",        "FeatureLink,TAKX,PLI");
        params.put("description", "FeatureLink PLI schema — created by TAKX FeatureLink plugin");
        params.put("f",           "json");
        params.put("token",       token);

        // ArcGIS refuses a second item with the same file name in one account, so
        // each upload needs its own.
        String fileName = "featurelink_schema_" + java.util.UUID.randomUUID() + ".csv";
        String resp = httpPostMultipart(endpoint, params,
                fileName, csvBytes, "text/csv");
        if (resp == null) return null;

        JSONObject json = new JSONObject(resp);
        if (json.has("error")) {
            Log.e(TAG, "addItem error: " + json.getJSONObject("error").optString("message"));
            return null;
        }
        return json.optString("id", null);
    }

    private String[] publishCsvItem(String portal, String username, String token,
            String itemId, String name) throws Exception {

        // Build layerInfo with explicit esriFieldType for every column
        JSONArray fields = new JSONArray();
        fields.put(schemaField("uid",             "esriFieldTypeString",  "UID",             100));
        fields.put(schemaField("source_system",   "esriFieldTypeString",  "Source System",   100));
        fields.put(schemaField("source_layer",    "esriFieldTypeString",  "Source Layer",    255));
        fields.put(schemaField("source_objectid", "esriFieldTypeString",  "Source Object ID", 50));
        fields.put(schemaField("cot_type",        "esriFieldTypeString",  "CoT Type",        100));
        fields.put(schemaField("tak_callsign",    "esriFieldTypeString",  "TAK Callsign",    255));
        fields.put(schemaField("tak_icon",        "esriFieldTypeString",  "TAK Icon",        512));
        fields.put(schemaField("tak_remarks",     "esriFieldTypeString",  "TAK Remarks",    1000));
        fields.put(schemaField("latitude",        "esriFieldTypeDouble",  "Latitude",         -1));
        fields.put(schemaField("longitude",       "esriFieldTypeDouble",  "Longitude",        -1));
        fields.put(schemaField("hae",             "esriFieldTypeDouble",  "HAE (m)",          -1));
        fields.put(schemaField("ce",              "esriFieldTypeDouble",  "CE (m)",           -1));
        fields.put(schemaField("le",              "esriFieldTypeDouble",  "LE (m)",           -1));
        fields.put(schemaField("time",            "esriFieldTypeDate",    "Time",             -1));
        fields.put(schemaField("start_time",      "esriFieldTypeDate",    "Start Time",       -1));
        fields.put(schemaField("stale_time",      "esriFieldTypeDate",    "Stale Time",       -1));
        fields.put(schemaField("sent_toFL_time",  "esriFieldTypeDate",    "Sent to FL Time",  -1));
        fields.put(schemaField("sent_by_user",    "esriFieldTypeString",  "Sent By User",    255));
        fields.put(schemaField("how",             "esriFieldTypeString",  "How",              50));
        fields.put(schemaField("sync_status",     "esriFieldTypeString",  "Sync Status",      50));
        fields.put(schemaField("last_synced",     "esriFieldTypeDate",    "Last Synced",      -1));
        fields.put(schemaField("raw_cot_xml",     "esriFieldTypeString",  "Raw CoT XML",   32000));

        JSONObject layerInfo = new JSONObject();
        layerInfo.put("fields", fields);

        // Safe service name: letters, digits, spaces only (ArcGIS rejects special chars)
        String safeName = name.replaceAll("[^a-zA-Z0-9 _]", "").trim();
        if (safeName.isEmpty()) safeName = "FeatureLink PLI";

        JSONObject publishParams = new JSONObject();
        publishParams.put("name",                 safeName);
        publishParams.put("locationType",         "coordinates");
        publishParams.put("latitudeFieldName",    "latitude");
        publishParams.put("longitudeFieldName",   "longitude");
        publishParams.put("coordinateFieldType",  "LatLong");
        publishParams.put("hasStaticData",        false);
        publishParams.put("maxRecordCount",       2000);
        publishParams.put("capabilities",         "Create,Delete,Query,Update,Editing");
        publishParams.put("layerInfo",            layerInfo);

        String endpoint = portal + "/sharing/rest/content/users/" + enc(username) + "/publish";
        String body = "itemId="            + enc(itemId)
                + "&filetype=csv"
                + "&publishParameters=" + enc(publishParams.toString())
                + "&f=json"
                + "&token="             + enc(token);

        String resp = httpPost(endpoint, body, null);
        if (resp == null) return null;

        JSONObject json = new JSONObject(resp);
        if (json.has("error")) {
            Log.e(TAG, "publish error: " + json.getJSONObject("error").optString("message"));
            return null;
        }

        JSONArray services = json.optJSONArray("services");
        if (services == null || services.length() == 0) {
            Log.e(TAG, "publish returned no services: " + resp);
            return null;
        }

        JSONObject svc = services.getJSONObject(0);
        String serviceItemId = svc.optString("serviceItemId", null);
        String serviceUrl    = svc.optString("serviceurl",
                               svc.optString("encodedServiceURL", null));
        String jobId         = svc.optString("jobId", null);

        if (serviceUrl == null) {
            Log.e(TAG, "publish response missing serviceurl: " + svc);
            return null;
        }
        return new String[]{serviceItemId, serviceUrl, jobId};
    }

    private boolean waitForPublishJob(String portal, String username, String token,
            String serviceItemId, String jobId) {
        if (serviceItemId == null || jobId == null) return true;
        try {
            String statusUrl = portal + "/sharing/rest/content/users/" + enc(username)
                    + "/items/" + enc(serviceItemId)
                    + "/status?jobId=" + enc(jobId) + "&jobType=publish&f=json&token=" + enc(token);
            for (int i = 0; i < 30; i++) {
                Thread.sleep(2_000);
                String resp = httpGet(statusUrl, null);
                if (resp == null) continue;
                String status = new JSONObject(resp).optString("status", "");
                Log.d(TAG, "Publish job status: " + status);
                if ("completed".equals(status)) return true;
                if ("failed".equals(status) || "cancelled".equals(status)) return false;
            }
        } catch (Exception e) {
            Log.w(TAG, "waitForPublishJob error", e);
        }
        return false;
    }

    private void enableEditing(String featureServerUrl, String token) {
        try {
            JSONObject def = new JSONObject();
            def.put("capabilities",         "Create,Delete,Query,Update,Editing");
            def.put("hasStaticData",         false);
            def.put("allowGeometryUpdates",  true);

            String body = "updateDefinition=" + enc(def.toString())
                    + "&f=json&token=" + enc(token);
            String resp = httpPost(featureServerUrl + "/updateDefinition", body, null);
            if (resp != null) {
                JSONObject json = new JSONObject(resp);
                if (json.has("error"))
                    Log.w(TAG, "enableEditing: " + json.getJSONObject("error").optString("message"));
                else
                    Log.d(TAG, "Editing enabled: " + redact(featureServerUrl));
            }
        } catch (Exception e) {
            Log.w(TAG, "enableEditing failed (non-fatal)", e);
        }
    }

    private static JSONObject schemaField(String name, String type, String alias, int length)
            throws Exception {
        JSONObject f = new JSONObject();
        f.put("name",     name);
        f.put("type",     type);
        f.put("alias",    alias);
        f.put("nullable", true);
        if (length > 0) f.put("length", length);
        return f;
    }

    // -------------------------------------------------------------------------
    // HTTP helpers
    // -------------------------------------------------------------------------

    private String httpGet(String urlStr, String token) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(TIMEOUT_MS);
            conn.setReadTimeout(TIMEOUT_MS);
            conn.setRequestProperty("Accept", "application/json");
            return readResponse(conn);
        } catch (Exception e) {
            // Not the URL or the exception: both can carry the token query parameter
            // (HttpURLConnection puts the full URL in its FileNotFoundException message).
            Log.e(TAG, "GET failed: " + e.getClass().getSimpleName());
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private String httpPostMultipart(String urlStr, Map<String, String> params,
            String fileName, byte[] fileBytes, String fileContentType) throws Exception {
        String boundary = "FeatureLinkBoundary" + System.currentTimeMillis();
        String CRLF = "\r\n";

        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setConnectTimeout(TIMEOUT_MS);
        conn.setReadTimeout(30_000);
        conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);

        try (OutputStream os = conn.getOutputStream()) {
            for (Map.Entry<String, String> e : params.entrySet()) {
                os.write(("--" + boundary + CRLF
                        + "Content-Disposition: form-data; name=\"" + e.getKey() + "\"" + CRLF
                        + CRLF
                        + e.getValue() + CRLF).getBytes(StandardCharsets.UTF_8));
            }
            if (fileBytes != null) {
                os.write(("--" + boundary + CRLF
                        + "Content-Disposition: form-data; name=\"file\"; filename=\""
                        + fileName + "\"" + CRLF
                        + "Content-Type: " + fileContentType + CRLF
                        + CRLF).getBytes(StandardCharsets.UTF_8));
                os.write(fileBytes);
                os.write(CRLF.getBytes(StandardCharsets.UTF_8));
            }
            os.write(("--" + boundary + "--" + CRLF).getBytes(StandardCharsets.UTF_8));
        }
        return readResponse(conn);
    }

    private String httpPost(String urlStr, String body, String token) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setConnectTimeout(TIMEOUT_MS);
            conn.setReadTimeout(TIMEOUT_MS);
            conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            conn.setRequestProperty("Accept", "application/json");
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
            }
            return readResponse(conn);
        } catch (Exception e) {
            Log.e(TAG, "POST failed: " + e.getClass().getSimpleName());
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** Hard ceiling on one response body. */
    private static final int MAX_RESPONSE_CHARS = 24 * 1024 * 1024;

    private String readResponse(HttpURLConnection conn) throws Exception {
        int code = conn.getResponseCode();
        java.io.InputStream is = (code >= 200 && code < 300)
                ? conn.getInputStream() : conn.getErrorStream();
        if (is == null) return null;
        StringBuilder sb = new StringBuilder();
        char[] buf = new char[8192];
        try (BufferedReader br = new BufferedReader(
                new InputStreamReader(is, StandardCharsets.UTF_8))) {
            int n;
            while ((n = br.read(buf)) > 0) {
                // Same ceiling as ATAK: a hostile or broken service cannot exhaust TAKX's heap.
                if (sb.length() + n > MAX_RESPONSE_CHARS) {
                    throw new java.io.IOException("Response exceeded the "
                            + (MAX_RESPONSE_CHARS / (1024 * 1024)) + " MB limit");
                }
                sb.append(buf, 0, n);
            }
        }
        return sb.toString();
    }

    // -------------------------------------------------------------------------
    // Utility
    // -------------------------------------------------------------------------

    private static String enc(String s) throws Exception {
        return URLEncoder.encode(s, "UTF-8");
    }

    private static String normalizePortalUrl(String portalUrl) {
        if (portalUrl == null || portalUrl.trim().isEmpty()) {
            return "https://www.arcgis.com";
        }
        return UrlUtil.stripTrailingSlashes(portalUrl.trim());
    }

    /** First layer number of each service looked up since TAKX started, by service address. */
    private final Map<String, Integer> firstLayerIds = new java.util.concurrent.ConcurrentHashMap<>();

    /**
     * The address of the layer behind {@code serviceUrl}. A portal search returns the address of
     * the whole service, and a service's layers don't have to start at 0: asking for a layer 0
     * that isn't there fails with "Invalid URL".
     *
     * @throws CantShowException when the service answers that it has no layers
     */
    public String layerUrl(String serviceUrl, String token) throws CantShowException {
        String fallback = UrlUtil.ensureLayerIndex(serviceUrl);
        String root = UrlUtil.stripTrailingSlashes(serviceUrl == null ? "" : serviceUrl.trim());
        if (fallback.equals(root)) return fallback;    // already names a layer
        Integer id = firstLayerIds.get(root);
        if (id == null) {
            try {
                JSONObject service = fetchJson(root, token);
                // Not remembered after an error, so the next request looks again.
                if (service == null || service.has("error")) return fallback;
                id = firstLayerId(service);
                if (id >= 0) firstLayerIds.put(root, id);
            } catch (Exception e) {
                Log.w(TAG, "Could not list the layers of " + redact(root), e);
                return fallback;
            }
        }
        if (id < 0) throw new CantShowException("This ArcGIS service has no layers, so there is nothing to show.");
        return root + "/" + id;
    }

    /**
     * Layer 0 when the service has one, otherwise its first layer that holds features, or -1 when
     * it lists none. A service that doesn't say gets layer 0.
     */
    static int firstLayerId(JSONObject service) {
        JSONArray layers = service.optJSONArray("layers");
        if (layers == null) return 0;
        int first = -1;
        for (int i = 0; i < layers.length(); i++) {
            JSONObject layer = layers.optJSONObject(i);
            if (layer == null || layer.has("subLayerIds") && !layer.isNull("subLayerIds")) continue;
            int id = layer.optInt("id", -1);
            if (id == 0) return 0;
            if (first < 0) first = id;
        }
        return first;
    }

}
