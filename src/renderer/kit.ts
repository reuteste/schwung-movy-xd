/* kit.ts — movy's own chrome, drawn one way (plans/2026-12-27-gui-identity.md).
 *
 * TAB     a solid tag with a slanted edge: where you are (a track, a menu).
 * KEY CAP a button's name in a notched block, its verb plain beside it. The
 *         shape is Schwung's footer pill, so both halves of the UI match.
 * PANEL   a rounded box with a dotted shadow over a dimmed body.
 * ROW     a list's rounded selection, with a scrollbar when the list scrolls.
 *
 * A FULL inverted header (header.ts drawHeader) is not here on purpose: it
 * means "this value is under your hand", never "this is a menu".
 *
 * Pure, like every renderer: same arguments, same pixels. */

import { fontPrint, fontWidth, FONT_HEIGHT } from '../font/index.js';
import { drawButtonIcon, ICON_W, type ButtonIcon } from './button-icons.js';
import { drawDottedH, drawDottedV } from './primitives.js';
import { W, GRID_BODY_RECT, TOAST_Y, TOAST_H, LIST_ROW_H } from './layout.js';

/* ── shapes ──────────────────────────────────────────────────────────────── */

/** A filled block with its four corner pixels left alone. */
export function roundFill(x: number, y: number, w: number, h: number, color: number): void {
    fill_rect(x + 1, y, w - 2, h, color);
    fill_rect(x, y + 1, 1, h - 2, color);
    fill_rect(x + w - 1, y + 1, 1, h - 2, color);
}

export function centreText(y: number, text: string, color = 1, x = 0, w = W): void {
    fontPrint(x + Math.max(0, Math.floor((w - fontWidth(text)) / 2)), y, text, color);
}

/** The longest prefix of `text` that fits in `w` pixels. */
export function fitText(text: string, w: number): string {
    let out = text;
    while (out.length > 0 && fontWidth(out) > w) out = out.slice(0, -1);
    return out;
}

/* ── tab and title ───────────────────────────────────────────────────────── */

/** Pixels a tab takes, the gap to the text after it included. */
export function tabWidth(text: string): number { return fontWidth(text) + 10; }

/** The tab at the screen's top left; returns where the next text starts. */
export function drawTab(text: string): number {
    const w = fontWidth(text) + 5;
    fill_rect(0, 0, w, 7, 1);
    fill_rect(w, 0, 1, 5, 1);
    fill_rect(w + 1, 0, 1, 3, 1);
    fontPrint(2, 1, text, 0);
    return tabWidth(text);
}

/** A menu's header: its name in the tab, a rule, and one fact on the right. */
export function drawTitle(text: string, right = ''): void {
    const x = drawTab(fitText(text, W - 12));
    if (right && x + fontWidth(right) <= W - 2) fontPrint(W - 2 - fontWidth(right), 1, right, 1);
    fill_rect(0, 7, W, 1, 1);
}

/* ── key caps ────────────────────────────────────────────────────────────── */

/** The button (its name, or its icon) and what it does. */
export type Hint = [key: string | { icon: ButtonIcon }, verb: string];

const CAP_PAD = 2;
const CAP_GAP = 2;
const HINT_SPACING = 6;
export const CAP_H = FONT_HEIGHT + 2;

function capWidth(key: Hint[0]): number {
    return (typeof key === 'string' ? fontWidth(key) : ICON_W) + CAP_PAD * 2;
}

export function hintsWidth(hints: Hint[]): number {
    return hints.reduce((s, [k, v]) => s + capWidth(k) + CAP_GAP + fontWidth(v), 0)
        + HINT_SPACING * (hints.length - 1);
}

/** A row of caps, centred in x..x+w. */
export function drawHints(hints: Hint[], y: number, x = 0, w = W): void {
    let cx = x + Math.max(0, Math.floor((w - hintsWidth(hints)) / 2));
    for (const [key, verb] of hints) {
        const cw = capWidth(key);
        roundFill(cx, y, cw, CAP_H, 1);
        if (typeof key === 'string') fontPrint(cx + CAP_PAD, y + 1, key, 0);
        else drawButtonIcon(cx + CAP_PAD, y + 1, key.icon, 0);
        cx += cw + CAP_GAP;
        fontPrint(cx, y + 1, verb, 1);
        cx += fontWidth(verb) + HINT_SPACING;
    }
}

