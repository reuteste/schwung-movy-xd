/* The big centred freeze toast (seq/freeze-toast.ts). Drawn over whatever is
 * on screen, like the leave dialog. Pure: same inputs, same pixels. */

import { centreText, dimBody, drawHints, drawPanel } from './kit.js';

const BOX_X = 7, BOX_Y = 18, BOX_W = 113, BOX_H = 28;

export function drawFreezeToast(trackLabel: string): void {
    dimBody();
    drawPanel(BOX_X, BOX_Y, BOX_W, BOX_H);
    centreText(BOX_Y + 4, `${trackLabel} IS FROZEN`, 1, BOX_X, BOX_W);
    fill_rect(BOX_X + 4, BOX_Y + 11, BOX_W - 8, 1, 1);
    /* The way out, under what is the matter. */
    drawHints([['SHIFT+TRACK', 'UNFREEZE']], BOX_Y + 16, BOX_X, BOX_W);
}
