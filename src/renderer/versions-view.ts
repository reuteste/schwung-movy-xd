/* The BACKUPS list.
 *
 * Same row metrics and the same centred scroll window as the settings list —
 * they are the same gesture, and two lists that scroll differently under one
 * jog wheel is a bug the user feels before they can name it. */

import type { VersionsPageVM } from '../seq/versions-page-vm.js';
import { fontPrint, fontWidth } from '../font/index.js';
import { centreText, drawEmptyList, drawHints, drawRow, drawScrollbar, drawTitle, fitText, listRight } from './kit.js';
import { firstVisibleRow } from './flags-view.js';
import { W, LIST_ROW_H as ROW_H, LIST_TOP, TOAST_Y } from './layout.js';

/* Two lines above the toast band, for the confirm. Not the bottom of the
 * screen: tick.ts repaints the Loop Overview strip there every tick, outside
 * the dirty-frame block, and it would cut the second line in half. */
const FOOT_TOP = TOAST_Y - 2 * ROW_H;
/* This page's OWN row count. Borrowing the settings page's dropped a row that
 * fits: that list reserves a two-line hint band under itself, and this one
 * reserves those lines only while a confirm is up. */
export const VERSION_ROWS = Math.floor((TOAST_Y - 2 - LIST_TOP) / ROW_H);
/* Where the reason column starts. Fixed rather than measured so the three
 * columns line up down the list however long an individual label is. Set to
 * clear the widest age label — "YESTERDAY" (45px from x=2) ends at 47 — with a
 * two-pixel gap, otherwise a recent row reads "JUST NOWPRE-UNDO" as one word. */
const WHY_X = 49;

export function renderVersionsView(vm: VersionsPageVM): void {
    clear_screen();
    drawTitle('BACKUPS');

    if (vm.empty) {
        drawEmptyList('NO BACKUPS YET');
        return;
    }

    /* The settings list's window, on this list's own, larger row count. */
    const first = firstVisibleRow(vm.selected, vm.rows.length);
    const win = { first, visible: VERSION_ROWS, count: vm.rows.length };
    for (let i = 0; i < VERSION_ROWS && first + i < vm.rows.length; i++) {
        const r = vm.rows[first + i];
        const y = LIST_TOP + i * ROW_H;
        const c = drawRow(y, first + i === vm.selected, win);
        fontPrint(2, y, r.age, c);
        /* Right-aligned, because the count is what the eye scans for when
         * hunting the version that still has the work in it. The asterisk is
         * SEQ ONLY — no room for the words, and the confirm spells it out. */
        const tail = r.seqOnly ? r.clips + '*' : r.clips;
        const tailX = listRight(win) - fontWidth(tail);
        fontPrint(tailX, y, tail, c);
        /* Truncated to what is actually free, rather than trusted to fit. The
         * reason is the least load-bearing column — a longer label than the
         * screen has room for used to print straight THROUGH the clip count,
         * and a row that reads "BEFORE WIPE6 CLIPS" is worse than a clipped
         * word. */
        fontPrint(WHY_X, y, fitText(r.why, tailX - 3 - WHY_X), c);
    }

    drawScrollbar(LIST_TOP, win);

    if (vm.confirming) {
        fill_rect(0, FOOT_TOP - 3, W, 2 * ROW_H + 3, 0);
        drawHints([['CLICK', 'RESTORE'], ['BACK', 'CANCEL']], FOOT_TOP - 1);
        /* The honest half: Schwung's own four track slots live in Move's set
         * file, which movy cannot write. */
        centreText(FOOT_TOP + ROW_H + 1, 'SCHWUNG SLOTS NOT INCLUDED');
    }
}
