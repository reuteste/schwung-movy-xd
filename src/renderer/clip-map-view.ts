/* The clip's steps in the free half of the Clip Parameters page, below
 * Schwung's knobs (seq/clip-map-vm.ts): tall = a note, short = an empty step
 * (a little taller on the beat), dotted = a note outside the loop. 16, 32 or
 * 64 steps a row, so the longest clip fits in four. Stays above TOAST_Y.
 *
 * Dotted notes are solid blocks with black rows and columns laid over the
 * whole stretch: a rect a row and a column, not one a dot. */

import type { ClipMapVM } from '../seq/clip-map-vm.js';
import { W } from './layout.js';

interface Rows { per: number; top: number; h: number; pitch: number; beat: number }

function rowsFor(total: number): Rows {
    if (total <= 16) return { per: 16, top: 40, h: 13, pitch: 0, beat: 3 };
    if (total <= 32) return { per: 32, top: 40, h: 13, pitch: 0, beat: 3 };
    if (total <= 64) return { per: 32, top: 36, h: 9, pitch: 11, beat: 3 };
    return { per: 64, top: 36, h: 4, pitch: total <= 192 ? 7 : 5, beat: 1 };
}

export function renderClipMap(vm: ClipMapVM): void {
    const { per, top, h, pitch, beat } = rowsFor(vm.total);
    const w = W / per, cw = w - 1;
    const end = vm.start + vm.len;
    for (let from = 0, y = top; from < vm.total; from += per, y += pitch) {
        const to = Math.min(vm.total, from + per);
        const xOf = (s: number): number => (s - from) * w;
        for (let s = from; s < to; s++) {
            const inside = s >= vm.start && s < end;
            const rowH = vm.hits[s] ? h : !inside ? 0 : s % 4 ? 1 : beat;
            if (rowH) fill_rect(xOf(s), y + h - rowH, cw, rowH, 1);
        }
        thin(xOf(from), xOf(Math.min(to, vm.start)), y, h, cw);
        thin(xOf(Math.max(from, end)), xOf(to), y, h, cw);
        for (let s = from; s < to; s++) {
            if ((s < vm.start || s >= end) && !vm.hits[s] && s % 2 === 0) fill_rect(xOf(s) + (cw >> 1), y + h - 1, 1, 1, 1);
        }
    }
}

/** Dots out of what is solid in [x0, x1): every other row, and every other
 *  column where a step is wide enough to have two. */
function thin(x0: number, x1: number, y: number, h: number, cw: number): void {
    if (x1 <= x0) return;
    for (let dy = h - 2; dy >= 0; dy -= 2) fill_rect(x0, y + dy, x1 - x0, 1, 0);
    if (cw > 1) for (let x = x0 + 1; x < x1; x += 2) fill_rect(x, y, 1, h, 0);
}
