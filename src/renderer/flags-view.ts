import type { FlagsPageVM } from '../seq/flags-page-vm.js';
import { fontPrint, fontWidth } from '../font/index.js';
import { drawEmptyList, drawHints, drawRow, drawScrollbar, drawTitle, listRight } from './kit.js';
import { wrapWords } from './wrap.js';
import { W, LIST_ROW_H as ROW_H, LIST_TOP, TOAST_Y } from './layout.js';

/* The band at the bottom that explains the selected row. A settings name has to
 * fit a row next to its value, which is never enough room to say what the
 * setting does — and this page is the only place a user meets these. */
export const HINT_LINES = 2;
export const HINT_W     = W - 4;
/* Above TOAST_Y, not the bottom of the screen. Those last rows are spoken for:
 * the toast band, and the Loop Overview strip that `tick.ts` repaints EVERY
 * tick, outside the dirty-frame block. A band at the bottom of the screen had
 * its second line cut in half a few milliseconds after the page drew it —
 * visible only on the device, because no local suite rendered a view and then
 * ticked. `browser-test/app-loop.mjs` does now. */
export const HINT_TOP = TOAST_Y - HINT_LINES * ROW_H;

const LIST_BOT = HINT_TOP - 2;

/** Rows that fit — exported so the scroll window can be asserted without
 *  rendering. */
export const VISIBLE_ROWS = Math.floor((LIST_BOT - LIST_TOP) / ROW_H);

/** First row drawn, given the selection. Keeps the selection centred until the
 *  list runs out at either end, exactly as the file browser does — the two are
 *  the same gesture and must not scroll differently. */
export function firstVisibleRow(selected: number, count: number): number {
    const half = Math.floor(VISIBLE_ROWS / 2);
    return Math.max(0, Math.min(selected - half, count - VISIBLE_ROWS));
}

/** `title`: the Settings page, or another list drawn the same way (the
 *  track menu, seq/track-menu.ts). */
export function renderFlagsView(vm: FlagsPageVM, title = 'SETTINGS'): void {
    clear_screen();
    drawTitle(title);

    if (vm.rows.length === 0) {
        drawEmptyList('NOTHING HERE');
        return;
    }

    drawHint(vm);

    const start = firstVisibleRow(vm.selected, vm.rows.length);
    const win = { first: start, visible: VISIBLE_ROWS, count: vm.rows.length };
    for (let i = 0; i < VISIBLE_ROWS; i++) {
        const idx = start + i;
        if (idx >= vm.rows.length) break;
        const row = vm.rows[idx];
        const y   = LIST_TOP + i * ROW_H;
        // Inverted band for the selection, so the name and the value are both
        // legible on it — a caret would have to sit in the name column and eat
        // the space the longer flag names need.
        const fg = drawRow(y, row.selected, win);
        fontPrint(3, y, row.name, fg);
        fontPrint(listRight(win) - fontWidth(row.value), y, row.value, fg);
    }
    drawScrollbar(LIST_TOP, win);
}

/* Drawn before the rows, so a list long enough to reach the band is covered by
 * it rather than the other way round — the explanation is the part a reader
 * needs whole. */
function drawHint({ hint, caps }: FlagsPageVM): void {
    /* A rule, because the selection band is a filled rectangle and can sit
     * directly above this — without it the explanation reads as one more row,
     * inverted or not. */
    fill_rect(0, HINT_TOP - 2, W, 1, 1);
    if (caps) {
        caps.slice(0, HINT_LINES).forEach((row, i) => drawHints(row, HINT_TOP + i * (ROW_H + 1) - 1));
        return;
    }
    const lines = wrapWords(hint, HINT_W);
    for (let i = 0; i < HINT_LINES && i < lines.length; i++) {
        fontPrint(2, HINT_TOP + i * ROW_H, lines[i], 1);
    }
}
