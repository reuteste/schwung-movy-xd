/* Melodic keyboard state. `rootPc` (the tonic) and the per-track `octave` are
 * deliberately separate: with the chromatic root on column 4 the bottom-left
 * pad is no longer the tonic, so a single absolute "root note" can no longer
 * mean both the musical root and the layout origin. */

import { TRACK_COUNT } from '../track/ref.js';
import { trackIsMono } from '../track/track-type.js';
import { buildPadMap, chordRowCount, chordSlotOfPad, COLS, LAYOUT_CHORDS, LAYOUT_LINE, ROWS } from './layouts.js';

export const OCT_MIN = 0;
export const OCT_MAX = 8;   // base 96 + the tallest layout's reach stays < 127

function perTrack(v: number): number[] { return new Array(TRACK_COUNT).fill(v) as number[]; }

export const keyboardState = {
    rootPc: 0,                /* 0..11 tonic pitch class          (global) */
    scale:  0,                /* index into SCALES                (global) */
    mode:   0,                /* MODE_CHROMATIC | MODE_IN_KEY     (global) */
    layout: 0,                /* 4th or Piano/Inline              (global) */
    /* The chord pads are a setting of the TRACK, like the chords on them: one
     * for the whole Set gave a bass the lead's chord pads, and turning them
     * off on the bass took them from the lead (issue 2). `layoutOf` is what a
     * track's pads show. */
    chordPads:   perTrack(0),   /* LAYOUT is Chords: 0 | 1                 */
    chordRows:   perTrack(0),   /* ROWS: index into CHORD_ROWS_NAMES  (X6) */
    chordSource: perTrack(0),   /* SOURCE: USER, KEY or BUILD         (X6) */
    voicing:     perTrack(0),   /* VOICING for KEY chords             (X6) */
    octave: new Array(TRACK_COUNT).fill(4) as number[],  /* per-track; 4 → C3 */
    /* most recent pad-played MIDI note — the sequencer's step-entry value */
    lastPlayedNote: 60,
};

/* Every track back to the C3 default. It exists so no caller writes the array
 * out by hand: `baseNoteFor` indexes it directly, so one that is shorter than
 * TRACK_COUNT yields `undefined` -> a NaN base -> a NaN pitch, and NaN fails
 * both of buildPadMap's range tests, so Int16Array stores 0. That is silent:
 * the tracks past the end play MIDI note 0 and paint every pad the root colour
 * instead of failing. */
export function resetOctaves(): void {
    keyboardState.octave = new Array(TRACK_COUNT).fill(4) as number[];
}

/** No chord pads on any track, and ROWS, SOURCE and VOICING at their first. */
export function resetChordSettings(): void {
    keyboardState.chordPads = perTrack(0);
    keyboardState.chordRows = perTrack(0);
    keyboardState.chordSource = perTrack(0);
    keyboardState.voicing = perTrack(0);
}

export const SOURCE_USER = 0, SOURCE_KEY = 1, SOURCE_BUILD = 2;
/** `track`'s chords are put together with switches (keyboard/build-chords.ts):
 *  they take all four rows, whatever ROWS says. */
export function buildOn(track: number): boolean { return keyboardState.chordSource[track] === SOURCE_BUILD; }

/** What LAYOUT says for a track: Chords is its own, the others are the Set's. */
export function keysLayoutOf(track: number): number {
    return keyboardState.chordPads[track] ? LAYOUT_CHORDS : keyboardState.layout;
}

/** The layout of a track's pads: that one, but a MONO track has its own. */
export function layoutOf(track: number): number {
    return trackIsMono(track) ? LAYOUT_LINE : keysLayoutOf(track);
}

export function baseNoteFor(track: number): number {
    return keyboardState.octave[track & (TRACK_COUNT - 1)] * 12 + keyboardState.rootPc;
}

/* One entry per layout (the SELECT TYPE preview asks for another than the pads
 * have), keyed by everything else buildPadMap reads. Only the active
 * track's pads are ever drawn or played, and the LED loop asks for the map on
 * every tick (~205 Hz) — rebuilding 32 entries each time would be waste. The
 * key is what the map depends on rather than the track, so two tracks alike in it
 * legitimately share one map. Compared field by field: the pads ask 64 times a
 * tick, and building a string to compare cost more than the rest of the pads.
 * The map is never written after it is built, so the same array is the same
 * mapping (track/pad-route.ts relies on it). */
interface Cached { mode: number; scale: number; base: number; rows: number; map: Int16Array; }
const cache: (Cached | null)[] = [null, null, null, null];
let builds = 0;

export function padMapFor(track: number, layout = layoutOf(track)): Int16Array {
    const { mode, scale } = keyboardState;
    const base = baseNoteFor(track);
    const rows = buildOn(track) ? ROWS : chordRowCount(keyboardState.chordRows[track]);
    let k = cache[layout] ?? null;
    if (k === null || k.base !== base || k.scale !== scale || k.mode !== mode || k.rows !== rows) {
        k = { mode, scale, base, rows, map: buildPadMap(mode, layout, scale, base, rows) };
        cache[layout] = k;
        builds++;
    }
    return k.map;
}

/** The chord slot pad `i` (0-31) is on in `track`'s layout and ROWS, or -1.
 *  BUILD's sixteen chords count from the bottom left. */
export function chordSlotAt(track: number, i: number, layout = layoutOf(track)): number {
    if (layout === LAYOUT_CHORDS && buildOn(track)) return i < 2 * COLS ? i : -1;
    return chordSlotOfPad(layout, i, chordRowCount(keyboardState.chordRows[track]));
}

/** Test hook: how many times the map has actually been rebuilt. */
export function padMapBuildCount(): number { return builds; }

/** Test hook: drop the cache so a following build is guaranteed. */
export function resetPadMapCache(): void { cache.fill(null); }
