/* audio-locks.ts — per-step GAIN, PITCH and REVERSE on an audio clip (R5 H).
 *
 * Hold one or more steps and turn knob 1, 2 or 3 on the clip page: the value
 * is locked on those steps (`aset … quiet`), on lanes past the synth lanes
 * that the engine reads itself (seq-core clip.rs AUDIO_LANE_*,
 * engine/audio_locks.rs). PITCH locks in semitones, ±24; GAIN in the clip's
 * half-dB steps; REVERSE on or off. While a step is held the readout shows
 * its value (`hauto`). Hold Delete and touch the knob: the clip's locks on
 * it are cleared.
 *
 * While Rec rolls (X18) a turn of knob 1-3 locks the step that is playing,
 * as synth knobs are recorded: each turn writes the step under the playhead,
 * from the value the last turn of that touch wrote. */

import { trackLabel } from '../undo/label.js';
import { beginEdit, CLOSE } from '../undo/group.js';
import { undoableEdit } from '../undo/edit.js';
import type { AudioClipSettings } from './audio-clip-state.js';
import { seqCmd } from './engine.js';
import { seqState } from './state.js';
import { anyStepHeld, heldStepList, markHeldGestured } from './step-edit.js';

export const AUDIO_LANES = [100, 101, 102];   // knobs 1-3: GAIN, PITCH, REVERSE
const ZERO = 64;
const NAMES = ['GAIN', 'PITCH', 'REVERSE'];
const GAIN_MIN = -48, GAIN_MAX = 24, SEMIS = 24;
const TICKS_PER_STEP = 24;   // mirror of seq-core
/* The value a recording touch last wrote, per knob, in the clip's units. */
const recVal = new Map<number, number>();

/** Rec is rolling: knob turns are recorded (X18). */
const rolling = (): boolean => seqState.recording && !seqState.countingIn && seqState.playing;

/** Knob `k` locks steps rather than editing the clip: held ones, or the one
 *  playing while Rec rolls. */
export function audioLockKnob(k: number): boolean { return k >= 0 && k < AUDIO_LANES.length && (anyStepHeld() || rolling()); }

/** The held step's lock on knob `k`, in the clip's own units (half dB,
 *  cents, 0/1), or null when it has none. */
export function audioLockValue(k: number): number | null {
    const v = seqState.heldAudioLocks.get(AUDIO_LANES[k]);
    if (v === undefined) return null;
    return k === 0 ? v - ZERO : k === 1 ? (v - ZERO) * 100 : v;
}

/** A turn of knob `k` with steps held: lock them all, from the held step's
 *  value (or the clip's). One undo step per touch, as the clip page's. */
export function audioLockTurn(t: number, k: number, delta: number, clip: AudioClipSettings): void {
    const rec = !anyStepHeld();
    const own = rec ? (recVal.get(k) ?? null) : audioLockValue(k);
    const was = own ?? (k === 0 ? clip.gain : k === 1 ? Math.round(clip.cents / 100) * 100 : +clip.reverse);
    const val = k === 0 ? Math.max(GAIN_MIN, Math.min(GAIN_MAX, was + delta)) + ZERO
        : k === 1 ? Math.max(-SEMIS, Math.min(SEMIS, was / 100 + delta)) + ZERO
        : delta > 0 ? 1 : 0;
    beginEdit({ key: 'aclip:' + t + ':' + k, verb: NAMES[k] + ' LOCK', target: trackLabel(t),
                close: CLOSE.TOUCH_RELEASE, seq: true });
    if (rec) {
        const step = Math.floor(seqState.posTick / TICKS_PER_STEP);
        seqCmd('aset ' + t + ' ' + AUDIO_LANES[k] + ' ' + step + ' ' + val + ' 1');
        recVal.set(k, k === 0 ? val - ZERO : k === 1 ? (val - ZERO) * 100 : val);
        return;
    }
    for (const s of heldStepList()) seqCmd('aset ' + t + ' ' + AUDIO_LANES[k] + ' ' + s + ' ' + val + ' 1');
    seqState.heldAudioLocks.set(AUDIO_LANES[k], val);
    markHeldGestured();
}

/** What a recording touch last wrote on knob `k`, or null. */
export function audioLockRecValue(k: number): number | null { return anyStepHeld() ? null : recVal.get(k) ?? null; }

/** A touch let go: the next recording touch starts from the clip again. */
export function audioLockRecRelease(k: number): void { recVal.delete(k); }

/** Delete + knob `k`: clear the selected clip's locks on it. */
export function audioLockClear(t: number, k: number): void {
    undoableEdit('CLEAR ' + NAMES[k] + ' LOCKS', trackLabel(t), () => seqCmd('aclr ' + t + ' ' + AUDIO_LANES[k]));
}
