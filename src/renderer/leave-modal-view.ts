import { centreText, dimBody, drawHints, drawPanel, roundFill } from './kit.js';

const BOX_X = 16, BOX_W = 96;
const ROW_H = 10;

/* "Leave Movy XD?": the options under a rule, the selected one inverted, the way
 * out as a key cap. Drawn over whatever is on screen. A `note` adds a line
 * under the title ("Playback will stop"); the box grows by that line only, so
 * a dialog without one is unchanged. */
export function drawLeaveModal(labels: string[], sel: number, title = 'Leave Movy XD?', note = ''): void {
    const extra = note ? 8 : 0;
    const boxH = 24 + extra + labels.length * ROW_H;
    const y = Math.max(1, Math.min(12, 62 - boxH));

    dimBody();
    drawPanel(BOX_X, y, BOX_W, boxH);
    centreText(y + 3, title, 1, BOX_X, BOX_W);
    if (note) centreText(y + 11, note, 1, BOX_X, BOX_W);
    fill_rect(BOX_X + 4, y + 10 + extra, BOX_W - 8, 1, 1);

    const top = y + 13 + extra;
    for (let i = 0; i < labels.length; i++) {
        const ry = top + i * ROW_H;
        if (i === sel) roundFill(BOX_X + 5, ry, BOX_W - 10, ROW_H - 1, 1);
        centreText(ry + 2, labels[i], i === sel ? 0 : 1, BOX_X, BOX_W);
    }
    drawHints([['BACK', 'CANCEL']], y + boxH - 9, BOX_X, BOX_W);
}
