/* Pad → pitch mapping for every melodic pad layout. This is the one place the
 * grid geometry lives: note-on, LED colouring, the Keys view and the step-hold
 * overlay all read the map this builds, so no two of them can disagree about
 * what a pad plays.
 *
 * Grid: 8 columns × 4 rows, index = padNote - PAD_MIN, index 0 = bottom-left,
 * row 0 = bottom. A value of -1 marks a dead pad — a piano gap, or a pitch
 * outside MIDI 0..127. Dead pads are silent and unlit; they are never clamped
 * to a playable note, which would put two pads on the same pitch. */

import { SCALES } from '../seq/scales.js';

export const COLS = 8;
export const ROWS = 4;
export const PAD_COUNT = COLS * ROWS;

export const MODE_CHROMATIC = 0;
export const MODE_IN_KEY = 1;
export const MODE_NAMES = ['Chromatic', 'In Key'];

/* Layout options depend on mode: there is no Inline for Chromatic, and no Piano
 * for In Key (a piano keyboard is chromatic by construction). Both lists are
 * length 2, so the selected index survives a mode flip without reindexing. */
export const LAYOUT_FOURTHS = 0;
export const LAYOUT_PIANO = 1;
export const LAYOUT_INLINE = 1;
/* Chords (R9), in both modes: the top rows are the track's chord pads
 * (keyboard/chords.ts), dead here; the rows below are the mode's 4th layout.
 * Set per track, with ROWS, SOURCE and VOICING. ROWS (X6) says how many rows are chords: 1 (8 chords), 2 (16) or
 * ALL (32, no keyboard). Slot 0 is the top row's left pad, so the first eight
 * stay where they were whatever ROWS is. */
export const LAYOUT_CHORDS = 2;
/* A MONO track's pads, in both modes: two rows of keys, as Piano or Inline has
 * them, under two that shape the line (keyboard/mono-pads.ts), dead here. The
 * TYPE decides it; LAYOUT does not offer it. */
export const LAYOUT_LINE = 3;
export const CHORD_ROWS_NAMES = ['1', '2', 'ALL'];
const CHORD_ROWS = [1, 2, 4];
/** Chord rows for a ROWS index. */
export function chordRowCount(idx: number): number { return CHORD_ROWS[idx] ?? 1; }
const LAYOUTS_CHROMATIC = ['4th', 'Piano', 'Chords'];
const LAYOUTS_IN_KEY = ['4th', 'Inline', 'Chords'];

export function layoutNames(mode: number): string[] {
    return mode === MODE_IN_KEY ? LAYOUTS_IN_KEY : LAYOUTS_CHROMATIC;
}

const CHROM_ROW_STEP = 5;   // a perfect fourth per row — the guitar fretboard
const CHROM_ROOT_COL = 3;   // root on the 4th pad, leaving 3 pads below it
const KEY_ROW_STEP = 3;     // a fourth measured in scale degrees (Push's In Key)

const PIANO_WHITE = [0, 2, 4, 5, 7, 9, 11, 12];
/* Blacks sit above the white note they lead into (C# above D), so cols 0, 3
 * and 7 have no black key above them. */
const PIANO_BLACK = [-1, 1, 3, -1, 6, 8, 10, -1];

/** Scale-degree index → pitch, wrapping into higher (or lower) octaves. */
export function degreeToPitch(base: number, degrees: number[], i: number): number {
    const len = degrees.length;
    const oct = Math.floor(i / len);
    return base + oct * 12 + degrees[i - oct * len];
}

export function buildPadMap(mode: number, layout: number, scaleIdx: number, base: number, chordRows = 1): Int16Array {
    const map = new Int16Array(PAD_COUNT);
    const degrees = (SCALES[scaleIdx] ?? SCALES[0]).degrees;
    const chords = layout === LAYOUT_CHORDS;
    const line = layout === LAYOUT_LINE;
    if (chords) layout = LAYOUT_FOURTHS;
    if (line) layout = LAYOUT_PIANO;     // = LAYOUT_INLINE
    for (let i = 0; i < PAD_COUNT; i++) {
        const row = (i / COLS) | 0;
        const col = i % COLS;
        if (chords && row >= ROWS - chordRows) { map[i] = -1; continue; }
        if (line && row >= 2) { map[i] = -1; continue; }
        let pitch: number;
        if (mode === MODE_IN_KEY) {
            const step = layout === LAYOUT_INLINE ? degrees.length : KEY_ROW_STEP;
            pitch = degreeToPitch(base, degrees, row * step + col);
        } else if (layout === LAYOUT_PIANO) {
            const off = (row & 1) ? PIANO_BLACK[col] : PIANO_WHITE[col];
            pitch = off < 0 ? -1 : base + (row >> 1) * 12 + off;
        } else {
            pitch = base + row * CHROM_ROW_STEP + col - CHROM_ROOT_COL;
        }
        /* Finite check included on purpose: every comparison against NaN is
         * false, so a NaN base used to pass the range test and land in the
         * Int16Array as 0 — a silent "every pad plays MIDI note 0". A pad whose
         * pitch cannot be computed is dead, which is audible as nothing rather
         * than as a sub-audio pulse train. */
        map[i] = Number.isFinite(pitch) && pitch >= 0 && pitch <= 127 ? pitch : -1;
    }
    return map;
}

/** The chord slot (0-31) a pad is in the Chords layout, or -1. */
export function chordSlotOfPad(layout: number, padIdx: number, chordRows = 1): number {
    if (layout !== LAYOUT_CHORDS || padIdx < (ROWS - chordRows) * COLS || padIdx >= PAD_COUNT) return -1;
    const row = (padIdx / COLS) | 0;
    return (ROWS - 1 - row) * COLS + padIdx % COLS;
}

/** True when the grid is the piano keyboard (its colouring rules differ). */
export function isPianoLayout(mode: number, layout: number): boolean {
    return mode === MODE_CHROMATIC && (layout === LAYOUT_PIANO || layout === LAYOUT_LINE);
}
