// Where each downloaded marker came from (T-608).
//
// syncLayerMarkers records, per placed point marker, the row it was drawn from (layer URL,
// ObjectID) and what it looked like when placed (position, label). "Send edits back" compares that
// with the marker as it is on the map now and writes any change to that exact row.
//
// In memory only, rebuilt on every download: the record is meaningless once the markers are
// replaced, and persisting ObjectIDs for thousands of features would only bloat localStorage.
// No imports on purpose — cot.ts depends on this, and featureEdits.ts (which needs the REST and
// layer modules) depends on both, so keeping it leaf-level avoids an import cycle.

export interface FeatureOrigin {
    /** The CoT uid this plugin placed the marker under. */
    markerUid: string;
    /** Canonical layer URL (store key). */
    layerUrl: string;
    objectId: number;
    objectIdField: string;
    /** Position and label as placed. */
    lat: number;
    lon: number;
    callsign: string;
    /** Attribute the label came from, when the label is that attribute verbatim; else undefined. */
    callsignField?: string;
}

const origins = new Map<string, FeatureOrigin>();
const byLayer = new Map<string, Set<string>>();

/** Replaces everything recorded for `layerUrl` with `entries` (one download = one snapshot). */
export function recordFeatureOrigins(layerUrl: string, entries: FeatureOrigin[]): void {
    forgetLayerOrigins(layerUrl);
    const uids = new Set<string>();
    for (const e of entries) {
        origins.set(e.markerUid, e);
        uids.add(e.markerUid);
    }
    byLayer.set(layerUrl, uids);
}

export function forgetLayerOrigins(layerUrl: string): void {
    for (const uid of byLayer.get(layerUrl) ?? []) origins.delete(uid);
    byLayer.delete(layerUrl);
}

export function getFeatureOrigin(markerUid: string): FeatureOrigin | undefined {
    return origins.get(markerUid);
}

/** After a successful write-back the server row matches the map, so that becomes the baseline. */
export function updateFeatureOrigin(markerUid: string, lat: number, lon: number, callsign: string): void {
    const o = origins.get(markerUid);
    if (o) origins.set(markerUid, { ...o, lat, lon, callsign });
}

/** Test hook. */
export function clearFeatureOrigins(): void {
    origins.clear();
    byLayer.clear();
}
