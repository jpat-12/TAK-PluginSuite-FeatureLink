package com.featurelink.takx;

import com.featurelink.takx.arcgis.ArcGISAuthManager;
import com.featurelink.takx.arcgis.UrlUtil;
import com.featurelink.takx.arcgis.ArcGISLayer;
import com.featurelink.takx.arcgis.ArcGISRestClient;
import com.featurelink.takx.arcgis.TokenHostPolicy;
import com.featurelink.takx.config.DisplayConfig;
import com.featurelink.takx.config.LayerShareHelper;
import com.featurelink.takx.config.QrHelper;
import com.featurelink.takx.config.SettingsStore;
import com.featurelink.takx.map.MapBridge;
import com.featurelink.takx.map.MarkerIconFactory;
import com.featurelink.takx.map.RendererSymbols;
import com.featurelink.takx.util.Log;

import org.json.JSONObject;

import java.awt.image.BufferedImage;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

/**
 * FeatureLink's behavior, independent of the UI toolkit and of TAKX itself: ArcGIS sign-in,
 * the layer list, downloading features onto the map, auto-refresh, PLI auto-send, "send item
 * to layer", and config import/share. It is a port of the logic in ATAK's
 * {@code FeatureLinkDropDownReceiver} and WinTAK's {@code FeatureLinkDockPane}, minus the
 * platform UI code.
 *
 * <p>All network work runs on this controller's own background executor; every public method
 * returns immediately. Listeners are called on that executor thread, so UI code must hop to
 * its own thread (the Swing panel uses {@code SwingUtilities.invokeLater}).
 */
public final class FeatureLinkController {

    private static final String TAG = "FeatureLinkController";

    /** How often auto-refresh intervals are checked (same cadence as ATAK/WinTAK). */
    static final long RECURRENCE_CHECK_SECONDS = 15;

    /** Receives state changes and status lines. */
    public interface Listener {
        /** Layers, sign-in or PLI state changed; re-read whatever the UI shows. */
        void onStateChanged();

        /** A one-line, user-facing status message. */
        void onStatus(String message);

        /** Something did not work: what happened and what the user can do about it. */
        default void onProblem(String message) {
            onStatus(message);
        }

        /** The layers this problem was about have updated since. */
        default void onProblemSolved(String message) { }
    }

    /** Lets the UI ask which layer a display-only (Mode 1) config applies to. */
    public interface LayerChooser {
        /** Blocking; returns null if the user cancels. Called from the background thread. */
        ArcGISLayer choose(String prompt, List<ArcGISLayer> candidates);
    }

    /**
     * Lets the UI ask the operator whether the ArcGIS token may be sent to a host that is not the
     * portal they signed in to. Blocking; called from the background thread. Returning false (or
     * having no approver at all) keeps the token off that host.
     */
    public interface HostApprover {
        /**
         * @param host       the host that would receive the token
         * @param portalHost the host of the portal the operator is signed in to
         * @param purpose    short description of what the request is for (layer name, "PLI")
         */
        boolean approveTokenHost(String host, String portalHost, String purpose);
    }

    private final SettingsStore store;
    private final ArcGISAuthManager auth;
    private final ArcGISRestClient rest;
    private final MapBridge map;
    private final MarkerIconFactory icons = new MarkerIconFactory();
    /** Layer URL → its ArcGIS renderer's symbols, re-read after {@link #RENDERER_TTL_MS}. */
    private final Map<String, CachedSymbols> symbolsByLayer = new java.util.concurrent.ConcurrentHashMap<>();
    private static final long RENDERER_TTL_MS = 10 * 60 * 1000L;

    private static final class CachedSymbols {
        final RendererSymbols symbols; // null: the layer has no drawable renderer
        final long fetchedAt;

        CachedSymbols(RendererSymbols symbols, long fetchedAt) {
            this.symbols = symbols;
            this.fetchedAt = fetchedAt;
        }
    }
    private final List<Listener> listeners = new CopyOnWriteArrayList<>();
    /** layer URL → uids of the markers that layer currently has on the map. */
    private final Map<String, Set<String>> markersByLayer = new HashMap<>();

    /** Layer URL → the different icons its markers got in the last download, most used first. */
    private final Map<String, List<BufferedImage>> iconsOnMap = new java.util.concurrent.ConcurrentHashMap<>();

    private ScheduledExecutorService executor;
    private ScheduledFuture<?> recurrenceTask;
    private ScheduledFuture<?> pliTask;
    private volatile String lastPliStatus = "Your position has not been sent yet";
    private volatile boolean lastPliFailed;
    private volatile HostApprover hostApprover;
    /** Hosts the operator declined this session, so a refresh timer does not re-ask every tick. */
    private final Set<String> declinedTokenHosts = java.util.concurrent.ConcurrentHashMap.newKeySet();

    public FeatureLinkController(SettingsStore store, ArcGISAuthManager auth, ArcGISRestClient rest, MapBridge map) {
        this.store = store;
        this.auth = auth;
        this.rest = rest;
        this.map = map;
        // Every token-bearing REST call checks the target host against the signed-in portal and
        // the operator's approvals; a config cannot point the token anywhere else.
        rest.setTokenGate(auth::holdsCredentialsFor);
    }

