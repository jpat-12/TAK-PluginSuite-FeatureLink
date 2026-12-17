package com.featurelink.takx.config;

import com.featurelink.takx.arcgis.ArcGISLayer;
import com.featurelink.takx.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Persists FeatureLink state as two JSON files in the user's profile
 * ({@code ~/.takx/FeatureLink/} by default):
 *
 * <ul>
 *   <li>{@code settings.json} — layers, PLI settings, removed "My ArcGIS" layer URLs.</li>
 *   <li>{@code auth.json} — portal URL, OAuth client ID, username and refresh token. Kept in a
 *       separate file restricted to the current user (POSIX permissions where supported; on
 *       Windows it inherits the user-profile ACL). It never holds a password or access token.</li>
 * </ul>
 *
 * <p>Deliberately per-user rather than in TAKX's per-project plugin state ({@code store()} /
 * {@code restore()}), so a sign-in and layer list survive switching TAKX projects — the same
 * scope ATAK's SharedPreferences and WinTAK's {@code %AppData%} settings have.
 */
public final class SettingsStore {

    private static final String TAG = "SettingsStore";

    /** Mutable auth fields; call {@link #saveAuth()} after changing them. */
    public static final class AuthState {
        public String portalUrl;
        public String clientId;
        public String username;
        public String refreshToken;
        /** Hosts outside the signed-in portal that the operator explicitly allowed to receive
         *  the ArcGIS token (lower-case). Cleared on sign-out. */
        public final Set<String> approvedTokenHosts = new LinkedHashSet<>();
    }

    /** Mutable PLI fields; call {@link #save()} after changing them. */
    public static final class PliState {
        public String layerUrl;
        public long objectId = -1;
        public boolean autoSend;
        public int intervalSeconds = 30;
    }

    private final Path dir;
    private final List<ArcGISLayer> layers = new ArrayList<>();
    private final Set<String> excludedPrivateUrls = new LinkedHashSet<>();
    private final PliState pli = new PliState();
    private final AuthState auth = new AuthState();

    public SettingsStore(Path dir) {
        this.dir = dir;
    }

    public static Path defaultDirectory() {
        return Path.of(System.getProperty("user.home"), ".takx", "FeatureLink");
    }

    public Path getDirectory() { return dir; }

    public synchronized List<ArcGISLayer> layers() { return layers; }
    public synchronized Set<String> excludedPrivateUrls() { return excludedPrivateUrls; }
    public synchronized PliState pli() { return pli; }
    public synchronized AuthState auth() { return auth; }

    public synchronized void load() {
        layers.clear();
        excludedPrivateUrls.clear();
        try {
            JSONObject s = readJson(dir.resolve("settings.json"));
            if (s != null) {
                JSONArray arr = s.optJSONArray("layers");
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject o = arr.optJSONObject(i);
                        if (o != null) layers.add(ArcGISLayer.fromJson(o));
                    }
                }
                JSONArray ex = s.optJSONArray("excludedPrivateUrls");
                if (ex != null) for (int i = 0; i < ex.length(); i++) excludedPrivateUrls.add(ex.optString(i));
                JSONObject p = s.optJSONObject("pli");
                if (p != null) {
                    pli.layerUrl = p.has("layerUrl") && !p.isNull("layerUrl") ? p.optString("layerUrl") : null;
                    pli.objectId = p.optLong("objectId", -1);
                    pli.autoSend = p.optBoolean("autoSend", false);
                    pli.intervalSeconds = Math.max(5, p.optInt("intervalSeconds", 30));
                }
            }
            JSONObject a = readJson(dir.resolve("auth.json"));
            if (a != null) {
                auth.portalUrl = optNullable(a, "portalUrl");
                auth.clientId = optNullable(a, "clientId");
                auth.username = optNullable(a, "username");
                auth.refreshToken = optNullable(a, "refreshToken");
                auth.approvedTokenHosts.clear();
                JSONArray hosts = a.optJSONArray("approvedTokenHosts");
                if (hosts != null) {
                    for (int i = 0; i < hosts.length() && i < 100; i++) {
                        String h = hosts.optString(i, "").trim().toLowerCase(java.util.Locale.ROOT);
                        if (!h.isEmpty()) auth.approvedTokenHosts.add(h);
                    }
                }
            }
        } catch (Exception e) {
            Log.e(TAG, "Failed to load settings from " + dir, e);
        }
    }

    public synchronized void save() {
        try {
            JSONArray arr = new JSONArray();
            for (ArcGISLayer l : layers) arr.put(l.toJson());
            JSONObject p = new JSONObject()
                    .put("layerUrl", pli.layerUrl == null ? JSONObject.NULL : pli.layerUrl)
                    .put("objectId", pli.objectId)
                    .put("autoSend", pli.autoSend)
                    .put("intervalSeconds", pli.intervalSeconds);
            JSONObject s = new JSONObject()
                    .put("version", 1)
                    .put("layers", arr)
                    .put("excludedPrivateUrls", new JSONArray(excludedPrivateUrls))
                    .put("pli", p);
            writeAtomically(dir.resolve("settings.json"), s.toString(2), false);
        } catch (Exception e) {
            Log.e(TAG, "Failed to save settings", e);
        }
    }

    public synchronized void saveAuth() {
        try {
            JSONObject a = new JSONObject()
                    .put("portalUrl", nullable(auth.portalUrl))
                    .put("clientId", nullable(auth.clientId))
                    .put("username", nullable(auth.username))
                    .put("refreshToken", nullable(auth.refreshToken))
                    .put("approvedTokenHosts", new JSONArray(auth.approvedTokenHosts));
            writeAtomically(dir.resolve("auth.json"), a.toString(2), true);
        } catch (Exception e) {
            Log.e(TAG, "Failed to save sign-in state", e);
        }
    }

    private static Object nullable(String s) { return s == null ? JSONObject.NULL : s; }

    private static String optNullable(JSONObject o, String key) {
        return o.has(key) && !o.isNull(key) ? o.optString(key) : null;
    }

    private static JSONObject readJson(Path file) throws IOException {
        if (!Files.isRegularFile(file)) return null;
        String text = Files.readString(file, StandardCharsets.UTF_8);
        if (text.isBlank()) return null;
        try {
            return new JSONObject(text);
        } catch (Exception corrupt) {
            Log.w(TAG, "Ignoring unreadable " + file, corrupt);
            return null;
        }
    }

    private void writeAtomically(Path file, String content, boolean privateFile) throws IOException {
        Files.createDirectories(dir);
        Path tmp = Files.createTempFile(dir, file.getFileName().toString(), ".tmp");
        if (privateFile) restrictToOwner(tmp);
        Files.writeString(tmp, content, StandardCharsets.UTF_8);
        try {
            Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (AtomicMoveNotSupportedException e) {
            Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING);
        }
        if (privateFile) restrictToOwner(file);
    }

    private static void restrictToOwner(Path file) {
        try {
            Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-------"));
        } catch (UnsupportedOperationException | IOException ignored) {
            // Windows: the file lives under the user's profile, whose ACL already limits access.
        }
    }
}
