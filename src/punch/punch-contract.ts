/* punch-contract.ts — the master chain's PUNCH page. The pads are the page
 * (punch-state.ts); its eight knobs are the macros, as its bottom pads are. */

import { createVirtualSource } from '../renderer/schwung-virtual-source.js';
import { withCanvasPages } from '../renderer/schwung-virtual-canvas.js';
import type { PageParamSource } from '../renderer/schwung-page-source.js';
import { drawPunchBody, type PunchVM } from '../renderer/punch-view.js';
import { PUNCH_COMPONENT } from '../chain/config.js';
import { macroCells } from '../macro/macro-contract.js';
import { macroLabel, macroValue } from '../macro/macros.js';
import { masterModuleName } from '../mixer/master-mfx-cells.js';
import { FX_NAMES, PUNCH_COLS, PUNCH_ROWS, punchPad, type PunchPad } from './punch-pads.js';
import { punchAmount, punchHeld, punchLatched, punchOpen, punchReady } from './punch-state.js';

function padName(p: PunchPad): string {
    if (p.kind === 'fx') return FX_NAMES[p.n];
    if (p.kind === 'throw') return 'SEND ' + (p.n + 1);
    if (p.kind === 'dry') return 'DRY';
    return p.kind === 'macro' ? macroLabel(p.n) : masterModuleName('mfx:fx' + (p.n + 1));
}

export function buildPunchVM(): PunchVM {
    const pads: PunchVM['pads'] = [], on: PunchVM['on'] = [];
    for (let row = PUNCH_ROWS - 1; row >= 0; row--) {
        for (let col = 0; col < PUNCH_COLS; col++) {
            const i = row * PUNCH_COLS + col, p = punchPad(i);
            const lit = punchHeld(i) || punchLatched(i);
            pads.push(lit ? 'on' : punchReady(p) ? 'off' : 'none');
            if (!lit) continue;
            const level = p.kind === 'macro' ? macroValue(p.n) / 127 : p.kind === 'mfx' || p.kind === 'dry' ? 1 : punchAmount(i);
            on.push({ name: padName(p), level, kept: punchLatched(i) });
        }
    }
    return {
        pads, on, rows: ['REPEAT + TAPE', 'FILTER + GRIT', 'SENDS + FX', 'MACROS'],
        hints: punchOpen() ? [['SHIFT+PAD', 'KEEP'], ['BACK', 'CLIPS']] : [['CLICK', 'PLAY ON THE PADS']],
    };
}

let source: PageParamSource | null = null;
export function punchSource(): PageParamSource {
    if (source) return source;
    const cells = macroCells();
    const page = { canvasKey: 'ppage', name: 'PUNCH', knobs: cells.map((c) => c.key) };
    source = withCanvasPages(createVirtualSource(PUNCH_COMPONENT, cells), PUNCH_COMPONENT, [page],
        (_ctx, band) => drawPunchBody(band.y, buildPunchVM()));
    return source;
}
