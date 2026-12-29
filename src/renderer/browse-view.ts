import { fontPrint } from '../font/index.js';
import { drawEmptyList, drawHintBar, drawRow, drawScrollbar, drawTitle, fitText, listRight } from './kit.js';
import { LIST_ROW_H, LIST_TOP, TOAST_Y } from './layout.js';

const VISIBLE = Math.floor((TOAST_Y - 2 - LIST_TOP) / LIST_ROW_H);

export function renderBrowseView(modules: { name: string }[], browseIndex: number, title = 'Module'): void {
    clear_screen();
    drawTitle(title);

    if (modules.length === 0) {
        drawEmptyList('NO MODULES FOUND');
    } else {
        const first = Math.max(0, Math.min(browseIndex - Math.floor(VISIBLE / 2), modules.length - VISIBLE));
        const win = { first, visible: VISIBLE, count: modules.length };
        for (let i = 0; i < VISIBLE && first + i < modules.length; i++) {
            const y = LIST_TOP + i * LIST_ROW_H;
            const c = drawRow(y, first + i === browseIndex, win);
            fontPrint(3, y, fitText(modules[first + i].name, listRight(win) - 3), c);
        }
        drawScrollbar(LIST_TOP, win);
    }
    drawHintBar(modules.length ? [['CLICK', 'LOAD'], ['BACK', 'CANCEL']] : [['BACK', 'CANCEL']]);
}
