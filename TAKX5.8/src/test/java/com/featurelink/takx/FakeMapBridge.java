package com.featurelink.takx;

import com.featurelink.takx.map.MapBridge;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** Records what the controller puts on the "map". */
final class FakeMapBridge implements MapBridge {
    final Map<String, Marker> markers = new ConcurrentHashMap<>();
    final Map<String, Boolean> visibility = new ConcurrentHashMap<>();
    volatile MapPoint self;
    volatile MapPoint selected;

    volatile String upsertWarning;
    @Override public String upsertMarker(Marker m) { markers.put(m.uid, m); visibility.put(m.uid, m.visible); return upsertWarning; }
    @Override public void removeMarker(String uid) { markers.remove(uid); visibility.remove(uid); }
    @Override public void setMarkerVisible(String uid, boolean visible) { visibility.put(uid, visible); }
    @Override public MapPoint getSelfPosition() { return self; }
    @Override public MapPoint getSelectedItem() { return selected; }
    @Override public void goTo(double lat, double lon) { }
}
