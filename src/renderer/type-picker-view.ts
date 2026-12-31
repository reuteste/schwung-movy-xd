/* The SELECT TYPE screen and the one for PADS (seq/type-picker-vm.ts): the
 * choices down the left, each with a 7×5 icon, the cursor row inverted, a dot on the current
 * type; the description of the type under the cursor in the column beside.
 * The bottom rows are the hints'. */

import type { TypePickerVM, TypeIcon } from '../seq/type-picker-vm.js';
import { fontPrint, fontWidth, FONT_HEIGHT } from '../font/index.js';
import { drawTabHeader } from './header.js';
import { drawHintBar, roundFill } from './kit.js';
import { drawBits } from './primitives.js';
import { wrapWords } from './wrap.js';
import { W, TOAST_Y } from './layout.js';

/* Five rows with room between them, six without. */
const ROOMY = 5;
const LIST_TOP = 12;
const LIST_MIN = 50;
const LABEL_X = 12, DOT_ROOM = 8;
const LINE_H = FONT_HEIGHT + 2;
export const DESC_LINES = Math.floor((TOAST_Y - LIST_TOP) / LINE_H);

/* Rows of 7 pixels, bit 6 = leftmost: a keyboard, a 3×2 pad grid, a note, a
 * waveform; pads in shifted rows, keys under chords, stacked notes, switches, a MIDI socket. */
const ICON_BITS: Record<TypeIcon, number[]> = {
    keys: [0b1111111, 0b1010101, 0b1010101, 0b1111111, 0b1111111],
    drum: [0b1101101, 0b1101101, 0b0000000, 0b1101101, 0b1101101],
    note: [0b0000110, 0b0000101, 0b0000100, 0b0111100, 0b0111100],
    wave: [0b0001000, 0b0101010, 0b1111111, 0b0101010, 0b0001000],
    fourths: [0b0011011, 0b0000000, 0b0110110, 0b0000000, 0b1101100],
    own: [0b1101011, 0b1101011, 0b0000000, 0b1010101, 0b1111111],
    chords: [0b0111110, 0b0000000, 0b0111110, 0b0000000, 0b0111110],
    switches: [0b1110111, 0b1010111, 0b1110111, 0b0000000, 0b1111111],
    din: [0b0111110, 0b1000001, 0b1010101, 0b1000001, 0b0111110],
};

export function renderTypePicker(vm: TypePickerVM): void {
    clear_screen();
    const listW = Math.max(LIST_MIN, LABEL_X + DOT_ROOM + Math.max(...vm.rows.map((r) => fontWidth(r.label))));
    const descX = listW + 5;
    drawTabHeader(vm.tab, vm.title, '');
    fill_rect(0, 7, W, 1, 1);
    const tight = vm.rows.length > ROOMY, rowH = tight ? 8 : 9, top = tight ? 10 : LIST_TOP;
    for (let i = 0; i < vm.rows.length; i++) {
        const row = vm.rows[i];
        const y = top + i * rowH;
        const fg = row.selected ? 0 : 1;
        if (row.selected) roundFill(0, y - (tight ? 1 : 2), listW, tight ? 7 : rowH, 1);
        drawBits(2, y, ICON_BITS[row.icon], 7, fg);
        fontPrint(LABEL_X, y, row.label, fg);
        if (row.current) fill_rect(listW - 5, y + 1, 3, 3, fg);
    }
    fill_rect(listW + 2, LIST_TOP - 2, 1, TOAST_Y - LIST_TOP + 2, 1);
    const lines = wrapWords(vm.desc, W - descX - 1);
    for (let i = 0; i < DESC_LINES && i < lines.length; i++) fontPrint(descX, LIST_TOP + i * LINE_H, lines[i], 1);
    drawHintBar([['CLICK', 'SET']]);
}
