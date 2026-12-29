/* Undo toast lifetime. Split from label.ts so the renderer can stay pure and
 * label.ts stays a set of string helpers with no state. */

import { appState } from '../app/state.js';
import { undoToastVM, UNDO_TOAST_MS, type UndoToastVM } from './label.js';
import type { UndoResult } from './types.js';

let vm: UndoToastVM | null = null;
let since = 0;

export function showUndoToast(r: UndoResult, redo: boolean, nowMs = Date.now()): void {
    vm = undoToastVM(r, redo);
    since = nowMs;
    /* The toast is only painted on a frame that renders, and most pages are
     * idle — a page whose values did not change (or an undo that failed) would
     * otherwise show nothing at all. */
    appState.dirty = true;
}

export function undoToastActive(): boolean { return vm !== null; }
export function undoToast(): UndoToastVM | null { return vm; }

/** Returns true when the toast just expired, so the caller can mark dirty. */
export function undoToastTick(nowMs = Date.now()): boolean {
    /* A clock set back meanwhile ends it too, rather than leaving it up. */
    if (vm === null || (nowMs >= since && nowMs - since < UNDO_TOAST_MS)) return false;
    vm = null;
    return true;
}

export function resetUndoToast(): void {
    vm = null;
    since = 0;
}