    /** Installs the UI's token-host prompt. Without one, untrusted hosts never get the token. */
    public void setHostApprover(HostApprover approver) {
        this.hostApprover = approver;
    }

    /**
     * Before the token is needed for {@code url}: if its host is neither the signed-in portal nor
     * already approved, ask the operator once (per host, per session) and remember a yes.
     */
    private void askForTokenHostIfNeeded(String url, String purpose) {
        // One atomic read: the portal returned is the session the prompt is about. The prompt
        // blocks on the operator, so the auth lock is not held across it; approveTokenHost()
        // re-checks that the same session is still live before recording a yes.
        String portal = auth.portalNeedingApprovalFor(url);
        if (portal == null) return;
        String host = TokenHostPolicy.tokenHostOf(url);
        if (host == null || declinedTokenHosts.contains(host)) return;
        HostApprover approver = hostApprover;
        boolean approved = false;
        if (approver != null) {
            try {
                approved = approver.approveTokenHost(host,
                        String.valueOf(TokenHostPolicy.hostOf(portal)), purpose);
            } catch (Exception e) {
                Log.w(TAG, "Token host prompt failed", e);
            }
        }
        if (approved) {
            if (auth.approveTokenHost(url, portal)) {
                Log.i(TAG, "Operator approved sending the ArcGIS token to " + host);
            } else {
                Log.i(TAG, "Sign-in changed while the prompt was open; approval for " + host
                        + " not recorded");
            }
        } else {
            declinedTokenHosts.add(host);
            status("Your ArcGIS sign-in will not be sent to " + host);
        }
    }

    // -------------------------------------------------------------------------
    // Lifecycle
    // -------------------------------------------------------------------------

    public synchronized void start() {
        if (executor != null) return;
        executor = Executors.newScheduledThreadPool(1, r -> {
            Thread t = new Thread(r, "FeatureLink-worker");
            t.setDaemon(true);
            return t;
        });
        store.load();
        recurrenceTask = executor.scheduleWithFixedDelay(this::checkLayerRecurrence,
                RECURRENCE_CHECK_SECONDS, RECURRENCE_CHECK_SECONDS, TimeUnit.SECONDS);
        reschedulePli();
        // Puts back whatever was on the map last session.
        updateAllLayers();
        fireChanged();
    }

    /** Stops timers and background work. Markers are removed by the caller via the bridge. */
    public synchronized void stop() {
        if (executor == null) return;
        executor.shutdownNow();
        executor = null;
        recurrenceTask = null;
        pliTask = null;
        synchronized (markersByLayer) {
            markersByLayer.clear();
        }
    }

    /** Test hook: blocks until every task submitted so far has run. */
    void awaitIdle() throws Exception {
        ScheduledExecutorService ex;
        synchronized (this) {
            ex = executor;
        }
        if (ex != null) ex.submit(() -> { }).get(30, TimeUnit.SECONDS);
    }

    public void addListener(Listener l) { listeners.add(l); }
    public void removeListener(Listener l) { listeners.remove(l); }

    // -------------------------------------------------------------------------
    // Read-only state for the UI
    // -------------------------------------------------------------------------

    public boolean isAuthenticated() { return auth.isAuthenticated(); }
    public String getUsername() { return auth.getUsername(); }
    public String getPortalUrl() { return auth.getPortalUrl(); }
    public String getClientId() { return auth.getClientId(); }
    public String getSettingsDirectory() { return store.getDirectory().toString(); }

    public List<ArcGISLayer> layersSnapshot() {
        synchronized (store) {
            return new ArrayList<>(store.layers());
        }
    }

    public long totalFeatureCount() {
        long total = 0;
        for (ArcGISLayer l : layersSnapshot()) total += Math.max(0, l.featureCount);
        return total;
    }

    public String getPliLayerUrl() { synchronized (store) { return store.pli().layerUrl; } }
    public boolean isPliAutoSend() { synchronized (store) { return store.pli().autoSend; } }
    public int getPliIntervalSeconds() { synchronized (store) { return store.pli().intervalSeconds; } }
    public String getLastPliStatus() { return lastPliStatus; }
    public boolean isLastPliFailed() { return lastPliFailed; }

    /**
     * The icons this layer's markers have, most used first. Empty before the first download in this
     * session, and for markers that keep TAKX's own CoT icon.
     */
    public List<BufferedImage> layerSymbols(ArcGISLayer layer) {
        return iconsOnMap.getOrDefault(layer.url, List.of());
    }

    // -------------------------------------------------------------------------
    // Account
    // -------------------------------------------------------------------------

    /** Opens the browser for ArcGIS sign-in; {@code browserOpener} receives the authorize URL. */
    public void signIn(String portalUrl, String clientId, Consumer<String> browserOpener) {
        status("Waiting for ArcGIS sign-in in your browser…");
        submit(() -> {
            try {
                auth.signIn(portalUrl, clientId, browserOpener);
                status("Signed in as " + auth.getUsername());
                fireChanged();
                refreshMyLayersNow();
            } catch (Exception e) {
                problem("Sign-in did not work. Try again from your account page. (" + message(e) + ")");
            }
        });
    }

