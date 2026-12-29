/* big-font.ts — Schwung's 6x12 face (Tamzen, 7 px capitals), for a list you
 * read at arm's length. Uppercase only, like movy's own face; a text it cannot
 * spell in full is the caller's to draw small (`bigCanPrint`).
 *
 * Schwung draws a glyph row by row, an upright stroke as seven rects. A list
 * is mostly uprights, so each glyph is asked for once, its equal rows joined,
 * and kept: half the rects, the same pixels. */

import { schwungBigFont } from './schwung-lib.js';

type Rect = [x: number, y: number, w: number, h: number];
const glyphs = new Map<string, Rect[]>();

function glyphRects(ch: string): Rect[] {
    let rects = glyphs.get(ch);
    if (rects) return rects;
    rects = [];
    const done = rects;
    const fillRect = (x: number, y: number, w: number, h: number): void => {
        const above = done.find((r) => r[0] === x && r[2] === w && r[1] + r[3] === y);
        if (above) above[3] += h;
        else done.push([x, y, w, h]);
    };
    schwungBigFont().fontPrint({ fillRect }, 0, 0, ch, 1);
    glyphs.set(ch, rects);
    return rects;
}

export function bigWidth(text: string): number { return schwungBigFont().fontWidth(text.toUpperCase()); }

export function bigCanPrint(text: string): boolean {
    return schwungBigFont().missingGlyphs(text.toUpperCase()).size === 0;
}

export function bigPrint(x: number, y: number, text: string, color: number): void {
    let cx = x;
    for (const ch of text.toUpperCase()) {
        for (const [gx, gy, w, h] of glyphRects(ch)) fill_rect(cx + gx, y + gy, w, h, color);
        cx += schwungBigFont().fontWidth(ch) + 1;   // the width leaves out the last gap
    }
}
