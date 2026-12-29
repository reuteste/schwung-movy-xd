/* The SETS list: movy's own Sets, newest first, under a NEW SET action row.
 *
 * Row metrics and the centred scroll window are the settings list's — the
 * same gesture under the same wheel must scroll the same way. The bottom rows
 * are the icon footer, so this view is excluded from the Loop strip (tick.ts)
 * exactly as the CPU meter is. */

import type { SetsPageVM } from '../seq/sets-page-vm.js';
import { fontPrint, fontWidth } from '../font/index.js';
import { centreText, drawHints, drawRow, drawScrollbar, drawTitle, fitText, listRight } from './kit.js';
import { drawBits } from './primitives.js';
import { drawIconFooter, FOOTER_Y } from './button-icons.js';
import { W, LIST_ROW_H as ROW_H, LIST_TOP } from './layout.js';

export const SETS_ROWS = Math.floor((FOOTER_Y - 1 - LIST_TOP) / ROW_H);
const CONFIRM_TOP = FOOTER_Y - 2 * ROW_H - 1;
const NAME_X = 11;
const PLUS = [0b00100, 0b00100, 0b11111, 0b00100, 0b00100];
const PLAY = [0b100, 0b110, 0b111, 0b110, 0b100];

export function firstSetsRow(selected: number, count: number): number {
    const half = Math.floor(SETS_ROWS / 2);
    return Math.max(0, Math.min(selected - half, count - SETS_ROWS));
}

export function renderSetsView(vm: SetsPageVM): void {
    clear_screen();
    const sets = vm.rows.length - 1;
    drawTitle('SETS', vm.mode === 'loading' ? '' : sets + (sets === 1 ? ' SET' : ' SETS'));
    if (vm.mode === 'loading') {
        centreText(30, 'READING SETS...');
        return;
    }
    const first = firstSetsRow(vm.selected, vm.rows.length);
    const win = { first, visible: SETS_ROWS, count: vm.rows.length };
    const right = listRight(win);
    for (let i = 0; i < SETS_ROWS && first + i < vm.rows.length; i++) {
        const r = vm.rows[first + i];
        const y = LIST_TOP + i * ROW_H;
        const c = drawRow(y, first + i === vm.selected, win);
        /* The column before the names: a plus on the action row, a play mark
         * on the open Set. */
        if (r.isNew) drawBits(3, y, PLUS, 5, c);
        else if (r.current) drawBits(4, y, PLAY, 3, c);
        const name = r.isNew ? 'NEW SET' : r.name;
        /* The clip count only when it fits beside the WHOLE name: a count that
         * costs the name its end trades the thing you read for the thing you
         * glance at. */
        const countX = right - fontWidth(r.clips);
        if (r.clips && NAME_X + fontWidth(name) + 4 <= countX) fontPrint(countX, y, r.clips, c);
        fontPrint(NAME_X, y, fitText(name, right - NAME_X), c);
    }
    drawScrollbar(LIST_TOP, win);
    if (vm.confirm) {
        fill_rect(0, CONFIRM_TOP - 1, W, 2 * ROW_H + 1, 0);
        centreText(CONFIRM_TOP, fitText(vm.confirm, W - 4));
        drawHints([['CLICK', 'DELETE'], ['BACK', 'CANCEL']], CONFIRM_TOP + ROW_H - 1);
    }
    drawIconFooter([['capture', 'RENAME'], ['copy', 'DUP'], ['delete', 'DEL']]);
}
