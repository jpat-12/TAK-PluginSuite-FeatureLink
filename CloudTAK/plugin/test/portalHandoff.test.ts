// T-607: "Open in CloudTAK" links from TAK Portal.
//
// TAK Portal builds <cloudtak>/#featurelink-import=<base64url(UTF-8 JSON)> in
// TAKPortal/assets/featurelink-configurator/featurelink-links.js; `portalLink` below encodes the
// same way, so these tests pin the contract from the CloudTAK side.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
    HANDOFF_KEY, extractHandoffParam, decodeHandoff, stripHandoff, describeHandoff,
    captureHandoff, offerPendingHandoff, handoffState,
} from '../lib/portalHandoff.ts';

const LAYER = 'https://services1.arcgis.com/abc/arcgis/rest/services/Hydrants/FeatureServer/0';
const CONFIG = { v: 2, url: LAYER, layer: { name: 'Hydrants — Nord', opacity: 1, visible: true }, sym: { t: 's', c: '#ff0000' }, freq: { iv: 300, u: 's' } };

function encode(value: unknown): string {
    return Buffer.from(JSON.stringify(value), 'utf-8').toString('base64url');
}

function portalLink(value: unknown, base = 'https://cloudtak.example.com'): string {
    return `${base}/#${HANDOFF_KEY}=${encode(value)}`;
}

/** Just enough of `window` for capture/offer, so a test controls the address bar. */
function fakeWindow(href: string) {
    const u = new URL(href);
    const store = new Map<string, string>();
    const win = {
        location: { href: u.toString(), hash: u.hash, search: u.search },
        sessionStorage: {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => { store.set(k, v); },
            removeItem: (k: string) => { store.delete(k); },
        },
        history: { state: null, replaceState: vi.fn((_s: unknown, _t: string, next: string) => {
            const n = new URL(next);
            win.location.href = n.toString(); win.location.hash = n.hash; win.location.search = n.search;
        }) },
    };
    return win;
}

beforeEach(() => {
    handoffState.status = 'idle';
    handoffState.message = '';
});

describe('decoding a TAK Portal link', () => {
    it('round-trips the config, including non-ASCII text', () => {
        const href = portalLink(CONFIG);
        const u = new URL(href);
        const encoded = extractHandoffParam(u.hash, u.search);
        expect(encoded).not.toBeNull();
        expect(JSON.parse(decodeHandoff(encoded as string) as string)).toEqual(CONFIG);
    });

    it('finds the parameter among others in the fragment, and in the query string as a fallback', () => {
        expect(extractHandoffParam(`#foo=1&${HANDOFF_KEY}=abc`, '')).toBe('abc');
        expect(extractHandoffParam('', `?${HANDOFF_KEY}=xyz`)).toBe('xyz');
        expect(extractHandoffParam('#/menu/settings', '?a=1')).toBeNull();
    });

    it('refuses anything that is not base64url UTF-8, or is absurdly large', () => {
        expect(decodeHandoff('not base64!')).toBeNull();
        expect(decodeHandoff(Buffer.from([0xff, 0xfe, 0xfd]).toString('base64url'))).toBeNull();
        expect(decodeHandoff('A'.repeat(600 * 1024))).toBeNull();
    });

    it('stripping removes only our parameter', () => {
        expect(stripHandoff(`https://ct.example.com/menu?x=1#${HANDOFF_KEY}=abc`)).toBe('https://ct.example.com/menu?x=1');
        expect(stripHandoff(`https://ct.example.com/#keep=1&${HANDOFF_KEY}=abc`)).toBe('https://ct.example.com/#keep=1');
    });
});

describe('what a link may carry', () => {
    it('accepts a display config with an https layer URL and names it for the prompt', () => {
        const offer = describeHandoff(JSON.stringify(CONFIG));
        expect(offer).toMatchObject({ layerName: 'Hydrants — Nord', layerUrl: LAYER, host: 'services1.arcgis.com' });
    });

    it('refuses a PLI-endpoint payload: a link must never repoint where position reports go', () => {
        expect(describeHandoff(JSON.stringify({ v: 1, type: 'pli_endpoint', url: LAYER }))).toBeNull();
    });

    it('accepts a plain http:// layer and says in the prompt that it is not encrypted', () => {
        const offer = describeHandoff(JSON.stringify({ ...CONFIG, url: 'http://gis.example.com/arcgis/rest/services/x/FeatureServer/0' }));
        expect(offer?.host).toBe('gis.example.com (plain http://, not encrypted)');
    });

    it('refuses a config with no layer URL or one that is not http(s)', () => {
        expect(describeHandoff(JSON.stringify({ v: 2, layer: { name: 'x' }, sym: { t: 's' } }))).toBeNull();
        expect(describeHandoff(JSON.stringify({ ...CONFIG, url: 'javascript:alert(1)' }))).toBeNull();
        expect(describeHandoff('{"__proto__": {"polluted": 1}, "v": 2, "url": "x"}')).toBeNull();
    });
});

describe('capture at startup, offer when the map is ready', () => {
    it('takes the config out of the address bar and asks before applying it', async () => {
        const win = fakeWindow(portalLink(CONFIG));
        captureHandoff(win as unknown as Window);
        expect(win.location.hash).toBe('');
        expect(win.history.replaceState).toHaveBeenCalledOnce();

        const confirm = vi.fn(() => true);
        const apply = vi.fn(async () => ({ ok: true, message: 'Added: Hydrants — Nord' }));
        const result = await offerPendingHandoff(apply, confirm, win as unknown as Window);

        expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ layerName: 'Hydrants — Nord', host: 'services1.arcgis.com' }));
        expect(apply).toHaveBeenCalledWith(JSON.stringify(CONFIG));
        expect(result?.ok).toBe(true);
        expect(handoffState.status).toBe('ok');

        // Offered once: a second enable() (the map re-becoming ready) does not ask again.
        expect(await offerPendingHandoff(apply, confirm, win as unknown as Window)).toBeNull();
        expect(confirm).toHaveBeenCalledOnce();
    });

    it('adds nothing when the operator declines', async () => {
        const win = fakeWindow(portalLink(CONFIG));
        captureHandoff(win as unknown as Window);
        const apply = vi.fn(async () => ({ ok: true, message: '' }));
        const result = await offerPendingHandoff(apply, () => false, win as unknown as Window);
        expect(apply).not.toHaveBeenCalled();
        expect(result?.ok).toBe(false);
        expect(handoffState.status).toBe('declined');
    });

    it('does not even ask about a payload it cannot use', async () => {
        const win = fakeWindow(portalLink({ v: 1, type: 'pli_endpoint', url: LAYER }));
        captureHandoff(win as unknown as Window);
        const confirm = vi.fn(() => true);
        const apply = vi.fn(async () => ({ ok: true, message: '' }));
        const result = await offerPendingHandoff(apply, confirm, win as unknown as Window);
        expect(confirm).not.toHaveBeenCalled();
        expect(apply).not.toHaveBeenCalled();
        expect(result?.ok).toBe(false);
        expect(handoffState.status).toBe('error');
    });

    it('is a no-op on an ordinary page load', async () => {
        const win = fakeWindow('https://cloudtak.example.com/menu/featurelink');
        captureHandoff(win as unknown as Window);
        expect(win.history.replaceState).not.toHaveBeenCalled();
        expect(await offerPendingHandoff(vi.fn(), vi.fn(), win as unknown as Window)).toBeNull();
    });
});
