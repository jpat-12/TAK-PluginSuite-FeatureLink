// T-613: each layer keeps its own auto-refresh interval, in seconds, clamped.

import { describe, it, expect, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import LayerRow from '../components/LayerRow.vue';
import { freqToSeconds, migrateLayer, newLayer, recurrenceMillis } from '../lib/types.ts';
import type { ArcGISLayer } from '../lib/types.ts';
import { resetStore } from '../lib/store.ts';
import { setLayerRecurrence } from '../lib/layerActions.ts';

const URL0 = 'https://services1.arcgis.com/abc/arcgis/rest/services/Roads/FeatureServer/0';

beforeEach(() => { resetStore(); });

describe('freqToSeconds — a config\'s {iv, u} as the seconds the layer row edits', () => {
    it('converts units', () => {
        expect(freqToSeconds(90, 's')).toBe(90);
        expect(freqToSeconds(5, 'min')).toBe(300);
        expect(freqToSeconds(2, 'hr')).toBe(7200);
        expect(freqToSeconds(45, undefined)).toBe(45);
    });

    it('clamps to 30 s – 24 h and treats 0 / junk as off', () => {
        expect(freqToSeconds(1, 's')).toBe(30);
        expect(freqToSeconds(48, 'hr')).toBe(86_400);
        expect(freqToSeconds(0, 'min')).toBe(0);
        expect(freqToSeconds('abc', 's')).toBe(0);
        expect(freqToSeconds(-5, 's')).toBe(0);
    });
});

describe('legacy saved layers', () => {
    it('a minutes interval from an older build becomes the same period in seconds', () => {
        const layer = migrateLayer({ url: URL0, name: 'Roads', recurrenceInterval: 5, recurrenceUnit: 'min' });
        expect(layer?.recurrenceInterval).toBe(300);
        expect(layer?.recurrenceUnit).toBe('s');
        expect(recurrenceMillis(layer as ArcGISLayer)).toBe(300_000);
    });
});

describe('the layer row', () => {
    function row(overrides: Partial<ArcGISLayer> = {}) {
        const layer = { ...newLayer('Roads', URL0, 'public'), lastSync: Date.now(), ...overrides };
        const wrapper = mount(LayerRow, { props: { layer } });
        return { layer, wrapper };
    }

    it('says how often this layer refreshes, or that it does not', () => {
        expect(row({ recurrenceInterval: 300 }).wrapper.text()).toContain('refreshes every 5 min');
        expect(row({ recurrenceInterval: 45 }).wrapper.text()).toContain('refreshes every 45 s');
        expect(row({ recurrenceInterval: 0 }).wrapper.text()).toContain('auto-refresh off');
        expect(row({ recurrenceInterval: 60, lastSync: 0 }).wrapper.text()).toContain('after first download');
    });

    it('shows the clamped value, not what was typed', async () => {
        const { layer, wrapper } = row({ recurrenceInterval: 30 });
        const input = wrapper.find('input[type=number]');
        await input.setValue('5');
        const emitted = wrapper.emitted('intervalChange');
        expect(emitted?.[0]).toEqual([5]);
        // What LayersTab does with the event: clamps to 30, unchanged, so Vue has nothing to re-render.
        setLayerRecurrence(layer, 5);
        await nextTick();
        await nextTick();
        expect((input.element as HTMLInputElement).value).toBe('30');
    });
});
