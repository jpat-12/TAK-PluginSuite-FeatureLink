import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeArcGIS, LAYER_0 } from './fixtures.ts';
import * as auth from '../lib/arcgisAuth.ts';
import { deleteMyPositions } from '../lib/scheduler.ts';
import { setPliLayerUrl, store } from '../lib/store.ts';

const realFetch = globalThis.fetch;
let answer: unknown;
let arcgis: FakeArcGIS;

beforeEach(() => {
    vi.spyOn(auth, 'getToken').mockResolvedValue('t');
    vi.spyOn(auth, 'getUsername').mockReturnValue("o'brien");
    arcgis = new FakeArcGIS().route(url => url.pathname.endsWith('/deleteFeatures') ? { body: answer } : null);
    arcgis.install();
    setPliLayerUrl(LAYER_0);
    store.pliObjectId = 42;
    store.pliAutoSend = true;
});
afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });

describe('deleteMyPositions', () => {
    it('stops sending and deletes only this browser\'s rows', async () => {
        answer = { deleteResults: [{ objectId: 42, success: true }] };
        expect(await deleteMyPositions()).toBe(1);
        expect(store.pliAutoSend).toBe(false);
        expect(store.pliObjectId).toBe(-1);
        const form = new URLSearchParams(String(arcgis.calls[0]?.init?.body));
        expect(form.get('where')).toMatch(/^uid = 'cloudtak-self-o''brien-.+'$/);
    });

    it('reports a refusal and remembers the row', async () => {
        answer = { deleteResults: [{ objectId: 42, success: false, error: { description: 'Delete is not allowed' } }] };
        await expect(deleteMyPositions()).rejects.toThrow('Delete is not allowed');
        expect(store.pliObjectId).toBe(42);
    });
});
