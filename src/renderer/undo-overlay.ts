/* Undo / redo toast: a panel over whatever view is up.
 *
 * An undo has to say three things — that it happened, what it was, and where —
 * and a single 128 px row cannot hold all three without abbreviating past
 * legibility. The arrow says undo or redo; a change of one number is shown as
 * the two numbers, the one it is NOW in the box; anything else in words.
 *
 * One size, whatever is in it: a box that shrank to its content ended up
 * half-covering a row of the view beneath it, which looked broken. */

import { fontPrint, fontWidth } from '../font/index.js';
import { fontPrintBig, fontWidthBig, BIG_FONT_HEIGHT } from '../font/big.js';
import type { UndoToastVM } from '../undo/label.js';
import { dimBody, drawPanel, fitText, roundFill } from './kit.js';
import { drawArrow, drawBits, ARROW_W } from './primitives.js';

const BOX_X = 4, BOX_Y = 13, BOX_W = 119, BOX_H = 40;
const ICON_X = BOX_X + 4, ICON_Y = BOX_Y + 5, ICON = 15;
const TEXT_X = ICON_X + ICON + 4;
const RIGHT = BOX_X + BOX_W - 4;
const FOOT_Y = BOX_Y + BOX_H - 9;
const GAP = 4;

/* 11 bits, the highest leftmost: an arrow turning back. Redo is its mirror. */
const UNDO = [0b00010000000, 0b00110000000, 0b01111111100, 0b00110000110, 0b00010000011,
              0b00000000011, 0b00000000011, 0b00000000110, 0b00111111100];
const REDO = UNDO.map((r) => {
    let m = 0;
    for (let i = 0; i < 11; i++) if (r & (1 << i)) m |= 1024 >> i;
    return m;
});

/** `T1: 16 -> 9` taken apart, or null when the change is not of one number. */
export function numberChange(detail: string): { target: string; from: string; to: string } | null {
    const m = /^(?:(.*): )?([-+]?\d[\w.%:/]*) -> ([-+]?\d[\w.%:/]*)$/.exec(detail);
    return m ? { target: m[1] ?? '', from: m[2], to: m[3] } : null;
}

export function drawUndoOverlay(vm: UndoToastVM): void {
    dimBody();
    drawPanel(BOX_X, BOX_Y, BOX_W, BOX_H);
    roundFill(ICON_X, ICON_Y, ICON, ICON, 1);
    drawBits(ICON_X + 2, ICON_Y + 3, vm.head === 'REDO' ? REDO : UNDO, 11, 0);

    const room = RIGHT - TEXT_X;
    const change = numberChange(vm.detail);
    const valuesW = change
        ? fontWidthBig(change.from) + GAP + ARROW_W + GAP + 2 + fontWidthBig(change.to) + 2 : Infinity;
    if (change && valuesW <= room) {
        /* The verb needs the line more than the head does: the arrow has said
         * which of the two this is. */
        const both = vm.head + ' ' + vm.verb;
        fontPrint(TEXT_X, ICON_Y, fitText(fontWidth(both) <= room ? both : vm.verb, room), 1);
        const y = ICON_Y + 10;
        let x = TEXT_X;
        fontPrintBig(x, y, change.from, 1);
        x += fontWidthBig(change.from) + GAP;
        drawArrow(x, y + 3);
        x += ARROW_W + GAP;
        roundFill(x, y - 2, fontWidthBig(change.to) + 4, BIG_FONT_HEIGHT + 4, 1);
        fontPrintBig(x + 2, y, change.to, 0);
        fontPrint(ICON_X, FOOT_Y, fitText(change.target, ICON + 2), 1);
        return;
    }
    fontPrint(TEXT_X, ICON_Y + 1, vm.head, 1);
    fontPrint(TEXT_X, ICON_Y + 10, fitText(vm.verb, room), 1);
    /* The full width of the box: names of files and clips land here. */
    if (vm.detail) fontPrint(ICON_X, FOOT_Y, fitText(vm.detail, RIGHT - ICON_X), 1);
}
