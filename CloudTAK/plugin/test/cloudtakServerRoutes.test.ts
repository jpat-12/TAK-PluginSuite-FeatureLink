// The CloudTAK server routes this plugin depends on, and how it registers its own panel route.
//
// The plugin ships no server code of its own; it calls CloudTAK's API from the browser:
//   GET  /api/import?limit=50&sort=created&order=desc   list recent imports (auto-ingest poll)
//   GET  /api/import/:id/raw                            download one uploaded package
//   GET/DELETE/POST /api/iconset…                       iconset registration (iconsetRegistration.test.ts)
// and it registers one panel route ('featurelink' under 'home-menu') through PluginAPI.
//
// These tests pin the request shape (path, query, bearer header from CloudTAK's own session) and
// what each failure turns into, so a change on either side shows up here first. All package
// contents are synthetic.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { LAYER_0, layerMeta, pointFeature, WGS84 } from './fixtures.ts';

const realFetch = globalThis.fetch;
const TOKEN_KEY = 'CapacitorStorage.token';
const HANDLED_KEY = 'cloudtak-featurelink:handled-imports';

interface Call { url: string; method: string; auth: string | null }

type Reply = { status?: number; json?: unknown; bytes?: ArrayBuffer } | null;

/** Scriptable fetch double for same-origin CloudTAK routes plus the ArcGIS layer the config names. */
class FakeCloudTak {
    readonly calls: Call[] = [];
    private readonly handlers: ((u: URL, method: string) => Reply)[] = [];

    on(handler: (u: URL, method: string) => Reply): this {
        this.handlers.push(handler);
        return this;
    }

    callsTo(prefix: string): Call[] {
        return this.calls.filter(c => new URL(c.url, 'https://cloudtak.invalid').pathname.startsWith(prefix));
    }

    install(): void {
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
            const method = (init?.method ?? 'GET').toUpperCase();
            const headers = new Headers(init?.headers);
            this.calls.push({ url: raw, method, auth: headers.get('Authorization') });
            const url = new URL(raw, 'https://cloudtak.invalid');
            for (const h of this.handlers) {
                const r = h(url, method);
                if (!r) continue;
                const status = r.status ?? 200;
                if (r.bytes) return new Response(r.bytes, { status });
                return new Response(JSON.stringify(r.json ?? {}), { status, headers: { 'Content-Type': 'application/json' } });
            }
            return new Response(JSON.stringify({ message: `no route for ${url.pathname}` }), { status: 404 });
        }) as typeof fetch;
    }
}

/** Minimal stored (uncompressed) ZIP, enough for lib/zipReader.ts. */
function storedZip(entries: { name: string; text: string }[]): ArrayBuffer {
    const enc = new TextEncoder();
    const local: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let offset = 0;
    for (const e of entries) {
        const name = enc.encode(e.name);
        const data = enc.encode(e.text);
        const lh = new DataView(new ArrayBuffer(30));
        lh.setUint32(0, 0x04034b50, true);
        lh.setUint32(18, data.byteLength, true);
        lh.setUint32(22, data.byteLength, true);
        lh.setUint16(26, name.byteLength, true);
        const cd = new DataView(new ArrayBuffer(46));
        cd.setUint32(0, 0x02014b50, true);
        cd.setUint32(20, data.byteLength, true);
        cd.setUint32(24, data.byteLength, true);
        cd.setUint16(28, name.byteLength, true);
        cd.setUint32(42, offset, true);
        local.push(new Uint8Array(lh.buffer), name, data);
        central.push(new Uint8Array(cd.buffer), name);
        offset += 30 + name.byteLength + data.byteLength;
    }
    const cdSize = central.reduce((n, c) => n + c.byteLength, 0);
    const eocd = new DataView(new ArrayBuffer(22));
    eocd.setUint32(0, 0x06054b50, true);
    eocd.setUint16(8, entries.length, true);
    eocd.setUint16(10, entries.length, true);
    eocd.setUint32(12, cdSize, true);
    eocd.setUint32(16, offset, true);
    const parts = [...local, ...central, new Uint8Array(eocd.buffer)];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.byteLength; }
    return out.buffer;
}

const SHARE_CONFIG = JSON.stringify({ v: 3, url: LAYER_0, layer: { name: 'survey' } });

/** Exact host match on the parsed URL: arcgis.com itself or a subdomain of it. */
function isArcGisHost(u: URL): boolean {
    return u.hostname === 'arcgis.com' || u.hostname.endsWith('.arcgis.com');
}

