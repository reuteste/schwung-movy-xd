/* chord-pads.ts — the top row in the Chords layout (R9): eight chord pads per
 * track (keyboard/chords.ts holds the chords).
 *
 *   press a filled pad       plays the chord (the engine answers it, like any
 *                            pad: the map carries `60+64+67`); recorded as if
 *                            each of its notes were pressed
 *   Shift + any chord pad    CHORD REC on: notes from the lower rows or the
 *                            external keyboard are collected (heard, not
 *                            recorded). Pushing a chord pad saves them there
 *                            and ends it; Shift + chord pad again, or Back,
 *                            cancels.
 *   hold an empty pad        the quick way: play notes, let go, saved
 *   Delete + pad             clears it
 *   hold a step + pad        puts the chord on the step
 *   hold a pad + jog         inverts it (up: lowest note an octave up; down:
 *                            highest an octave down), heard as you turn
 *
 * Saving, clearing and inverting are undoable ('chords' UI field). SOURCE KEY
 * (X6) plays keyboard/key-chords.ts's chords, which cannot be edited; SOURCE
 * BUILD's are shaped by the pads above them (keyboard/build-pads.ts). */

import { buildOn, chordSlotAt, layoutOf } from './state.js';
import { LAYOUT_CHORDS, PAD_COUNT } from './layouts.js';
import { chordNotes, chordFilled, chordLabel, invertChord, setChord, keyChords } from './chords.js';
import { buildPlayed } from './build-chords.js';
import { buildTurn } from './build-pads.js';
import { trackIsMono, noteDest } from '../track/track-type.js';
import { engineOwnsPads } from '../track/pad-route.js';
import { portFor } from '../track/registry.js';
import { engineReady, seqCmd } from '../seq/engine.js';
import { seqToast } from '../seq/render.js';
import { CLOSE, endEdit } from '../undo/group.js';
import { commit } from './chord-edit.js';
import { anyStepHeld, editPad } from '../seq/step-edit.js';
import { deleteActive } from '../seq/edit-ops.js';

import { held, type Held } from './chord-held.js';
import { noteStillHeld } from '../seq/held-pads.js';
import { recPassNote } from '../undo/rec-pass.js';

/** CHORD REC: the notes collected so far, or null when off. */
let rec: number[] | null = null;

export function chordRecActive(): boolean { return rec !== null; }

/** Back (or a teardown) while CHORD REC is on: off, nothing saved. True if it
 *  was on. */
export function chordRecCancel(): boolean {
    if (rec === null) return false;
    rec = null;
    seqToast('CHORD REC OFF');
    return true;
}

/** Once per tick: CHORD REC ends on a track with no chord pad to save to (they
 *  are a setting of the track), or its notes would vanish into it. */
export function chordRecFollow(track: number, drum: boolean): void {
    if (rec !== null && (drum || layoutOf(track) !== LAYOUT_CHORDS || keyChords(track))) chordRecCancel();
}

/** The chord slot a pad is on a melodic track, or -1. */
export function chordPadSlot(track: number, padNote: number, padMin: number): number {
    const i = padNote - padMin;
    return i >= 0 && i < PAD_COUNT ? chordSlotAt(track, i) : -1;
}

const playable = (t: number, slot: number): number[] => {
    const n = chordNotes(t, slot);
    return trackIsMono(t) && n.length > 0 ? [n[0]] : n;
};


const send = (t: number, on: boolean, pitches: number[], vel = 0): void => {
    const port = portFor(noteDest(t));
    for (const p of pitches) port.sendMidi(on ? MidiNoteOn : MidiNoteOff, p, on ? vel : 0);
};

/** A press on a chord pad. Always consumed. */
export function chordPadPress(padNote: number, slot: number, track: number, vel: number, shift: boolean): void {
    const n = slot + 1;
    /* CHORD REC started under SOURCE USER cannot save into KEY chords. */
    if (keyChords(track) && rec !== null) { chordRecCancel(); return; }
    /* SOURCE KEY (X6): the chords are ROOT and KEY's; nothing to save or clear. */
    if (keyChords(track) && (shift || deleteActive())) {
        seqToast((buildOn(track) ? 'BUILD' : 'KEY CHORDS') + ': SOURCE USER TO EDIT');
        return;
    }
    if (deleteActive()) {
        if (chordFilled(track, slot)) {
            commit(track, 'CLEAR CHORD', String(n), 'chord:' + track + ':' + slot, CLOSE.IMMEDIATE,
                () => { setChord(track, slot, []); return true; });
            seqToast('CHORD ' + n + ' CLEARED');
        }
        return;
    }
    /* CHORD REC: Shift + a chord pad again cancels; any chord pad saves the
     * collected notes there and ends it. */
    if (rec !== null) {
        if (shift) { chordRecCancel(); return; }
        const cap = rec;
        rec = null;
        if (cap.length === 0) { seqToast('CHORD REC OFF'); return; }
        commit(track, 'SAVE CHORD', String(n), 'chord:' + track + ':' + slot, CLOSE.IMMEDIATE,
            () => { setChord(track, slot, cap); return true; });
        seqToast('CHORD ' + n + ': ' + chordLabel(chordNotes(track, slot)));
        return;
    }
    if (shift) {
        rec = [];
        seqToast('CHORD REC: PLAY NOTES, THEN A CHORD PAD');
        return;
    }
    const notes = playable(track, slot);
    if (buildOn(track)) buildPlayed(track, slot);
    if (anyStepHeld()) {
        for (const p of notes) editPad(p, vel);
        return;
    }
    if (notes.length === 0) {
        held.set(padNote, { track, slot, capture: [], sounding: [], started: [], uiOwned: false });
        seqToast('CHORD ' + n + ': PLAY NOTES');
        return;
    }
    const uiOwned = !engineOwnsPads(track);
    if (uiOwned) send(track, true, notes, vel);
    if (engineReady()) {
        recPassNote();
        for (const p of notes) seqCmd(`non ${track} ${p} ${vel}`);
    }
    held.set(padNote, { track, slot, capture: null, sounding: notes.slice(), started: notes.slice(), uiOwned, vel });
}

