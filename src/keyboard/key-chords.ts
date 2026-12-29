/* key-chords.ts — SOURCE KEY (X6): the chord pads built from ROOT and KEY.
 *
 * Pad n of a row is the chord on the scale's degree n, pad 8 the 1st degree an
 * octave up. The top row takes VOICING; each row below takes the next one
 * (wrapping), so 2 or ALL rows offer other voicings of the same degrees.
 * Notes are stacked in scale degrees (a third = two degrees), so a minor key
 * gives its own minor and diminished chords; POWER is root, fifth and octave
 * in semitones. Changing ROOT or KEY moves every chord with it. */

import { SCALES } from '../seq/scales.js';
import { degreeToPitch } from './layouts.js';

export const VOICING_NAMES = ['TRIAD', '7TH', 'SUS2', 'SUS4', '9TH', 'POWER'];
const POWER = 5;
/* Degrees above the chord's root, per voicing. */
const STACKS = [[0, 2, 4], [0, 2, 4, 6], [0, 1, 4], [0, 3, 4], [0, 2, 4, 6, 8]];

/** The notes of chord pad `slot` (0-31): `base` is the track's ROOT in its
 *  octave, `scaleIdx` the Set's KEY. */
export function keyChordNotes(base: number, scaleIdx: number, voicing: number, slot: number): number[] {
    const degrees = (SCALES[scaleIdx] ?? SCALES[0]).degrees;
    const col = slot & 7;
    const v = (voicing + (slot >> 3)) % VOICING_NAMES.length;
    const root = degreeToPitch(base, degrees, col === 7 ? degrees.length : col);
    const notes = v === POWER ? [root, root + 7, root + 12]
        : STACKS[v].map((k) => degreeToPitch(base, degrees, (col === 7 ? degrees.length : col) + k));
    return notes.filter((p) => p >= 0 && p <= 127);
}
