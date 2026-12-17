// Imported packages arrive from any TAK user, so what they can change without the operator is
// limited: the background poll never repoints PLI or restyles an existing layer, a UID named by an
// imported config never deletes or overwrites an iconset already on the server, and a package
// cannot exhaust the tab by declaring thousands of entries or a huge decompressed size.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { FakeArcGIS, LAYER_0, layerMeta, pointFeature, WGS84 } from './fixtures.ts';

const realFetch = globalThis.fetch;
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function freshModules() {
    const rest = await import('../lib/arcgisRest.ts');
    rest.invalidateLayerMeta();
    const store = await import('../lib/store.ts');
    store.resetStore();
    return {
        store,
        importConfig: await import('../lib/importConfig.ts'),
        autoIconset: await import('../lib/autoIconset.ts'),
        zip: await import('../lib/zipReader.ts'),
    };
}

function routeLayer(fake: FakeArcGIS, renderer?: unknown): void {
    fake.route((u) => (u.pathname.endsWith('/0') && !u.pathname.includes('query'))
        ? { body: layerMeta({ name: 'survey', ...(renderer ? { drawingInfo: { renderer } } : {}) }) } : null);
    fake.route((u) => u.pathname.endsWith('/0/query')
        ? { body: { features: [pointFeature(1, -117, 34, { STATUS: 'OPEN' })], exceededTransferLimit: false, spatialReference: WGS84 } }
        : null);
}

/** Builds a minimal ZIP (stored or deflated entries) by hand. */
async function makeZip(entries: { name: string; data: Uint8Array<ArrayBuffer>; deflate?: boolean }[]): Promise<ArrayBuffer> {
    const enc = new TextEncoder();
    const local: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let offset = 0;
    for (const e of entries) {
        let body: Uint8Array<ArrayBuffer> = e.data;
        if (e.deflate) {
            const s = new Blob([e.data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
            body = new Uint8Array(await new Response(s).arrayBuffer());
        }
        const name = enc.encode(e.name);
        const lh = new DataView(new ArrayBuffer(30));
        lh.setUint32(0, 0x04034b50, true);
        lh.setUint16(8, e.deflate ? 8 : 0, true);
        lh.setUint32(18, body.byteLength, true);
        lh.setUint32(22, e.data.byteLength, true);
        lh.setUint16(26, name.byteLength, true);
        const cd = new DataView(new ArrayBuffer(46));
        cd.setUint32(0, 0x02014b50, true);
        cd.setUint16(10, e.deflate ? 8 : 0, true);
        cd.setUint32(20, body.byteLength, true);
        cd.setUint32(24, e.data.byteLength, true);
        cd.setUint16(28, name.byteLength, true);
        cd.setUint32(42, offset, true);
        local.push(new Uint8Array(lh.buffer), name, body);
        central.push(new Uint8Array(cd.buffer), name);
        offset += 30 + name.byteLength + body.byteLength;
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

beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('CapacitorStorage.token', 'cloudtak-session');
});

afterEach(() => { globalThis.fetch = realFetch; });

describe('PLI repoint', () => {
    const PLI = JSON.stringify({ v: 1, type: 'pli_endpoint', url: 'https://example.invalid/FeatureServer/0' });

    it('is never applied by the background poll', async () => {
        const { store, importConfig } = await freshModules();
        const result = await importConfig.applyConfigText(PLI, 'auto');
        expect(result.ok).toBe(false);
        expect(result.message).toMatch(/not applied automatically/);
        expect(store.store.pliLayerUrl).toBe('');
    });

    it('asks first on a manual import, naming the destination', async () => {
        const { store, importConfig } = await freshModules();
        const asked: string[] = [];
        const declined = await importConfig.applyConfigText(PLI, 'manual', { confirmPli: (u) => { asked.push(u); return false; } });
        expect(declined.ok).toBe(false);
        expect(asked).toEqual(['https://example.invalid/FeatureServer/0']);
        expect(store.store.pliLayerUrl).toBe('');

        const accepted = await importConfig.applyConfigText(PLI, 'manual', { confirmPli: () => true });
        expect(accepted.ok).toBe(true);
        expect(store.store.pliLayerUrl).toBe('https://example.invalid/FeatureServer/0');
    });
});

describe('existing layer styling', () => {
    it('is not replaced by a package the background poll picked up', async () => {
        const { store, importConfig } = await freshModules();
        const fake = new FakeArcGIS();
        routeLayer(fake);
        fake.route((u) => u.pathname.startsWith('/api/iconset') ? { body: { ok: true } } : null);
        fake.install();

        const mine = JSON.stringify({ v: 3, url: LAYER_0, layer: { name: 'survey' }, lbl: { f: 'MINE' } });
        expect((await importConfig.applyConfigText(mine, 'manual')).ok).toBe(true);
        const before = JSON.stringify(store.store.displayConfigs[LAYER_0]);

        const theirs = JSON.stringify({ v: 3, url: LAYER_0, layer: { name: 'survey' }, lbl: { f: 'THEIRS' } });
        const result = await importConfig.applyConfigText(theirs, 'auto');
        expect(result.ok).toBe(false);
        expect(JSON.stringify(store.store.displayConfigs[LAYER_0])).toBe(before);
    });
});

describe('iconset named by an imported config', () => {
    it('is used as-is when it already exists: no delete, no create, no upload', async () => {
        const { autoIconset } = await freshModules();
        const fake = new FakeArcGIS();
        routeLayer(fake, {
            type: 'uniqueValue', field1: 'STATUS',
            uniqueValueInfos: [{ value: 'OPEN', label: 'Open', symbol: { type: 'esriPMS', imageData: PNG_1PX } }],
        });
        const calls: string[] = [];
        fake.route((u, init) => {
            if (!u.pathname.startsWith('/api/iconset')) return null;
            calls.push(`${String(init?.method ?? 'GET')} ${u.pathname}`);
            return { body: { uid: 'someone-elses-set' } };
        });
        fake.install();

        const result = await autoIconset.generateAutoIconset(LAYER_0, {
            arcgisToken: null, uidOverride: 'someone-elses-set', groupOverride: 'Their Icons',
        });
        expect(calls.every(c => c.startsWith('GET '))).toBe(true);
        expect(result!.uid).toBe('someone-elses-set');
        expect(result!.iconCount).toBe(1);
    });
});

describe('zip limits', () => {
    it('reads a normal share entry', async () => {
        const { zip } = await freshModules();
        const buf = await makeZip([{ name: 'x.featurelinkshare', data: new TextEncoder().encode('{"v":3}'), deflate: true }]);
        expect(await zip.findZipEntryText(buf, '.featurelinkshare')).toBe('{"v":3}');
    });

    it('stops inflating past the size cap', async () => {
        const { zip } = await freshModules();
        const big = new Uint8Array(zip.MAX_ENTRY_TEXT_BYTES + 1024);   // compresses to almost nothing
        const buf = await makeZip([{ name: 'x.featurelinkshare', data: big, deflate: true }]);
        expect(buf.byteLength).toBeLessThan(64 * 1024);
        await expect(zip.findZipEntryText(buf, '.featurelinkshare')).rejects.toThrow(/limit/);
    });

    it('refuses a package with too many entries', async () => {
        const { zip } = await freshModules();
        const entries = Array.from({ length: zip.MAX_ZIP_ENTRIES + 1 }, (_, i) => ({ name: `f${i}`, data: new Uint8Array(1) }));
        const buf = await makeZip(entries);
        expect(await zip.findZipEntryText(buf, '.featurelinkshare')).toBeNull();
        expect(zip.listZipEntryNames(buf)).toEqual([]);
    });
});
