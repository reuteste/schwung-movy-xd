/* chords.ts — each track's 32 saved chords (R9; ROWS, X6, says how many show),
 * for the Chords pad layout. SOURCE KEY (X6) plays chords built from ROOT and
 * KEY instead (keyboard/key-chords.ts), BUILD ones made with switches
 * (keyboard/build-chords.ts); the saved ones wait untouched.
 *
 * A chord is stored as its notes relative to the track's octave (pitch −
 * octave × 12), so the octave buttons move the chord pads with the keyboard
 * rows, while ROOT and KEY leave them alone: a saved chord is the notes you
 * played. Inverting (the jog, while a chord pad is held) rewrites the notes:
 * up moves the lowest note an octave up, down the highest an octave down.
 *
 * Saved with the Set (seq/ui-state.ts) and undoable through the 'chords' UI
 * field. */

import { TRACK_COUNT } from '../track/ref.js';
import { keyboardState, baseNoteFor, buildOn, SOURCE_USER } from './state.js';
import { buildNotes } from './build-chords.js';
import { keyChordNotes } from './key-chords.js';
import { markUiStateDirty } from '../seq/ui-dirty.js';

export const CHORD_SLOTS = 32;
/** The most notes a chord pad plays (the engine's pad route: 1 + MAX_EXTRA). */
export const MAX_CHORD_NOTES = 8;

type Slots = number[][];
let chords: Slots[] = fresh();
let epoch = 0;

function fresh(): Slots[] {
    return Array.from({ length: TRACK_COUNT }, () => Array.from({ length: CHORD_SLOTS }, () => [] as number[]));
}

const octBase = (t: number): number => (keyboardState.octave[t] ?? 4) * 12;

/** Bumped on every change: the pad map and LEDs key on it. */
export function chordEpoch(): number { return epoch; }

/** The chord's notes as they play now on `t` (sorted, in MIDI range). */
export function chordNotes(t: number, slot: number): number[] {
    if (buildOn(t)) return buildNotes(t, slot);
    if (keyChords(t)) return keyChordNotes(baseNoteFor(t), keyboardState.scale, keyboardState.voicing[t], slot);
    const c = chords[t]?.[slot];
    if (!c || c.length === 0) return [];
    const base = octBase(t);
    return c.map((o) => o + base).filter((p) => p >= 0 && p <= 127);
}

/** `t`'s SOURCE is KEY or BUILD: its pads play chords made from ROOT and KEY,
 *  which cannot be saved, cleared or inverted one by one. */
export function keyChords(t: number): boolean { return keyboardState.chordSource[t] !== SOURCE_USER; }

export function chordFilled(t: number, slot: number): boolean {
    if (buildOn(t)) return buildNotes(t, slot).length > 0;
    if (keyChords(t)) return slot >= 0 && slot < CHORD_SLOTS;
    return (chords[t]?.[slot]?.length ?? 0) > 0;
}

/** Store `pitches` (absolute, as played) in the slot. Empty clears it. */
export function setChord(t: number, slot: number, pitches: number[]): void {
    if (!chords[t] || slot < 0 || slot >= CHORD_SLOTS || keyChords(t)) return;
    const uniq = [...new Set(pitches.filter((p) => p >= 0 && p <= 127))].sort((a, b) => a - b)
        .slice(0, MAX_CHORD_NOTES);
    const base = octBase(t);
    chords[t][slot] = uniq.map((p) => p - base);
    epoch++;
    markUiStateDirty();
}

/** Next inversion up (+1: lowest note up an octave) or down (−1: highest
 *  down). False when it would leave the MIDI range or there is nothing to
 *  invert. */
export function invertChord(t: number, slot: number, dir: number): boolean {
    if (keyChords(t)) return false;
    const notes = chordNotes(t, slot);
    if (notes.length < 2) return false;
    if (dir > 0) {
        const lo = notes[0] + 12;
        if (lo > 127) return false;
        setChord(t, slot, [...notes.slice(1), lo]);
    } else {
        const hi = notes[notes.length - 1] - 12;
        if (hi < 0) return false;
        setChord(t, slot, [hi, ...notes.slice(0, -1)]);
    }
    return true;
}

/* ── names ───────────────────────────────────────────────────────────────── */

const PC = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/* Interval sets (pitch classes above the root, sorted) and their suffix. */
const QUALITIES: [string, string][] = [
    ['0,4,7', ''], ['0,3,7', 'm'], ['0,3,6', 'dim'], ['0,4,8', 'aug'],
    ['0,2,7', 'sus2'], ['0,5,7', 'sus4'], ['0,7', '5'],
    ['0,4,7,11', 'maj7'], ['0,4,7,10', '7'], ['0,3,7,10', 'm7'], ['0,3,6,10', 'm7b5'],
    ['0,3,6,9', 'dim7'], ['0,3,7,11', 'mMaj7'], ['0,4,7,9', '6'], ['0,3,7,9', 'm6'],
    ['0,2,4,7', 'add9'], ['0,2,3,7', 'madd9'], ['0,2,4,7,11', 'maj9'], ['0,2,4,7,10', '9'],
    ['0,2,3,7,10', 'm9'],
];

export function noteName(p: number): string { return PC[((p % 12) + 12) % 12]; }

/** A common chord's name (`Cmaj7`, `Am/C` for an inversion), or '' when the
 *  notes are no chord this knows. */
export function chordName(pitches: number[]): string {
    if (pitches.length === 0) return '';
    const sorted = [...pitches].sort((a, b) => a - b);
    const pcs = [...new Set(sorted.map((p) => ((p % 12) + 12) % 12))];
    const bass = ((sorted[0] % 12) + 12) % 12;
    /* The bass note as root first, so a root-position chord is never named
     * as an inversion of something else. */
    const roots = [bass, ...pcs.filter((p) => p !== bass)];
    for (const root of roots) {
        const set = pcs.map((p) => (p - root + 12) % 12).sort((a, b) => a - b).join(',');
        const q = QUALITIES.find(([k]) => k === set);
        if (q) return PC[root] + q[1] + (root === bass ? '' : '/' + PC[bass]);
    }
    return '';
}

/** What a toast shows for a chord: `Cmaj7 (C E G B)`, or just the notes. */
export function chordLabel(pitches: number[]): string {
    const notes = [...pitches].sort((a, b) => a - b).map(noteName).join(' ');
    const name = chordName(pitches);
    return name ? name + ' (' + notes + ')' : notes;
}

/* ── saving and undo ─────────────────────────────────────────────────────── */

/** Every track's chords, as stored (octave-relative). */
export function chordsSnapshot(): number[][][] {
    return chords.map((slots) => slots.map((c) => c.slice()));
}

export function restoreChords(o: unknown): void {
    chords = fresh();
    if (Array.isArray(o)) {
        for (let t = 0; t < TRACK_COUNT; t++) {
            const slots = o[t];
            if (!Array.isArray(slots)) continue;
            for (let i = 0; i < CHORD_SLOTS; i++) {
                const c = slots[i];
                if (!Array.isArray(c)) continue;
                chords[t][i] = c.filter((n: unknown): n is number => typeof n === 'number' && isFinite(n))
                    .map((n) => n | 0).filter((n) => n > -128 && n < 128).slice(0, MAX_CHORD_NOTES);
            }
        }
    }
    epoch++;
}

export function resetChords(): void { restoreChords(null); }
