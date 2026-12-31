/* macro-contract.ts — the master chain's MACRO page: knobs 1-8 are M1-M8
 * (macro/macros.ts). The body is movy's (renderer/macro-view.ts); the header
 * and the held knob's readout are Schwung's, whose names change with the
 * mapping, so the page is dropped and re-planned when it does
 * (`macroPageTick`). The PUNCH page's knobs are the same eight. */

import { createVirtualSource, type VirtualCellSpec } from '../renderer/schwung-virtual-source.js';
import { withCanvasPages } from '../renderer/schwung-virtual-canvas.js';
import type { PageParamSource } from '../renderer/schwung-page-source.js';
import { drawMacroBody, drawMacroHeld, type MacroCellVM, type MacroHeldVM } from '../renderer/macro-view.js';
import { MACRO_COMPONENT, PUNCH_COMPONENT } from '../chain/config.js';
import { schwungGridDrop } from '../renderer/schwung-grid.js';
import { MACRO_COUNT, macroCc, macroLabel, macroMapEpoch, macroTargets, macroValue, setMacroValue } from './macros.js';
import { targetEnds, targetName, targetPlace, unitsLabel } from './macro-target.js';

function cell(i: number): VirtualCellSpec {
    return {
        key: 'm' + (i + 1),
        get name() {
            const cc = macroCc(i);
            return macroLabel(i) + (cc >= 0 ? ' CC' + cc : '');
        },
        get shortName() { return macroLabel(i); },
        type: 'int', min: 0, max: 127, step: 1, rawPerDetent: 1,
        get: () => String(macroValue(i)),
        set: (v: string) => setMacroValue(i, Number(v)),
        format: (raw) => (raw === null ? null : Math.round(Number(raw) / 1.27) + '%'),
    };
}

export function macroCells(): VirtualCellSpec[] {
    return Array.from({ length: MACRO_COUNT }, (_, i) => cell(i));
}

export function buildMacroCells(): MacroCellVM[] {
    return Array.from({ length: MACRO_COUNT }, (_, i) => ({
        name: macroLabel(i), level: macroValue(i) / 127,
        where: [...new Set(macroTargets(i).map(targetPlace))],
    }));
}

/** What macro `i` turns, each at the value the macro puts it at. */
export function buildMacroHeld(i: number): MacroHeldVM {
    const f = macroValue(i) / 127;
    return { rows: macroTargets(i).map((x) => {
        const [lo, hi] = targetEnds(x);
        return { name: targetPlace(x) + ' ' + targetName(x), value: unitsLabel(x, lo + f * (hi - lo)) };
    }) };
}

let source: PageParamSource | null = null;
export function macroSource(): PageParamSource {
    if (source) return source;
    const cells = macroCells();
    const page = { canvasKey: 'mpage', name: 'MACRO', knobs: cells.map((c) => c.key) };
    source = withCanvasPages(createVirtualSource(MACRO_COMPONENT, cells), MACRO_COMPONENT, [page],
        (_ctx, band, _canvas, payload) => {
            const held = typeof payload.touched === 'number' ? payload.touched : -1;
            if (held >= 0 && held < MACRO_COUNT) drawMacroHeld(band.y, buildMacroHeld(held));
            else drawMacroBody(band.y, buildMacroCells());
        });
    return source;
}

let seenEpoch = -1;
/** Once per tick: a mapping change renames cells, which only a fresh plan
 *  picks up. `masterPageTrack` is the page owner's track for master pages. */
export function macroPageTick(masterPageTrack: number): void {
    const e = macroMapEpoch();
    if (e === seenEpoch) return;
    seenEpoch = e;
    schwungGridDrop(masterPageTrack, MACRO_COMPONENT);
    schwungGridDrop(masterPageTrack, PUNCH_COMPONENT);
}
