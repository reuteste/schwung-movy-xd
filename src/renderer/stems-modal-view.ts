import { centreText, dimBody, drawHints, drawPanel } from './kit.js';
import { stemsModalTime } from '../seq/stems-modal.js';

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
