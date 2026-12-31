/* punch-view.ts — the PUNCH page's body: the pads in small, and beside them
 * what each row does, or, while something is on, what that is and how hard it
 * is pressed. Header and bank bar stay Schwung's. */

import { fontPrint } from '../font/index.js';
import { drawHintBar, fitText, type Hint } from './kit.js';
import { drawDottedV } from './primitives.js';
import { W } from './layout.js';

export interface PunchVM {
    /** Per pad, from the TOP left: nothing there, there, or on. */
    pads: ('none' | 'off' | 'on')[];
    /** What each pad row is, from the top. */
    rows: string[];
    /** What is on; `level` 0..1. */
    on: { name: string; level: number; kept: boolean }[];
    hints: Hint[];
}

const PITCH_X = 7, PITCH_Y = 11, PAD = 6;
const TEXT_X = 65, BAR_W = 60, ON_ROWS = 4;

export function drawPunchBody(top: number, vm: PunchVM): void {
    fill_rect(0, top, W, 64 - top, 0);
    vm.pads.forEach((p, i) => {
        const x = 2 + (i % 8) * PITCH_X, y = top + 1 + (i >> 3) * PITCH_Y;
        if (p === 'none') { fill_rect(x + 2, y + 2, 2, 2, 1); return; }
        fill_rect(x, y, PAD, PAD, 1);
        if (p === 'off') fill_rect(x + 1, y + 1, PAD - 2, PAD - 2, 0);
    });
    drawDottedV(TEXT_X - 5, top + 1, top + 1 + 3 * PITCH_Y + PAD);
    for (let r = 0; r < ON_ROWS; r++) {
        const y = top + 1 + r * PITCH_Y;
        if (vm.on.length === 0) { fontPrint(TEXT_X, y, fitText(vm.rows[r], BAR_W), 1); continue; }
        const e = vm.on[r];
        if (!e) continue;
        const more = r === ON_ROWS - 1 && vm.on.length > ON_ROWS;
        fontPrint(TEXT_X, y, more ? '+' + (vm.on.length - r) + ' MORE' : fitText(e.name, BAR_W - 4), 1);
        if (more) continue;
        if (e.kept) fill_rect(W - 4, y + 1, 3, 3, 1);
        fill_rect(TEXT_X, y + 6, BAR_W, 1, 1);
        fill_rect(TEXT_X, y + 6, Math.round(BAR_W * e.level), 3, 1);
    }
    drawHintBar(vm.hints);
}
