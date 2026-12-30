/* track-menu-below.ts — the track menu's rows below LOAD SOUND
 * (seq/track-menu.ts): an audio track's input (seq/track-menu-audio.ts), or
 * PADS (keyboard/pads-mode.ts, a screen like SELECT TYPE) and PRESSURE
 * (track/pad-pressure.ts) on every other track. Picked like TYPE; each set is
 * one undo step. */

import { trackIsMono, trackType } from '../track/track-type.js';
import { trackIsDrum } from '../app/state.js';
import { editPads, PADS_MODES, padsModeHint, padsModeLabel, padsModeOf, setPadsMode } from '../keyboard/pads-mode.js';
import { PRESSURE_MODES, pressureOf, pressureSnapshot, setPressure } from '../track/pad-pressure.js';
import { audioChoices, audioCurrent, audioHint, audioRowsVM, audioSet, audioSig } from './track-menu-audio.js';
import { markUiStateDirty } from './ui-dirty.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordUiOp } from '../undo/record.js';

export const ROW_PADS = 5, ROW_PRESSURE = 6;
const HINTS = [
    'The synth does not hear how hard you press.',
    'Pressing harder reaches the note under the finger.',
    'Pressing harder reaches every note of the track.',
];
const isAudio = (t: number): boolean => trackType(t) === 'audio';

export const belowRow = (row: number): boolean => row >= ROW_PADS;
/** The PADS row of a track that has one. */
export const padsRow = (t: number, row: number): boolean => row === ROW_PADS && !isAudio(t);
/* A drum kit and a line have pads of their own. */
const ownPads = (t: number): string => (trackIsMono(t) ? 'MONO' : trackIsDrum(t) ? 'DRUM' : '');
/** How many rows the menu has in all. */
export const rowCount = (t: number): number => (isAudio(t) ? 8 : 7);

export function belowChoices(t: number, row: number): number[] {
    if (isAudio(t)) return audioChoices(t, row);
    if (row === ROW_PADS) return ownPads(t) ? [] : PADS_MODES.map((_, i) => i);
    return PRESSURE_MODES.map((_, i) => i);
}

export function belowCurrent(t: number, row: number): number {
    if (isAudio(t)) return audioCurrent(t, row);
    return row === ROW_PADS ? PADS_MODES.indexOf(padsModeOf(t)) : pressureOf(t);
}

export function belowSig(t: number): string { return isAudio(t) ? audioSig(t) : 'P' + pressureOf(t) + padsModeOf(t) + ownPads(t); }

/** `picked` is the value being picked on the row, or null. */
export function belowHint(t: number, row: number, picked: number | null): string {
    if (isAudio(t)) return audioHint(row);
    if (row !== ROW_PADS) return HINTS[picked ?? pressureOf(t)];
    const own = ownPads(t);
    return own ? 'A ' + own + ' track has pads of its own.' : padsModeHint(picked !== null ? PADS_MODES[picked] : padsModeOf(t));
}

export function belowSet(t: number, row: number, v: number, close: number): void {
    if (isAudio(t)) { audioSet(t, row, v, close); return; }
    if (row === ROW_PADS) {
        const m = PADS_MODES[v];
        editPads(t, 'PADS', padsModeLabel(m), close, () => setPadsMode(t, m));
        return;
    }
    const before = JSON.stringify(pressureSnapshot());
    setPressure(t, v);
    markUiStateDirty();
    beginEdit({ key: 'pressure:' + t, verb: 'PRESSURE', target: 'T' + (t + 1), detail: PRESSURE_MODES[v],
                close, seq: false });
    recordUiOp('pressure', before, JSON.stringify(pressureSnapshot()));
    if (close === CLOSE.IMMEDIATE) endEdit();
}

export function belowRowsVM(t: number, selected: number, picked: number | null): { name: string; value: string }[] {
    if (isAudio(t)) return audioRowsVM(t, selected, picked);
    const value = selected === ROW_PRESSURE && picked !== null ? '< ' + PRESSURE_MODES[picked] + ' >' : PRESSURE_MODES[pressureOf(t)];
    return [{ name: 'PADS', value: ownPads(t) ? '-' : padsModeLabel(padsModeOf(t)) }, { name: 'PRESSURE', value }];
}
