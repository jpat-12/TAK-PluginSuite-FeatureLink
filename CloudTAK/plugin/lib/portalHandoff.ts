// "Open in CloudTAK" from TAK Portal (T-607).
//
// TAK Portal's FeatureLink pages link to
//     <cloudtak>/#featurelink-import=<base64url(UTF-8 JSON of a plugin-ready display config)>
// (TAKPortal/assets/featurelink-configurator/featurelink-links.js builds it). The config rides in
// the URL fragment, which browsers never send to a server, so it stays out of access logs and
// cannot overflow nginx's request-line limit.
//
// Flow:
//   install()  captureHandoff(): read the fragment once, park the payload in sessionStorage and
//              strip it from the address bar (so a reload or a copied link does not re-offer it).
//   enable()   offerPendingHandoff(): once the map is ready, show the operator the layer name and
//              host and ask before adding anything. Only a display config with a layer URL is
//              accepted; PLI-endpoint payloads and anything else are refused, because a link can
//              be crafted by anyone and must never repoint where the operator's position goes.
//
// NOT VERIFIED against a live CloudTAK: whether a fragment survives CloudTAK's sign-in redirect.
// If the operator was signed out when they followed the link, they may need to follow it again.

import { reactive } from 'vue';
import { parseDisplayConfig } from './displayConfig.ts';
import type { ImportResult } from './importConfig.ts';

export const HANDOFF_KEY = 'featurelink-import';
const STORAGE_KEY = 'cloudtak-featurelink:pending-handoff';
/** Far above any real config (a QR-sized one is ~3 KB) and well below what a URL can carry. */
const MAX_ENCODED_LENGTH = 512 * 1024;

export const handoffState = reactive<{ status: 'idle' | 'ok' | 'error' | 'declined'; message: string }>({
    status: 'idle', message: '',
});

/** The encoded payload from a location's fragment (or, as a fallback, its query string). */
export function extractHandoffParam(hash: string, search: string): string | null {
    for (const part of [hash.replace(/^#/, ''), search.replace(/^\?/, '')]) {
        if (!part.includes(`${HANDOFF_KEY}=`)) continue;
        const value = new URLSearchParams(part).get(HANDOFF_KEY);
        if (value) return value;
    }
    return null;
}

/** base64url -> UTF-8 text, or null when it is not valid base64url / UTF-8 or too large. */
export function decodeHandoff(encoded: string): string | null {
    if (encoded.length > MAX_ENCODED_LENGTH || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
    try {
        const b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
        const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
        const bin = atob(padded);
        const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return null;
    }
}

/** The same URL with only our parameter removed from the fragment and the query string. */
export function stripHandoff(href: string): string {
    const u = new URL(href);
    const strip = (part: string): string => {
        const params = new URLSearchParams(part);
        if (!params.has(HANDOFF_KEY)) return part;
        params.delete(HANDOFF_KEY);
        return params.toString();
    };
    const hash = strip(u.hash.replace(/^#/, ''));
    const search = strip(u.search.replace(/^\?/, ''));
    u.hash = hash ? `#${hash}` : '';
    u.search = search ? `?${search}` : '';
    return u.toString();
}

export interface HandoffOffer {
    text: string;
    layerName: string;
    layerUrl: string;
    host: string;
}

/** Validates a decoded payload: a display config with an http(s) layer URL, nothing else. */
export function describeHandoff(text: string): HandoffOffer | null {
    const config = parseDisplayConfig(text);
    if (!config || typeof config.url !== 'string' || !config.url) return null;
    let host: string;
    try {
        const u = new URL(config.url);
        if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
        host = u.protocol === 'http:' ? `${u.host} (plain http://, not encrypted)` : u.host;
    } catch {
        return null;
    }
    const layerName = typeof config.layer?.name === 'string' && config.layer.name.trim() ? config.layer.name.trim() : '(unnamed layer)';
    return { text, layerName, layerUrl: config.url, host };
}

/** Reads the payload from the current location, parks it, and removes it from the address bar. */
export function captureHandoff(win: Window = window): void {
    try {
        const encoded = extractHandoffParam(win.location.hash, win.location.search);
        if (!encoded) return;
        win.sessionStorage.setItem(STORAGE_KEY, encoded);
        win.history.replaceState(win.history.state, '', stripHandoff(win.location.href));
    } catch (e) {
        console.warn('[featurelink] could not read a TAK Portal hand-off from the URL', e);
    }
}

function takePending(win: Window): string | null {
    try {
        const v = win.sessionStorage.getItem(STORAGE_KEY);
        if (v) win.sessionStorage.removeItem(STORAGE_KEY);
        return v;
    } catch {
        return null;
    }
}

export type HandoffConfirm = (offer: HandoffOffer) => boolean | Promise<boolean>;
export type HandoffApply = (text: string) => Promise<ImportResult>;

function defaultConfirm(offer: HandoffOffer): boolean {
    if (typeof globalThis.confirm !== 'function') return false;
    return globalThis.confirm(
        'FeatureLink: a link from TAK Portal wants to add this layer:\n\n'
        + `    ${offer.layerName}\n    from ${offer.host}\n\n`
        + 'Only accept this if you opened the link yourself.\n\nAdd this layer?');
}

/**
 * Offers a parked hand-off to the operator, once. Returns the import result, or null when there
 * was nothing to offer. `apply` is injected (importConfig.applyConfigText in production) so this
 * module stays free of the REST/store import graph and can be tested on its own.
 */
export async function offerPendingHandoff(
    apply: HandoffApply, confirm: HandoffConfirm = defaultConfirm, win: Window = window,
): Promise<ImportResult | null> {
    const encoded = takePending(win);
    if (!encoded) return null;

    const text = decodeHandoff(encoded);
    const offer = text ? describeHandoff(text) : null;
    if (!offer) {
        const result = { ok: false, message: 'A TAK Portal link carried a config this plugin cannot use — nothing was added.' };
        handoffState.status = 'error';
        handoffState.message = result.message;
        return result;
    }

    if (!(await confirm(offer))) {
        handoffState.status = 'declined';
        handoffState.message = `Not added: ${offer.layerName}`;
        return { ok: false, message: handoffState.message };
    }

    const result = await apply(offer.text);
    handoffState.status = result.ok ? 'ok' : 'error';
    handoffState.message = result.message;
    return result;
}
