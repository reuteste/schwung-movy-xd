/* list-view.ts — every list, drawn one way: its name in the tab, the position
 * on the right, a small square on the entry that is loaded, open or current,
 * the scrollbar, and what the buttons do in the bottom row.
 *
 * Large type is for choosing by name (modules, sounds): four rows. Small type
 * is for many rows or a name with a value: six, or four and a line of help. A
 * question takes the lower third and leaves the list visible above it.
 *
 * The bottom row is also the Loop strip's, which tick.ts repaints outside the
 * dirty frame: every list has to be left out of it there. */

import { fontPrint, fontWidth } from '../font/index.js';
import { bigCanPrint, bigPrint, bigWidth } from './big-font.js';
import { drawTabHeader } from './header.js';
import { centreText, drawEmptyList, drawHintBar, drawRow, drawScrollbar, fitText, listRight, roundFill,
         type Hint, type ListWindow } from './kit.js';
import { drawBits, drawDottedV } from './primitives.js';
import { drawSlotIcon, type SlotIcon } from './slot-icons.js';
import { LIST_ROW_H, LIST_TOP, TOAST_Y, W } from './layout.js';
import { wrapWords } from './wrap.js';

export type ListSign = 'here' | 'folder' | 'plus';
export interface ListRow {
    name: string;
    value?: string;
    /** A second column (Backups). */
    mid?: string;
    sign?: ListSign;
}
export interface ListVM {
    tab: string;
    name?: string;
    rows: ListRow[];
    selected: number;
    /** Instead of "2/5". */
    pos?: string;
    large?: boolean;
    /** The module browser's picture, left of the rows. */
    icon?: SlotIcon;
    /** One or two lines about the selected row. */
    help?: string;
    hints: Hint[];
    /** Said in the bottom row in place of the hints. */
    status?: string;
    /** Why there are no rows. */
    empty?: string;
    ask?: { verb: string; name: string; note?: string } | null;
}

export const HELP_LINES = 2, HELP_W = W - 4;
const HELP_ROWS = 4, SMALL_ROWS = 6, LARGE_ROWS = 4;
const LARGE_H = 11, LARGE_TOP = 10;
const RULE_Y = 40, ASK_Y = 43;
const PICTURE_W = 32, MID_X = 49;

const FOLDER = [0b1110000, 0b1111111, 0b1000001, 0b1000001, 0b1111111];
const PLUS = [0b00100, 0b00100, 0b11111, 0b00100, 0b00100];

/** Rows on screen. */
export function listRows(vm: ListVM): number {
    if (vm.large) return LARGE_ROWS - (vm.ask ? 1 : 0);
    return vm.ask || vm.help !== undefined ? HELP_ROWS : SMALL_ROWS;
}

/** The first of them: the selection stays in the middle until the list ends. */
export function listFirst(vm: ListVM): number {
    const n = listRows(vm);
    return Math.max(0, Math.min(vm.selected - (vm.large ? 1 : n >> 1), vm.rows.length - n));
}

function drawSign(x: number, y: number, sign: ListSign | undefined, c: number): void {
    if (sign === 'folder') drawBits(x - 1, y, FOLDER, 7, c);
    else if (sign === 'plus') drawBits(x, y, PLUS, 5, c);
    else if (sign === 'here') fill_rect(x + 1, y + 1, 3, 3, c);
}

export function renderList(vm: ListVM): void {
    clear_screen();
    const n = vm.rows.length;
    drawTabHeader(fitText(vm.tab, W - 40), vm.name ?? '', vm.pos ?? (n ? `${vm.selected + 1}/${n}` : ''));
    fill_rect(0, 7, W, 1, 1);
    if (n === 0) {
        drawEmptyList(vm.empty ?? 'NOTHING HERE');
    } else {
        const win = { first: listFirst(vm), visible: listRows(vm), count: n };
        if (vm.large) largeRows(vm, win); else smallRows(vm, win);
    }
    if (vm.ask) drawAsk(vm.ask);
    else if (vm.status) { fill_rect(0, TOAST_Y, W, 7, 0); centreText(TOAST_Y + 1, fitText(vm.status, W - 4)); }
    else drawHintBar(vm.hints);
}

/* Where the names start: clear of the sign column, when any row has a sign. */
const nameX = (vm: ListVM): number => (vm.rows.some((r) => r.sign) ? 11 : 3);

function largeRows(vm: ListVM, win: ListWindow): void {
    const x0 = vm.icon ? PICTURE_W : 0, x = x0 + nameX(vm);
    const right = win.count > win.visible ? W - 4 : W;      // clear of the scrollbar
    if (vm.icon) {
        drawSlotIcon(3, 21, vm.icon, 1, 2);
        drawDottedV(PICTURE_W - 3, LARGE_TOP + 1, LARGE_TOP + LARGE_ROWS * LARGE_H - 1);
    }
    for (let i = 0; i < win.visible && win.first + i < win.count; i++) {
        const r = vm.rows[win.first + i], y = LARGE_TOP + i * LARGE_H;
        const c = win.first + i === vm.selected ? 0 : 1;
        if (!c) roundFill(x0, y, right - x0, LARGE_H, 1);
        drawSign(x0 + 3, y + 3, r.sign, c);
        let end = right - 3;
        if (r.value) { end -= fontWidth(r.value); fontPrint(end, y + 3, r.value, c); end -= 4; }
        if (bigCanPrint(r.name) && bigWidth(r.name) <= end - x) bigPrint(x, y + 2, r.name, c);
        else fontPrint(x, y + 3, fitText(r.name, end - x), c);
    }
    drawScrollbar(LARGE_TOP + 1, win, LARGE_H);
}

function smallRows(vm: ListVM, win: ListWindow): void {
    const x = nameX(vm), right = listRight(win);
    for (let i = 0; i < win.visible && win.first + i < win.count; i++) {
        const r = vm.rows[win.first + i], y = LIST_TOP + i * LIST_ROW_H;
        const c = drawRow(y, win.first + i === vm.selected, win);
        drawSign(3, y, r.sign, c);
        let end = right;
        if (r.value) { end -= fontWidth(r.value); fontPrint(end, y, r.value, c); end -= 3; }
        if (r.mid) { fontPrint(MID_X, y, fitText(r.mid, end - MID_X), c); end = MID_X - 3; }
        fontPrint(x, y, fitText(r.name, end - x), c);
    }
    drawScrollbar(LIST_TOP, win);
    if (vm.help === undefined || vm.ask) return;
    fill_rect(0, RULE_Y, W, 1, 1);
    const lines = wrapWords(vm.help, HELP_W);
    for (let i = 0; i < HELP_LINES && i < lines.length; i++) fontPrint(2, RULE_Y + 2 + i * LIST_ROW_H, lines[i], 1);
}

/** Every question: a line, what is asked, and the same two answers. */
function drawAsk({ verb, name, note }: NonNullable<ListVM['ask']>): void {
    fill_rect(0, ASK_Y - 1, W, 64 - ASK_Y + 1, 0);
    fill_rect(0, ASK_Y, W, 1, 1);
    const text = verb + ' ' + fitText(name, W - 6 - fontWidth(verb + ' ?')) + '?';
    centreText(ASK_Y + (note ? 2 : 5), text);
    if (note) centreText(ASK_Y + 8, note);
    drawHintBar([['CLICK', verb], ['BACK', 'CANCEL']]);
}
