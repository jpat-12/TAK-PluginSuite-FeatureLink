// T-608: send an edited feature back to the row it came from.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { FakeArcGIS, LAYER_0, layerMeta, pointFeature, WGS84 } from './fixtures.ts';
import { recordFeatureOrigins, getFeatureOrigin, clearFeatureOrigins } from '../lib/featureOrigins.ts';
import type { FeatureOrigin } from '../lib/featureOrigins.ts';
import { diffMarker, buildFeatureUpdate, findPendingEdits, sendFeatureEdit } from '../lib/featureEdits.ts';
import type { CotMarker } from '../lib/cot.ts';

const realFetch = globalThis.fetch;

function origin(overrides: Partial<FeatureOrigin> = {}): FeatureOrigin {
    return {
        markerUid: 'fl-1-x-FL-oid-7', layerUrl: LAYER_0, objectId: 7, objectIdField: 'OBJECTID',
        lat: 34, lon: -117, callsign: 'Engine 7', callsignField: 'tak_callsign', ...overrides,
    };
}

function marker(o: FeatureOrigin, overrides: Partial<CotMarker> = {}): CotMarker {
    return { uid: o.markerUid, callsign: o.callsign, lat: o.lat, lon: o.lon, cotType: 'a-u-G', ...overrides };
}

