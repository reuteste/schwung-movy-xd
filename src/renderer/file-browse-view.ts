import type { FileBrowserState } from '../app/state.js';
import { fontPrint } from '../font/index.js';
import { drawEmptyList, drawRow, drawScrollbar, drawTitle, fitText, listRight } from './kit.js';
import { drawBits } from './primitives.js';
import { LIST_ROW_H, LIST_TOP } from './layout.js';

const VISIBLE = Math.floor((64 - LIST_TOP) / LIST_ROW_H);
/* Bit 6 = leftmost. A folder, in the column every name is indented past. */
const FOLDER = [0b1110000, 0b1111111, 0b1000001, 0b1000001, 0b1111111];
const NAME_X = 12;

export function renderFileBrowseView(state: FileBrowserState): void {
    clear_screen();

    const dir = state.currentDir;
    drawTitle(dir.length > 18 ? '...' + dir.slice(-15) : dir);

    const { items, selectedIndex } = state;
    if (items.length === 0) {
        drawEmptyList('NO FILES');
        return;
    }

    const first = Math.max(0, Math.min(selectedIndex - Math.floor(VISIBLE / 2), items.length - VISIBLE));
    const win = { first, visible: VISIBLE, count: items.length };
    for (let i = 0; i < VISIBLE && first + i < items.length; i++) {
        const item = items[first + i];
        const y = LIST_TOP + i * LIST_ROW_H;
        const c = drawRow(y, first + i === selectedIndex, win);
        if (item.isDir) drawBits(3, y, FOLDER, 7, c);
        fontPrint(NAME_X, y, fitText(item.name, listRight(win) - NAME_X), c);
    }
    drawScrollbar(LIST_TOP, win);
}
