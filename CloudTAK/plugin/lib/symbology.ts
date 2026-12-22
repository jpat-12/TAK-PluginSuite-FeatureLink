// THE shared symbology-resolution path (C-07 / FIX-1 / FIX-2 — the owner's field defect).
//
// `generateAutoIconset()` used to have exactly ONE call site in the entire plugin: inside
// `addPublicLayer()`, i.e. the "paste a public URL" button. `downloadLayer()` — which backs the ⬇/↻
// button, the browse-list download AND the recurrence scheduler — never called it, never called
// `extractAutoSymbology`, and never fetched `drawingInfo`. It read styling only from what already
// existed (`store.displayConfigs[layer.url] ?? null`), so on five of the six routes by which a layer
// reaches the device `displayConfig` stayed null and every feature rendered as a hardcoded #3388ff
// marker with no icon.
//
// Both callers now go through ensureLayerSymbology(). `addPublicLayer` no longer contains a
// duplicate of this logic, so there is one code path and it cannot drift back apart.
//
// NOTE FOR WP6 (server-side iconset hot-load, Appendix B N.4): the *extraction* performed here is
// what Step 4 replaces with a `by-uid` probe + `from-arcgis` call against TAK Portal. What is NOT
// throwaway is this module's shape — one resolution point on the download path, a content-based
// (not truthiness) guard, `stylingStatus` reporting, and the retained renderer + `rendererHash`
// that Step 5's drift detection needs. Swap the body of resolveSymbology(); keep the seam.

import { store } from './store.ts';
import { generateAutoIconset } from './autoIconset.ts';
import { fetchLayerMeta, fetchItemRenderer } from './arcgisRest.ts';
import { describeError } from './arcgisHttp.ts';
import type { ArcGISLayer, DisplayConfig } from './types.ts';

/**
 * FIX-2. The old guard was `if (!store.displayConfigs[layer.url])` — a pure truthiness test.
 * A `.featurelinkshare` produced by `layerShare.buildShareConfigJson` carries only `v/url/layer/freq`
 * — no `sym`, no icons, no shape styles — so importing one wrote an EMPTY config object that
 * permanently blocked generation, while `LayerRow`'s badge showed a green "Config" pill over a
 * completely unstyled layer. Content, not truthiness.
 */
export function hasMeaningfulStyling(config: DisplayConfig | null | undefined): boolean {
    if (!config) return false;
    if (config.sym) return true;
    if (config.singleShapeStyle) return true;
    if (config.shapeStyleByValue && Object.keys(config.shapeStyleByValue).length > 0) return true;
    return false;
}

/** JSON with object keys sorted at every level, so key order never looks like a style change. */
function canonicalJson(value: unknown): string {
    return JSON.stringify(value, (_key, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v))
        ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : v);
}

/** Stable hash of a renderer, for the hot-load design's drift detection (Appendix B N.2). */
export async function rendererHash(renderer: unknown): Promise<string> {
    if (renderer === null || renderer === undefined) return '';
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJson(renderer)));
    return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Keeps everything an imported config carried (freq, cotMapping, labels, popup) and adds the
 * derived styling. Existing values win, so an operator's imported styling is never overwritten.
 *
 * `supersede` inverts that for the styling fields ONLY, and only when the existing config is one
 * WE derived and did not manage to complete. Without it, a degraded config (shape/colour only,
 * because the iconset could not be registered) permanently beat every later attempt: `existing.sym`
 * won, so fixing the server-side cause changed nothing and the layer stayed on fallback styling
 * until it was removed and re-added.
 */
function mergeStyling(existing: DisplayConfig | undefined, derived: DisplayConfig, supersede: boolean): DisplayConfig {
    if (!existing) return derived;
    if (supersede) {
        // Drop the old styling first: the new renderer may not set every field the old one did.
        return {
            ...existing,
            sym: undefined, shapeField: undefined, singleShapeStyle: undefined, shapeStyleByValue: undefined,
            ...derived,
        };
    }
    return {
        ...existing,
        sym: existing.sym ?? derived.sym,
        shapeField: existing.shapeField ?? derived.shapeField,
        singleShapeStyle: existing.singleShapeStyle ?? derived.singleShapeStyle,
        shapeStyleByValue: existing.shapeStyleByValue ?? derived.shapeStyleByValue,
        rendererHash: derived.rendererHash ?? existing.rendererHash,
        autoDerived: existing.autoDerived ?? derived.autoDerived,
    };
}

/**
 * The renderer the operator sees in ArcGIS, and the layer's name.
 *
 * Styling applied on the item's Visualization tab in ArcGIS Online is saved as an item-level
 * override and never touches the service's own drawingInfo, so a layer styled by unique value
 * still reports a single-symbol `simple` renderer at the service. The override wins. Verified
 * against a live org on ATAK: service said simple/1 symbol, item said uniqueValue/10.
 */