    public void signOut() {
        submit(() -> {
            auth.logout();
            // Private layers can't be refreshed without a sign-in: take them off the map, but
            // keep them (and any display config they carry) for the next sign-in.
            for (ArcGISLayer layer : layersSnapshot()) {
                if ("private".equals(layer.type)) {
                    removeMarkers(layer);
                    layer.downloadEnabled = false;
                }
            }
            store.save();
            status("Signed out");
            fireChanged();
        });
    }

    // -------------------------------------------------------------------------
    // Layers
    // -------------------------------------------------------------------------

    /** Downloads every layer on this device again, then refreshes the portal list if signed in. */
    public void updateAllLayers() {
        submit(() -> {
            downloadLayersNow(layersSnapshot().stream().filter(l -> l.downloadEnabled).toList());
            if (auth.isAuthenticated()) refreshMyLayersNow();
        });
    }

    /** Re-runs the portal search for the signed-in user's hosted feature layers. */
    public void refreshMyLayers() {
        submit(this::refreshMyLayersNow);
    }

    private void refreshMyLayersNow() {
        String token = auth.getToken();
        if (token == null) {
            problem("Sign in to ArcGIS to list your layers");
            return;
        }
        status("Loading your ArcGIS layers…");
        List<ArcGISLayer> found = rest.searchUserLayers(auth.getPortalUrl(), token, auth.getUsername());
        int added = 0;
        synchronized (store) {
            Set<String> excluded = store.excludedPrivateUrls();
            for (ArcGISLayer f : found) {
                if (excluded.contains(f.url)) continue;
                ArcGISLayer existing = find(f.url);
                if (existing != null) {
                    existing.access = f.access;
                    if (f.itemId != null) existing.itemId = f.itemId;
                    if (existing.name == null || existing.name.isEmpty()) existing.name = f.name;
                } else {
                    store.layers().add(f);
                    added++;
                }
            }
        }
        store.save();
        status("Found " + found.size() + " ArcGIS layer(s)" + (added > 0 ? " (" + added + " new)" : ""));
        fireChanged();
        refreshFeatureCountsNow(token);
    }

    /** Count-only queries (no geometry download), so layers not on this device show a total too. */
    private void refreshFeatureCountsNow(String token) {
        for (ArcGISLayer layer : layersSnapshot()) {
            try {
                layer.featureCount = rest.queryFeatureCount(layer.url, "private".equals(layer.type) ? token : null);
            } catch (Exception e) {
                Log.w(TAG, "Feature count failed for " + ArcGISRestClient.redact(layer.url), e);
            }
        }
        store.save();
        fireChanged();
    }

    /** Adds a public layer from a pasted FeatureServer / layer URL and downloads it. */
    public void addLayerByUrl(String url) {
        submit(() -> addLayerByUrlNow(url == null ? "" : url.trim(), false));
    }

    private void addLayerByUrlNow(String url, boolean isPrivate) {
        if (url.isEmpty()) {
            problem("Paste a link to the layer first");
            return;
        }
        ArcGISLayer existing = find(url);
        if (existing != null) {
            status("Layer already in your list: " + existing.name);
            downloadLayerNow(existing);
            return;
        }
        status("Adding layer…");
        ArcGISLayer layer = fetchLayerInfoWithToken(url);
        if (layer == null) {
            problem("Could not read that layer. Check the link" + (auth.isAuthenticated() ? "." : ", or sign in if it is private."));
            return;
        }
        layer.type = isPrivate ? "private" : "public";
        addLayer(layer);
        status("Added layer: " + layer.name);
        downloadLayerNow(layer);
    }

    /** Puts the layer's features on the map (and keeps them refreshed if it has an interval). */
    public void downloadLayer(ArcGISLayer layer) {
        submit(() -> downloadLayerNow(layer));
    }

    private void downloadLayerNow(ArcGISLayer layer) {
        downloadLayersNow(List.of(layer));
    }

    /** Reports what went wrong once, at the end: the panel shows one problem at a time. */
    private void downloadLayersNow(List<ArcGISLayer> layers) {
        List<String> names = new ArrayList<>();
        Set<String> failed = new HashSet<>();
        String problem = null;
        for (ArcGISLayer layer : layers) {
            String p = download(layer);
            if (p == null) {
                if (failedLayers.remove(layer.url) && failedLayers.isEmpty()) {
                    for (Listener l : listeners) l.onProblemSolved(layerProblem);
                }
                continue;
            }
            failed.add(layer.url);
            if (!names.isEmpty()) Log.w(TAG, p);
            else problem = p;
            names.add(layer.name);
        }
        if (names.isEmpty()) return;
        if (names.size() > 1) {
            Log.w(TAG, problem);
            int more = names.size() - 3;
            problem = names.size() + " layers had problems: " + String.join(", ", names.subList(0, Math.min(3, names.size())))
                    + (more > 0 ? " and " + more + " more" : "")
                    + ". Update one of them to see why.";
        }
        layerProblem = problem;
        failedLayers.clear();
        failedLayers.addAll(failed);
        problem(problem);
    }

    /** The last problem told about layers, and the ones it was about that haven't updated since. */
    private String layerProblem = "";
    private final Set<String> failedLayers = new HashSet<>();

