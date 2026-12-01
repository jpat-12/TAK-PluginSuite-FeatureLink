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

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * {@link MapBridge} on the TAKX 5.8 plugin API.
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

    public TakxMapBridge(IAppPluginDelegate delegate, IMapObjectManager mapObjectManager) {
        this.delegate = delegate;
        this.mapObjectManager = mapObjectManager;
    }

    @Override
    public String upsertMarker(Marker m) throws Exception {
        GeoPoint point = Double.isNaN(m.hae) ? new GeoPoint(m.lat, m.lon) : new GeoPoint(m.lat, m.lon, m.hae);
        MapObjectSpec spec = MapObjectSpec
                .builder(IMarkerMapObject.MARKER_FAMILY, IMarkerMapObject.MARKER_TYPE, m.uid)
                .uid(m.uid)
                .name(m.label)
                .description(m.remarks)
                .cotType(m.cotType)
                .geoPoint(point)
                .build();

        // Returns the existing object when one with this family/type/unit ID is already on the
        // map, so the same call both creates and refreshes a feature. Only this step failing
        // means the feature is not on the map.
        IMapObject mo = delegate.getOrCreateMapObject(spec);
        if (mo == null) throw new IllegalStateException("TAKX returned no map object");
        keysByUid.put(m.uid, mo.getKey());

        // Each update below is attempted on its own, so one host call that rejects a value
        // (TAKX gives no contract for these on CoT markers) cannot cost the whole marker; the
        // first failure is reported back so the status line can show it.
        Problem problem = new Problem(m.uid);
        problem.attempt("name", () -> { if (!m.label.equals(mo.getName())) mo.setName(m.label); });
        problem.attempt("CoT type", () -> { if (!m.cotType.equals(mo.getCotType())) mo.setCotType(m.cotType); });
        problem.attempt("remarks", () -> {
            if (!java.util.Objects.equals(m.remarks, mo.getRemarks())) {
                mo.setRemarks(m.remarks);
                mo.setDescription(m.remarks);
            }
        });
        problem.attempt("location", () -> {
            GeoPoint current = mo.getLocation();
            if (current == null || !current.sameAs(point)) mo.setLocation(point, false);
        });
        problem.attempt("icon", () -> {
            String previousIcon = iconKeysByUid.get(m.uid);
            String wantedIcon = m.icon == null ? "" : m.iconKey;
            if (!wantedIcon.equals(previousIcon)) {
                if (m.icon != null) mo.setExternalIconImage(m.icon);
                else if (previousIcon != null) mo.resetIconImage();
                iconKeysByUid.put(m.uid, wantedIcon);
            }
        });
        problem.attempt("visibility", () -> { if (mo.isVisible() != m.visible) mo.setVisible(m.visible); });
        return problem.first;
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
                if (first == null) first = step + ": " + e.getClass().getSimpleName()
                        + (e.getMessage() == null ? "" : " " + e.getMessage());
            }
        }
    }

    @Override
    public void removeMarker(String uid) {
        String key = keysByUid.remove(uid);
        iconKeysByUid.remove(uid);
        try {
            // Markers left over from an earlier session (TAKX persists map objects in the
            // project) are not in keysByUid yet; their key is derivable from the uid.
            if (key == null) key = keyFor(uid);
            IMapObject mo = mapObjectManager.getMapObject(key);
            if (mo != null) mapObjectManager.deleteMapObject(mo);
        } catch (Exception e) {
            Log.w(TAG, "Could not remove marker " + uid, e);
        }
    }

    @Override
    public void setMarkerVisible(String uid, boolean visible) {
        try {
            String key = keysByUid.get(uid);
            if (key == null) key = keyFor(uid);
            mapObjectManager.setVisible(key, visible);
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
        String callsign = self.getTitle();
        if (callsign == null || callsign.isEmpty()) callsign = self.getName();
        return new MapPoint(self.getUid(), orDefault(self.getCotType(), "a-f-G-U-C"),
                orDefault(callsign, self.getUid()), "", self.getMetaString("how", "m-g"),
                self.getMetaString("team", ""), self.getMetaString("atakRoleType", ""),
                p.getLatitude(), p.getLongitude(), p.getAltitude(), p.getCE(), p.getLE());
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
