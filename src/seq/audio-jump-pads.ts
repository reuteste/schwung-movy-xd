/* audio-jump-pads.ts — a LOOP clip's jumps (R5 G2).
 *
 * A LOOP clip's notes move its playhead (seq-core engine/audio_jump.rs):
 * pitch SLICE_PITCH + n jumps to 1/16 n of the region (SLICES: or to its hit
 * n, and there is none past the last), SLICE_PITCH + 16 + k
 * loops eighth k of it, for as long as the note lasts; then the loop slips
 * back in time. The step row edits one place at a time, as a drum lane: the
 * one last entered.
 *
 *   left 4×4       the 16 places. They stay audio-pads.ts's region edits
 *                  except while notes are entered (a step held, step
 *                  recording, Rec rolling), when a press is a jump and their
 *                  lights are those of the places.
 *   lane pads      hold: loop that eighth of the region, then slip back
 *                  (the right block's bottom two rows, audio-pad-grid.ts).
 *
 * While the clip plays a press lands on the next 1/16 (`aq`), and so does its
 * release; a release in the 1/16 of its press lands on the next one, so a
 * quick tap is heard. With Rec rolling the note goes in the same batch as the
 * jump, so it is recorded on the 1/16 the jump plays from, as long as it. */

import { TRACK_COUNT } from '../track/ref.js';
import { audioRegionLen, audioRegionStart } from './audio-clip-state.js';
import { audioCuts } from './audio-cuts.js';
import { setAudioRepeat } from './audio-view.js';
import { PAD_MIN } from './constants.js';
import { seqCmd } from './engine.js';
import { seqNotePadPlayed, seqNotePadReleased } from './router-pads.js';
import { seqState } from './state.js';
import { anyStepHeld } from './step-edit.js';
import { stepRecActive } from './step-rec.js';
import { recPassNote } from '../undo/rec-pass.js';
import { SLICE_PITCH } from './audio-steps-pads.js';
import { laneOf, sliceOf } from './audio-pad-grid.js';

const TICKS_PER_STEP = 24;   // mirror of seq-core
const PLACES = 16, EIGHTHS = 8;

const selected: number[] = new Array(TRACK_COUNT).fill(0);
/** Pads held, in order: their place and velocity, and whether their note went
 *  with the jump (Rec) rather than through seqNotePadPlayed. */
const held = new Map<number, { place: number; vel: number; rec: boolean }>();

/** Place of pad `i`: 0-15 the slices, 16-23 the lane pads (eighths), or -1. */
export function audioJumpPlace(i: number): number {
    const s = sliceOf(i);
    if (s >= 0) return s;
    const l = laneOf(i);
    return l >= 0 ? PLACES + l : -1;
}

const entering = (): boolean => anyStepHeld() || stepRecActive() || (seqState.recording && !seqState.countingIn);
const rolling = (): boolean => seqState.recording && !seqState.countingIn && seqState.playing;

/** How many places the region has: 16, or its hits. */
const places = (): number => Math.max(1, audioCuts().length - 1);

/** The selected place, or the last one when SLICES left fewer. */
const placeNow = (t: number): number => (selected[t] < PLACES ? Math.min(selected[t], places() - 1) : selected[t]);

/** The step row's lane on a LOOP clip: the selected place's note. */
export function audioJumpLane(t: number): number { return SLICE_PITCH + placeNow(t); }

/** What the 16 pads are while notes are entered, places of the region and not
 *  parts of the recording: 'none' past the last, the 'selected' one, or a
 *  'place'. Null while they are region pads. */
export function audioJumpPadRole(t: number, i: number): 'none' | 'held' | 'selected' | 'place' | null {
    const p = sliceOf(i);
    if (p < 0 || !entering()) return null;
    return p >= places() ? 'none' : held.has(i) ? 'held' : p === placeNow(t) ? 'selected' : 'place';
}

/** Pad `i` is held (its colour). */
export function audioJumpHeld(i: number): boolean { return held.has(i); }

/** `ops` to land on the next 1/16. */
function landing(t: number, ops: string[]): void {
    seqCmd('aq ' + t);
    for (const o of ops) seqCmd(o);
    seqCmd('aqe');
}

/** The playhead strip follows a held eighth. */
function showRepeat(place: number): void {
    if (place < PLACES) { setAudioRepeat(null); return; }
    const len = Math.max(1, audioRegionLen() / EIGHTHS);
    const tick = Math.ceil(seqState.engineTick / TICKS_PER_STEP) * TICKS_PER_STEP;
    setAudioRepeat({ start: audioRegionStart() + (place - PLACES) * len, len, tick });
}

/** A press or release on a LOOP clip's top two rows (when notes are being
 *  entered) or bottom row; false leaves it to audio-pads.ts. */
export function audioJumpPadEvent(t: number, i: number, on: boolean, vel: number): boolean {
    const place = audioJumpPlace(i);
    if (place < 0) return false;
    if (!on) {
        const h = held.get(i);
        if (!h) return false;
        held.delete(i);
        const pitch = SLICE_PITCH + h.place;
        if (!h.rec) seqNotePadReleased(PAD_MIN + i);
        else recPassNote();
        if (seqState.playing) {
            const last = [...held.values()].pop();
            const ops = [last ? 'ajmp ' + t + ' ' + last.place + ' ' + last.vel : 'ajmp ' + t + ' -1'];
            if (h.rec) ops.push('nof ' + t + ' ' + pitch);
            landing(t, ops);
            showRepeat(last ? last.place : -1);
        } else if (h.rec) seqCmd('nof ' + t + ' ' + pitch);
        return true;
    }
    const enter = entering();
    if (place < PLACES && !enter) return false;
    if (place < PLACES && place >= places()) return true;
    const pitch = SLICE_PITCH + place;
    const rec = rolling() && !anyStepHeld();
    held.set(i, { place, vel, rec });
    if (enter) { selected[t] = place; seqState.lastVel[t] = vel; }
    if (seqState.playing && !anyStepHeld()) {
        if (rec) recPassNote();
        landing(t, ['ajmp ' + t + ' ' + place + ' ' + vel, ...(rec ? ['non ' + t + ' ' + pitch + ' ' + vel] : [])]);
        showRepeat(place);
    }
    if (enter && !rec) seqNotePadPlayed(t, PAD_MIN + i, pitch, vel);
    return true;
}

/** The place of the pad held last, or -1 (the screen shows it, X9). */
export function audioJumpHeldPlace(): number {
    let p = -1;
    for (const h of held.values()) p = h.place;
    return p;
}

export function resetAudioJumpPads(): void {
    selected.fill(0);
    held.clear();
}