    /** Null when it worked, otherwise what went wrong. */
    private String download(ArcGISLayer layer) {
        layer.lastTry = System.currentTimeMillis();
        String token = null;
        if ("private".equals(layer.type)) {
            askForTokenHostIfNeeded(layer.url, layer.name);
            token = auth.getToken();
            if (token == null) {
                return "Sign in to ArcGIS to get " + layer.name;
            }
        }
        DisplayConfig dc = displayConfigFor(layer);
        ArcGISRestClient.CotFieldMapping mapping = null;
        if (dc != null && dc.cotMapping != null) {
            mapping = new ArcGISRestClient.CotFieldMapping(dc.cotMapping.uidFields, dc.cotMapping.typeFields,
                    dc.cotMapping.callsignFields, dc.cotMapping.remarksFields);
        }
        try {
            ArcGISRestClient.DownloadResult result = rest.downloadLayer(layer.url, token, mapping);
            List<ArcGISRestClient.DownloadedFeature> features = result.features;
            // Features the display config doesn't draw itself get the layer's ArcGIS symbology.
            RendererSymbols symbols = rendererSymbols(layer, token);
            Set<String> previous;
            synchronized (markersByLayer) {
                previous = new HashSet<>(markersByLayer.getOrDefault(layer.url, Set.of()));
            }
            Set<String> current = new LinkedHashSet<>();
            Map<String, BufferedImage> icon = new HashMap<>();
            Map<String, Integer> uses = new LinkedHashMap<>();
            int failed = 0;
            int partial = 0;
            String firstProblem = null;
            for (ArcGISRestClient.DownloadedFeature f : features) {
                try {
                    MapBridge.Marker marker = toMarker(f, dc, layer.visible, symbols);
                    String warning = map.upsertMarker(marker);
                    current.add(f.uid);
                    if (marker.icon != null) {
                        icon.putIfAbsent(marker.iconKey, marker.icon);
                        uses.merge(marker.iconKey, 1, Integer::sum);
                    }
                    if (warning != null) {
                        partial++;
                        if (firstProblem == null) firstProblem = warning;
                    }
                } catch (Exception | LinkageError e) {
                    failed++;
                    if (firstProblem == null) firstProblem = "create: " + message(e);
                    Log.w(TAG, "Could not place feature " + f.uid, e);
                }
            }
            // Features deleted on the server since the last download come off the map too.
            previous.removeAll(current);
            for (String gone : previous) map.removeMarker(gone);
            synchronized (markersByLayer) {
                markersByLayer.put(layer.url, current);
            }
            iconsOnMap.put(layer.url, uses.entrySet().stream()
                    .sorted(Map.Entry.<String, Integer>comparingByValue().reversed())
                    .map(e -> MarkerIconFactory.enlarged(e.getKey(), icon.get(e.getKey())))
                    .toList());

            layer.featureCount = result.truncated ? countOr(layer, token, features.size())
                    : features.size() + result.skipped;
            layer.onMapCount = current.size();
            layer.lastSync = System.currentTimeMillis();
            layer.downloadEnabled = true;
            store.save();
            // Name the first host error, so a screenshot of the status line is enough to debug.
            String text = "Updated " + layer.name + " (" + current.size() + " of " + layer.featureCount + " on map"
                    + (result.truncated ? ", more than FeatureLink can load" : "")
                    + (result.skipped > 0 ? ", " + result.skipped + " of a kind FeatureLink can't show" : "")
                    + (failed > 0 ? ", " + failed + " failed" : "")
                    + (partial > 0 ? ", " + partial + " incomplete" : "")
                    + (firstProblem != null ? "; first error: " + firstProblem : "") + ")";
            fireChanged();
            if (failed > 0) return text;
            status(text);
            return null;
        } catch (ArcGISRestClient.CantShowException e) {
            return layer.name + " can't be shown. " + e.getMessage();
        } catch (Exception e) {
            return "Could not update " + layer.name + ". Check the connection and try again. ("
                    + message(e) + ")";
        }
    }

    private long countOr(ArcGISLayer layer, String token, long fallback) {
        try {
            return Math.max(fallback, rest.queryFeatureCount(layer.url, token));
        } catch (Exception e) {
            return fallback;
        }
    }

    MapBridge.Marker toMarker(ArcGISRestClient.DownloadedFeature f, DisplayConfig dc, boolean visible) {
        return toMarker(f, dc, visible, null);
    }

    MapBridge.Marker toMarker(ArcGISRestClient.DownloadedFeature f, DisplayConfig dc, boolean visible,
            RendererSymbols symbols) {
        String label = f.callsign;
        String remarks = f.remarks;
        BufferedImage icon = null;
        String iconKey = "";
        if (dc != null) {
            label = dc.resolveLabel(f.attributes, f.callsign);
            if (dc.popup != null) remarks = dc.buildRemarks(f.attributes);
            // A configured shape/color is rendered. A configured iconset icon is an ATAK iconset
            // path TAKX can't resolve, so those features fall through to the layer's renderer.
            if (dc.sym != null && dc.resolveIconsetPath(f.attributes) == null) {
                String shape = dc.resolveShape(f.attributes);
                int fill = dc.resolveColor(f.attributes);
                int outline = dc.resolveOutlineColor();
                int size = dc.resolveSizePx();
                icon = icons.icon(shape, fill, outline, size);
                iconKey = MarkerIconFactory.key(shape, fill, outline, size);
            }
        }
        if (icon == null && symbols != null) {
            // The layer's own ArcGIS symbology (picture markers, simple markers, by value).
            RendererSymbols.Icon ic = symbols.iconFor(f.attributes);
            if (ic != null) {
                icon = ic.image;
                iconKey = ic.key;
            }
        }
        return new MapBridge.Marker(f.uid, f.cotType, label, remarks == null ? "" : remarks,
                f.lat, f.lon, f.hae, icon, iconKey, visible);
    }