beforeEach(() => { clearFeatureOrigins(); localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { globalThis.fetch = realFetch; });

describe('detecting an edit', () => {
    it('a marker exactly where it was downloaded is not an edit', () => {
        const o = origin();
        expect(diffMarker(o, marker(o))).toEqual({ moved: false, renamed: false });
    });

    it('a move and a rename are both seen', () => {
        const o = origin();
        expect(diffMarker(o, marker(o, { lat: 34.001 }))).toEqual({ moved: true, renamed: false });
        expect(diffMarker(o, marker(o, { callsign: 'Engine 7B' }))).toEqual({ moved: false, renamed: true });
    });

    it('a rename is not offered when the label is not a single column', () => {
        const o = origin({ callsignField: undefined });
        expect(diffMarker(o, marker(o, { callsign: 'Something else' })).renamed).toBe(false);
    });

    it('lists only this plugin\'s markers that changed', () => {
        const a = origin({ markerUid: 'fl-a' });
        const b = origin({ markerUid: 'fl-b', objectId: 8 });
        recordFeatureOrigins(LAYER_0, [a, b]);
        const edits = findPendingEdits([
            marker(a),                                   // unchanged
            marker(b, { lon: -117.5 }),                  // moved
            { uid: 'someone-else', callsign: 'X', lat: 0, lon: 0, cotType: 'a-f-G' }, // not ours
        ]);
        expect(edits.map(e => e.origin.markerUid)).toEqual(['fl-b']);
    });

    it('a re-download replaces the layer\'s origins; removing the layer forgets them', () => {
        recordFeatureOrigins(LAYER_0, [origin({ markerUid: 'fl-a' })]);
        recordFeatureOrigins(LAYER_0, [origin({ markerUid: 'fl-b' })]);
        expect(getFeatureOrigin('fl-a')).toBeUndefined();
        expect(getFeatureOrigin('fl-b')).toBeDefined();
    });
});

describe('the update sent to ArcGIS', () => {
    it('a move updates only the geometry of that ObjectID', () => {
        const o = origin();
        expect(buildFeatureUpdate(o, marker(o, { lat: 35, lon: -118 }))).toEqual({
            geometry: { x: -118, y: 35, spatialReference: { wkid: 4326 } },
            attributes: { OBJECTID: 7 },
        });
    });

    it('a rename also writes the callsign column the label came from', () => {
        const o = origin({ callsignField: 'UNIT_NAME', objectIdField: 'FID' });
        expect(buildFeatureUpdate(o, marker(o, { callsign: 'Engine 7B' })).attributes).toEqual({ FID: 7, UNIT_NAME: 'Engine 7B' });
    });

    it('success makes the new state the baseline, so the edit is not offered again', async () => {
        const o = origin();
        recordFeatureOrigins(LAYER_0, [o]);
        const moved = marker(o, { lat: 35 });
        const [edit] = findPendingEdits([moved]);
        const applyUpdate = vi.fn(async () => ({ ok: true, error: null }));
        const result = await sendFeatureEdit(edit!, { tokenFor: async () => 'tok', applyUpdate });
        expect(result.ok).toBe(true);
        expect(applyUpdate).toHaveBeenCalledWith(LAYER_0, 'tok', expect.objectContaining({ attributes: { OBJECTID: 7 } }));
        expect(findPendingEdits([moved])).toEqual([]);
    });

    it('a refusal is reported with ArcGIS\'s reason and the edit stays pending', async () => {
        const o = origin();
        recordFeatureOrigins(LAYER_0, [o]);
        const moved = marker(o, { lat: 35 });
        const [edit] = findPendingEdits([moved]);
        const result = await sendFeatureEdit(edit!, {
            tokenFor: async () => null,
            applyUpdate: async () => ({ ok: false, error: 'Update not supported on this layer' }),
        });
        expect(result).toEqual({ ok: false, message: 'ArcGIS refused the update: Update not supported on this layer' });
        expect(findPendingEdits([moved])).toHaveLength(1);
    });
});

describe('REST: download keeps row identity, applyFeatureUpdate posts an update', () => {
    it('downloaded features carry their ObjectID and the callsign column', async () => {
        const fake = new FakeArcGIS();
        fake.route(u => (u.pathname.endsWith('/0') && !u.pathname.includes('query')) ? { body: layerMeta({ objectIdField: 'FID' }) } : null);
        fake.route(u => u.pathname.endsWith('/query') ? {
            body: { features: [{ attributes: { FID: 12, UNIT: 'Medic 3' }, geometry: { x: -117, y: 34 } }], exceededTransferLimit: false, spatialReference: WGS84 },
        } : null);
        fake.install();
        const rest = await import('../lib/arcgisRest.ts');
        rest.invalidateLayerMeta();
        const { features } = await rest.downloadLayerAsCoT(LAYER_0, null, { uidFields: [], typeFields: [], callsignFields: ['UNIT'], remarksFields: [] });
        expect(features[0]).toMatchObject({ objectId: 12, objectIdField: 'FID', callsignField: 'UNIT', callsign: 'Medic 3' });
    });

    it('applyFeatureUpdate sends one `updates` entry to applyEdits, token in the header', async () => {
        const fake = new FakeArcGIS();
        fake.route(u => u.pathname.endsWith('/applyEdits') ? { body: { updateResults: [{ success: true, objectId: 7 }] } } : null);
        fake.install();
        const rest = await import('../lib/arcgisRest.ts');
        const feature = { geometry: { x: 1, y: 2, spatialReference: { wkid: 4326 } }, attributes: { OBJECTID: 7 } };
        const result = await rest.applyFeatureUpdate(LAYER_0, 'secret-token', feature);
        expect(result.ok).toBe(true);
        const call = fake.calls.find(c => c.url.includes('/applyEdits'));
        expect(call?.url).not.toContain('secret-token');
        const body = new URLSearchParams(String(call?.init?.body));
        expect(JSON.parse(body.get('updates') ?? '[]')).toEqual([feature]);
        expect(body.has('adds')).toBe(false);
    });

    it('a point download records where each marker came from', async () => {
        const fake = new FakeArcGIS();
        fake.route(u => (u.pathname.endsWith('/0') && !u.pathname.includes('query')) ? { body: layerMeta() } : null);
        fake.route(u => u.pathname.endsWith('/query') ? {
            body: { features: [pointFeature(5, -117, 34, { tak_callsign: 'Hydrant 5' })], exceededTransferLimit: false, spatialReference: WGS84 },
        } : null);
        fake.install();
        const rest = await import('../lib/arcgisRest.ts');
        rest.invalidateLayerMeta();
        const cot = await import('../lib/cot.ts');
        await cot.initCot();
        const { features } = await rest.downloadLayerAsCoT(LAYER_0, null);
        await cot.syncLayerMarkers(LAYER_0, features, true, null);
        const uid = (await import('../lib/store.ts')).store.layerMarkerUids[LAYER_0]?.[0] as string;
        expect(getFeatureOrigin(uid)).toMatchObject({ objectId: 5, callsign: 'Hydrant 5', callsignField: 'tak_callsign', lat: 34, lon: -117 });

        await cot.removeLayerMarkers(LAYER_0);
        expect(getFeatureOrigin(uid)).toBeUndefined();
    });
});
