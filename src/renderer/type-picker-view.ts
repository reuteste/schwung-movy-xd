/* The SELECT TYPE screen (seq/type-picker-vm.ts): the five types down the
 * left, each with a 7×5 icon, the cursor row inverted, a dot on the current
 * type; the description of the type under the cursor in the column beside.
 * The bottom rows are the hints'. */

import type { TypePickerVM, TypeIcon } from '../seq/type-picker-vm.js';
import { fontPrint, FONT_HEIGHT } from '../font/index.js';
import { drawTabHeader } from './header.js';
import { drawHintBar, roundFill } from './kit.js';
import { drawBits } from './primitives.js';
import { wrapWords } from './wrap.js';
import { W, TOAST_Y } from './layout.js';

const ROW_H = 9;
const LIST_TOP = 12;
const LIST_W = 50;
const DESC_X = LIST_W + 5;
const DESC_W = W - DESC_X - 1;
const LINE_H = FONT_HEIGHT + 2;
export const DESC_LINES = Math.floor((TOAST_Y - LIST_TOP) / LINE_H);

/* Rows of 7 pixels, bit 6 = leftmost: a keyboard, a 3×2 pad grid, a note, a
 * waveform. */
const ICON_BITS: Record<TypeIcon, number[]> = {
    keys: [0b1111111, 0b1010101, 0b1010101, 0b1111111, 0b1111111],
    drum: [0b1101101, 0b1101101, 0b0000000, 0b1101101, 0b1101101],
    note: [0b0000110, 0b0000101, 0b0000100, 0b0111100, 0b0111100],
    wave: [0b0001000, 0b0101010, 0b1111111, 0b0101010, 0b0001000],
};

export function renderTypePicker(vm: TypePickerVM): void {
    clear_screen();
    drawTabHeader(vm.tab, 'TYPE', '');
    fill_rect(0, 7, W, 1, 1);
    for (let i = 0; i < vm.rows.length; i++) {
        const row = vm.rows[i];
        const y = LIST_TOP + i * ROW_H;
        const fg = row.selected ? 0 : 1;
        if (row.selected) roundFill(0, y - 2, LIST_W, ROW_H, 1);
        drawBits(2, y, ICON_BITS[row.icon], 7, fg);
        fontPrint(12, y, row.label, fg);
        if (row.current) fill_rect(LIST_W - 5, y + 1, 3, 3, fg);
    }
    fill_rect(LIST_W + 2, LIST_TOP - 2, 1, TOAST_Y - LIST_TOP + 2, 1);
    const lines = wrapWords(vm.desc, DESC_W);
    for (let i = 0; i < DESC_LINES && i < lines.length; i++) fontPrint(DESC_X, LIST_TOP + i * LINE_H, lines[i], 1);
    drawHintBar([['CLICK', 'SET']]);
}
