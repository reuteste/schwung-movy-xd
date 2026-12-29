/* master-mix-contract.ts — the master chain's MIX page (last master slot).
 *
 * Knobs 1-3 RTN1-3: each send return's level into the mix (`mfx:rtn<n>`,
 * movy's engine, saved with the Set, undoable; return-cell.ts). Knob 4 MASTER: the master
 * volume, the same value the volume knob turns (master-volume.ts). Knobs 5-8
 * MFX1-4 (X12): each master FX position on or bypassed (`mfx:fxN:bypassed`,
 * the chain host's own flag; undoable, saved with the Set by the engine's
 * chain document). The body is the four meters from the engine's `bmtr` field. */

import { createVirtualSource, type VirtualCellSpec } from '../renderer/schwung-virtual-source.js';
import { withCanvasPages } from '../renderer/schwung-virtual-canvas.js';
import type { PageParamSource } from '../renderer/schwung-page-source.js';
import { drawBusMeterBody, BUS_STRIPS } from '../renderer/bus-meter-view.js';
import { MASTER_MIX_COMPONENT, SEND_BUSES } from '../chain/config.js';
import { seqState } from '../seq/state.js';
import { byteToFrac } from './meter.js';
import { ampOf, formatPos, posOf, returnCell } from './return-cell.js';
import { masterVolumeAmp, setMasterVolumeAmp } from './master-volume.js';
import { mfxCell, MASTER_FX } from './master-mfx-cells.js';

const masterCell: VirtualCellSpec = {
    key: 'master', name: 'Master Volume', shortName: 'MASTR',
    type: 'float', min: 0, max: 1, step: 1 / 64, rawPerDetent: 1,
    get: () => posOf(masterVolumeAmp()),
    set: (v: string) => setMasterVolumeAmp(ampOf(v)),
    format: formatPos,
};

/* `bmtr`: per strip three bytes (level, left, right), as `mtr` per track. */
const levels = new Float32Array(BUS_STRIPS * 3);
let decodedFrom: string | null = null;
export function decodeBusMeter(raw: string): Float32Array {
    if (raw === decodedFrom) return levels;
    decodedFrom = raw;
    for (let i = 0; i < levels.length; i++) {
        const b = parseInt(raw.substr(i * 2, 2), 16);
        levels[i] = Number.isFinite(b) ? byteToFrac(b) : 0;
    }
    return levels;
}

function build(): PageParamSource {
    const cells = [...Array.from({ length: SEND_BUSES }, (_, n) => returnCell(n)), masterCell,
                   ...Array.from({ length: MASTER_FX }, (_, n) => mfxCell(n))];
    const page = { canvasKey: 'mmix', name: 'MIX', knobs: cells.map((c) => c.key) };
    return withCanvasPages(createVirtualSource(MASTER_MIX_COMPONENT, cells), MASTER_MIX_COMPONENT, [page],
        (ctx, band, _canvas, payload) => {
            const keys = payload.keys || [];
            const touched = typeof payload.touched === 'number' ? payload.touched : -1;
            const held = touched >= 0 ? cells.findIndex((c) => c.key === keys[touched]) : -1;
            // An MFX knob held has no strip of its own: held >= BUS_STRIPS marks none.
            drawBusMeterBody(ctx, band, decodeBusMeter(seqState.busMeter), held);
        });
}

let source: PageParamSource | null = null;
export function masterMixSource(): PageParamSource {
    if (!source) source = build();
    return source;
}