    /** The layer's renderer symbols, cached for a while; null when it has none TAKX can draw. */
    private RendererSymbols rendererSymbols(ArcGISLayer layer, String token) {
        CachedSymbols cached = symbolsByLayer.get(layer.url);
        long now = System.currentTimeMillis();
        if (cached != null && now - cached.fetchedAt < RENDERER_TTL_MS) return cached.symbols;
        RendererSymbols symbols = null;
        try {
            JSONObject renderer = rest.fetchRenderer(layer.url, token,
                    token != null ? auth.getPortalUrl() : null, layer.itemId);
            symbols = RendererSymbols.from(renderer, icons);
            Log.i(TAG, "Symbology for " + layer.name + ": " + (symbols == null ? "none usable" : symbols));
        } catch (RuntimeException e) {
            Log.w(TAG, "Could not read symbology for " + layer.name + ": " + e.getClass().getSimpleName());
        }
        symbolsByLayer.put(layer.url, new CachedSymbols(symbols, now));
        return symbols;
    }

    public void setLayerVisible(ArcGISLayer layer, boolean visible) {
        submit(() -> {
            layer.visible = visible;
            Set<String> uids;
            synchronized (markersByLayer) {
                uids = new HashSet<>(markersByLayer.getOrDefault(layer.url, Set.of()));
            }
            for (String uid : uids) map.setMarkerVisible(uid, visible);
            store.save();
            fireChanged();
        });
    }

    /** Sets the auto-refresh interval in seconds (0 = off). */
    public void setRecurrenceSeconds(ArcGISLayer layer, int seconds) {
        submit(() -> {
            layer.recurrenceInterval = Math.max(0, seconds);
            layer.recurrenceUnit = "s";
            store.save();
            fireChanged();
        });
    }

    /** Takes the layer's markers off the map but keeps it in the list. */
    public void clearLayerFromMap(ArcGISLayer layer) {
        submit(() -> {
            removeMarkers(layer);
            layer.downloadEnabled = false;
            store.save();
            fireChanged();
        });
    }

    /** Removes the layer from this device (its ArcGIS item is untouched) and its markers. */
    public void removeLayer(ArcGISLayer layer) {
        submit(() -> {
            removeLayerNow(layer, true);
            store.save();
            status("Removed " + layer.name);
            fireChanged();
        });
    }

    private void removeLayerNow(ArcGISLayer layer, boolean rememberExclusion) {
        removeMarkers(layer);
        synchronized (store) {
            store.layers().remove(layer);
            iconsOnMap.remove(layer.url);
            // Without this a removed "My ArcGIS" layer would come straight back on the next
            // portal refresh (same behavior as ATAK/WinTAK).
            if (rememberExclusion && "private".equals(layer.type)) store.excludedPrivateUrls().add(layer.url);
        }
    }

    private void removeMarkers(ArcGISLayer layer) {
        Set<String> uids;
        synchronized (markersByLayer) {
            uids = markersByLayer.remove(layer.url);
        }
        if (uids != null) for (String uid : uids) map.removeMarker(uid);
    }

    /** Lets previously removed "My ArcGIS" layers show up again on the next refresh. */
    public void restoreRemovedLayers() {
        submit(() -> {
            synchronized (store) {
                store.excludedPrivateUrls().clear();
            }
            store.save();
            refreshMyLayersNow();
        });
    }

    private void checkLayerRecurrence() {
        long now = System.currentTimeMillis();
        downloadLayersNow(layersSnapshot().stream().filter(layer -> {
            long period = layer.recurrenceMillis();
            return layer.downloadEnabled && period > 0
                    && now - Math.max(layer.lastSync, layer.lastTry) >= period;
        }).toList());
    }

    public void goTo(double lat, double lon) {
        submit(() -> map.goTo(lat, lon));
    }

    // -------------------------------------------------------------------------
    // Config import / share (QR payloads, .featurelinkshare files, TAK Portal configs)
    // -------------------------------------------------------------------------

    /**
     * Applies anything a FeatureLink QR code, TAK Portal "Open in ATAK" link, configurator
     * export or {@code .featurelinkshare} file can contain: a bare FeatureServer URL, a Saved
     * Dataset Link, one of the four {@code {"v":1,"type":...}} QR payloads, or a Mode 1/2/3
     * display config (see CONFIG-FORMAT.md). Port of ATAK's {@code applyScannedPayload()}.
     */
    public void importConfig(String text, LayerChooser chooser) {
        submit(() -> importConfigNow(text == null ? "" : text.trim(), chooser, 0));
    }

