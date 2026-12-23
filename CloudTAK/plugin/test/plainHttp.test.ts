// Plain http:// layers (owner decision, 2026-12-23): allowed, sent through CloudTAK's plugin proxy
// when the page itself is https, never carrying the ArcGIS token, and never used for positions.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { arcgisJson } from '../lib/arcgisHttp.ts';
import { canonicalizeLayerUrl, isTokenTrustedHost } from '../lib/arcgisUrl.ts';
import { applyConfigText, PLI_NEEDS_HTTPS } from '../lib/importConfig.ts';
import { store } from '../lib/store.ts';

const ROOT = 'http://gis.example.com:6080/arcgis/rest/services/Hydrants/FeatureServer';
const realFetch = globalThis.fetch;
const FAKE_ARCGIS = 'not-a-real-token';

function stubFetch(status: number, body: unknown): ReturnType<typeof vi.fn> {
    const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
    globalThis.fetch = fn as unknown as typeof fetch;
    return fn;
}

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('CapacitorStorage.token', 'cloudtak-session');
});

afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllGlobals();
});

describe('plain http:// layer URLs', () => {
    it('are accepted and keep their scheme and port', () => {
        expect(canonicalizeLayerUrl(ROOT).url).toBe(`${ROOT}/0`);
        expect(() => canonicalizeLayerUrl('ftp://gis.example.com/FeatureServer/0')).toThrow(/http/);
    });

    it('never get the ArcGIS token, even on the portal host itself', () => {
        expect(isTokenTrustedHost('http://gis.example.com/x', 'https://gis.example.com/portal')).toBe(false);
        expect(isTokenTrustedHost('https://gis.example.com/x', 'https://gis.example.com/portal')).toBe(true);
    });

    it('go through the CloudTAK proxy when CloudTAK is on https', async () => {
        vi.stubGlobal('location', { protocol: 'https:' });
        const fetchMock = stubFetch(200, { status: 200, headers: {}, body: { count: 7 } });
        const json = await arcgisJson<{ count: number }>(`${ROOT}/0/query`, {
            params: { f: 'json' }, token: FAKE_ARCGIS, portalUrl: 'https://gis.example.com/portal',
        });
        expect(json.count).toBe(7);
        const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(path).toBe('/api/proxy');
        expect(JSON.parse(init.body as string)).toMatchObject({ url: `${ROOT}/0/query?f=json`, method: 'GET' });
        expect(init.body as string).not.toContain(FAKE_ARCGIS);
        expect(init.body as string).not.toContain('cloudtak-session');
    });

    it('go straight to the server when CloudTAK itself is on http', async () => {
        vi.stubGlobal('location', { protocol: 'http:' });
        const fetchMock = stubFetch(200, { count: 1 });
        await arcgisJson(`${ROOT}/0/query`);
        expect(fetchMock.mock.calls[0]?.[0]).toBe(`${ROOT}/0/query`);
    });

    it('reads a text body and still reports an ArcGIS error inside it', async () => {
        vi.stubGlobal('location', { protocol: 'https:' });
        stubFetch(200, { status: 200, headers: {}, body: '{"error":{"code":499,"message":"Token Required"}}' });
        await expect(arcgisJson(`${ROOT}/0`)).rejects.toMatchObject({ kind: 'auth' });
    });

    it('tells the operator which CloudTAK setting is missing', async () => {
        vi.stubGlobal('location', { protocol: 'https:' });
        stubFetch(403, { status: 403, message: 'Proxy is disabled' });
        await expect(arcgisJson(`${ROOT}/0`)).rejects.toThrow(/turn on Plugin Proxy.*http:\/\/gis\.example\.com:6080.*Proxy is disabled/);
    });

    it('cannot be used for position reports', async () => {
        const before = store.pliLayerUrl;
        const confirmPli = vi.fn(() => true);
        const result = await applyConfigText(JSON.stringify({ v: 1, type: 'pli_endpoint', url: `${ROOT}/0` }), 'manual', { confirmPli });
        expect(result).toEqual({ ok: false, message: PLI_NEEDS_HTTPS });
        expect(confirmPli).not.toHaveBeenCalled();
        expect(store.pliLayerUrl).toBe(before);
    });
});
