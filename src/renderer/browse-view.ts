/* The module browser: the slot in the tab with the module it holds beside it,
 * the slot's picture, and four large rows. A small square marks the loaded
 * module (as in SELECT TYPE). A name the large face cannot fit or spell falls
 * back to movy's small one. */

import type { BrowseVM } from '../browser/browse-vm.js';
import { fontPrint } from '../font/index.js';
import { drawTabHeader } from './header.js';
import { bigCanPrint, bigPrint, bigWidth } from './big-font.js';
import { drawEmptyList, drawHintBar, drawScrollbar, fitText, roundFill } from './kit.js';
import { drawDottedV } from './primitives.js';
import { drawSlotIcon } from './slot-icons.js';
import { W } from './layout.js';

const VISIBLE = 4;
const ROW_H = 11;
const TOP = 10;
const LIST_X = 32;
const TEXT_X = LIST_X + 3;
const MARK = 3;

export function renderBrowseView(vm: BrowseVM): void {
    clear_screen();
    const n = vm.modules.length;
    drawTabHeader(vm.slot, vm.loadedName, n ? `${vm.index + 1}/${n}` : '');
    fill_rect(0, 7, W, 1, 1);
    if (n === 0) {
        drawEmptyList('NO MODULES FOUND');
        drawHintBar([['BACK', 'CANCEL']]);
        return;
    }
    drawSlotIcon(3, 21, vm.icon);
    drawDottedV(LIST_X - 3, TOP + 1, TOP + VISIBLE * ROW_H - 1);

    const first = Math.max(0, Math.min(vm.index - 1, n - VISIBLE));
    const win = { first, visible: VISIBLE, count: n };
    const right = n > VISIBLE ? W - 4 : W;        // clear of the scrollbar
    for (let i = 0; i < VISIBLE && first + i < n; i++) {
        const k = first + i;
        const y = TOP + i * ROW_H;
        const c = k === vm.index ? 0 : 1;
        if (!c) roundFill(LIST_X, y, right - LIST_X, ROW_H, 1);
        const markX = right - MARK - 3;
        const room = (k === vm.loaded ? markX - 2 : right - 2) - TEXT_X;
        const name = vm.modules[k].name;
        if (bigCanPrint(name) && bigWidth(name) <= room) bigPrint(TEXT_X, y + 2, name, c);
        else fontPrint(TEXT_X, y + 3, fitText(name, room), c);
        if (k === vm.loaded) fill_rect(markX, y + 4, MARK, MARK, c);
    }
    drawScrollbar(TOP + 1, win, ROW_H);
    drawHintBar([['CLICK', 'LOAD'], ['BACK', 'CANCEL']]);
}
