/* count-view.ts — the beats left before a recording starts, to be read from a
 * distance: the number, and one box a beat that empties. */

import { fontPrintLarge } from '../font/index.js';
import { drawTabHeader } from './header.js';
import { drawHintBar } from './kit.js';

const DIGIT = 7, DIGIT_X = 14, DIGIT_Y = 14;
const BOX_X = 62, BOX_Y = 13, BOX_W = 29, BOX_H = 17, STEP_X = 32, STEP_Y = 20;

/** `wait`: it is playing, and the take waits for the next bar. */
export function renderCountView(tab: string, left: number, wait: boolean): void {
    clear_screen();
    drawTabHeader(tab, wait ? 'NEXT BAR' : 'COUNT-IN', wait ? 'REC WAITS' : 'REC');
    fontPrintLarge(DIGIT_X, DIGIT_Y, String(left), DIGIT);
    for (let i = 0; i < 4; i++) {
        const x = BOX_X + (i & 1) * STEP_X, y = BOX_Y + (i >> 1) * STEP_Y;
        if (i < left) fill_rect(x, y, BOX_W, BOX_H, 1);
        else for (let d = 0; d < BOX_W; d += 3) fill_rect(x + d, y + BOX_H - 1, 1, 1, 1);
    }
    drawHintBar([['REC', 'CANCEL']]);
}
