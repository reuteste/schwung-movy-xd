/* chain-row.ts — a chain as a row of its places, in the order the sound runs:
 * one box each with a picture of what it holds, the chosen one filled, its name
 * large below. An empty place is a dotted box with a plus. Seven fit; a longer
 * chain scrolls and shows dots on the side where it goes on. */

import { fontPrintLarge, fontWidth } from '../font/index.js';
import { drawTabHeader } from './header.js';
import { drawHintBar, fitText, roundFill, type Hint } from './kit.js';
import { drawDottedRect } from './primitives.js';
import { drawSlotIcon, type SlotIcon } from './slot-icons.js';
import { W } from './layout.js';

export interface ChainPlace {
    /** The place's own name: SYNTH, FX 1. */
    place: string;
    /** What it holds, and its picture; none when it is empty. */
    name?: string;
    icon?: SlotIcon;
}
export interface ChainRowVM { tab: string; places: ChainPlace[]; at: number; hints: Hint[] }

export const ROW_VISIBLE = 7;
const BOX_W = 17, BOX_H = 19, PITCH = 18, X0 = 1, Y = 10;
const NAME_W = W - 2;

function drawEdge(x: number): void {
    for (let y = Y + 2; y < Y + BOX_H - 1; y += 3) fill_rect(x, y, 1, 1, 1);
}

export function renderChainRow(vm: ChainRowVM): void {
    clear_screen();
    const n = vm.places.length, top = Math.max(0, Math.min(vm.at - 3, n - ROW_VISIBLE)), cur = vm.places[vm.at];
    drawTabHeader(vm.tab, cur.place, (vm.at + 1) + '/' + n);
    for (let i = 0; i < Math.min(ROW_VISIBLE, n); i++) {
        const p = vm.places[top + i], x = X0 + i * PITCH, on = top + i === vm.at;
        if (on || p.icon) roundFill(x, Y, BOX_W, BOX_H, 1);
        else drawDottedRect(x, Y, BOX_W, BOX_H);
        if (!on && p.icon) fill_rect(x + 1, Y + 1, BOX_W - 2, BOX_H - 2, 0);
        drawSlotIcon(x + 3, Y + 4, p.icon ?? 'add', on ? 0 : 1);
    }
    if (top > 0) drawEdge(0);
    if (top + ROW_VISIBLE < n) drawEdge(W - 1);
    const name = cur.name ?? 'EMPTY', z = fontWidth(name) * 2 <= NAME_W ? 2 : 1;
    const text = fitText(name, NAME_W);
    fontPrintLarge((W - fontWidth(text) * z) >> 1, z > 1 ? 35 : 38, text, z);
    drawHintBar(vm.hints);
}
