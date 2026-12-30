/* pads-mode.ts — what the pads of a track are, as one choice: the PADS row of
 * the track menu (seq/track-menu-below.ts). It says the same as LAYOUT and
 * SOURCE in the Set Parameters. The two keyboards are the whole Set's, the
 * chords a track's own. */

import { TRACK_COUNT } from '../track/ref.js';
import { keyboardState, SOURCE_BUILD, SOURCE_KEY, SOURCE_USER } from './state.js';
import { LAYOUT_FOURTHS, LAYOUT_PIANO, MODE_IN_KEY } from './layouts.js';
import { buildOf, setBuild } from './build-chords.js';
import { markUiStateDirty } from '../seq/ui-dirty.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordUiOp } from '../undo/record.js';

export type PadsMode = 'fourths' | 'piano' | 'own' | 'key' | 'build';
export const PADS_MODES: readonly PadsMode[] = ['fourths', 'piano', 'own', 'key', 'build'];

const SOURCES: Partial<Record<PadsMode, number>> = { own: SOURCE_USER, key: SOURCE_KEY, build: SOURCE_BUILD };

/** In In Key the piano's place is Inline's. */
export function padsModeLabel(m: PadsMode): string {
    return { fourths: 'KEYS 4TH', piano: keyboardState.mode === MODE_IN_KEY ? 'INLINE' : 'PIANO',
        own: 'OWN CHORDS', key: 'KEY CHORDS', build: 'BUILD' }[m];
}

export function padsModeHint(m: PadsMode): string {
    return { fourths: 'Keys, each row a fourth up. For all tracks.',
        piano: keyboardState.mode === MODE_IN_KEY ? 'An octave of the key on each row. For all tracks.'
            : 'White and black keys, two octaves. For all tracks.',
        own: 'Keys, and above them chords you save.',
        key: 'One chord on each note of the key.',
        build: 'Chords below. Above, switches: 3rd, 7th, 9th...' }[m];
}

export function padsModeOf(t: number): PadsMode {
    if (!keyboardState.chordPads[t]) return keyboardState.layout === LAYOUT_PIANO ? 'piano' : 'fourths';
    return (['own', 'key', 'build'] as const)[keyboardState.chordSource[t]] ?? 'own';
}

export function setPadsMode(t: number, m: PadsMode): void {
    const source = SOURCES[m];
    keyboardState.chordPads[t] = source === undefined ? 0 : 1;
    if (source === undefined) keyboardState.layout = m === 'piano' ? LAYOUT_PIANO : LAYOUT_FOURTHS;
    else keyboardState.chordSource[t] = source;
}

/* For undo: the choice of every track, and BUILD's stored sets. Its switches
 * are played, not edited: an undo leaves them as they are. */
export function padsSnapshot(): unknown {
    return { layout: keyboardState.layout, chordPads: keyboardState.chordPads.slice(),
        chordSource: keyboardState.chordSource.slice(),
        sets: keyboardState.chordSource.map((_, t) => buildOf(t).sets.slice()) };
}

export function restorePads(o: { layout?: number; chordPads?: number[]; chordSource?: number[]; sets?: number[][] }): void {
    if (typeof o.layout === 'number') keyboardState.layout = o.layout;
    if (o.chordPads?.length === TRACK_COUNT) keyboardState.chordPads = o.chordPads.slice();
    if (o.chordSource?.length === TRACK_COUNT) keyboardState.chordSource = o.chordSource.slice();
    if (o.sets?.length === TRACK_COUNT) o.sets.forEach((sets, t) => setBuild(t, { sets: sets.slice() }));
}

/** One undo step on `t`'s pads. */
export function editPads(t: number, verb: string, detail: string, close: number, change: () => void): void {
    const before = JSON.stringify(padsSnapshot());
    change();
    markUiStateDirty();
    beginEdit({ key: 'pads:' + verb + t, verb, target: 'T' + (t + 1), detail, close, seq: false });
    recordUiOp('pads', before, JSON.stringify(padsSnapshot()));
    if (close === CLOSE.IMMEDIATE) endEdit();
}
