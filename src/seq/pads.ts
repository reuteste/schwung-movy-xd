/* Melodic pad pitch + LED colour. Geometry comes entirely from the layout
 * module's pad map (keyboard/layouts.ts); this file only decides what colour a
 * pad's pitch deserves.
 *
 * Priority: dead > sounding > held/hold-overlay > root > in-scale > out.
 * The piano grid needs three visible levels rather than two: its gap pads play
 * nothing and stay dark, so an out-of-key pad — which does play — is lit dimly
 * to tell the two apart. Which row a pad is in already says white key or black
 * key, so no extra tint is spent on that. */

import { C_BLACK, C_GREEN, C_WHITE, C_DARKGREY, C_LIGHTGREY, trackColor } from './colors.js';
import { noteHeld } from './held.js';
import { audioClipSettings } from './audio-clip-state.js';
import { trackIsAudio } from '../track/track-type.js';
import { trackIsDrum } from '../app/state.js';
import { inScaleFor } from './scales.js';
import { buildOn, keyboardState, layoutOf, padMapFor, chordSlotAt } from '../keyboard/state.js';
import { isPianoLayout } from '../keyboard/layouts.js';
import { chordFilled } from '../keyboard/chords.js';
import { isMonoPad, monoLight } from '../keyboard/mono-pads.js';
import { buildLight, buildOnRoot, isBuildPad } from '../keyboard/build-pads.js';
import { buildColor, monoColor } from './mono-colors.js';
import { chordPadHeld, chordPadsSounding, chordRecActive } from '../keyboard/chord-pads.js';

/** The pads have an octave for + and − to move: a melodic track's, and the keys
 *  of an audio track's ONE-SHOT clip. A drum rack and the slices have none. */
export function padsHaveOctave(track: number): boolean {
    return trackIsAudio(track) ? audioClipSettings().oneshot : !trackIsDrum(track);
}

/** MIDI pitch this pad plays on `track`, or -1 for a dead pad. */
export function padPitch(track: number, padNote: number, padMin: number): number {
    return padMapFor(track)[padNote - padMin] ?? -1;
}

/* holdNotes: when non-null, those pitches show white instead of the lastHeld
 * set (step-hold overlay mode). null = normal mode using lastHeld. */
export function padColor(
    padNote:   number,
    padMin:    number,
    track:     number,
    isPlaying: boolean,
    holdNotes: number[] | null = null,
): number {
    const idx = padNote - padMin;
    /* A chord pad (R9): green while held, the track colour when it holds a
     * chord, dim when empty. */
    const slot = chordSlotAt(track, idx);
    if (slot >= 0) {
        if (chordPadHeld(padNote)) return C_GREEN;
        /* CHORD REC: every chord pad is a place to save to. */
        if (chordRecActive()) return C_WHITE;
        if (buildOn(track) && chordFilled(track, slot) && !buildOnRoot(track, slot)) return C_LIGHTGREY;
        return chordFilled(track, slot) ? trackColor(track) : C_DARKGREY;
    }
    if (isBuildPad(track, idx)) { const l = buildLight(track, idx); return buildColor(l.light, l.on); }
    if (isMonoPad(track, idx)) { const l = monoLight(idx, padNote); return monoColor(l.light, l.on); }
    const pitch = padMapFor(track)[idx] ?? -1;
    if (pitch < 0) return C_BLACK;
    if (isPlaying) return C_GREEN;
    const white = holdNotes !== null ? holdNotes.includes(pitch)
        : noteHeld(track, pitch) || chordPadsSounding().indexOf(pitch) >= 0;
    if (white) return C_WHITE;
    // Root = any pitch sharing the tonic's pitch class.
    if ((((pitch - keyboardState.rootPc) % 12) + 12) % 12 === 0) return trackColor(track);
    if (!inScaleFor(pitch, keyboardState.rootPc, keyboardState.scale)) {
        return isPianoLayout(keyboardState.mode, layoutOf(track)) ? C_DARKGREY : C_BLACK;
    }
    return C_LIGHTGREY;
}