/** A note from the lower rows or the external keyboard. True while a chord pad
 *  is collecting notes: the note joins the chord and is not recorded. */
export function chordCaptureNote(pitch: number): boolean {
    if (rec !== null) {
        if (rec.indexOf(pitch) < 0 && rec.length < 8) rec.push(pitch);
        seqToast('CHORD REC: ' + chordLabel(rec));
        return true;
    }
    for (const h of held.values()) {
        if (!h.capture) continue;
        if (h.capture.indexOf(pitch) < 0) h.capture.push(pitch);
        seqToast('CHORD ' + (h.slot + 1) + ': ' + chordLabel(h.capture));
        return true;
    }
    return false;
}

/** A release on a pad. True if it was a chord pad's. */
export function chordPadRelease(padNote: number): boolean {
    const h = held.get(padNote);
    if (!h) return false;
    held.delete(padNote);
    const { track, slot } = h;
    if (h.capture) {
        if (h.capture.length > 0) {
            const cap = h.capture;
            commit(track, 'SAVE CHORD', String(slot + 1), 'chord:' + track + ':' + slot, CLOSE.IMMEDIATE,
                () => { setChord(track, slot, cap); return true; });
            seqToast('CHORD ' + (slot + 1) + ': ' + chordLabel(chordNotes(track, slot)));
        }
        return true;
    }
    /* A note another pad still holds ends with that one, as in the engine. */
    const mine = (p: number): boolean => !noteStillHeld(track, p);
    if (engineReady()) {
        recPassNote();
        for (const p of h.recorded ?? h.started) if (mine(p)) seqCmd(`nof ${track} ${p}`);
    }
    /* The engine ends what it started (its ledger); this file ends the rest. */
    send(track, false, h.sounding.filter((p) => mine(p) && (h.uiOwned || h.started.indexOf(p) < 0)));
    endEdit('chordinv:' + track + ':' + slot);
    return true;
}

/* The held chord is another one now: end what is gone, start what is new. */
function resound(pad: number, h: Held, vel: number): { gone: number[]; come: number[] } {
    const next = playable(h.track, h.slot);
    held.delete(pad);                   // asks about the OTHER pads
    const gone = h.sounding.filter((p) => next.indexOf(p) < 0 && !noteStillHeld(h.track, p));
    held.set(pad, h);
    const come = next.filter((p) => h.sounding.indexOf(p) < 0);
    send(h.track, false, gone);
    send(h.track, true, come, vel);
    h.sounding = next;
    return { gone, come };
}

/** BUILD's switches moved: the chords being held on `track` follow, and are
 *  recorded as they sound. */
export function chordPadsChanged(track: number): void {
    for (const [pad, h] of [...held]) {
        if (h.track !== track || h.capture) continue;
        const { gone, come } = resound(pad, h, h.vel ?? 100);
        h.recorded = h.sounding.slice();
        if (!engineReady() || gone.length + come.length === 0) continue;
        recPassNote();
        for (const p of gone) seqCmd(`nof ${track} ${p}`);
        for (const p of come) seqCmd(`non ${track} ${p} ${h.vel ?? 100}`);
    }
}

/** The jog while a playing chord pad is held: invert it. True = consumed. */
export function chordPadJog(delta: number): boolean {
    let h: Held | undefined, pad = -1;
    for (const [n, x] of held) if (!x.capture) { h = x; pad = n; }
    if (!h) return false;
    const { track, slot } = h;
    const dir = delta > 0 ? 1 : -1;
    if (buildOn(track)) { buildTurn(track, dir); return true; }
    let moved = false;
    for (let i = 0; i < Math.abs(delta); i++) {
        if (!commit(track, 'INVERT CHORD', String(slot + 1), 'chordinv:' + track + ':' + slot, CLOSE.IDLE,
            () => invertChord(track, slot, dir))) break;
        moved = true;
    }
    if (!moved) return true;
    resound(pad, h, 100);
    seqToast('CHORD ' + (slot + 1) + ': ' + chordLabel(chordNotes(track, slot)));
    return true;
}

/** The notes the held chord pads sound (for the keyboard rows' lights). */
export function chordPadsSounding(): number[] {
    const out: number[] = rec ? rec.slice() : [];
    for (const h of held.values()) out.push(...(h.capture ?? h.sounding));
    return out;
}

export function chordPadHeld(padNote: number): boolean { return held.has(padNote); }


/** Teardown: forget every held pad. */
export function resetChordPads(): void { held.clear(); rec = null; }