async function fetchEffectiveRenderer(layer: ArcGISLayer, token: string | null) {
    const meta = await fetchLayerMeta(layer.url, token);
    const itemRenderer = await fetchItemRenderer(layer.itemId, layer.layerId, token);
    if (itemRenderer) {
        console.debug('[featurelink] using item-level renderer override from item', layer.itemId,
            '(service renderer was', meta.renderer?.type ?? 'absent', ')');
    }
    return { name: meta.name, renderer: itemRenderer ?? meta.renderer };
}

/** How often a styled layer's symbols are compared with ArcGIS. Matches the metadata cache. */
const DRIFT_CHECK_MS = 5 * 60_000;
const lastDriftCheck = new Map<string, number>();

/**
 * True when the symbols in ArcGIS no longer match the ones this layer's styling was made from.
 *
 * Only for styling we derived ourselves: an imported config is the operator's choice. A check that
 * cannot reach ArcGIS reports no change, so working icons survive a network failure.
 */
async function rendererChanged(layer: ArcGISLayer, existing: DisplayConfig, token: string | null): Promise<boolean> {
    if (!existing.autoDerived || !existing.rendererHash || existing.rendererOverride) return false;
    if (Date.now() - (lastDriftCheck.get(layer.url) ?? 0) < DRIFT_CHECK_MS) return false;
    try {
        const { renderer } = await fetchEffectiveRenderer(layer, token);
        lastDriftCheck.set(layer.url, Date.now());
        // No renderer means an incomplete answer, not a restyle.
        return renderer !== null && await rendererHash(renderer) !== existing.rendererHash;
    } catch (e) {
        console.debug('[featurelink] could not check', layer.name, 'for new symbols', e);
        return false;
    }
}

/**
 * Resolves and stores this layer's symbology if it does not already have meaningful styling, or if
 * its symbols were edited in ArcGIS since.
 * Never throws: a layer with a default-symbology renderer is not a failure, and a real failure
 * (network, no CloudTAK session) must not block the download. The outcome is recorded on the layer
 * as `stylingStatus`/`stylingMessage` so the UI can say WHY icons are missing (FIX-7) instead of
 * the previous console-only `console.warn`.
 */
export async function ensureLayerSymbology(layer: ArcGISLayer, token: string | null): Promise<void> {
    const existing = store.displayConfigs[layer.url];
    // Resolved styling is only FINAL when it resolved cleanly. A degraded result — icons extracted
    // from the renderer but not registered on this CloudTAK server, so the config carries only the
    // esriSMS colour/shape fallback — also satisfies hasMeaningfulStyling(), which used to end the
    // story here forever: once written, that config blocked every future attempt, so fixing the
    // server-side cause changed nothing until the operator removed and re-added the layer.
    // `stylingStatus === 'ok'` is what distinguishes "done" from "this is the best we managed".
    //
    // Re-running for a non-'ok' layer is cheap and safe: fetchLayerMeta is cached, and
    // mergeStyling() keeps every field the existing config already had, so an imported
    // .featurelinkshare cannot be clobbered by a regeneration it did not ask for.
    const previousStatus = layer.stylingStatus;
    const restyled = existing !== undefined && previousStatus === 'ok'
        && hasMeaningfulStyling(existing) && await rendererChanged(layer, existing, token);
    if (hasMeaningfulStyling(existing) && previousStatus === 'ok' && !restyled) {
        layer.stylingMessage = '';
        return;
    }
    // Only OUR OWN derivation may be replaced, when it was incomplete or its symbols changed. An
    // imported config has no `autoDerived` marker and keeps precedence however often this runs.
    const supersede = Boolean(existing?.autoDerived) && (previousStatus !== 'ok' || restyled);

    try {
        // A config imported from TAK Portal can carry the renderer/uid/group the exporter used;
        // honoring them is what keeps {uid}/{group}/{file} identical across platforms (FIX-4).
        const { name, renderer: effectiveRenderer } = await fetchEffectiveRenderer(layer, token);

        const result = await generateAutoIconset(layer.url, {
            arcgisToken: token,
            layerName: name,
            rendererOverride: (existing?.rendererOverride ?? effectiveRenderer) as never,
            uidOverride: existing?.iconsetUid ?? null,
            groupOverride: existing?.iconsetGroup ?? null,
        });

        if (!result) {
            if (restyled) store.displayConfigs[layer.url] = mergeStyling(existing, { v: existing.v }, true);
            layer.stylingStatus = 'none';
            layer.stylingMessage = 'This layer uses default ArcGIS symbology — nothing to extract.';
            return;
        }

        const derived: DisplayConfig = {
            ...result.displayConfig,
            rendererHash: await rendererHash(effectiveRenderer),
            autoDerived: true,
        };
        store.displayConfigs[layer.url] = mergeStyling(existing, derived, supersede);
        layer.stylingStatus = result.warnings.length ? 'failed' : 'ok';
        layer.stylingMessage = result.warnings.length
            ? result.warnings.join('; ')
            : (result.iconCount > 0
                ? `${result.iconCount} custom icon${result.iconCount === 1 ? '' : 's'}`
                : 'auto-styled');
    } catch (e) {
        layer.stylingStatus = 'failed';
        layer.stylingMessage = describeError(e);
        console.warn('[featurelink] auto-symbology resolution failed for', layer.name, e);
    }
}