function routeArcGisLayer(fake: FakeCloudTak): void {
    fake.on((u) => (isArcGisHost(u) && u.pathname.endsWith('/0'))
        ? { json: layerMeta({ name: 'survey' }) } : null);
    fake.on((u) => (isArcGisHost(u) && u.pathname.endsWith('/0/query'))
        ? { json: { features: [pointFeature(1, -117, 34)], exceededTransferLimit: false, spatialReference: WGS84 } }
        : null);
    fake.on((u) => u.pathname.startsWith('/api/iconset') ? { json: { ok: true } } : null);
}

async function freshIngest() {
    vi.resetModules();
    const store = await import('../lib/store.ts');
    store.resetStore();
    const ingest = await import('../lib/importIngest.ts');
    return { store, ingest };
}

beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(TOKEN_KEY, 'cloudtak-session');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => { globalThis.fetch = realFetch; });

describe('GET /api/import (auto-ingest list)', () => {
    it('asks for the 50 most recent imports with CloudTAK\'s own bearer token', async () => {
        const { ingest } = await freshIngest();
        const fake = new FakeCloudTak().on((u) => u.pathname === '/api/import' ? { json: { total: 0, items: [] } } : null);
        fake.install();

        await ingest.checkForSharedConfigsNow();

        const list = fake.callsTo('/api/import');
        expect(list).toHaveLength(1);
        const u = new URL(list[0]!.url, 'https://cloudtak.invalid');
        expect(u.pathname).toBe('/api/import');
        expect(u.searchParams.get('limit')).toBe('50');
        expect(u.searchParams.get('sort')).toBe('created');
        expect(u.searchParams.get('order')).toBe('desc');
        // The name match is done client-side; a server-side filter param matched nothing.
        expect(u.searchParams.has('filter')).toBe(false);
        expect(list[0]!.auth).toBe('Bearer cloudtak-session');
        expect(ingest.ingestState.status).toBe('idle');
    });

    it('makes no request at all when there is no CloudTAK session token', async () => {
        localStorage.removeItem(TOKEN_KEY);
        const { ingest } = await freshIngest();
        const fake = new FakeCloudTak();
        fake.install();

        await ingest.checkForSharedConfigsNow();

        expect(fake.calls).toHaveLength(0);
        expect(ingest.ingestState.status).toBe('idle');
    });

    it('surfaces a failed list call as a visible error instead of failing silently', async () => {
        const { ingest } = await freshIngest();
        new FakeCloudTak().on((u) => u.pathname === '/api/import' ? { status: 401, json: { message: 'no' } } : null).install();

        await ingest.checkForSharedConfigsNow();

        expect(ingest.ingestState.status).toBe('error');
        expect(ingest.ingestState.message).toMatch(/HTTP 401/);
    });

    it('tolerates a list response with no items array', async () => {
        const { ingest } = await freshIngest();
        const fake = new FakeCloudTak().on((u) => u.pathname === '/api/import' ? { json: { total: 0 } } : null);
        fake.install();

        await ingest.checkForSharedConfigsNow();

        expect(fake.callsTo('/api/import/')).toHaveLength(0);
        expect(ingest.ingestState.status).toBe('idle');
    });
});

