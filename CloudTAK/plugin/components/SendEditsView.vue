<!--
    "Send edits back to the feature layer" (T-608). ATAK offers this from the marker's radial
    menu; CloudTAK's PluginAPI has no radial/context-menu hook, so it lives in the panel. Lists
    this plugin's own markers (on screen) that were moved or renamed since they were downloaded and
    writes each change to the row it came from (applyEdits update, not a new row).
-->
<template>
    <div class='fl-overlay'>
        <div class='fl-overlay-header'>
            <button class='fl-back' @click='$emit("close")'>&larr;</button>
            <span>Send Edits to Feature Layer</span>
        </div>
        <div class='fl-overlay-body'>
            <p class='fl-hint'>
                Move or rename a FeatureLink marker on the map, then send the change back to its layer here.
                Send before the layer's next auto-refresh: a refresh redraws markers from the server and
                discards edits that were not sent. Only markers on screen are listed.
            </p>
            <button class='fl-btn small' @click='scan'>Rescan map</button>

            <div v-if='!edits.length' class='fl-empty'>No edited FeatureLink markers on screen.</div>
            <div v-for='e in edits' :key='e.origin.markerUid' class='fl-edit-row'>
                <div class='fl-edit-info'>
                    <div class='fl-edit-name'>{{ e.current.callsign }}</div>
                    <div class='fl-edit-meta'>
                        {{ layerName(e.origin.layerUrl) }} · {{ describe(e) }}
                    </div>
                    <p v-if='resultFor(e)' :class='["fl-status", resultFor(e)?.ok ? "ok" : "err"]'>
                        {{ resultFor(e)?.message }}
                    </p>
                </div>
                <button class='fl-btn primary small' :disabled='busy[e.origin.markerUid]' @click='send(e)'>
                    {{ busy[e.origin.markerUid] ? 'Sending…' : 'Send' }}
                </button>
            </div>
            <button v-if='edits.length > 1' class='fl-btn primary' :disabled='sendingAll' @click='sendAll'>
                {{ sendingAll ? 'Sending…' : `Send all ${edits.length}` }}
            </button>
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue';
import { listOwnRenderedMarkers } from '../lib/cot.ts';
import { findPendingEdits, sendFeatureEdit } from '../lib/featureEdits.ts';
import type { PendingEdit } from '../lib/featureEdits.ts';
import { findLayer, tokenForUrl } from '../lib/layerActions.ts';
import * as rest from '../lib/arcgisRest.ts';

defineEmits<{ close: [] }>();

const edits = ref<PendingEdit[]>([]);
const busy = reactive<Record<string, boolean>>({});
const results = reactive<Record<string, { ok: boolean; message: string }>>({});
const sendingAll = ref(false);

function scan(): void {
    edits.value = findPendingEdits(listOwnRenderedMarkers());
}

function resultFor(e: PendingEdit): { ok: boolean; message: string } | undefined {
    return results[e.origin.markerUid];
}

function layerName(url: string): string {
    return findLayer(url)?.name ?? 'Unknown layer';
}

function describe(e: PendingEdit): string {
    const parts: string[] = [];
    if (e.moved) parts.push('moved');
    if (e.renamed) parts.push(`renamed from "${e.origin.callsign}"`);
    else if (e.current.callsign !== e.origin.callsign) parts.push('label change not sent (label is not a single column)');
    return parts.join(', ');
}

async function send(e: PendingEdit): Promise<void> {
    const uid = e.origin.markerUid;
    busy[uid] = true;
    try {
        results[uid] = await sendFeatureEdit(e, {
            tokenFor: tokenForUrl,
            applyUpdate: rest.applyFeatureUpdate,
        });
    } finally {
        busy[uid] = false;
    }
}

async function sendAll(): Promise<void> {
    sendingAll.value = true;
    try {
        for (const e of edits.value) await send(e);
    } finally {
        sendingAll.value = false;
    }
}

onMounted(scan);
</script>

<style scoped>
.fl-overlay { position: absolute; inset: 0; background: var(--fl-bg, #111); color: inherit; display: flex; flex-direction: column; z-index: 10; }
.fl-overlay-header { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-bottom: 1px solid #333; font-weight: 600; }
.fl-back { background: none; border: none; font-size: 18px; cursor: pointer; color: inherit; }
.fl-overlay-body { padding: 14px; display: flex; flex-direction: column; gap: 10px; overflow-y: auto; }
.fl-hint { font-size: 11px; opacity: .7; margin: 0; }
.fl-empty { font-size: 11px; opacity: .6; padding: 6px 0; }
.fl-edit-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding: 8px 0; border-top: 1px solid #242424; }
.fl-edit-info { min-width: 0; }
.fl-edit-name { font-size: 12px; font-weight: 600; }
.fl-edit-meta { font-size: 10px; opacity: .65; }
.fl-btn { padding: 8px 12px; border-radius: 4px; border: 1px solid #555; background: transparent; color: inherit; cursor: pointer; font-size: 12px; }
.fl-btn.small { font-size: 11px; padding: 4px 8px; align-self: flex-start; }
.fl-btn.primary { border-color: #4caf50; color: #4caf50; }
.fl-btn:disabled { opacity: .5; cursor: default; }
.fl-status { font-size: 11px; margin: 2px 0 0; }
.fl-status.ok { color: #4caf50; }
.fl-status.err { color: #ff5722; }
</style>
