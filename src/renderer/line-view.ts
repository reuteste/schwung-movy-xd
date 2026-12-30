/* line-view.ts — a MONO track's line (seq/line-vm.ts): steps as blocks, joined
 * where they are tied, and the little figure on them (Bitlock's). Below the
 * note large, and how it is played. Pure: same model, same pixels. */

import { fontPrint, fontPrintLarge, fontWidth } from '../font/index.js';
import type { LineCell, LineFigure, LineVM } from '../seq/line-vm.js';
import { drawTabHeader } from './header.js';
import { centreText, roundFill } from './kit.js';
import { W } from './layout.js';
import { drawDottedH, drawDottedV } from './primitives.js';

/** The rows of the steps and the figure; what moves is only in these. */
export const LINE_TOP = 8, LINE_BOTTOM = 40;
const GROUND = 38, STEP_W = 8, FOOT_Y = 43;

/* Rows of the figure, feet at y 0: [x, y, width]. */
type Run = [x: number, y: number, w: number];
const runs = (rows: string[]): Run[] => rows.flatMap((r, y) =>
    [...r.matchAll(/#+/g)].map((m): Run => [m.index! - 2, y - rows.length, m[0].length]));
const POSES = [
    ['.###.', '#####', '#.#.#', '#####', '.#.#.'],
    ['.....', '.###.', '#.#.#', '#####', '##.##'],
    ['.###.', '#####', '#####', '#####', '.#.#.'],
].map(runs);
const EYES: Run[] = [[-1, -3, 1], [1, -3, 1]];

function put(list: Run[], x: number, y: number, color: number): void {
    for (const [dx, dy, w] of list) {
        const a = Math.max(0, x + dx), b = Math.min(W, x + dx + w);
        if (b > a) fill_rect(a, y + dy, b - a, 1, color);
    }
}

function drawFigure(f: LineFigure): void {
    for (const x of f.xs) {
        if (f.pose < 2) put(EYES, x, f.y, 0);   // over an accent they stay dark
        put(POSES[f.pose], x, f.y, 1);
    }
}

function drawCell(c: LineCell, i: number): void {
    const x = i * STEP_W, y = c.y!;
    if (!c.on) { fill_rect(Math.max(0, x - 1), y, i ? STEP_W : STEP_W - 1, 2, 1); return; }
    const top = c.accent ? y - 3 : y, h = c.accent ? 5 : 2;
    if (c.roll > 1) {
        const gap = [4, 3, 2][c.roll - 2];
        for (let n = 0; n < c.roll; n++) fill_rect(x + 1 + n * gap, top - (c.accent ? 0 : 1), c.roll === 2 ? 3 : 1, h + 1, 1);
    } else fill_rect(x + 1, top, c.short ? 3 : 6, h, 1);
    if (c.tieFrom === null) return;
    fill_rect(x, Math.min(y, c.tieFrom), 1, Math.abs(y - c.tieFrom) + 2, 1);
    if (i) fill_rect(x - 3, c.tieFrom, 3, 2, 1);
}

/** The steps and the figure alone; the rows are cleared first. */
export function drawLineBody(vm: LineVM): void {
    fill_rect(0, LINE_TOP, W, LINE_BOTTOM - LINE_TOP, 0);
    vm.cells.forEach((c, i) => {
        if (!c) return;
        fill_rect(i * STEP_W + 1, GROUND, 1, 1, 1);
        fill_rect(i * STEP_W + 5, GROUND, 1, 1, 1);
    });
    if (vm.cur >= 0 && vm.cur < vm.cells.length) {
        fill_rect(vm.cur * STEP_W, GROUND, STEP_W, 1, 1);
        fill_rect(vm.cur * STEP_W + 2, GROUND + 1, 4, 1, 1);
        if (vm.writes) drawDottedV(vm.cur * STEP_W, 11, GROUND - 1);
    }
    if (vm.empty) centreText(20, 'NO NOTES HERE');
    vm.cells.forEach((c, i) => { if (c && c.y !== null) drawCell(c, i); });
    if (vm.figure) drawFigure(vm.figure);
}

export function renderLineView(vm: LineVM): void {
    clear_screen();
    drawTabHeader(vm.tab, vm.name, vm.right);
    drawLineBody(vm);
    fontPrintLarge(1, 42, vm.note, 2);
    let edge = W;
    for (const s of [...vm.how].reverse()) {
        const w = fontWidth(s.name) + 4;
        edge -= w;
        if (s.on) roundFill(edge, FOOT_Y, w, 9, 1); else drawDottedH(edge + 2, edge + w - 3, FOOT_Y + 8);
        fontPrint(edge + 2, FOOT_Y + 2, s.name, s.on ? 0 : 1);
        edge -= 2;
    }
}
