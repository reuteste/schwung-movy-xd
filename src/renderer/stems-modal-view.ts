import { centreText, dimBody, drawHints, drawPanel, roundFill, type Hint } from './kit.js';
import { fontPrint, fontWidth } from '../font/index.js';
import { stemsModalTime } from '../seq/stems-modal.js';
import type { StemsMenuView } from '../seq/stems-menu.js';

const BOX_X = 14, BOX_W = 100, BOX_Y = 10, BOX_H = 42;
const BAR_X = BOX_X + 8, BAR_W = BOX_W - 16, BAR_Y = BOX_Y + 14, BAR_H = 5;

/* "Exporting stems": a progress bar, the percent and the time, and Back to
 * stop. Saving shows a full bar until the files are closed. */
export function drawStemsModal(v: { pct: number; secs: number; saving: boolean }): void {
    dimBody();
    drawPanel(BOX_X, BOX_Y, BOX_W, BOX_H);
    centreText(BOX_Y + 4, v.saving ? 'SAVING STEMS' : 'EXPORTING STEMS', 1, BOX_X, BOX_W);
    const pct = v.saving ? 100 : Math.max(0, Math.min(100, v.pct));
    fill_rect(BAR_X, BAR_Y, BAR_W, BAR_H, 1);
    fill_rect(BAR_X + 1, BAR_Y + 1, BAR_W - 2, BAR_H - 2, 0);
    const fill = Math.round((BAR_W - 2) * pct / 100);
    if (fill > 0) fill_rect(BAR_X + 1, BAR_Y + 1, fill, BAR_H - 2, 1);
    centreText(BAR_Y + BAR_H + 3, v.saving ? 'PLEASE WAIT' : pct + '%  ' + stemsModalTime(v.secs), 1, BOX_X, BOX_W);
    if (!v.saving) drawHints([['BACK', 'STOP']], BOX_Y + BOX_H - 9, BOX_X, BOX_W);
}

const MENU_X = 3, MENU_W = 121, MENU_Y = 11, MENU_H = 41;
const SWITCH_W = 15, SWITCH_H = 7;

/* "Export stems" / "Record stems": the master file's switch under the jog, and
 * the click that starts. A running take has its time in the switch's place. */
export function drawStemsMenu(v: StemsMenuView): void {
    dimBody();
    drawPanel(MENU_X, MENU_Y, MENU_W, MENU_H);
    centreText(MENU_Y + 4, v.title, 1, MENU_X, MENU_W);
    fill_rect(MENU_X + 4, MENU_Y + 11, MENU_W - 8, 1, 1);
    const y = MENU_Y + 17;
    if (v.master === null) centreText(y + 1, v.note, 1, MENU_X, MENU_W);
    else {
        drawHints([['TURN', 'MASTER']], y, MENU_X + 6, 0);
        const text = v.master ? 'ON' : 'OFF', x = MENU_X + MENU_W - 8 - fontWidth('OFF');
        fontPrint(x, y + 1, text, 1);
        const sx = x - 4 - SWITCH_W;
        roundFill(sx, y, SWITCH_W, SWITCH_H, 1);
        if (!v.master) roundFill(sx + 1, y + 1, SWITCH_W - 2, SWITCH_H - 2, 0);
        roundFill(v.master ? sx + SWITCH_W - 6 : sx + 2, y + 2, 4, 3, v.master ? 0 : 1);
    }
    const hints: Hint[] = v.click ? [['CLICK', v.click]] : [];
    drawHints([...hints, ['BACK', 'CLOSE']], MENU_Y + MENU_H - 10, MENU_X, MENU_W);
}