    private void importConfigNow(String text, LayerChooser chooser, int depth) {
        if (text.isEmpty()) {
            problem("Paste a link or config first");
            return;
        }
        try {
            if (QrHelper.isSavedDatasetLink(text)) {
                if (looksLikeServiceUrl(text)) {
                    addLayerByUrlNow(text, false);
                    return;
                }
                if (depth > 0) {
                    problem("That link did not return a FeatureLink config");
                    return;
                }
                status("Fetching config…");
                String body = QrHelper.fetchSavedDatasetLink(text);
                if (body == null || !body.trim().startsWith("{")) {
                    problem("That link did not return a FeatureLink config (it may need a TAK Portal login)");
                    return;
                }
                importConfigNow(body.trim(), chooser, depth + 1);
                return;
            }

            JSONObject qr = QrHelper.parse(text);
            if (qr != null) {
                applyQrPayload(qr);
                return;
            }

            DisplayConfig dc = QrHelper.parseDisplayConfig(text);
            if (dc != null) {
                applyDisplayConfig(dc, chooser);
                return;
            }
            problem("That is not a FeatureLink link or config. Copy it again and paste all of it.");
        } catch (Exception e) {
            problem("Could not read that. Copy it again and paste all of it. (" + message(e) + ")");
        }
    }

    private void applyQrPayload(JSONObject o) {
        String type = o.optString(QrHelper.TYPE, "");
        String url = o.optString(QrHelper.URL, "");
        switch (type) {
            case QrHelper.TYPE_CREDENTIALS:
            case QrHelper.TYPE_PLI_CONFIG: {
                // Credentials in a QR are never stored; the portal is pre-filled for sign-in.
                String portal = o.optString(QrHelper.PORTAL, "");
                boolean portalRefused = false;
                // Never repoint the portal under a live session: the refresh token is sent to
                // whatever portal is configured, so a config could otherwise collect it. The
                // check and the write are one atomic call so a sign-in cannot land in between.
                if (!portal.isEmpty() && !auth.setPortalUrlUnlessSignedInElsewhere(portal)) {
                    portalRefused = true;
                    portal = "";
                }
                if (QrHelper.TYPE_PLI_CONFIG.equals(type) && !url.isEmpty()) setPliLayerUrlNow(url);
                if (portalRefused) {
                    problem("This config is for a different ArcGIS portal. Sign out first to switch portals.");
                } else {
                    status(auth.isAuthenticated() ? "Portal and team settings applied"
                            : "Portal set to " + portal + ". Open your account to sign in.");
                }
                fireChanged();
                break;
            }
            case QrHelper.TYPE_PLI_ENDPOINT:
                setPliLayerUrlNow(url);
                status("Team set");
                fireChanged();
                break;
            case QrHelper.TYPE_LAYER_CONFIG: {
                boolean isPrivate = o.optBoolean(QrHelper.IS_PRIVATE, false);
                String name = o.optString(QrHelper.NAME, "");
                addLayerByUrlNow(url, isPrivate);
                ArcGISLayer added = find(url);
                if (added != null && !name.isEmpty()) {
                    added.name = name;
                    store.save();
                    fireChanged();
                }
                break;
            }
            default:
                problem("This version cannot read that kind of FeatureLink code: " + type);
        }
    }

    private void applyDisplayConfig(DisplayConfig dc, LayerChooser chooser) throws Exception {
        String compact = dc.toCompactJson().toString();
        if (dc.url == null || dc.url.isEmpty()) {
            // Mode 1: styling only; ask which layer it belongs to.
            List<ArcGISLayer> layers = layersSnapshot();
            if (layers.isEmpty()) {
                problem("Add a layer first, then import the display config again");
                return;
            }
            ArcGISLayer target = chooser == null ? null : chooser.choose("Which layer should get these symbols and labels?", layers);
            if (target == null) return;
            target.displayConfigJson = compact;
            store.save();
            status("Display config applied to " + target.name);
            downloadLayerNow(target);
            return;
        }

        // Only used to pick hint text below; access is enforced by ArcGIS, not by this check.
        boolean signedIn = auth.isAuthenticated();
        ArcGISLayer layer = find(dc.url);
        if (layer == null) {
            layer = fetchLayerInfoWithToken(dc.url);
            if (layer == null) {
                problem("Could not read the layer in that config"
                        + (dc.isPrivate && !signedIn ? " (sign in first: it is private)" : ""));
                return;
            }
            layer.type = dc.isPrivate ? "private" : "public";
            if (dc.name != null && !dc.name.isEmpty()) layer.name = dc.name;
            // The config's interval only seeds a brand-new layer; a user's own choice wins after.
            if (dc.freqInterval > 0) {
                layer.recurrenceInterval = dc.freqInterval;
                layer.recurrenceUnit = dc.freqUnit;
            }
            layer.visible = dc.visible;
            addLayer(layer);
        }
        layer.displayConfigJson = compact;
        store.save();
        status("Applied config for " + layer.name);
        downloadLayerNow(layer);
    }

    /** Same compact JSON ATAK/WinTAK share as a {@code .featurelinkshare} Mission Package. */
    public String buildShareJson(ArcGISLayer layer) {
        return LayerShareHelper.buildShareConfigJson(layer, displayConfigFor(layer));
    }

