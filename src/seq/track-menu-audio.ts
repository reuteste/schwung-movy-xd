/* track-menu-audio.ts — the track menu's rows for an AUDIO track's input
 * (seq/track-menu.ts, R5): INPUT, IN GAIN and MONITOR, below LOAD SOUND.
 * Picked like TYPE (click, turn, click to set, Back to leave it); each set is
 * one undo step ('audioinput', track/audio-input.ts). */

import { audioInputOf, audioInputSnapshot, setAudioInput, INPUT_MODES, MONITOR_MODES, IN_GAIN_MIN, IN_GAIN_MAX,
         inputOfTrack, type AudioInput } from '../track/audio-input.js';
import { markUiStateDirty } from './ui-dirty.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordUiOp } from '../undo/record.js';

export const ROW_INPUT = 5, ROW_GAIN = 6, ROW_MONITOR = 7;
const NAMES = ['INPUT', 'IN GAIN', 'MONITOR'];
const FIELDS: (keyof AudioInput)[] = ['mode', 'gain', 'mon'];
const HINTS = [
    'The input, one side of it, or another track or the whole mix (resampling).',
    'Lifts a quiet input. The meter shows the level after it.',
    'AUTO: you hear the input while Rec is armed. ON: always. OFF: never. A track or MASTER: never.',
];
const GAINS = Array.from({ length: IN_GAIN_MAX - IN_GAIN_MIN + 1 }, (_, i) => IN_GAIN_MIN + i);

export const audioRow = (row: number): boolean => row >= ROW_INPUT && row <= ROW_MONITOR;

/** A track cannot record itself, so INPUT leaves it out. */
export function audioChoices(t: number, row: number): number[] {
    if (row === ROW_INPUT) return INPUT_MODES.map((_, i) => i).filter((i) => i !== inputOfTrack(t));
    return row === ROW_GAIN ? GAINS : [0, 1, 2];
}

export function audioCurrent(t: number, row: number): number { return audioInputOf(t)[FIELDS[row - ROW_INPUT]]; }

export function audioLabel(row: number, v: number): string {
    if (row === ROW_GAIN) return (v > 0 ? '+' : '') + v + ' DB';
    return (row === ROW_INPUT ? INPUT_MODES : MONITOR_MODES)[v] ?? '';
}

/** Changes whenever the rows would draw differently. */
export function audioSig(t: number): string { return JSON.stringify(audioInputOf(t)); }

export function audioHint(row: number): string { return HINTS[row - ROW_INPUT] ?? ''; }

/** Set the row's value on track `t`, one undo step. */
export function audioSet(t: number, row: number, v: number): void {
    const before = JSON.stringify(audioInputSnapshot());
    setAudioInput(t, { ...audioInputOf(t), [FIELDS[row - ROW_INPUT]]: v });
    markUiStateDirty();
    beginEdit({ key: 'audioinput:' + t, verb: NAMES[row - ROW_INPUT], target: 'T' + (t + 1),
                detail: audioLabel(row, v), close: CLOSE.IMMEDIATE, seq: false });
    recordUiOp('audioinput', before, JSON.stringify(audioInputSnapshot()));
    endEdit();
}

/** The three rows; `picked` is the value being picked on the selected row. */
export function audioRowsVM(t: number, selected: number, picked: number | null): { name: string; value: string; selected: boolean }[] {
    return NAMES.map((name, i) => {
        const row = ROW_INPUT + i;
        const sel = selected === row;
        const resampling = row === ROW_MONITOR && audioInputOf(t).mode > 2;
        const value = sel && picked !== null ? '< ' + audioLabel(row, picked) + ' >'
            : resampling ? '-' : audioLabel(row, audioCurrent(t, row));
        return { name, value, selected: sel };
    });
}
