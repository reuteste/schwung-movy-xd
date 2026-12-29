/* mixer-contract.ts — the Session mixer's virtual component (hold Session).
 *
 * Per track five cells — VOL `t1`..`t16`, PAN `p<n>`, SEND1-3 `a<n>`/`b<n>`/
 * `c<n>` — each the MIX page's own cell for that field (`mixCell`): POSITION
 * 0..1, the same rate and the same writer, so undo, persistence and the
 * automation base are exactly the MIX page's.
 *
 * Ten custom pages of eight (`withCanvasPages`), field-major: VOL 1-8,
 * VOL 9-16, PAN 1-8 … The jog moves between a field's two halves, Shift + +/−
 * between fields (`mixer-input.ts`). Every page DRAWS all sixteen strips, so
 * the meters come from the engine's `mtr` field, and the line on each strip is
 * the field the page sets. */

import { createVirtualSource } from '../renderer/schwung-virtual-source.js';
import { withCanvasPages } from '../renderer/schwung-virtual-canvas.js';
import type { PageParamSource } from '../renderer/schwung-page-source.js';
import { drawMixerBody } from '../renderer/mixer-view.js';
import { MIXER_COMPONENT } from '../chain/config.js';
import { seqState } from '../seq/state.js';
import { mixCell } from './mix-schwung-cells.js';
import { decodeMeter, METER_STRIDE, METER_TRACKS } from './meter.js';
import { fieldFrac, readMix, type MixFieldName } from './mix-io.js';

export const MIXER_KNOBS = 8;

/* What the knobs set, in the order Shift + +/− walks them. Each field has two
 * pages (tracks 1-8, 9-16), so page = field * 2 + half. */
export const MIXER_FIELDS: readonly MixFieldName[] = ['gain', 'pan', 'send1', 'send2', 'send3'];
const PREFIX: Record<MixFieldName, string> = { gain: 't', pan: 'p', send1: 'a', send2: 'b', send3: 'c' };
const LABEL: Record<MixFieldName, { page: string; name: string; short: string }> = {
    gain:  { page: 'VOL',   name: 'Volume', short: 'T' },
    pan:   { page: 'PAN',   name: 'Pan',    short: 'P' },
    send1: { page: 'SEND1', name: 'Send 1', short: 'S1T' },
    send2: { page: 'SEND2', name: 'Send 2', short: 'S2T' },
    send3: { page: 'SEND3', name: 'Send 3', short: 'S3T' },
};

export const mixerKey = (track: number, field: MixFieldName = 'gain'): string => PREFIX[field] + (track + 1);

function parseKey(key: string | undefined): { track: number; field: MixFieldName } | null {
    const m = key ? /^([tpabc])(\d+)$/.exec(key) : null;
    if (!m) return null;
    const t = Number(m[2]) - 1;
    const field = MIXER_FIELDS.find((f) => PREFIX[f] === m[1]);
    return field && t >= 0 && t < METER_TRACKS ? { track: t, field } : null;
}

/** The track a page key names, or -1. */
export function trackOfMixerKey(key: string | undefined): number {
    return parseKey(key)?.track ?? -1;
}

/** The mixer field a page key names, or null. */
export function fieldOfMixerKey(key: string | undefined): MixFieldName | null {
    return parseKey(key)?.field ?? null;
}

/* What the body draws as each strip's line: the fader for VOL (it rides the
 * `mtr` field already), otherwise the field's own position, read per track. */
function linesFor(field: MixFieldName, meter: Float32Array): Float32Array {
    if (field === 'gain') return meter;
    const out = new Float32Array(meter);
    for (let t = 0; t < METER_TRACKS; t++) {
        const v = readMix(t);
        const raw = field === 'pan' ? v.pan : v.send[Number(field.slice(4)) - 1] ?? 0;
        out[t * METER_STRIDE] = fieldFrac(field, raw);
    }
    return out;
}

function build(): PageParamSource {
    const cells = MIXER_FIELDS.flatMap((field) => Array.from({ length: METER_TRACKS }, (_, t) =>
        mixCell(t, field, {
            key: mixerKey(t, field), name: `Track ${t + 1} ${LABEL[field].name}`,
            short: field === 'gain' ? `T${t + 1}` : field === 'pan' ? `P${t + 1}` : `${LABEL[field].short}${t + 1}`,
        })));
    const pages = MIXER_FIELDS.flatMap((field) => [0, 1].map((half) => {
        const first = half * MIXER_KNOBS;
        return {
            canvasKey: field === 'gain' ? 'mix' + (half + 1) : `mix${PREFIX[field]}${half + 1}`,
            name: `${LABEL[field].page} ${first + 1}-${first + MIXER_KNOBS}`,
            knobs: Array.from({ length: MIXER_KNOBS }, (_, i) => mixerKey(first + i, field)),
        };
    }));
    return withCanvasPages(createVirtualSource(MIXER_COMPONENT, cells, true), MIXER_COMPONENT, pages,
        (ctx, band, _canvas, payload) => {
            const keys = payload.keys || [];
            const touched = typeof payload.touched === 'number' ? payload.touched : -1;
            const field = fieldOfMixerKey(keys[0]) ?? 'gain';
            drawMixerBody(ctx, band, linesFor(field, decodeMeter(seqState.mixMeter)), trackOfMixerKey(keys[touched]), seqState.muted);
        });
}

/* One for the process, like Set/Clip Params: the cells resolve their track's
 * port on every read, so nothing here goes stale. */
let source: PageParamSource | null = null;
export function mixerSource(): PageParamSource {
    if (!source) source = build();
    return source;
}
