/* audio-locks.ts — per-step GAIN, PITCH, REVERSE, SIZE, CUTOFF and LOOP on an
 * audio clip (R5 H).
 *
 * Hold one or more steps and turn one of these knobs on the clip page: the value
 * is locked on those steps (`aset … quiet`), on lanes past the synth lanes
 * that the engine reads itself (seq-core clip.rs AUDIO_LANE_*,
 * engine/audio_locks.rs). PITCH locks in semitones, ±24; GAIN in the clip's
 * half-dB steps; REVERSE and LOOP on or off; SIZE and CUTOFF as the clip has them. While a step is held the readout shows
 * its value (`hauto`). Hold Delete and touch the knob: the clip's locks on
 * it are cleared.
 *
 * While Rec rolls (X18) a turn of such a knob locks the step that is playing,
 * as synth knobs are recorded: each turn writes the step under the playhead,
 * from the value the last turn of that touch wrote. */

import { trackLabel } from '../undo/label.js';
import { beginEdit, CLOSE } from '../undo/group.js';
import { undoableEdit } from '../undo/edit.js';
import { SIZES_MS, type AudioClipSettings } from './audio-clip-state.js';
import { seqCmd } from './engine.js';
import { noteLocalWrite } from './local-writes.js';
import { seqState } from './state.js';
import { anyStepHeld, heldStepList, markHeldGestured } from './step-edit.js';

const ZERO = 64;
const GAIN_MIN = -48, GAIN_MAX = 24, SEMIS = 24;
export const SIZE = 9, CUTOFF = 11, LOOP = 15;   // logical knobs of the clip page

/* What a lock on each logical knob is: its lane, the clip's own value, one
 * turn, and the way between the clip's units and the lane's 0-127. */
type LockKnob = { lane: number; name: string; of: (c: AudioClipSettings) => number;
                  turn: (v: number, d: number) => number; pack: (v: number) => number; unpack: (l: number) => number };
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const same = (v: number): number => v;
const KNOBS: Record<number, LockKnob> = {
    0: { lane: 100, name: 'GAIN', of: (c) => c.gain, turn: (v, d) => clamp(v + d, GAIN_MIN, GAIN_MAX),
         pack: (v) => v + ZERO, unpack: (l) => l - ZERO },
    1: { lane: 101, name: 'PITCH', of: (c) => Math.round(c.cents / 100) * 100, turn: (v, d) => clamp(v / 100 + d, -SEMIS, SEMIS) * 100,
         pack: (v) => v / 100 + ZERO, unpack: (l) => (l - ZERO) * 100 },
    2: { lane: 102, name: 'REVERSE', of: (c) => +c.reverse, turn: (_v, d) => (d > 0 ? 1 : 0), pack: same, unpack: same },
    [SIZE]: { lane: 104, name: 'SIZE', of: (c) => c.size, turn: (v, d) => clamp(v - Math.sign(d), 0, SIZES_MS.length - 1), pack: same, unpack: same },
    [CUTOFF]: { lane: 105, name: 'CUTOFF', of: (c) => c.cutoff, turn: (v, d) => clamp(v + d, 0, 127), pack: same, unpack: same },
    [LOOP]: { lane: 106, name: 'LOOP', of: (c) => +c.looped, turn: (_v, d) => (d > 0 ? 1 : 0), pack: same, unpack: same },
};
const TICKS_PER_STEP = 24;   // mirror of seq-core
/* The value a recording touch last wrote, per knob, in the clip's units. */
const recVal = new Map<number, number>();

/** Rec is rolling: knob turns are recorded (X18). */
const rolling = (): boolean => seqState.recording && !seqState.countingIn && seqState.playing;

/** Knob `k` locks steps rather than editing the clip: held ones, or the one
 *  playing while Rec rolls. */
export function audioLockKnob(k: number): boolean { return k in KNOBS && (anyStepHeld() || rolling()); }

/** The held step's lock on knob `k`, in the clip's own units (half dB,
 *  cents, 0/1, SIZES_MS's index, 0-127), or null when it has none. */
export function audioLockValue(k: number): number | null {
    const { lane } = KNOBS[k];
    const v = seqState.heldAudioTurns.get(lane) ?? seqState.heldAudioLocks.get(lane);
    return v === undefined ? null : KNOBS[k].unpack(v);
}

/** A turn of knob `k` with steps held: lock them all, from the held step's
 *  value (or the clip's). One undo step per touch, as the clip page's. */
export function audioLockTurn(t: number, k: number, delta: number, clip: AudioClipSettings): void {
    const rec = !anyStepHeld();
    const own = rec ? (recVal.get(k) ?? null) : audioLockValue(k);
    const kn = KNOBS[k];
    const now = kn.turn(own ?? kn.of(clip), delta);
    const val = kn.pack(now);
    beginEdit({ key: 'aclip:' + t + ':' + k, verb: kn.name + ' LOCK', target: trackLabel(t),
                close: CLOSE.TOUCH_RELEASE, seq: true });
    if (rec) {
        const step = Math.floor(seqState.posTick / TICKS_PER_STEP);
        seqCmd('aset ' + t + ' ' + kn.lane + ' ' + step + ' ' + val + ' 1');
        recVal.set(k, now);
        return;
    }
    for (const s of heldStepList()) seqCmd('aset ' + t + ' ' + kn.lane + ' ' + s + ' ' + val + ' 1');
    seqState.heldAudioLocks.set(kn.lane, val);
    seqState.heldAudioTurns.set(kn.lane, val);
    noteLocalWrite('hauto');   // the next turn goes on from here, not from an older status
    markHeldGestured();
}

/** What a recording touch last wrote on knob `k`, or null. */
export function audioLockRecValue(k: number): number | null { return anyStepHeld() ? null : recVal.get(k) ?? null; }

/** A touch let go: the next recording touch starts from the clip again. */
export function audioLockRecRelease(k: number): void {
    recVal.delete(k);
    /* From here the engine's answer counts again (Undo, Delete), once it has one. */
    if (seqState.stepAutoMode && k in KNOBS) seqState.heldAudioTurns.delete(KNOBS[k].lane);
}

/** Delete + knob `k`: clear the selected clip's locks on it. */
export function audioLockClear(t: number, k: number): void {
    if (k in KNOBS) undoableEdit('CLEAR ' + KNOBS[k].name + ' LOCKS', trackLabel(t), () => seqCmd('aclr ' + t + ' ' + KNOBS[k].lane));
}
