/* Pad input for the sequencer: the held chord that step entry places, and the
 * note-on/off forwarding that lets the engine record what you play.
 *
 * Split out of router.ts, which is the dispatcher; this is the pad half of what
 * it dispatches to. */

import { deleteActive, deletePad } from './edit-ops.js';
import { engineReady, seqCmd } from './engine.js';
import { setHeldSet } from './held.js';
import { heldPads, noteStillHeld } from './held-pads.js';
import { lentPlayed } from './line-lent.js';
import { seqState } from './state.js';
import { anyStepHeld, editPad } from './step-edit.js';
import { stepRecPad, stepRecPadRelease } from './step-rec.js';
import { chordCaptureNote } from '../keyboard/chord-pads.js';
import { recPassNote } from '../undo/rec-pass.js';
import { TRACK_COUNT } from '../track/ref.js';

/* Are the 32 pads playing notes right now, or are they something else?
 *
 * Session view turns them into the clip grid, and router.ts consumes pad events
 * there before they can reach a synth. That used to be the whole story — but the
 * engine now answers pads itself on the audio thread, from a map it is pushed,
 * and it cannot see a UI mode. So the question has to be ASKED rather than
 * assumed, by both the router and track/pad-route.ts: a clip launch in Session
 * view was sounding the track's synth underneath it. */
export function padsPlayNotes(): boolean {
    return !seqState.sessionMode;
}

/** The held chord's pitches, in press order — what a step press places. */
export function heldChordPitches(): number[] {
    return [...heldPads.values()].map((h) => h.pitch);
}

/* Forget the held chord. A pad release that never arrives (movy handed the
 * foreground away) would otherwise leave that pitch in every step entered from
 * then on.
 *
 * `notifyEngine` also closes each pad's recording capture, so a note held
 * through a teardown is finalized with the length it was played for instead of
 * being dropped from the take. */
export function resetSeqChord(notifyEngine = false): void {
    if (notifyEngine && engineReady()) {
        for (const h of heldPads.values()) seqCmd(`nof ${h.track} ${h.pitch}`);
    }
    heldPads.clear();
}

/* Pad note-on: remember the active track's last-played note (step-entry
 * value). If a step is held, the pad edits that step's notes (hold-step +
 * pad gesture) instead of joining the held chord. */
export function seqNotePadPlayed(track: number, padNote: number, midiNote: number, vel: number): void {
    if (track >= 0 && track < TRACK_COUNT) {
        seqState.lastPitch[track] = midiNote;
        seqState.lastVel[track] = vel;
    }
    /* A chord pad is collecting notes (R9): this one joins the chord. */
    if (chordCaptureNote(midiNote)) return;
    if (stepRecPad(padNote, midiNote, vel)) return;
    if (deleteActive()) {
        deletePad(midiNote); // hold Delete + pad clears that pitch
        return;
    }
    if (anyStepHeld()) {
        editPad(midiNote, vel);
        return;
    }
    lentPlayed();
    heldPads.set(padNote, { track, pitch: midiNote });
    setHeldSet(track, heldChordPitches());
    /* Forward to the engine for recording capture. The UI already sounded the
     * note directly (zero latency); the engine only records (no double note),
     * and ignores it unless armed. */
    if (engineReady()) {
        recPassNote();
        seqCmd(`non ${track} ${midiNote} ${vel}`);
    }
}

/* Pad note-off: drop it from the held chord and end any recording capture, on
 * the track the pad was pressed on. Step recording comes second: a pad held
 * since before Rec went down is not its note, and still owes this release. */
export function seqNotePadReleased(padNote: number): void {
    const h = heldPads.get(padNote);
    heldPads.delete(padNote);
    stepRecPadRelease(padNote);
    if (h && engineReady() && !noteStillHeld(h.track, h.pitch)) {
        recPassNote();
        seqCmd(`nof ${h.track} ${h.pitch}`);
    }
}
