/* line-screen.ts — when the MONO screen is painted: whole with the frame, and
 * between frames only the rows where something moves, at most every FRAME_MS. */

import { drawLineBody, renderLineView } from '../renderer/line-view.js';
import { buildLineVM, resetLineVM, type LineVM } from './line-vm.js';

const FRAME_MS = 33;

let shown = '';        // what the moving rows show
let words = '';        // what stands around them
let paintedMs = -FRAME_MS;

const bodyOf = (vm: LineVM): string => JSON.stringify([vm.cells, vm.cur, vm.writes, vm.figure]);
const wordsOf = (vm: LineVM): string => JSON.stringify([vm.tab, vm.name, vm.right, vm.note, vm.how]);

/** The whole screen, with the frame. */
export function drawLineScreen(nowMs = Date.now()): void {
    const vm = buildLineVM(nowMs);
    renderLineView(vm);
    shown = bodyOf(vm);
    words = wordsOf(vm);
    paintedMs = nowMs;
}

/** Per tick while it is up. True when the whole screen has to be drawn again. */
export function lineScreenTick(nowMs = Date.now()): boolean {
    if (nowMs >= paintedMs && nowMs - paintedMs < FRAME_MS) return false;
    const vm = buildLineVM(nowMs);
    paintedMs = nowMs;
    if (wordsOf(vm) !== words) return true;
    const body = bodyOf(vm);
    if (body !== shown) { shown = body; drawLineBody(vm); }
    return false;
}

export function resetLineScreen(): void { shown = ''; words = ''; paintedMs = -FRAME_MS; resetLineVM(); }
