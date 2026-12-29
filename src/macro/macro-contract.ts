/* macro-contract.ts — the master chain's MACRO page (its last slot): knobs
 * 1-8 are M1-M8 (macro/macros.ts). A cell is named after the first parameter
 * its macro drives, so the labels change with the mapping; the page is
 * dropped and re-planned when they do (`macroPageTick`). */

import { createVirtualSource, type VirtualCellSpec } from '../renderer/schwung-virtual-source.js';
import type { PageParamSource } from '../renderer/schwung-page-source.js';
import { MACRO_COMPONENT } from '../chain/config.js';
import { schwungGridDrop } from '../renderer/schwung-grid.js';
import { MACRO_COUNT, macroLabel, macroValue, setMacroValue, macroMapEpoch, macroCc, macroTargets } from './macros.js';

function cell(i: number): VirtualCellSpec {
    return {
        key: 'm' + (i + 1),
        get name() {
            const n = macroTargets(i).length;
            const cc = macroCc(i);
            return 'Macro ' + (i + 1) + (n ? ' (' + n + ')' : '') + (cc >= 0 ? ' CC' + cc : '');
        },
        get shortName() { return macroLabel(i); },
        type: 'int', min: 0, max: 127, step: 1, rawPerDetent: 1,
        get: () => String(macroValue(i)),
        set: (v: string) => setMacroValue(i, Number(v)),
    };
}

let source: PageParamSource | null = null;
export function macroSource(): PageParamSource {
    if (!source) source = createVirtualSource(MACRO_COMPONENT, Array.from({ length: MACRO_COUNT }, (_, i) => cell(i)));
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
}
