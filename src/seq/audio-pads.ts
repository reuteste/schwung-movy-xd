/* audio-pads.ts — an AUDIO track's pads: a loop controller for the selected
 * clip (R5), laid out as two 4×4 blocks (X10, audio-pad-grid.ts).
 *
 *   left 4×4       16 slices of the take, or its hits (SLICES). Press: the
 *                  region starts there, on the nearest 1/16, and keeps its
 *                  length as far as the take goes. Hold one, press another:
 *                  it runs from the first to the second.
 *   right, top     MODE: LOOP, KEYS, SLICE, each its own colour, bright on
 *                  the clip's mode. The fourth, HITS, is lit while a SLICE
 *                  clip is cut at the hits, and switches between those and 16
 *                  equal slices; from another mode it goes there. (LOOP: SLICES.)
 *   right, 2nd     ÷2 ×2 the region's length (Shift: ÷4 ×4), WHOLE (the
 *                  whole take), REVERSE.
 *   right, bottom  the lane pads: hold one, the clip loops that eighth of
 *                  the region, and plays on where it would have been when let
 *                  go (audio-jump-pads.ts, recorded with Rec, R5 G2).
 *
 * SLICE (R5 F) and KEYS (G1) clips: the slices and the lane pads are
 * audio-steps-pads.ts's (slices or keys, note repeat). LOOP (G2): a slice
 * pad is a jump note while notes are entered (audio-jump-pads.ts).
 *
 * A press goes to the engine at once, to land on the next 1/16 of the master
 * clock (`aq` … `aqe`, seq-core engine/audio_quant.rs), on the beat the loop
 * would have been on. Region edits are one undo step a press. */

import { appState } from '../app/state.js';
import { trackIsAudio } from '../track/track-type.js';
import { undoableEdit } from '../undo/edit.js';
import { audioTakeSteps } from './audio-clip-page.js';
import { audioClipMode, audioClipSettings, audioRegionLen, audioRegionStart, audioRegionWant, audioSetField, audioSetMode, audioSetRegion, audioSetSlices, MODES } from './audio-clip-state.js';
import { audioTakePart } from './audio-cuts.js';
import { MODE_SLICE } from './audio-knobs.js';
import { FN_LONGER, FN_REVERSE, FN_SHORTER, FN_WHOLE, fnOf, laneOf, modeOf, PAD_HITS, sliceOf } from './audio-pad-grid.js';
import { audioJumpHeld, audioJumpPadEvent, audioJumpPadRole, audioJumpPlace, resetAudioJumpPads } from './audio-jump-pads.js';
import { audioStepsHolds, audioStepsPadColor, audioStepsPadEvent, resetAudioStepsPads, SLICE_PITCH } from './audio-steps-pads.js';
import { audioTakePos, setAudioRepeat } from './audio-view.js';
import { C_LIGHTGREY, C_WHITE, trackColor, trackColorDim } from './colors.js';
import { deleteActive, deletePad, markDeleteActed } from './edit-ops.js';
import { seqCmd } from './engine.js';
import { seqState } from './state.js';

const TICKS_PER_STEP = 24; // mirror of seq-core

let heldSlice = -1;
/* Pads down, with the track each was pressed on: its release ends there. */
const pressed = new Map<number, number>();
/* The region a press asked for, until the engine has it: a second press in
 * the same 1/16 builds on it, not on the mirror the status still reports. */
let planned: { start: number; len: number; want: number; step: number } | null = null;

/* Pad colours (the pads' palette, not the buttons' brightness). One colour
 * a job (X10): a mode its own, length light grey, a switch bright when on. */
export const PAD = {
    /* [selected, not]: LOOP Purple, KEYS Bright Yellow, SLICE Azure Blue,
     * HITS Bright Orange, each with its very dark partner. No green and no red:
     * those say playing and recording. */
    mode: [[22, 108], [8, 80], [16, 96], [3, 70]],
    length: C_LIGHTGREY,  // ÷2, ×2, WHOLE
    reverse: [115, 26],   // Light Magenta, dim when off
    repeat: 93,           // Teal-Cyan dim; held: white
};

/** The pads are this module's: an audio track, its pads playing notes. */
export function audioPadsActive(track: number): boolean {
    return trackIsAudio(track) && !seqState.sessionMode;
}

/* The master clock's 1/16, not the clip's: a loop one 1/16 long never
 * leaves its step. */
function stepNow(): number { return Math.floor(seqState.engineTick / TICKS_PER_STEP); }

/** `fn`'s engine ops, to land on the next 1/16 while the transport runs; true
 *  when they wait. Stopped, they apply at once. */
function onNextStep(t: number, fn: (waits: boolean) => void): boolean {
    if (!seqState.playing) { fn(false); return false; }
    seqCmd('aq ' + t);
    try { fn(true); } finally { seqCmd('aqe'); }
    return true;
}

/** The region now, or the one a press in this 1/16 already asked for. */
function current(t: number): { start: number; len: number; want: number } {
    if (planned && seqState.playing && planned.step === stepNow()) return planned;
    planned = null;
    return { start: audioRegionStart(), len: audioRegionLen(), want: audioRegionWant(t) };
}

/** `keep`: the region moves, and has all of `len` again where the take is long
 *  enough for it. */
function region(t: number, label: string, start: number, len: number, take: number, keep = false): void {
    const waits = onNextStep(t, (w) => undoableEdit(label, 'T' + (t + 1), () => audioSetRegion(t, start, len, take, Date.now(), w, keep)));
    if (waits) {
        const s = Math.max(0, Math.min(take - 1, start)), l = Math.max(1, Math.min(take - s, len));
        planned = { start: s, len: l, want: keep ? len : l, step: stepNow() };
    }
}

