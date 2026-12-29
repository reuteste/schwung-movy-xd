/* count-in.ts — the beats left before a recording starts, for the screen that
 * shows them large (renderer/count-view.ts).
 *
 * The engine says that it counts (`cin`), not how far: after Rec while stopped
 * it counts one bar in, and a first take while playing waits for the next bar.
 * Either way the start is on a bar line, so the beats left follow from its
 * clock. On that line the clock is already in the new bar for one status, which
 * would read as four again: the number only ever goes down. */

import { seqState } from './state.js';

export const COUNT_BEATS = 4;
const TICKS_PER_BEAT = 96;   // mirror of seq-core

let left = 0;                // 0: not counting
let wait = false;            // it was playing: the take waits for the bar
let away = false;            // a knob was touched: its page is back
let wasPlaying = false;

/** Follow the engine. True when the number on screen changed. */
export function countInTick(): boolean {
    const was = left;
    if (!seqState.countingIn) {
        left = 0;
        away = false;
        wasPlaying = seqState.playing;
        return was > 0;
    }
    if (was === 0) wait = wasPlaying;
    const now = COUNT_BEATS - Math.floor(seqState.engineTick / TICKS_PER_BEAT) % COUNT_BEATS;
    left = was === 0 ? now : Math.min(was, now);
    return left !== was && !away;
}

/** What the screen shows; null when no count is on, or a knob took it away. */
export function countInView(): { left: number; wait: boolean } | null {
    return left > 0 && !away ? { left, wait } : null;
}

/** A knob is touched: its page comes back for the rest of this count. */
export function countInAway(): boolean {
    const was = countInView() !== null;
    away = left > 0;
    return was;
}
