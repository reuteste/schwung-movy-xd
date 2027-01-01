/* audio-steps-pads.ts — a SLICE clip's pads (R5 F): the clip is played like
 * a drum track whose 16 pads are slices of the take. A KEYS clip's (R5
 * G1) are the same with a keyboard for slices: 16 semitones up from the
 * track's octave (bottom-left first), C3 playing the take as recorded, and a
 * key sounds while it is held.
 *
 *   left 4×4       the 16 slices (audio-pad-grid.ts). A press plays one at once (`ahit`), with no
 *                  wait for the 1/16, and selects it for the step row (its
 *                  lane, SLICE_PITCH + n, as a drum pad's). Like a drum pad it
 *                  records with Rec, enters on a held step and step-records
 *                  (seqNotePadPlayed). Let go, a key ends, and a slice too
 *                  if the clip's LOOP is on; any other slice plays out.
 *   right, bottom two rows  note repeat: 1/4 1/8 1/16 1/32, then the same in triplets.
 *                  Hold a rate pad and slices: they retrigger at that rate on
 *                  the clock, in turn (`anr`), and Rec records them. Let go
 *                  of the rate: the last one plays out.
 *
 * A clip cut at its hits (R5 I) has as many slices as those, 16 at most: the pads past
 * the last are dark and do nothing. The right block's top two rows stay audio-pads.ts's. The engine plays the slices
 * (seq-core engine/audio_steps.rs). */

import { keyboardState } from '../keyboard/state.js';
import { TRACK_COUNT } from '../track/ref.js';
import { audioClipSettings } from './audio-clip-state.js';
import { laneOf, sliceOf } from './audio-pad-grid.js';
import { C_WHITE, trackColor, trackColorDim } from './colors.js';
import { PAD_MIN } from './constants.js';
import { seqCmd } from './engine.js';
import { seqNotePadPlayed, seqNotePadReleased } from './router-pads.js';
import { seqState } from './state.js';

export const SLICE_PITCH = 36;   // mirror of seq-core
const RATES = [96, 48, 24, 12, 64, 32, 16, 8];   // ticks: 1/4 1/8 1/16 1/32, triplets
const RATE_COLOR = [93, 95];   // straight, triplet; held: white

const selected: number[] = new Array(TRACK_COUNT).fill(0);
/* slice: or a KEYS key's pitch, kept from the press so a release after a
 * MODE change still ends what the press started. */
const heldSlices: { t: number; pad: number; slice: number }[] = [];
const heldRates: number[] = [];
let repeating = false;
let repeatVel = 100;

const keys = (): boolean => !audioClipSettings().steps;
/** The pitch of a KEYS clip's slice pad `i`, from the octave. */
const keyOf = (t: number, i: number): number => Math.min(127, (keyboardState.octave[t] ?? 4) * 12 + sliceOf(i));

/** The slice of the pad held last on a SLICE clip, or -1 (the
 *  screen shows it, X9). */
export function audioHeldSlice(): number {
    return keys() || !heldSlices.length ? -1 : heldSlices[heldSlices.length - 1].slice;
}

/** Pad `i` is held here (a slice, key or rate pad): its release is this
 *  module's, whatever the clip's MODE is by then. */
export function audioStepsHolds(i: number): boolean {
    if (heldSlices.some((h) => h.pad === i)) return true;
    const lane = laneOf(i);
    return lane >= 0 && heldRates.includes(lane);
}

/** The selected slice of track `t` (the step row's lane). A clip cut at its
 *  hits can have fewer by now: then its last one, so that a step tapped plays. */
export function audioSelectedSlice(t: number): number {
    return Math.min(selected[t] ?? 0, Math.max(0, audioClipSettings().slices - 1));
}

/** The step row's lane on a SLICE clip: the selected slice's note. */
export function audioStepsLane(t: number): number { return SLICE_PITCH + audioSelectedSlice(t); }

/** The held rate and slices to the engine, or let go. */
function sendRepeat(t: number): void {
    const r = heldRates[heldRates.length - 1];
    if (r !== undefined && heldSlices.length > 0) {
        seqCmd('anr ' + t + ' ' + RATES[r] + ' ' + repeatVel + ' ' + heldSlices.map((h) => h.slice).join(' '));
        repeating = true;
    } else if (repeating) {
        seqCmd('anr ' + t + ' 0');
        repeating = false;
    }
}

/** A press or release on a SLICE clip's slices or lane pads; false for the
 *  mode and function pads (audio-pads.ts). */
export function audioStepsPadEvent(t: number, i: number, on: boolean, vel: number): boolean {
    const slice = sliceOf(i);
    const lane = laneOf(i);
    if (slice < 0 && lane < 0) return false;
    if (slice >= 0) {
        const k = heldSlices.findIndex((h) => h.pad === i);
        const note = keys() ? keyOf(t, i) : slice;
        if (on && !keys() && slice >= audioClipSettings().slices) return true;   // HITS: no slice there
        if (on) {
            if (keys()) { seqState.lastPitch[t] = note; seqState.lastVel[t] = vel; } else selected[t] = slice;
            repeatVel = vel;
            seqCmd('ahit ' + t + ' ' + note + ' ' + vel);
            seqNotePadPlayed(t, PAD_MIN + i, keys() ? note : SLICE_PITCH + slice, vel);
            if (k < 0) heldSlices.push({ t, pad: i, slice: note });
        } else {
            seqNotePadReleased(PAD_MIN + i);
            if (k >= 0) {
                seqCmd('ahit ' + t + ' ' + heldSlices[k].slice + ' 0');
                heldSlices.splice(k, 1);
            }
        }
    } else {
        const k = heldRates.indexOf(lane);
        if (on && k < 0) heldRates.push(lane);
        if (!on && k >= 0) heldRates.splice(k, 1);
    }
    sendRepeat(t);
    return true;
}

/** Pad `i`'s colour on a SLICE or KEYS clip's slices or lane pads. A
 *  KEYS clip's C keys are lit. */
export function audioStepsPadColor(t: number, i: number): number {
    const slice = sliceOf(i);
    if (slice >= 0 && keys()) {
        const p = keyOf(t, i);
        return p === audioClipSettings().sounding ? C_WHITE : p % 12 === 0 ? trackColor(t) : trackColorDim(t);
    }
    if (slice >= 0) {
        if (slice >= audioClipSettings().slices) return 0;   // HITS: past the last slice
        if (slice === audioClipSettings().sounding) return C_WHITE;
        return slice === audioSelectedSlice(t) ? trackColor(t) : trackColorDim(t);
    }
    const lane = laneOf(i);
    return lane < 0 ? 0 : heldRates.includes(lane) ? C_WHITE : RATE_COLOR[lane >> 2];
}

/** Let go of every held pad whose release cannot arrive any more
 *  (app/input-reset.ts): a slice with RTRG at HOLD, or a repeat, would never end. */
export function releaseAudioStepsPads(): void {
    const held = heldSlices.splice(0);
    heldRates.length = 0;
    for (const h of held) seqCmd('ahit ' + h.t + ' ' + h.slice + ' 0');
    if (held.length) sendRepeat(held[0].t);
}

export function resetAudioStepsPads(): void {
    selected.fill(0);
    heldSlices.length = 0;
    heldRates.length = 0;
    repeating = false;
    repeatVel = 100;
}