/** The caps on the bottom rows, over whatever was there. */
export function drawHintBar(hints: Hint[]): void {
    fill_rect(0, TOAST_Y, W, TOAST_H, 0);
    drawHints(hints, TOAST_Y);
}

/* ── panel ───────────────────────────────────────────────────────────────── */

/** Every other row of the body goes dark: 24 rects, never a pixel pattern. The
 *  header stays readable, and so do the strip's rows, which it repaints every
 *  tick at full strength anyway. Only over a freshly drawn view (tick.ts draws
 *  overlays in the frame that repaints it), or the rows left would go too. */
export function dimBody(): void {
    const end = GRID_BODY_RECT.y + GRID_BODY_RECT.h;
    for (let y = GRID_BODY_RECT.y; y < end; y += 2) fill_rect(0, y, W, 1, 0);
}

/** An empty rounded box; its shadow takes one more column and row. */
export function drawPanel(x: number, y: number, w: number, h: number): void {
    fill_rect(x - 2, y - 1, w + 4, h + 3, 0);
    roundFill(x, y, w, h, 1);
    roundFill(x + 1, y + 1, w - 2, h - 2, 0);
    drawDottedH(x + 2, x + w, y + h);
    drawDottedV(x + w, y + 2, y + h - 1);
}

/* ── lists ───────────────────────────────────────────────────────────────── */

/** The rows on screen of a list: `first`..`first + visible`. */
export interface ListWindow { first: number; visible: number; count: number }

function scrolls(win: ListWindow): boolean { return win.count > win.visible; }

/** Right edge (exclusive) for a row's text: clear of the scrollbar. */
export function listRight(win: ListWindow): number { return scrolls(win) ? W - 4 : W - 2; }

/** The selection under the row whose text is at `y`. Returns the text colour. */
export function drawRow(y: number, selected: boolean, win: ListWindow): number {
    if (!selected) return 1;
    roundFill(0, y - 1, scrolls(win) ? W - 3 : W, LIST_ROW_H, 1);
    return 0;
}

/** Nothing when every row is on screen: the bar is a reason to turn the jog. */
export function drawScrollbar(top: number, win: ListWindow, rowH = LIST_ROW_H): void {
    if (!scrolls(win)) return;
    const h = win.visible * rowH - 1;
    const thumb = Math.max(4, Math.round(h * win.visible / win.count));
    const y = top + Math.round((h - thumb) * win.first / (win.count - win.visible));
    drawDottedV(W - 1, top, top + h - 1);
    fill_rect(W - 2, y, 2, thumb, 1);
}

/* ── empty places ────────────────────────────────────────────────────────── */

const SLOT_W = 24, SLOT_H = 20;

/** A dashed slot, centred, with a plus (something goes here) or a dash
 *  (there is nothing) in it. */
export function drawEmptySlot(y: number, plus: boolean): void {
    const x = (W - SLOT_W) / 2, x1 = x + SLOT_W - 1, y1 = y + SLOT_H - 1;
    for (let i = 2; i < SLOT_W - 2; i += 4) {
        fill_rect(x + i, y, 2, 1, 1);
        fill_rect(x + i, y1, 2, 1, 1);
    }
    for (let i = 2; i < SLOT_H - 2; i += 4) {
        fill_rect(x, y + i, 1, 2, 1);
        fill_rect(x1, y + i, 1, 2, 1);
    }
    fill_rect(x + 7, y + 9, 10, 2, 1);
    if (plus) fill_rect(x + 11, y + 5, 2, 10, 1);
}

/** An empty list: the slot, and why. */
export function drawEmptyList(text: string): void {
    drawEmptySlot(14, false);
    centreText(41, text);
}
