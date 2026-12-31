/* track-menu-audio.ts — the track menu's rows for an AUDIO track's input
 * (seq/track-menu.ts, R5): INPUT, IN GAIN and MONITOR, below LOAD SOUND, and
 * the MODE of the selected clip, which the pads have too (audio-pads.ts).
 * Picked like TYPE (click, turn, click to set, Back to leave it); each set is
 * one undo step ('audioinput', track/audio-input.ts; MODE is an engine edit). */

import { audioInputOf, audioInputSnapshot, setAudioInput, INPUT_MODES, MONITOR_MODES, IN_GAIN_MIN, IN_GAIN_MAX,
         inputOfTrack, type AudioInput } from '../track/audio-input.js';
import { markUiStateDirty } from './ui-dirty.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordUiOp } from '../undo/record.js';
import { audioTakeSteps } from './audio-clip-page.js';
import { audioClipMode, audioSetMode, MODES } from './audio-clip-state.js';
import { undoableEdit } from '../undo/edit.js';
import { appState } from '../app/state.js';

export const ROW_INPUT = 5, ROW_GAIN = 6, ROW_MONITOR = 7, ROW_MODE = 8;
const NAMES = ['INPUT', 'IN GAIN', 'MONITOR', 'MODE'];
const FIELDS: (keyof AudioInput)[] = ['mode', 'gain', 'mon'];
const HINTS = [
    'The input, one side of it, or another track or the whole mix (resampling).',
    'Lifts a quiet input. The meter shows the level after it.',
    'AUTO: you hear the input while Rec is armed. ON: always. OFF: never. A track or MASTER: never.',
];
const GAINS = Array.from({ length: IN_GAIN_MAX - IN_GAIN_MIN + 1 }, (_, i) => IN_GAIN_MIN + i);

/* What the selected clip plays its notes as, picked and shown. */
const MODE_HINTS = [
    'The clip goes round. Its notes make it jump.',
    'The clip plays once, or its notes play it like a keyboard.',
    'The clip is cut into slices, one a pad. Its notes play them.',
];
/** The clip's MODE can be set here: its settings are the watched track's. */
const hasMode = (t: number): boolean => appState.activeTrack.index === t && audioTakeSteps(t) > 0;

export const audioRow = (row: number): boolean => row >= ROW_INPUT && row <= ROW_MODE;

/** A track cannot record itself, so INPUT leaves it out. */
export function audioChoices(t: number, row: number): number[] {
    if (row === ROW_MODE) return hasMode(t) ? MODES.map((_, i) => i) : [];
    if (row === ROW_INPUT) return INPUT_MODES.map((_, i) => i).filter((i) => i !== inputOfTrack(t));
    return row === ROW_GAIN ? GAINS : [0, 1, 2];
}

export function audioCurrent(t: number, row: number): number { return row === ROW_MODE ? audioClipMode() : audioInputOf(t)[FIELDS[row - ROW_INPUT]]; }

export function audioLabel(row: number, v: number): string {
    if (row === ROW_GAIN) return (v > 0 ? '+' : '') + v + ' DB';
    return (row === ROW_MODE ? MODES : row === ROW_INPUT ? INPUT_MODES : MONITOR_MODES)[v] ?? '';
}

/** Changes whenever the rows would draw differently. */
export function audioSig(t: number): string { return JSON.stringify(audioInputOf(t)) + audioClipMode() + hasMode(t); }

export function audioHint(t: number, row: number, picked: number | null): string {
    if (row !== ROW_MODE) return HINTS[row - ROW_INPUT] ?? '';
    return hasMode(t) ? MODE_HINTS[picked ?? audioClipMode()] : 'For a clip with a recording, on the track you see.';
}

/** Set the row's value on track `t`, one undo step. */
export function audioSet(t: number, row: number, v: number, close: number): void {
    if (row === ROW_MODE) {
        if (hasMode(t)) undoableEdit(MODES[v], 'T' + (t + 1), () => audioSetMode(t, v));
        return;
    }
    const before = JSON.stringify(audioInputSnapshot());
    setAudioInput(t, { ...audioInputOf(t), [FIELDS[row - ROW_INPUT]]: v });
    markUiStateDirty();
    beginEdit({ key: 'audioinput:' + t + row, verb: NAMES[row - ROW_INPUT], target: 'T' + (t + 1),
                detail: audioLabel(row, v), close, seq: false });
    recordUiOp('audioinput', before, JSON.stringify(audioInputSnapshot()));
    if (close === CLOSE.IMMEDIATE) endEdit();
}

/** The rows; `picked` is the value being picked on the selected row. */
export function audioRowsVM(t: number, selected: number, picked: number | null): { name: string; value: string }[] {
    return NAMES.map((name, i) => {
        const row = ROW_INPUT + i;
        const resampling = row === ROW_MONITOR && audioInputOf(t).mode > 2;
        const value = selected === row && picked !== null ? '< ' + audioLabel(row, picked) + ' >'
            : resampling || (row === ROW_MODE && !hasMode(t)) ? '-' : audioLabel(row, audioCurrent(t, row));
        return { name, value };
    });
}