    /** {"v":1,"type":"layer_config"} QR payload, readable by the ATAK plugin's scanner. */
    public String buildLayerQrPayload(ArcGISLayer layer) throws Exception {
        return QrHelper.buildLayerPayload(layer.name, layer.url, "private".equals(layer.type));
    }

    /** {"v":1,"type":"pli_config"} QR payload so teammates stream PLI to the same layer. */
    public String buildPliQrPayload() throws Exception {
        String url = getPliLayerUrl();
        if (url == null || url.isEmpty()) throw new IllegalStateException("Choose a team first");
        return QrHelper.buildPliPayload(auth.getPortalUrl(), url, "");
    }

    // -------------------------------------------------------------------------
    // PLI
    // -------------------------------------------------------------------------

    public void setPliLayerUrl(String url) {
        submit(() -> {
            setPliLayerUrlNow(url);
            fireChanged();
        });
    }

    private void setPliLayerUrlNow(String url) {
        synchronized (store) {
            String trimmed = url == null ? null : url.trim();
            if (trimmed != null && trimmed.isEmpty()) trimmed = null;
            if (trimmed == null || !trimmed.equals(store.pli().layerUrl)) store.pli().objectId = -1;
            store.pli().layerUrl = trimmed;
        }
        store.save();
        // askForTokenHostIfNeeded() does nothing when signed out (needsHostApproval is false).
        if (url != null && !url.trim().isEmpty()) {
            askForTokenHostIfNeeded(url.trim(), "Your position reports");
        }
    }

    public void setPliAutoSend(boolean enabled) {
        synchronized (store) {
            store.pli().autoSend = enabled;
        }
        store.save();
        reschedulePli();
        if (enabled) sendPliNow();
        fireChanged();
    }

    public void setPliIntervalSeconds(int seconds) {
        synchronized (store) {
            store.pli().intervalSeconds = Math.max(5, seconds);
        }
        store.save();
        reschedulePli();
        fireChanged();
    }

    private synchronized void reschedulePli() {
        if (pliTask != null) pliTask.cancel(false);
        pliTask = null;
        if (executor != null && isPliAutoSend()) {
            long s = getPliIntervalSeconds();
            pliTask = executor.scheduleWithFixedDelay(this::sendPliUpdate, s, s, TimeUnit.SECONDS);
        }
    }

    public void sendPliNow() {
        submit(this::sendPliUpdate);
    }

    /** Stops sending and leaves the last position on the layer, for incident command or a review. */
    public void stopAndKeepPosition() {
        setPliAutoSend(false);
        pliStatus("Sending stopped. Your last position stays on the layer.");
    }

    /** Stops sending and deletes what this computer sent to the current layer. Runs on the same single
     *  thread as the sends, so none can put the row back afterwards. */
    public void stopAndDeletePosition() {
        setPliAutoSend(false);
        submit(() -> {
            String url = getPliLayerUrl();
            if (url == null) {
                pliProblem("Choose a team first");
                return;
            }
            try {
                MapBridge.MapPoint self = map.getSelfPosition();
                if (self == null) throw new java.io.IOException("TAKX has no self position yet");
                int deleted = rest.deletePliFeatures(url, auth.getToken(), self.uid);
                synchronized (store) {
                    store.pli().objectId = -1;
                }
                store.save();
                pliStatus(deleted == 0 ? "This computer has no position on the layer."
                        : "Your position was deleted from the layer.");
            } catch (Exception e) {
                Log.w(TAG, "Deleting the PLI rows failed", e);
                pliProblem("Your position was NOT deleted: " + message(e));
            }
        });
    }

    /** Creates a hosted PLI layer in the user's ArcGIS account and selects it. */
    public void createPliLayer(String name) {
        submit(() -> {
            String token = auth.getToken();
            if (token == null) {
                problem("Sign in to ArcGIS to start a team");
                return;
            }
            status("Creating the team layer. This can take a minute…");
            String url = rest.createPliFeatureService(auth.getPortalUrl(), auth.getUsername(), token, name);
            if (url == null) {
                problem("Could not create the team layer. The TAKX log says why.");
                return;
            }
            setPliLayerUrlNow(url);
            status("Team layer created");
            fireChanged();
        });
    }

    /** Add once, then update the same row on every later send (ATAK's sendPliUpdate()). */
    private void sendPliUpdate() {
        String url = getPliLayerUrl();
        if (url == null) {
            pliProblem("Choose a team first");
            return;
        }
        MapBridge.MapPoint self;
        try {
            self = map.getSelfPosition();
        } catch (Exception e) {
            Log.w(TAG, "Self position unavailable", e);
            self = null;
        }
        if (self == null) {
            pliProblem("No position yet. Set one in TAKX or connect a GPS.");
            return;
        }
        String token = auth.getToken();
        long now = System.currentTimeMillis();
        long stale = now + getPliIntervalSeconds() * 1000L;
        try {
            long objectId;
            synchronized (store) {
                objectId = store.pli().objectId;
            }
            if (objectId < 0) {
                long created = rest.addPliFeature(url, token, self.uid, self.cotType, self.callsign, "",
                        self.remarks, self.how, auth.getUsername(), self.team, self.role,
                        self.lat, self.lon, self.hae, self.ce, self.le, now, now, stale, "");
                if (created < 0) {
                    pliProblem("Your position was not sent. Check that the team's layer allows edits"
                            + (token == null ? ", or sign in." : "."));
                    return;
                }
                synchronized (store) {
                    store.pli().objectId = created;
                }
                store.save();
            } else if (!rest.updatePliFeature(url, token, objectId, self.uid, self.cotType, self.callsign, "",
                    self.remarks, self.how, auth.getUsername(), self.team, self.role,
                    self.lat, self.lon, self.hae, self.ce, self.le, now, now, stale, "")) {
                // Row deleted server-side: start over with a fresh add next time.
                synchronized (store) {
                    store.pli().objectId = -1;
                }
                store.save();
                pliProblem("Your position was no longer on the layer. The next send adds it again.");
                return;
            }
            pliStatus(String.format("Position sent %s UTC (%.5f, %.5f)",
                    java.time.Instant.ofEpochMilli(now).toString().substring(11, 19), self.lat, self.lon));
        } catch (Exception e) {
            pliProblem("Your position was not sent: " + message(e));
        }
    }

