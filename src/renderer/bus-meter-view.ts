/* bus-meter-view.ts — the master MIX page's body: four wide strips, the three
 * send returns and the master, each a stereo meter with its level as a 1 px
 * line across it (the Session mixer's strip, mixer-view.ts, at 4x the width).
 * Header, bank bar and the held-knob toast stay Schwung's. */

import { fontPrint5x3 } from '../font/index5x3.js';
import type { DrawCtx } from './schwung-ctx.js';

const SCREEN_H = 64;
export const BUS_STRIPS = 4;
const PITCH = 32;
const STRIP_W = 20;
const LABEL_H = 7;
const LABELS = ['RT1', 'RT2', 'RT3', 'MST'];

/** `levels`: three positions per strip (level, left, right), 0..1.
 *  `held`: the strip whose knob is held, or -1. */
export function drawBusMeterBody(ctx: DrawCtx, band: { x: number; y: number; w: number; h: number },
                                 levels: ArrayLike<number>, held: number): void {
    const bottom = Math.min(band.y + band.h, SCREEN_H);
    const floor = bottom - LABEL_H - 1;
    const travel = floor - band.y;
    const rowOf = (f: number): number => floor - Math.round(Math.max(0, Math.min(1, f)) * travel);
    const emit = (x: number, y: number, w: number, h: number, c: number) => ctx.fillRect(x, y, w, h, c);
    const half = STRIP_W / 2;
    ctx.fillRect(band.x, band.y, band.w, bottom - band.y, 0);
    for (let i = 0; i < BUS_STRIPS; i++) {
        const x = band.x + i * PITCH + (PITCH - STRIP_W) / 2;
        const lvl = levels[i * 3], l = levels[i * 3 + 1], r = levels[i * 3 + 2];
        const topL = l > 0 ? rowOf(l) : floor + 1;
        const topR = r > 0 ? rowOf(r) : floor + 1;
        if (topL <= floor) ctx.fillRect(x, topL, half - 1, floor - topL + 1, 1);
        if (topR <= floor) ctx.fillRect(x + half + 1, topR, half - 1, floor - topR + 1, 1);
        /* The level line, XOR-ed against the meter under it per channel. */
        const y = rowOf(lvl);
        ctx.fillRect(x, y, half - 1, 1, y >= topL ? 0 : 1);
        ctx.fillRect(x + half + 1, y, half - 1, 1, y >= topR ? 0 : 1);
        const isHeld = i === held, c = isHeld ? 0 : 1;
        if (isHeld) ctx.fillRect(x, floor + 1, STRIP_W, LABEL_H, 1);
        fontPrint5x3(x + (STRIP_W - 11) / 2, floor + 2, LABELS[i], c, emit);
    }
}
