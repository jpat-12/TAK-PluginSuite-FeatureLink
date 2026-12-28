package com.featurelink.takx.map;

import com.featurelink.takx.util.Log;

import gov.tak.api.maps.PointMapItem;
import gov.tak.api.maps.coords.GeoPoint;
import gov.takx.api.globe.IGlobeDelegate;
import gov.takx.api.mapobject.IMapObject;
import gov.takx.api.mapobject.IMapObjectManager;
import gov.takx.api.mapobject.IMarkerMapObject;
import gov.takx.api.mapobject.MapObjectSpec;
import gov.takx.api.plugin.app.IAppPluginDelegate;
import gov.takx.platform.preferences.PreferenceEntry;

import gov.tak.api.cot.ICotEventReceiver;
import gov.tak.api.cot.importer.ImportResult;
import gov.tak.platform.cot.importer.CotImportHelper;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * {@link MapBridge} on the TAKX 5.8 plugin API.
 *
 * <p>Markers are placed by importing a CoT event for each feature through TAKX's own CoT
 * importer ({@link CotImportHelper}), the same path network CoT takes; creating the map object
 * directly from a spec is the fallback when the importer is unavailable or refuses the event.
 *
 * <p>Feature markers are ordinary CoT markers ({@link IMarkerMapObject#MARKER_FAMILY} /
 * {@link IMarkerMapObject#MARKER_TYPE}) created through {@link MapObjectSpec} and
 * {@code IAppPluginDelegate.getOrCreateMapObject}, keyed by the feature's CoT UID, so they get
 * the standard MIL-STD-2525 icon for their CoT type, show up in TAKX's explorer, and can be
 * sent on like any other marker. When a display config styles the layer, the marker's icon is
 * replaced with the rendered shape via {@link IMapObject#setExternalIconImage}.
 */
public final class TakxMapBridge implements MapBridge {

    private static final String TAG = "TakxMapBridge";

    private final IAppPluginDelegate delegate;
    private final IMapObjectManager mapObjectManager;

    /** uid → map object key, for markers this plugin created. */
    private final Map<String, String> keysByUid = new ConcurrentHashMap<>();
    /** uid → last icon key applied, so unchanged icons are not re-internalized every refresh. */
    private final Map<String, String> iconKeysByUid = new ConcurrentHashMap<>();
    /** uid → {@link CotXml#signature} of the last imported event. */
    private final Map<String, String> signaturesByUid = new ConcurrentHashMap<>();

    private static final long IMPORT_TIMEOUT_S = 10;

    /** TAKX's CoT importer, or null when it is not available (then markers are created directly). */
    private final CotImportHelper cotImporter;

    public TakxMapBridge(IAppPluginDelegate delegate, IMapObjectManager mapObjectManager,
            ICotEventReceiver cotEventReceiver) {
        this.delegate = delegate;
        this.mapObjectManager = mapObjectManager;
        CotImportHelper importer = null;
        if (cotEventReceiver != null) {
            try {
                importer = new CotImportHelper(cotEventReceiver);
            } catch (RuntimeException | LinkageError e) {
                Log.w(TAG, "CoT importer unavailable, creating markers directly: " + describe(e));
            }
        }
        this.cotImporter = importer;
    }

    @Override
    public String upsertMarker(Marker m) throws Exception {
        IMapObject mo = null;
        boolean imported = false;
        String importError = null;
        if (cotImporter != null) {
            try {
                mo = importAsCot(m);
                imported = true;
            } catch (Exception | LinkageError e) {
                importError = describe(e);
                Log.w(TAG, "CoT import of " + m.uid + " failed: " + importError);
            }
        }
        if (mo == null) {
            try {
                mo = createDirect(m);
            } catch (RuntimeException | LinkageError e) {
                String direct = describe(e);
                Log.w(TAG, "Could not create " + m.uid + ": " + direct);
                throw new IllegalStateException(importError == null ? direct
                        : "CoT import: " + importError + "; direct create: " + direct, e);
            }
        }
        keysByUid.put(m.uid, mo.getKey());
        final IMapObject target = mo;

        // Each update below is attempted on its own, so one host call that rejects a value
        // (TAKX gives no contract for these on CoT markers) cannot cost the whole marker; the
        // first failure is reported back so the status line can show it.
        Problem problem = new Problem(m.uid);
        if (!imported) {
            // An imported event already carried the name, type, remarks and position.
            GeoPoint point = pointOf(m);
            problem.attempt("name", () -> { if (!m.label.equals(target.getName())) target.setName(m.label); });
            problem.attempt("CoT type", () -> { if (!m.cotType.equals(target.getCotType())) target.setCotType(m.cotType); });
            problem.attempt("remarks", () -> {
                if (!java.util.Objects.equals(m.remarks, target.getRemarks())) {
                    target.setRemarks(m.remarks);
                    target.setDescription(m.remarks);
                }
            });
            problem.attempt("location", () -> {
                GeoPoint current = target.getLocation();
                if (current == null || !current.sameAs(point)) target.setLocation(point, false);
            });
        }
        if (imported && m.remarks != null && m.remarks.indexOf('\n') >= 0) {
            // TAKX's import runs the lines of the remarks together.
            problem.attempt("remarks", () -> {
                if (!m.remarks.equals(target.getRemarks())) target.setRemarks(m.remarks);
            });
        }
        problem.attempt("icon", () -> {
            String previousIcon = iconKeysByUid.get(m.uid);
            String wantedIcon = m.icon == null ? "" : m.iconKey;
            if (!wantedIcon.equals(previousIcon)) {
                if (m.icon != null) target.setExternalIconImage(m.icon);
                else if (previousIcon != null) target.resetIconImage();
                iconKeysByUid.put(m.uid, wantedIcon);
            }
        });
        problem.attempt("visibility", () -> { if (target.isVisible() != m.visible) target.setVisible(m.visible); });
        return problem.first;
    }

    /**
     * Places or updates the marker by importing it as a CoT event, which is how TAKX itself
     * makes markers from network traffic. Skips the import when nothing in the event changed.
     */
    private IMapObject importAsCot(Marker m) throws Exception {
        String signature = CotXml.signature(m);
        if (signature.equals(signaturesByUid.get(m.uid))) {
            IMapObject existing = find(m.uid);
            if (existing != null) return existing;
        }
        ImportResult result = cotImporter.parseAndImportCot(CotXml.marker(m, System.currentTimeMillis()))
                .get(IMPORT_TIMEOUT_S, TimeUnit.SECONDS);
        if (result != ImportResult.SUCCESS) {
            throw new IllegalStateException("TAKX answered " + result + " for type " + m.cotType);
        }
        IMapObject mo = null;
        for (int i = 0; i < 5 && mo == null; i++) {
            mo = find(m.uid);
            if (mo == null) Thread.sleep(100);
        }
        if (mo == null) throw new IllegalStateException("imported, but no marker with that UID appeared");
        signaturesByUid.put(m.uid, signature);
        // A re-import can put the CoT-type icon back, so the custom icon is applied again.
        iconKeysByUid.remove(m.uid);
        return mo;
    }

    /** The plain API route: build a CoT marker map object directly from a spec. */
    private IMapObject createDirect(Marker m) {
        MapObjectSpec spec = MapObjectSpec
                .builder(IMarkerMapObject.MARKER_FAMILY, IMarkerMapObject.MARKER_TYPE, m.uid)
                .uid(m.uid)
                .name(m.label)
                .description(m.remarks)
                .cotType(m.cotType)
                .geoPoint(pointOf(m))
                .build();
        // Returns the existing object when one with this family/type/unit ID is already on the map.
        IMapObject mo = delegate.getOrCreateMapObject(spec);
        if (mo == null) throw new IllegalStateException("TAKX returned no map object");
        return mo;
    }

    /** The marker with this CoT UID, whichever route created it, or null. */
    private IMapObject find(String uid) {
        String key = keysByUid.get(uid);
        try {
            IMapObject mo = mapObjectManager.getMapObject(key != null ? key : keyFor(uid));
            if (mo != null) return mo;
        } catch (RuntimeException | LinkageError e) {
            Log.w(TAG, "Key lookup for " + uid + " failed: " + describe(e));
        }
        for (IMapObject mo : mapObjectManager.getMapObjects()) {
            if (uid.equals(mo.getUid())) return mo;
        }
        return null;
    }

    private static GeoPoint pointOf(Marker m) {
        return Double.isNaN(m.hae) ? new GeoPoint(m.lat, m.lon) : new GeoPoint(m.lat, m.lon, m.hae);
    }

    /** "Type: message", followed by up to two underlying causes, which is where TAKX puts the reason. */
    static String describe(Throwable e) {
        StringBuilder sb = new StringBuilder();
        Throwable t = e;
        for (int depth = 0; t != null && depth < 3; depth++) {
            if (depth > 0) sb.append(" <- ");
            sb.append(t.getClass().getSimpleName());
            if (t.getMessage() != null) sb.append(": ").append(t.getMessage());
            Throwable next = t.getCause();
            if (next == t) break;
            t = next;
        }
        String s = sb.toString().replaceAll("\\R", " ");
        return s.length() > 400 ? s.substring(0, 400) + "..." : s;
    }

    /** Collects the first failing update step for one marker, logging every failure. */
    private static final class Problem {
        private final String uid;
        String first;

        Problem(String uid) { this.uid = uid; }

        void attempt(String step, Runnable r) {
            try {
                r.run();
            } catch (RuntimeException | LinkageError e) {
                Log.w(TAG, "Marker " + uid + ": setting " + step + " failed", e);
                if (first == null) first = step + ": " + describe(e);
            }
        }
    }

    @Override
    public void removeMarker(String uid) {
        iconKeysByUid.remove(uid);
        signaturesByUid.remove(uid);
        try {
            // Also finds markers left over from an earlier session (TAKX persists map objects
            // in the project), which are not in keysByUid yet.
            IMapObject mo = find(uid);
            keysByUid.remove(uid);
            if (mo != null) mapObjectManager.deleteMapObject(mo);
        } catch (Exception e) {
            Log.w(TAG, "Could not remove marker " + uid, e);
        }
    }

    @Override
    public void setMarkerVisible(String uid, boolean visible) {
        try {
            IMapObject mo = find(uid);
            if (mo != null) mapObjectManager.setVisible(mo.getKey(), visible);
        } catch (Exception e) {
            Log.w(TAG, "Could not change visibility of " + uid, e);
        }
    }

    @Override
    public MapPoint getSelfPosition() {
        PointMapItem self = mapObjectManager.getSelfMarker();
        if (self == null) return null;
        GeoPoint p = self.getPoint();
        if (p == null || !p.isValid()) return null;
        // The marker itself is called "Self Location Marker", has the type "self" and knows no
        // team. What TAKX tells other TAK users about this computer is in its preferences.
        String type = self.getCotType();
        return new MapPoint(self.getUid(), type != null && type.startsWith("a-") ? type : "a-f-G-U-C",
                orDefault(preference(PreferenceEntry.CALL_SIGN), self.getUid()), "", self.getMetaString("how", "m-g"),
                preference(PreferenceEntry.SA_REPORTING_TEAM), preference(PreferenceEntry.SA_REPORTING_ROLE),
                p.getLatitude(), p.getLongitude(), p.getAltitude(), p.getCE(), p.getLE());
    }

    private static String preference(PreferenceEntry entry) {
        return orDefault(entry.getStringValue(), "");
    }

    @Override
    public MapPoint getSelectedItem() {
        IMapObject mo = mapObjectManager.getSelectedMapObject();
        if (mo == null || !mo.hasLocation()) return null;
        GeoPoint p = mo.getLocation();
        String callsign = mo.getMetaString("callsign", mo.getName());
        return new MapPoint(mo.getUid(), orDefault(mo.getCotType(), "a-u-G"),
                orDefault(callsign, mo.getUid()), orDefault(mo.getRemarks(), ""),
                mo.getMetaString("how", "h-g-i-g-o"), mo.getMetaString("team", ""),
                mo.getMetaString("atakRoleType", ""),
                p.getLatitude(), p.getLongitude(), p.getAltitude(), p.getCE(), p.getLE());
    }

    @Override
    public void goTo(double lat, double lon) {
        IGlobeDelegate globe = delegate.getGlobeManager().getLastFocusedGlobe();
        if (globe == null) globe = delegate.getGlobeManager().getPrimaryGlobeDelegate();
        globe.goTo(lat, lon);
    }

    /** Removes every marker this bridge created (plugin stop). */
    public void removeAll() {
        for (String uid : keysByUid.keySet().toArray(new String[0])) removeMarker(uid);
    }

    private static String keyFor(String uid) {
        return MapObjectSpec.builder(IMarkerMapObject.MARKER_FAMILY, IMarkerMapObject.MARKER_TYPE, uid)
                .build().getKey();
    }

    private static String orDefault(String s, String fallback) {
        return s == null || s.isEmpty() ? fallback : s;
    }
}
