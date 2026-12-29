/* Minimal sequencer screen overlay: short toasts and the header announcement
 * band drawn over the param view, plus the Loop Overview strip.
 *
 * Ownership: app/tick.ts decides redraws. seqToastActive/seqHeaderActive let
 * it keep the frame alive while content is showing; *Tick() says when one ends.
 * Times are milliseconds: the tick rate has gone from 63 to 380 a second. */

import { drawJogToast } from '../renderer/overlay.js';
import { W, HEADER_H, TOAST_Y, TOAST_H } from '../renderer/layout.js';
import { fontPrint, fontWidth } from '../font/index.js';
import { SONG_GAP, songBandTokens, songBandVisible, songTerminal } from './song.js';
import { seqState } from './state.js';

export { drawLoopStrip, leaveLoopStrip, loopStripTick, playheadX, stripPlayheadX, stripWindow } from './loop-strip.js';

const DEFAULT_MS = 300;

/* Past its end, or the clock was set back meanwhile: never stuck on screen. */
const over = (since: number, end: number, nowMs: number): boolean => nowMs >= end || nowMs < since;

/* Header announcement: a short inverted band at the top of the screen for
 * view-switch notifications (Note/Session/Loop). Placed at the top so it
 * never covers the bottom loop/bar strip. */
let headerText = '';
let headerRight = '';
let headerUntil = 0;   // when it ends, 0 = none showing
let headerSince = 0;

/** `right` is drawn flush right — a held knob's value, the way a Schwung
 *  page shows a touched param (name left, value right). */
export function seqHeaderAnnounce(msg: string, ms: number = DEFAULT_MS, right = '', nowMs = Date.now()): void {
    headerText = msg;
    headerRight = right;
    headerSince = nowMs;
    headerUntil = nowMs + ms;
}

export function seqHeaderActive(): boolean { return headerUntil > 0; }

/** What the header band shows ('' when none; `left|right`) — read by tests. */
export function seqHeaderShown(): string { return headerUntil > 0 ? headerText + (headerRight ? '|' + headerRight : '') : ''; }

export function seqHeaderTick(nowMs = Date.now()): void {
    if (over(headerSince, headerUntil, nowMs)) headerUntil = 0;
}

export function drawSeqHeader(): void {
    if (headerUntil === 0) return;
    fill_rect(0, 0, W, HEADER_H, 1);       // inverted header band, 1 px around the text
    fontPrint(2, 1, headerText, 0);
    if (headerRight) fontPrint(W - 2 - fontWidth(headerRight), 1, headerRight, 0);
}

export function resetSeqHeader(): void { headerText = ''; headerRight = ''; headerUntil = 0; }

let text = '';
let until = 0;   // when it ends, 0 = none showing
let since = 0;

/* Every toast shows for this long. */
const TOAST_MS = 1000;

/* Bumped when the toast's TEXT changes. tick.ts repaints on it: a toast
 * updated while it is still showing (Freeze's "FREEZING T1 n%", re-said every
 * ~40 ms, never expiring in between) was otherwise drawn once and left at its
 * first value. A repeat of the same text is not a change. */
let version = 0;

export function seqToast(msg: string): void {
    if (msg !== text || until === 0) version++;
    text = msg;
    since = Date.now();
    until = since + TOAST_MS;
}

export function seqToastVersion(): number {
    return version;
}

export function seqToastActive(): boolean {
    return until > 0;
}

/* The toast currently showing ('' when none) — read by tests. */
export function seqToastText(): string {
    return until > 0 ? text : '';
}

/* Returns true on the tick the toast expires, so the caller can force one
 * repaint of the underlying view to erase it. */
export function seqToastTick(nowMs = Date.now()): boolean {
    if (until === 0 || !over(since, until, nowMs)) return false;
    until = 0;
    return true;
}

export function drawSeqToast(): void {
    if (until > 0) drawJogToast(text);
}

export function resetSeqToast(): void {
    text = '';
    until = 0;
}

/* Song band: the bottom row in Session view. Inverted, like the header
 * announcement — `SONG` then the scene numbers in the order they were pressed,
 * with the entry now playing boxed out of the band so you can see where in the
 * arrangement you are.
 *
 * Unlike the Loop strip this does NOT repaint every tick: nothing in it moves
 * between scene changes. songBandTick draws only when the content changed, or
 * when the view underneath was repainted over it. */
/* The band takes the bottom toast's rows: anything taller overlaps live UI
 * above it. */
const LEAD_GAP = 4;

let lastSongSig = '';

function songBandSig(): string {
    return seqState.songScenes.join(',') + '@' + seqState.songPos
        + (songTerminal() ? '!' : '');
}

/** The inverted bottom band with its leading word; returns where tokens start.
 *  Shared by the Song band and the AI preview selector (ai/preview-render.ts). */
export function drawBandLead(lead: string): number {
    fill_rect(0, TOAST_Y, W, TOAST_H, 1);     // inverted band, as the toast draws
    fontPrint(2, TOAST_Y + 1, lead, 0);
    return 2 + fontWidth(lead) + LEAD_GAP;
}

/** One band entry at x; `current` is boxed. Returns the x after it, or -1 when
 *  it would not fit (nothing drawn). */
export function drawBandToken(x: number, label: string, current: boolean, gap = SONG_GAP): number {
    const w = fontWidth(label);
    if (x + w > W - 1) return -1;
    if (current) {
        /* Boxed rather than inverted again: the band is already inverted,
         * so the current entry is a hole punched back through it. It must
         * leave the next label alone where the gap is tight. */
        const pad = gap < 4 ? 1 : 2;
        fill_rect(x - pad, TOAST_Y, Math.min(W, x + w + pad) - x + pad, TOAST_H, 0);
        fontPrint(x, TOAST_Y + 1, label, 1);
    } else {
        fontPrint(x, TOAST_Y + 1, label, 0);
    }
    return x + w + gap;
}

export function drawSongBand(): void {
    let x = drawBandLead('SONG');
    /* A song parked on an empty scene has ENDED. The width it needs comes off
     * the token budget first, so the marker can never be the thing that gets
     * clipped — an arrangement that has stopped must say so. */
    const end = songTerminal();
    const endW = end ? fontWidth('END') + SONG_GAP * 2 : 0;
    const { tokens, leading } = songBandTokens(
        seqState.songScenes, seqState.songPos, W - x - 2 - endW, fontWidth);
    if (leading) {
        fontPrint(x, TOAST_Y + 1, '.', 0);
        x += fontWidth('.') + SONG_GAP;
    }
    for (const t of tokens) {
        const next = drawBandToken(x, t.label, t.current);
        if (next < 0) break;
        x = next;
    }
    if (end) {
        fontPrint(x + SONG_GAP, TOAST_Y + 1, 'END', 0);
    }
}

/** Draw the band if it needs drawing. `viewRepainted` is true on a tick whose
 *  frame redrew the view underneath, which paints over the band. */
export function songBandTick(viewRepainted: boolean): void {
    if (!songBandVisible()) { lastSongSig = ''; return; }
    const sig = songBandSig();
    if (!viewRepainted && sig === lastSongSig) return;
    lastSongSig = sig;
    drawSongBand();
}

export function resetSongBand(): void { lastSongSig = ''; }
