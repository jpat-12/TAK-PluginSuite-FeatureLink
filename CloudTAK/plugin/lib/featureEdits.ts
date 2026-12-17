// "Send edits back to the feature layer" (T-608).
//
// The ATAK plugin offers this from the marker's radial menu. CloudTAK's PluginAPI has no radial
// or context-menu hook a plugin can add to (see the README's port table), so the CloudTAK action
// lives in the plugin panel, next to "Send Item to Feature Layer": it lists this plugin's own
// markers that the operator has moved or renamed since they were downloaded, and writes the
// change to the row each one came from with ArcGIS `applyEdits` (an UPDATE of that ObjectID, not
// a new row).
//
// Scope: point features. Lines and polygons cannot be reshaped in CloudTAK and keep the old
// behaviour. Only the geometry and, when the map label is that attribute verbatim, the callsign
// column are written; every other column is left as it is on the server.

import { getFeatureOrigin, updateFeatureOrigin } from './featureOrigins.ts';
import type { FeatureOrigin } from './featureOrigins.ts';
import type { CotMarker } from './cot.ts';

/** About 1 cm at the equator. A marker re-rendered at the same spot is not an edit. */
const MOVE_EPSILON_DEG = 1e-7;

export interface PendingEdit {
    origin: FeatureOrigin;
    current: CotMarker;
    moved: boolean;
    renamed: boolean;
}

export interface FeatureUpdate {
    geometry: { x: number; y: number; spatialReference: { wkid: number } };
    attributes: Record<string, unknown>;
}

/** What changed between the downloaded row and the marker on the map now. */
export function diffMarker(origin: FeatureOrigin, current: CotMarker): { moved: boolean; renamed: boolean } {
    const moved = Math.abs(origin.lat - current.lat) > MOVE_EPSILON_DEG
        || Math.abs(origin.lon - current.lon) > MOVE_EPSILON_DEG;
    const renamed = Boolean(origin.callsignField) && current.callsign.trim() !== '' && current.callsign !== origin.callsign;
    return { moved, renamed };
}

/**
 * The `applyEdits` update for one edited marker. Always carries the geometry (the update must
 * name a row and a geometry-only update is the common case); adds the callsign column only when
 * it was renamed and that column is known.
 */
export function buildFeatureUpdate(origin: FeatureOrigin, current: CotMarker): FeatureUpdate {
    const attributes: Record<string, unknown> = { [origin.objectIdField]: origin.objectId };
    const { renamed } = diffMarker(origin, current);
    if (renamed && origin.callsignField) attributes[origin.callsignField] = current.callsign;
    return {
        geometry: { x: current.lon, y: current.lat, spatialReference: { wkid: 4326 } },
        attributes,
    };
}

/** This plugin's markers (as rendered now) that differ from what was downloaded. */
export function findPendingEdits(rendered: CotMarker[]): PendingEdit[] {
    const out: PendingEdit[] = [];
    for (const current of rendered) {
        const origin = getFeatureOrigin(current.uid);
        if (!origin) continue;
        const { moved, renamed } = diffMarker(origin, current);
        if (moved || renamed) out.push({ origin, current, moved, renamed });
    }
    return out.sort((a, b) => a.current.callsign.localeCompare(b.current.callsign));
}

export interface SendEditDeps {
    tokenFor(url: string): Promise<string | null>;
    applyUpdate(url: string, token: string | null, feature: FeatureUpdate): Promise<{ ok: boolean; error: string | null }>;
}

/** Writes one edit back. On success the new state becomes the baseline, so it is not re-offered. */
export async function sendFeatureEdit(edit: PendingEdit, deps: SendEditDeps): Promise<{ ok: boolean; message: string }> {
    const { origin, current } = edit;
    try {
        const token = await deps.tokenFor(origin.layerUrl);
        const result = await deps.applyUpdate(origin.layerUrl, token, buildFeatureUpdate(origin, current));
        if (!result.ok) {
            return { ok: false, message: `ArcGIS refused the update: ${result.error ?? 'unknown error'}` };
        }
        updateFeatureOrigin(origin.markerUid, current.lat, current.lon, edit.renamed ? current.callsign : origin.callsign);
        return { ok: true, message: `Updated "${current.callsign}" in its feature layer` };
    } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : 'Update failed' };
    }
}
