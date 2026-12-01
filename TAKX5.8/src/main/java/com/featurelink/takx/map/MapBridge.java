package com.featurelink.takx.map;

import java.awt.image.BufferedImage;

/**
 * Everything FeatureLink needs from the host map, kept behind an interface so the controller
 * logic (ported from ATAK/WinTAK) has no compile-time dependency on TAKX classes and can be
 * unit tested. {@link TakxMapBridge} is the real TAKX implementation.
 */
public interface MapBridge {

    /** One feature marker to place or update on the map. */
    final class Marker {
        public final String uid;
        public final String cotType;
        public final String label;
        public final String remarks;
        public final double lat, lon, hae;
        /** Custom icon (rendered from the layer's display config), or null for the CoT-type icon. */
        public final BufferedImage icon;
        /** Changes whenever {@link #icon} would render differently; lets the bridge skip re-uploads. */
        public final String iconKey;
        public final boolean visible;

        public Marker(String uid, String cotType, String label, String remarks,
                double lat, double lon, double hae, BufferedImage icon, String iconKey, boolean visible) {
            this.uid = uid;
            this.cotType = cotType;
            this.label = label;
            this.remarks = remarks;
            this.lat = lat;
            this.lon = lon;
            this.hae = hae;
            this.icon = icon;
            this.iconKey = iconKey;
            this.visible = visible;
        }
    }

    /** A point item on the map (self marker or the user's selection). */
    final class MapPoint {
        public final String uid, cotType, callsign, remarks, how, team, role;
        public final double lat, lon, hae, ce, le;

        public MapPoint(String uid, String cotType, String callsign, String remarks, String how,
                String team, String role, double lat, double lon, double hae, double ce, double le) {
            this.uid = uid;
            this.cotType = cotType;
            this.callsign = callsign;
            this.remarks = remarks;
            this.how = how;
            this.team = team;
            this.role = role;
            this.lat = lat;
            this.lon = lon;
            this.hae = hae;
            this.ce = ce;
            this.le = le;
        }
    }

    /**
     * Creates the marker, or updates it in place if one with this uid already exists.
     *
     * @return null when every step worked, otherwise a short description of the first step that
     *         failed after the marker was created (it is on the map, but e.g. without its icon)
     * @throws Exception when the marker could not be created at all
     */
    String upsertMarker(Marker marker) throws Exception;

    void removeMarker(String uid);

    void setMarkerVisible(String uid, boolean visible);

    /** This TAKX instance's own position, or null when there is no location yet. */
    MapPoint getSelfPosition();

    /** The map item the user currently has selected, or null. */
    MapPoint getSelectedItem();

    /** Centers the globe on the given point. */
    void goTo(double lat, double lon);
}
