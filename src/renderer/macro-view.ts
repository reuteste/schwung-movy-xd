/* macro-view.ts — the MACRO page's body: the eight macros as named bars with
 * the tracks they move, or, while one is held, what it turns. And the two bars
 * map mode lays over whatever page is up (macro/map-mode.ts). Header and
 * bank bar stay Schwung's. */

import { fontPrint, fontWidth } from '../font/index.js';
import { drawTabHeader } from './header.js';
import { centreText, drawHintBar, fitText } from './kit.js';
import { TOAST_H, TOAST_Y, W } from './layout.js';

export interface MacroCellVM {
    name: string;
    /** 0..1. */
    level: number;
    /** The places it moves (T1, T3, M), each once. Empty: it turns nothing. */
    where: string[];
}
export interface MacroHeldVM { rows: { name: string; value: string }[] }

const CELL_W = 32, ROW_H = 27, BAR_W = 26, BAR_H = 5;
const HELD_ROWS = 6, HELD_H = 7;

/** As many places as fit, else the first and how many more. */
export function placesText(where: string[], w: number): string {
    const all = where.join(' ');
    return fontWidth(all) <= w ? all : where[0] + ' +' + (where.length - 1);
}

export function drawMacroBody(top: number, cells: MacroCellVM[]): void {
    fill_rect(0, top, W, 64 - top, 0);
    cells.forEach((c, i) => {
        const x = (i & 3) * CELL_W, y = top + (i >> 2) * ROW_H;
        if (c.where.length === 0) { centreText(y + 9, c.name, 1, x, CELL_W); return; }
        centreText(y + 1, fitText(c.name, CELL_W - 2), 1, x, CELL_W);
        fill_rect(x + 3, y + 8, BAR_W, BAR_H, 1);
        fill_rect(x + 4, y + 9, BAR_W - 2, BAR_H - 2, 0);
        fill_rect(x + 4, y + 9, Math.round((BAR_W - 2) * c.level), BAR_H - 2, 1);
        centreText(y + 16, placesText(c.where, CELL_W - 2), 1, x, CELL_W);
    });
}

/** The macro under the finger: every parameter and the value it is at. */
export function drawMacroHeld(top: number, vm: MacroHeldVM): void {
    fill_rect(0, top, W, 64 - top, 0);
    const n = vm.rows.length;
    if (n === 0) {
        centreText(top + 18, 'TURNS NOTHING YET');
        drawHintBar([['CLICK', 'ADD KNOBS']]);
        return;
    }
    const shown = n > HELD_ROWS ? HELD_ROWS - 1 : n;
    for (let i = 0; i < shown; i++) {
        const { name, value } = vm.rows[i], y = top + 2 + i * HELD_H, x = W - 2 - fontWidth(value);
        fontPrint(x, y, value, 1);
        fontPrint(2, y, fitText(name, x - 6), 1);
    }
    if (shown < n) fontPrint(2, top + 2 + shown * HELD_H, '+' + (n - shown) + ' MORE', 1);
    drawHintBar([['CLICK', 'CHANGE']]);
}

/** Map mode's header, over the page's own. */
export function drawMapHeader(vm: { tab: string; where: string; count: string }): void {
    fill_rect(0, 0, W, 7, 0);
    drawTabHeader(vm.tab, vm.where, vm.count);
}

/** ...and its line at the bottom. */
export function drawMapLine(text: string): void {
    fill_rect(0, TOAST_Y, W, TOAST_H, 1);
    centreText(TOAST_Y + 1, fitText(text, W - 4), 0);
}
