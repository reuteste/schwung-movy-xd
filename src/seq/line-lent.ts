/* line-lent.ts — ACCENT, TIE, SHORT and ROLL held down on a MONO track: they
 * count for what is played meanwhile. A note put on a step (a held one, or
 * while step recording) gets them at once; one that is recorded gets them when
 * the clip has it (`lentTick`).
 *
 * The pads themselves are keyboard/mono-pads.ts. */

import { seqCmd } from './engine.js';
import { isAccent, isShort, lineAt, lineHeld, SHORT_TICKS } from './line.js';
import { seqState } from './state.js';
import { recPassNote } from '../undo/rec-pass.js';

export const ACCENT = 0, TIE = 1, SHORT = 2, ROLL = 3;
export const LENT_ROLL = 3;

interface Lent { at: number; used: boolean; passed: Set<number>; }
const lent = new Map<number, Lent>();

export function lend(which: number, nowMs: number): void {
    lent.set(which, { at: nowMs, used: false, passed: new Set() });
}

/** Let go. The time it was down, or -1 when it has done something meanwhile. */
export function lentEnd(which: number, nowMs: number): number {
    const l = lent.get(which);
    lent.delete(which);
    return !l || l.used ? -1 : nowMs - l.at;
}

export function isLent(which: number): boolean { return lent.has(which); }

/** Every note played now is an accent. */
export function accentHeld(): boolean { return lent.has(ACCENT); }

/** A note is played: letting go of the pads held with it is no tap any more. */
export function lentPlayed(): void { for (const l of lent.values()) l.used = true; }

/** Steps s0..s1 of track `t` have just got a note, inside an open undo group. */
export function lentTo(t: number, s0: number, s1: number): void {
    if (lent.size === 0) return;
    lentPlayed();
    if (lent.has(SHORT)) seqCmd(`slen ${t} ${s0} ${s1} -1 ${SHORT_TICKS}`);
    if (lent.has(ROLL)) seqCmd(`eroll ${t} ${s0} ${s1} -1 ${LENT_ROLL}`);
    if (lent.has(TIE)) for (let s = s0; s <= s1; s++) seqCmd(`ltie ${t} ${s} 1`);
}

/** While a clip records: each step the playhead passes gets them, as soon as
 *  its note is in the clip (it is once its pad is let go). */
export function lentTick(t: number): void {
    if (lent.size === 0 || !seqState.recording || !seqState.playing || seqState.countingIn) return;
    for (const [which, l] of lent) {
        l.passed.add(seqState.curStep);
        for (const s of l.passed) {
            const n = lineAt(s);
            if (!n) continue;
            l.passed.delete(s);
            const has = which === ACCENT ? isAccent(n) : which === SHORT ? isShort(n)
                : which === ROLL ? n.roll > 1 : lineHeld(s) !== null;
            if (has) continue;
            l.used = true;
            recPassNote();
            if (which === ACCENT) seqCmd(`evel ${t} ${s} ${s} -1 ${127 - n.vel}`);
            else if (which === SHORT) seqCmd(`slen ${t} ${s} ${s} -1 ${SHORT_TICKS}`);
            else if (which === ROLL) seqCmd(`eroll ${t} ${s} ${s} -1 ${LENT_ROLL}`);
            else seqCmd(`ltie ${t} ${s} 1`);
        }
    }
}

export function resetLent(): void { lent.clear(); }
