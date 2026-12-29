/* step-bend.ts — a held step's pitch BEND (X8), knob 8 on the step page.
 *
 * BEND is a lock on the clip's BEND lane (seq-core clip.rs BEND_LANE), one
 * per step, the bend's top seven bits with 64 as centre. The engine glides
 * from one step's value to the next lock (engine/bend.rs). Shown here as
 * -64…+63; a step with no lock shows "-" and starts from 0. Melodic only: a
 * drum lane's note is its voice. Recording comes from the external
 * controller's wheel with Rec on, in the engine. */

import { beginGesture } from '../undo/edit.js';
import { trackLabel } from '../undo/label.js';
import { seqCmd } from './engine.js';
import { seqState } from './state.js';
import { anyStepHeld, heldStepAbs, heldStepList, markHeldGestured } from './step-edit.js';
import { watchedTrack } from './watch.js';

export const BEND_LANE = 103;     // mirror of seq-core clip.rs
export const BEND_CENTRE = 64;

/** The held step's BEND, -64…+63, or null with no lock (or nothing to bend). */
export function heldBend(): number | null {
    if (seqState.watchLane >= 0 || seqState.holdBend < 0) return null;
    return seqState.holdBend - BEND_CENTRE;
}

/** BEND set to `v` (-64…+63) on every held step. One undo step per touch. */
export function applyStepBend(v: number): void {
    if (!anyStepHeld() || seqState.watchLane >= 0) return;
    const t = watchedTrack();
    const val = Math.max(0, Math.min(127, Math.round(v) + BEND_CENTRE));
    beginGesture('held:bend:' + t + ':' + heldStepAbs(), 'BEND', trackLabel(t));
    for (const s of heldStepList()) seqCmd(`aset ${t} ${BEND_LANE} ${s} ${val} 1`);
    seqState.holdBend = val;
    markHeldGestured();
}

export function formatBend(v: number | null): string {
    return v === null ? '-' : v > 0 ? '+' + v : String(v);
}
