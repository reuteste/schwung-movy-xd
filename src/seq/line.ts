/* line.ts — the line of a MONO track as the UI knows it: one note a step, how
 * loud, how long, how it leaves for the next one and how often it is struck.
 *
 * The engine sends a digest (`lh=`) for a MONO track only; the list (`line`)
 * is fetched when it moves, at most every FETCH_MS. What a pad changes is
 * written here at once, so the next press goes on from there; the engine says
 * the same a moment later. */

import { paramGet } from '../host/param.js';
import { LEG_NONE, seqState } from './state.js';
import { watchedTrack } from './watch.js';

const FETCH_MS = 100;
export const LINE_TPS = 24;                 // ticks per step (mirror of seq-core)
export const ACCENT_VEL = 127, PLAIN_VEL = 100;
export const SHORT_TICKS = LINE_TPS / 4;
export const MAX_ROLL = 4;

export interface LineStep { step: number; pitch: number; vel: number; gate: number; leg: number; roll: number; }

let steps = new Map<number, LineStep>();
let track = -1;            // whose line it is
let fetched = '';
let lastMs = -FETCH_MS;

export function parseLine(s: string): Map<number, LineStep> {
    const out = new Map<number, LineStep>();
    if (s) for (const item of s.split(',')) {
        const [step, pitch, vel, gate, leg, roll] = item.split('.').map(Number);
        if (step >= 0 && pitch >= 0 && pitch <= 127) out.set(step, { step, pitch, vel, gate, leg: leg || 0, roll: roll || 1 });
    }
    return out;
}

/** Per tick while the MONO pads are up. True when the line changed. */
export function lineTick(nowMs: number = Date.now()): boolean {
    if (seqState.lineHash === '' || seqState.lineHash === fetched || nowMs - lastMs < FETCH_MS) return false;
    lastMs = nowMs;
    const s = paramGet('line');
    if (s === null) return false;           // no answer: ask again
    fetched = seqState.lineHash;
    track = seqState.reportedTrack;
    steps = parseLine(s);
    return true;
}

/** The line is that of the track the engine reports, not of the one before. */
export function lineReady(): boolean {
    return track === seqState.reportedTrack && track === watchedTrack();
}

/** The note that starts on `step`. */
export function lineAt(step: number): LineStep | null {
    return lineReady() ? steps.get(step) ?? null : null;
}

export function lineEmpty(): boolean { return !lineReady() || steps.size === 0; }

/** The note before `step`; `around` looks past the loop's start as well. */
export function lineBefore(step: number, around: boolean): LineStep | null {
    if (!lineReady()) return null;
    const from = seqState.loopStart, len = seqState.lenSteps;
    for (let d = 1; d <= len; d++) {
        if (step - d < from && !around) return null;
        const n = steps.get(from + ((step - d - from) % len + len) % len);
        if (n) return n;
    }
    return null;
}

/** The note before is held into `step`: tied to the note there, or sounding on
 *  over an empty step. */
export function lineHeld(step: number): LineStep | null {
    const joined = lineBefore(step, true);
    if (joined && joined.leg !== LEG_NONE) return joined;
    if (lineAt(step)) return null;
    const n = lineBefore(step, false);
    return n && n.step * LINE_TPS + n.gate > (step + 0.5) * LINE_TPS ? n : null;
}

/** The note heard on `step`: its own, or the one held over it. */
export function lineSounds(step: number): LineStep | null { return lineAt(step) ?? lineHeld(step); }

export const isAccent = (n: LineStep): boolean => n.vel >= ACCENT_VEL;
export const isShort = (n: LineStep): boolean => n.leg === LEG_NONE && n.gate < LINE_TPS / 2;

/** Test hook: the line as if just fetched. */
export function seedLineForTest(s: string): void {
    steps = parseLine(s);
    track = seqState.reportedTrack;
    fetched = seqState.lineHash;
}

export function resetLine(): void {
    steps = new Map();
    track = -1;
    fetched = '';
    lastMs = -FETCH_MS;
}