describe('GET /api/import/:id/raw (package download)', () => {
    it('downloads only packages named like a FeatureLink share, with the id path-encoded', async () => {
        const { ingest, store } = await freshIngest();
        const zip = storedZip([{ name: 'survey.featurelinkshare', text: SHARE_CONFIG }]);
        const fake = new FakeCloudTak()
            .on((u) => u.pathname === '/api/import' ? { json: { items: [
                { id: 'a/b?c', name: 'FeatureLink - survey' },
                { id: 'other-1', name: 'Some imagery.zip' },
            ] } } : null)
            .on((u) => u.pathname.startsWith('/api/import/') && u.pathname.endsWith('/raw') ? { bytes: zip } : null);
        routeArcGisLayer(fake);
        fake.install();

        await ingest.checkForSharedConfigsNow();

        const raw = fake.calls.filter(c => c.url.endsWith('/raw'));
        expect(raw).toHaveLength(1);
        expect(raw[0]!.url).toBe('/api/import/a%2Fb%3Fc/raw');
        expect(raw[0]!.auth).toBe('Bearer cloudtak-session');
        expect(ingest.ingestState.status).toBe('ok');
        expect(ingest.ingestState.message).toMatch(/Auto-imported "FeatureLink - survey"/);
        expect(store.store.publicLayers.map(l => l.url)).toContain(LAYER_0);
    });

    it('records a failed download so the next poll does not hammer the same package', async () => {
        const { ingest } = await freshIngest();
        const fake = new FakeCloudTak()
            .on((u) => u.pathname === '/api/import' ? { json: { items: [{ id: 'pkg-1', name: 'FeatureLink - survey' }] } } : null)
            .on((u) => u.pathname === '/api/import/pkg-1/raw' ? { status: 500, json: {} } : null);
        fake.install();

        await ingest.checkForSharedConfigsNow();
        expect(ingest.ingestState.status).toBe('error');
        expect(ingest.ingestState.message).toMatch(/raw fetch → HTTP 500/);
        expect(JSON.parse(localStorage.getItem(HANDLED_KEY) ?? '[]')).toEqual(['pkg-1']);

        await ingest.checkForSharedConfigsNow();
        expect(fake.calls.filter(c => c.url.endsWith('/raw'))).toHaveLength(1);
    });

    it('names what the package contained when it has no share file', async () => {
        const { ingest } = await freshIngest();
        const zip = storedZip([{ name: 'manifest.xml', text: '<MissionPackageManifest/>' }]);
        new FakeCloudTak()
            .on((u) => u.pathname === '/api/import' ? { json: { items: [{ id: 'pkg-2', name: 'FeatureLink - empty' }] } } : null)
            .on((u) => u.pathname === '/api/import/pkg-2/raw' ? { bytes: zip } : null)
            .install();

        await ingest.checkForSharedConfigsNow();

        expect(ingest.ingestState.status).toBe('error');
        expect(ingest.ingestState.message).toMatch(/no \.featurelinkshare file/);
        expect(ingest.ingestState.message).toMatch(/manifest\.xml/);
    });

    it('re-checks a package that applied successfully, since applying is idempotent', async () => {
        const { ingest } = await freshIngest();
        const zip = storedZip([{ name: 'survey.featurelinkshare', text: SHARE_CONFIG }]);
        const fake = new FakeCloudTak()
            .on((u) => u.pathname === '/api/import' ? { json: { items: [{ id: 'pkg-3', name: 'FeatureLink - survey' }] } } : null)
            .on((u) => u.pathname === '/api/import/pkg-3/raw' ? { bytes: zip } : null);
        routeArcGisLayer(fake);
        fake.install();

        await ingest.checkForSharedConfigsNow();
        await ingest.checkForSharedConfigsNow();

        expect(fake.calls.filter(c => c.url.endsWith('/raw'))).toHaveLength(2);
        expect(localStorage.getItem(HANDLED_KEY)).toBeNull();
    });
});

describe('panel route registration (index.ts)', () => {
    function fakeApi() {
        return {
            routes: { add: vi.fn() },
            menu: { add: vi.fn(), remove: vi.fn() },
        };
    }

    async function installPlugin(api: ReturnType<typeof fakeApi>) {
        vi.resetModules();
        localStorage.removeItem(TOKEN_KEY); // keep the startup import poll from making requests
        globalThis.fetch = (async () => new Response('{}', { status: 404 })) as typeof fetch;
        const mod = await import('../index.ts');
        const plugin = await mod.default.install({} as never, api as never);
        const sched = await import('../lib/scheduler.ts');
        const ingest = await import('../lib/importIngest.ts');
        sched.stopRecurrenceScheduler();
        sched.unwatchPliAutoSend();
        ingest.stopImportIngestScheduler();
        return plugin;
    }

    it('registers one "featurelink" route under home-menu at install', async () => {
        const api = fakeApi();
        await installPlugin(api);

        expect(api.routes.add).toHaveBeenCalledTimes(1);
        const [route, parent] = api.routes.add.mock.calls[0]!;
        expect(parent).toBe('home-menu');
        expect(route).toMatchObject({ path: 'featurelink', name: 'home-menu-featurelink' });
        expect(route.component).toBeTruthy();
    });

    it('the menu item points at that route; disable removes the menu item but not the route', async () => {
        const api = fakeApi();
        const plugin = await installPlugin(api);

        await plugin.enable();
        expect(api.menu.add).toHaveBeenCalledTimes(1);
        expect(api.menu.add.mock.calls[0]![0]).toMatchObject({ key: 'plugin-featurelink', route: 'home-menu-featurelink' });

        await plugin.disable();
        expect(api.menu.remove).toHaveBeenCalledWith('plugin-featurelink');
        expect(api.routes.add).toHaveBeenCalledTimes(1);
    });

    it('disable before the map is ready does not throw', async () => {
        const api = fakeApi();
        api.menu.remove.mockImplementation(() => { throw new Error('map not loaded'); });
        const plugin = await installPlugin(api);

        await expect(plugin.disable()).resolves.toBeUndefined();
    });
});