    /**
     * Sends the item selected on the TAKX globe to the PLI layer as a one-time snapshot.
     * TAKX's stand-in for ATAK's radial-menu "Send to Feature Layer".
     */
    public void sendSelectedItemToLayer() {
        submit(() -> {
            String url = getPliLayerUrl();
            if (url == null) {
                problem("Choose a team on the My position tab first");
                return;
            }
            MapBridge.MapPoint item = map.getSelectedItem();
            if (item == null) {
                problem("Select a point on the map first");
                return;
            }
            long now = System.currentTimeMillis();
            try {
                long id = rest.addPliFeature(url, auth.getToken(), item.uid, item.cotType, item.callsign, "",
                        item.remarks, item.how, auth.getUsername(), item.team, item.role,
                        item.lat, item.lon, item.hae, item.ce, item.le,
                        now, now, now + 7L * 24 * 60 * 60 * 1000, "");
                if (id >= 0) status("Sent to the team: " + item.callsign);
                else problem("Could not send " + item.callsign + ". Check that the team's layer allows edits.");
            } catch (Exception e) {
                problem("Could not send that item: " + message(e));
            }
        });
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    private ArcGISLayer fetchLayerInfoWithToken(String url) {
        ArcGISLayer layer = rest.fetchLayerInfo(url);
        if (layer == null && auth.isAuthenticated()) {
            // Private layers reject anonymous metadata requests; retry with the token — but only
            // to the signed-in portal or a host the operator approves by name.
            askForTokenHostIfNeeded(url, "add layer");
            String token = auth.holdsCredentialsFor(url) ? auth.getToken() : null;
            if (token != null) {
                try {
                    JSONObject json = rest.fetchJson(rest.layerUrl(url, token), token);
                    if (json != null && !json.has("error")) {
                        layer = new ArcGISLayer(json.optString("name", "Private Layer"), url, "private");
                    }
                } catch (Exception e) {
                    Log.w(TAG, "Layer info with token failed for " + ArcGISRestClient.redact(url), e);
                }
            }
        }
        return layer;
    }

    private void addLayer(ArcGISLayer layer) {
        synchronized (store) {
            store.layers().add(layer);
        }
        store.save();
        fireChanged();
    }

    private ArcGISLayer find(String url) {
        String wanted = normalizeUrl(url);
        synchronized (store) {
            for (ArcGISLayer l : store.layers()) {
                if (normalizeUrl(l.url).equals(wanted)) return l;
            }
        }
        return null;
    }

    static DisplayConfig displayConfigFor(ArcGISLayer layer) {
        if (layer.displayConfigJson == null || layer.displayConfigJson.isEmpty()) return null;
        try {
            JSONObject o = new JSONObject(layer.displayConfigJson);
            o.put("url", layer.url);
            return DisplayConfig.fromJson(o);
        } catch (Exception e) {
            Log.w(TAG, "Ignoring unreadable display config on " + ArcGISRestClient.redact(layer.url), e);
            return null;
        }
    }

    static String normalizeUrl(String url) {
        if (url == null) return "";
        return UrlUtil.ensureLayerIndex(url).toLowerCase();
    }

    public static boolean looksLikeServiceUrl(String url) {
        return UrlUtil.isServiceUrl(url);
    }

    private void submit(Runnable r) {
        ScheduledExecutorService ex;
        synchronized (this) {
            ex = executor;
        }
        if (ex == null) return;
        ex.execute(() -> {
            try {
                r.run();
            } catch (Throwable t) {
                Log.e(TAG, "FeatureLink task failed", t);
                problem("Something went wrong: " + message(t));
            }
        });
    }

    private void pliStatus(String s) {
        lastPliFailed = false;
        lastPliStatus = s;
        fireChanged();
    }

    private void pliProblem(String s) {
        lastPliFailed = true;
        lastPliStatus = s;
        fireChanged();
    }

    private void status(String s) {
        Log.i(TAG, s);
        for (Listener l : listeners) l.onStatus(s);
    }

    private void problem(String s) {
        Log.w(TAG, s);
        for (Listener l : listeners) l.onProblem(s);
    }

    private void fireChanged() {
        for (Listener l : listeners) l.onStateChanged();
    }

    private static String message(Throwable t) {
        return t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName();
    }
}
