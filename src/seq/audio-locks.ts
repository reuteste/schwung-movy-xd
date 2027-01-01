/* audio-locks.ts — what a step of an audio clip can have of its own (R5 H):
 * SIZE, PITCH, START, LEN and RATE of PLAY, GAIN, CUT, RTRG and RTIM of SHAPE.
 *
 * Hold one or more steps and turn one of these knobs: the value is locked on
 * those steps (`aset … quiet`), on lanes past the synth lanes that the engine
 * reads itself (seq-core clip.rs AUDIO_LANE_*, engine/audio_locks.rs). PITCH
 * locks in semitones, ±24; GAIN in the clip's half-dB steps; the others as the
 * clip has them. START and LEN of a step are a part of what it plays, in 128ths:
 * of its slice, of a key's whole region, and on a LOOP clip START is a place in
 * the region and LEN a part of the sixteenth. While a step is held the readout
 * shows its value (`hauto`). Hold Delete and touch the knob: the clip's locks
 * on it are cleared.
 *
 * While Rec rolls (X18) a turn of such a knob locks the step that is playing,
 * as synth knobs are recorded: each turn writes the step under the playhead,
 * from the value the last turn of that touch wrote. */

import { trackLabel } from '../undo/label.js';
import { beginEdit, CLOSE } from '../undo/group.js';
import { undoableEdit } from '../undo/edit.js';
import { audioClipSettings, SIZES_MS, type AudioClipSettings } from './audio-clip-state.js';
import { CUTOFF, GAIN, LEN, PITCH, RATE, rateOf, RATES, RTIM, RTIMS, RTRG, rtrgFromLane, rtrgLane, rtrgOf, RTRGS, SIZE, START } from './audio-knobs.js';
import { seqCmd } from './engine.js';
import { noteLocalWrite } from './local-writes.js';
import { seqState } from './state.js';
import { anyStepHeld, heldStepList, markHeldGestured } from './step-edit.js';

const ZERO = 64;
const GAIN_MIN = -48, GAIN_MAX = 24, SEMIS = 24;
/** START and LEN count in 128ths; with Shift a sixteenth part a turn. */
const PARTS = 128, COARSE = 8;

/* What a lock on each knob is: its lane, the clip's own value, one turn, and
 * the way between the knob's units and the lane's 0-127. `older`: the lane
 * Sets from before RATE and RTRG have for half of it, and what it says. */
type LockKnob = { lane: number; name: string; of: (c: AudioClipSettings) => number;
                  turn: (v: number, d: number, shift: boolean) => number; pack: (v: number) => number; unpack: (l: number) => number;
                  older?: { lane: number; read: (l: number, c: AudioClipSettings) => number } };
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const same = (v: number): number => v;
const list = (n: number) => (v: number, d: number): number => clamp(v + Math.sign(d), 0, n - 1);
const part = (v: number, d: number, shift: boolean): number => clamp(v + d * (shift ? COARSE : 1), 0, PARTS - 1);
const KNOBS: Record<number, LockKnob> = {
    [GAIN]: { lane: 100, name: 'GAIN', of: (c) => c.gain, turn: (v, d) => clamp(v + d, GAIN_MIN, GAIN_MAX),
              pack: (v) => v + ZERO, unpack: (l) => l - ZERO },
    [PITCH]: { lane: 101, name: 'PITCH', of: (c) => Math.round(c.cents / 100) * 100, turn: (v, d) => clamp(v / 100 + d, -SEMIS, SEMIS) * 100,
               pack: (v) => v / 100 + ZERO, unpack: (l) => (l - ZERO) * 100 },
    [SIZE]: { lane: 104, name: 'SIZE', of: (c) => c.size, turn: (v, d) => clamp(v - Math.sign(d), 0, SIZES_MS.length - 1), pack: same, unpack: same },
    [CUTOFF]: { lane: 105, name: 'CUTOFF', of: (c) => c.cutoff, turn: (v, d) => clamp(v + d, 0, 127), pack: same, unpack: same },
    [START]: { lane: 107, name: 'START', of: () => 0, turn: part, pack: same, unpack: same },
    [LEN]: { lane: 108, name: 'LENGTH', of: () => PARTS - 1, turn: part, pack: same, unpack: same },
    [RATE]: { lane: 109, name: 'RATE', of: rateOf, turn: list(RATES.length), pack: same, unpack: same,
              older: { lane: 102, read: (l, c) => rateOf({ rate: c.rate, reverse: l !== 0 }) } },
    [RTRG]: { lane: 110, name: 'RETRIG', of: rtrgOf, turn: list(RTRGS.length), pack: rtrgLane, unpack: rtrgFromLane,
              older: { lane: 106, read: (l, c) => rtrgOf({ rtrg: c.rtrg, looped: l !== 0 }) } },
    [RTIM]: { lane: 111, name: 'RETRIG TIME', of: (c) => c.rtim, turn: list(RTIMS.length), pack: same, unpack: same },
};
const TICKS_PER_STEP = 24;   // mirror of seq-core
/* The value a recording touch last wrote, per knob, in the clip's units. */
const recVal = new Map<number, number>();

/** Rec is rolling: knob turns are recorded (X18). */
const rolling = (): boolean => seqState.recording && !seqState.countingIn && seqState.playing;

/** Knob `k` locks steps rather than editing the clip: held ones, or the one
 *  playing while Rec rolls. */
export function audioLockKnob(k: number): boolean { return k in KNOBS && (anyStepHeld() || rolling()); }

/** The held step's lock on knob `k`, in the knob's own units (half dB,
 *  cents, a list's place, 128ths, 0-127), or null when it has none. */
export function audioLockValue(k: number): number | null {
    const { lane, unpack, older } = KNOBS[k];
    const v = seqState.heldAudioTurns.get(lane) ?? seqState.heldAudioLocks.get(lane);
    if (v !== undefined) return unpack(v);
    const old = older ? seqState.heldAudioLocks.get(older.lane) : undefined;
    return old === undefined ? null : older!.read(old, audioClipSettings());
}

/** What knob `k` says while steps can be locked and this one has no lock. */
export function audioLockRest(k: number, clip: AudioClipSettings): number { return KNOBS[k].of(clip); }

/** A turn of knob `k` with steps held: lock them all, from the held step's
 *  value (or the clip's). One undo step per touch, as the clip page's; what
 *  `first` does is part of it. */
export function audioLockTurn(t: number, k: number, delta: number, shift = false, first: () => void = () => {}): void {
    const rec = !anyStepHeld(), kn = KNOBS[k];
    beginEdit({ key: 'aclip:' + t + ':' + k, verb: kn.name + ' LOCK', target: trackLabel(t),
                close: CLOSE.TOUCH_RELEASE, seq: true });
    first();
    const own = rec ? (recVal.get(k) ?? null) : audioLockValue(k);
    const now = kn.turn(own ?? kn.of(audioClipSettings()), delta, shift);
    const val = kn.pack(now);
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
    if (!(k in KNOBS)) return;
    const { lane, name, older } = KNOBS[k];
    undoableEdit('CLEAR ' + name + ' LOCKS', trackLabel(t), () => {
        seqCmd('aclr ' + t + ' ' + lane);
        if (older) seqCmd('aclr ' + t + ' ' + older.lane);
    });
}
