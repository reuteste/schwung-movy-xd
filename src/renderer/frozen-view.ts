/* A frozen track's chain view, and the screen while one is being frozen
 * (seq/frozen-view-vm.ts). Its chain is unloaded behind recorded loops, so
 * there is no module page to draw: the waveform instead. The playhead is
 * painted over it per tick (seq/frozen-playhead.ts). No instruction text: a
 * knob touch or a jog press shows the way out (the big freeze toast). The slot
 * bar stays, so the jog still reaches the MIX slot. An audio clip's take
 * draws dimmed outside the region the clip plays (seq/audio-view.ts), over the
 * names and values of the page's knobs.
 *
 * Pure, like every renderer: same inputs, same pixels. */

import type { FrozenViewVM } from '../seq/frozen-view-vm.js';
import { WAVE_TOP, waveBottom, waveSpans } from '../seq/frozen-view-vm.js';
import { fontPrint, fontWidth } from '../font/index.js';
import { drawBankBar, drawTabHeader } from './header.js';
import { W } from './layout.js';
import { movyCtx } from './schwung-ctx.js';
import { schwungLib } from './schwung-lib.js';

const MARK_GAP = 3;
const NAME_Y = 45, VALUE_Y = 52;

/* The knobs from left to right, the touched one inverted in place. */
function drawCells(cells: NonNullable<FrozenViewVM['cells']>, at?: FrozenViewVM['cellsAt']): void {
    const ctx = movyCtx(), draw = schwungLib().drawLabelCell, w = Math.floor(W / cells.length);
    cells.forEach((c, i) => {
        const geom = { x0: at ? at[i][0] : i * w, cellW: at ? at[i][1] : w };
        draw(ctx, geom, 0, NAME_Y, c.name, '', false, c.lit, false, c.lock);
        draw(ctx, geom, 0, VALUE_Y, '', c.value, true, c.lit, false);
    });
}

export function renderFrozenView(vm: FrozenViewVM): void {
    clear_screen();
    drawTabHeader(vm.tab, vm.title, vm.name);
    drawBankBar(vm.slot, vm.slotCount);
    if (vm.cells) drawCells(vm.cells, vm.cellsAt);
    const bottom = waveBottom(vm);
    if (vm.empty) {
        const t = 'EMPTY CLIP';
        fontPrint(Math.floor((W - fontWidth(t)) / 2), ((WAVE_TOP + bottom) >> 1) - 2, t, 1);
        return;
    }
    const r = vm.region, hl = vm.hilite;
    /* What is pressed: its span inverted, the wave dark over it (X9). */
    if (hl) fill_rect(hl[0], WAVE_TOP, hl[1] - hl[0], bottom - WAVE_TOP, 1);
    for (let x = 0; x < vm.cols.length; x++) {
        // Outside an audio clip's region: every other column, one rect each.
        if (r && (x < r[0] || x >= r[1]) && (x & 1)) continue;
        const c = hl && x >= hl[0] && x < hl[1] ? 0 : 1;
        for (const [y, h] of waveSpans(vm, x)) fill_rect(x, y, 1, h, c);
    }
    /* Slice starts (X15): a dotted line, each dot the opposite of what is
     * under it, so it reads over the wave and the gaps alike. */
    if (vm.marks) for (const x of vm.marks) {
        const inHl = !!hl && x >= hl[0] && x < hl[1];
        const spans = waveSpans(vm, x);
        for (let y = WAVE_TOP; y < bottom; y += MARK_GAP) {
            const onWave = spans.some(([y0, h]) => y >= y0 && y < y0 + h);
            fill_rect(x, y, 1, 1, onWave === inHl ? 1 : 0);
        }
    }
}
