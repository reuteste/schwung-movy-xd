import { fontPrint, fontWidth } from '../font/index.js';
import { fontPrintBig, fontWidthBig } from '../font/big.js';
import { dimBody, drawPanel } from './kit.js';

/* Volume slider, drawn over whatever view is on screen while a volume-knob
 * gesture runs: hold-track+volume (mixer/track-volume.ts, the full 0-400% slot
 * range with a tick at unity, since boost is worth seeing coming) and, where
 * movy owns the knob, the master (mixer/master-volume.ts, topped at unity).
 * The travel is the knob's dB ladder, not raw amplitude — `frac`/`unityFrac`
 * come from the gesture so the mapping lives in one place. */

const BOX_X = 6, BOX_Y = 13, BOX_W = 114, BOX_H = 41;
const BAR_X = BOX_X + 6, BAR_W = BOX_W - 12, BAR_Y = BOX_Y + 22, BAR_H = 9;
/* The bar's cells: 2 px lit, 1 px of ground. The last lit one may be half. */
const CELL = 3;

export interface VolumeOverlayVM {
    title: string;
    value: number;      // linear amplitude, for the readouts
    frac: number;       // 0..1 fill position
    unityFrac: number;  // 0..1 position of the 100% mark
}

/* Gain readout. The field report was in dB ("goes silent around -8.5 dB"), and
 * dB is what the ladder steps in, so it leads; the percentage stays because it
 * is what schwung's own chain settings show for this param. */
function dbLabel(value: number): string {
    if (value <= 0) return '-inf';
    const db = 20 * Math.log10(value);
    return (db > 0 ? '+' : '') + db.toFixed(1);
}

/** What is being turned ("T1 VOLUME") on two short lines, the dB beside it in
 *  the big face, and the ladder under both. */
export function drawVolumeOverlay(vm: VolumeOverlayVM): void {
    dimBody();
    drawPanel(BOX_X, BOX_Y, BOX_W, BOX_H);

    const [who, ...what] = vm.title.split(' ');
    fontPrint(BAR_X, BOX_Y + 5, who.replace(/^T(?=\d)/, 'TRACK '), 1);
    fontPrint(BAR_X, BOX_Y + 13, what.join(' '), 1);
    const unitX = BAR_X + BAR_W - fontWidth('DB');
    const db = dbLabel(vm.value).toUpperCase();
    fontPrintBig(unitX - 4 - fontWidthBig(db), BOX_Y + 6, db, 1);
    fontPrint(unitX, BOX_Y + 12, 'DB', 1);

    const fillW = Math.round(BAR_W * Math.min(1, Math.max(0, vm.frac)));
    for (let x = 0; x < BAR_W; x += CELL) {
        const lit = Math.min(CELL - 1, fillW - x);
        if (lit > 0) fill_rect(BAR_X + x, BAR_Y, lit, BAR_H, 1);
        else fill_rect(BAR_X + x, BAR_Y + (BAR_H >> 1), CELL - 1, 1, 1);
    }

    /* Unity mark below the bar, at 100% on the same ladder as the fill. */
    fill_rect(BAR_X + Math.round((BAR_W - 1) * vm.unityFrac), BAR_Y + BAR_H, 1, 2, 1);
    fontPrint(BAR_X, BOX_Y + BOX_H - 8, Math.round(vm.value * 100) + '%', 1);
}