/** A pad press (`on`) or release, pad index 0-31 from the bottom left.
 *  False when the pads are not this module's. */
export function audioPadEvent(i: number, on: boolean, vel = 100): boolean {
    const t = appState.activeTrack.index;
    if (!audioPadsActive(t)) return false;
    const slice = sliceOf(i);
    if (!on) { audioPadRelease(i); return true; }
    pressed.set(i, t);
    const take = audioTakeSteps(t);
    const { steps, oneshot } = audioClipSettings();
    /* Delete + a pad is the pad's gesture, never the clip's delete: a slice,
     * key or jump place loses its notes, any other pad does nothing (one past
     * the last slice of a clip cut at its hits too). */
    if (deleteActive()) {
        markDeleteActed();
        if (!(steps || oneshot) || slice < 0) {
            const place = steps || oneshot ? -1 : audioJumpPlace(i);
            if (place >= 0) deletePad(SLICE_PITCH + place);
            return true;
        }
    }
    if (take <= 0) return true;
    if (steps || oneshot ? audioStepsPadEvent(t, i, on, vel) : audioJumpPadEvent(t, i, on, vel)) return true;
    const { start, len, want } = current(t);
    const mode = modeOf(i), fn = fnOf(i);
    if (slice >= 0) {
        const part = audioTakePart(slice, take), other = heldSlice >= 0 && heldSlice !== slice ? audioTakePart(heldSlice, take) : null;
        if (steps || oneshot || !part) return true;
        if (other) {
            const from = Math.min(part[0], other[0]), to = Math.max(part[1], other[1]);
            region(t, 'SLICES', Math.round(from), Math.round(to - from), take);
        } else {
            heldSlice = slice;
            region(t, 'SLICE', Math.round(part[0]), want, take, true);
        }
    } else if (mode >= 0) {
        const part = { start, len };
        if (mode === PAD_HITS) {
            const { hits, sens } = audioClipSettings();
            onNextStep(t, () => undoableEdit('SLICES', 'T' + (t + 1), () => {
                if (steps) audioSetSlices(t, hits ? 0 : sens); else audioSetMode(t, MODE_SLICE, Date.now(), true, part);
            }));
        } else if (mode !== audioClipMode()) onNextStep(t, () => undoableEdit(MODES[mode], 'T' + (t + 1), () => audioSetMode(t, mode, Date.now(), false, part)));
    } else if (fn >= 0) {
        const f = appState.shiftHeld ? 4 : 2;
        if (fn === FN_SHORTER) region(t, 'LOOP /' + f, start, Math.max(1, Math.round(len / f)), take);
        else if (fn === FN_LONGER) region(t, 'LOOP X' + f, start, len * f, take);
        else if (fn === FN_WHOLE) region(t, 'WHOLE', 0, take, take);
        else if (fn === FN_REVERSE) onNextStep(t, () => undoableEdit('REVERSE', 'T' + (t + 1), () => audioSetField(t, 2, +!audioClipSettings().reverse)));
    }
    return true;
}

/** Pad `i` was pressed here and is still down. */
export function audioPadOwed(i: number): boolean { return pressed.has(i); }

/** Pad `i` let go. It goes to whichever module took the press: a MODE pad
 *  between the two would otherwise strand it (a slice left held, a key
 *  sounding). */
export function audioPadRelease(i: number): void {
    const t = pressed.get(i) ?? appState.activeTrack.index;
    pressed.delete(i);
    const slice = sliceOf(i);
    if (slice >= 0 && slice === heldSlice) heldSlice = -1;
    if (audioStepsHolds(i)) audioStepsPadEvent(t, i, false, 0);
    if (audioJumpHeld(i)) audioJumpPadEvent(t, i, false, 0);
}

/** Pad `i`'s colour on audio track `track` (0 = off). */
export function audioPadColor(i: number, track: number): number {
    const take = audioTakeSteps(track);
    if (take <= 0) return 0;
    const lit = trackColor(track), dim = trackColorDim(track);
    const a = audioClipSettings();
    const mode = modeOf(i), fn = fnOf(i);
    if (mode >= 0) return PAD.mode[mode][(mode === PAD_HITS ? a.hits && a.steps : mode === audioClipMode()) ? 0 : 1];
    if (fn >= 0) return fn === FN_REVERSE ? PAD.reverse[+a.reverse] : PAD.length;
    if (a.steps || a.oneshot) return audioStepsPadColor(track, i);
    const slice = sliceOf(i);
    if (slice >= 0) {
        const role = audioJumpPadRole(track, i);
        if (role) return role === 'none' ? 0 : role === 'held' ? C_WHITE : role === 'selected' ? lit : dim;
        const part = audioTakePart(slice, take);
        if (!part) return 0;
        const at = audioTakePos(track);
        if (at >= part[0] && at < part[1]) return C_WHITE;
        const start = audioRegionStart();
        return part[1] > start && part[0] < start + audioRegionLen() ? lit : dim;
    }
    return laneOf(i) >= 0 ? (audioJumpHeld(i) ? C_WHITE : PAD.repeat) : 0;
}

/** The slice of the region pad held last on a LOOP clip, or -1 (X9). */
export function audioRegionHeldSlice(): number { return heldSlice; }

export function resetAudioPads(): void {
    heldSlice = -1;
    pressed.clear();
    planned = null;
    setAudioRepeat(null);
    resetAudioStepsPads();
    resetAudioJumpPads();
}
