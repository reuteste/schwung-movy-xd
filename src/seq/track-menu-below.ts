/* track-menu-below.ts — the track menu's rows below LOAD SOUND
 * (seq/track-menu.ts): an audio track's input (seq/track-menu-audio.ts), or
 * PRESSURE on every other track (track/pad-pressure.ts). Picked like TYPE;
 * each set is one undo step. */

import { trackType } from '../track/track-type.js';
import { PRESSURE_MODES, pressureOf, pressureSnapshot, setPressure } from '../track/pad-pressure.js';
import { audioChoices, audioCurrent, audioHint, audioRowsVM, audioSet, audioSig } from './track-menu-audio.js';
import { markUiStateDirty } from './ui-dirty.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordUiOp } from '../undo/record.js';

export const ROW_PRESSURE = 5;
const HINTS = [
    'The synth does not hear how hard you press.',
    'Pressing harder reaches the note under the finger.',
    'Pressing harder reaches every note of the track.',
];
const isAudio = (t: number): boolean => trackType(t) === 'audio';

export const belowRow = (row: number): boolean => row >= ROW_PRESSURE;
/** How many rows the menu has in all. */
export const rowCount = (t: number): number => (isAudio(t) ? 8 : 6);

export function belowChoices(t: number, row: number): number[] {
    return isAudio(t) ? audioChoices(t, row) : PRESSURE_MODES.map((_, i) => i);
}

export function belowCurrent(t: number, row: number): number {
    return isAudio(t) ? audioCurrent(t, row) : pressureOf(t);
}

export function belowSig(t: number): string { return isAudio(t) ? audioSig(t) : 'P' + pressureOf(t); }

/** `picked` is the value being picked on the row, or null. */
export function belowHint(t: number, row: number, picked: number | null): string {
    return isAudio(t) ? audioHint(row) : HINTS[picked ?? pressureOf(t)];
}

export function belowSet(t: number, row: number, v: number): void {
    if (isAudio(t)) { audioSet(t, row, v); return; }
    const before = JSON.stringify(pressureSnapshot());
    setPressure(t, v);
    markUiStateDirty();
    beginEdit({ key: 'pressure:' + t, verb: 'PRESSURE', target: 'T' + (t + 1), detail: PRESSURE_MODES[v],
                close: CLOSE.IMMEDIATE, seq: false });
    recordUiOp('pressure', before, JSON.stringify(pressureSnapshot()));
    endEdit();
}

export function belowRowsVM(t: number, selected: number, picked: number | null): { name: string; value: string; selected: boolean }[] {
    if (isAudio(t)) return audioRowsVM(t, selected, picked);
    const sel = selected === ROW_PRESSURE;
    const value = sel && picked !== null ? '< ' + PRESSURE_MODES[picked] + ' >' : PRESSURE_MODES[pressureOf(t)];
    return [{ name: 'PRESSURE', value, selected: sel }];
}
