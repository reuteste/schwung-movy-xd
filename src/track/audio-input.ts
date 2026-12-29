/* audio-input.ts — an AUDIO track's input settings (R5), per track: INPUT
 * (STEREO, or LEFT or RIGHT on both sides, or another track's output or the
 * master: resampling, movy-dsp resample.rs), IN GAIN (-12 to +24 dB) and
 * MONITOR (AUTO: while armed, ON, OFF). Kept in ui-state.json beside the
 * track types, undone as a UI field ('audioinput'), and told to the engine
 * by comparison (`ainp`, movy-dsp audio_input.rs). */

import { TRACK_COUNT } from './ref.js';

export type AudioInput = { mode: number; gain: number; mon: number };
/** INPUT's values: the input three ways, T1-T16 (3-18), MASTER (19). */
export const INPUT_MODES = ['STEREO', 'LEFT', 'RIGHT', ...Array.from({ length: TRACK_COUNT }, (_, i) => 'T' + (i + 1)), 'MASTER'];
/** INPUT's value for track `t` as the source. */
export const inputOfTrack = (t: number): number => 3 + t;
export const MONITOR_MODES = ['AUTO', 'ON', 'OFF'];
export const IN_GAIN_MIN = -12, IN_GAIN_MAX = 24;

const DEFAULT: AudioInput = { mode: 0, gain: 0, mon: 0 };
const inputs: AudioInput[] = Array.from({ length: TRACK_COUNT }, () => ({ ...DEFAULT }));

export function audioInputOf(t: number): AudioInput { return inputs[t] ?? DEFAULT; }

const clampInt = (v: unknown, lo: number, hi: number): number =>
    typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : 0;

export function setAudioInput(t: number, a: AudioInput): void {
    if (t < 0 || t >= TRACK_COUNT) return;
    inputs[t] = { mode: clampInt(a.mode, 0, INPUT_MODES.length - 1), gain: clampInt(a.gain, IN_GAIN_MIN, IN_GAIN_MAX), mon: clampInt(a.mon, 0, 2) };
}

export function audioInputSnapshot(): AudioInput[] { return inputs.map((a) => ({ ...a })); }

export function restoreAudioInputs(o: unknown): void {
    for (let t = 0; t < TRACK_COUNT; t++) {
        const a = Array.isArray(o) ? o[t] : null;
        setAudioInput(t, a && typeof a === 'object' ? a as AudioInput : DEFAULT);
    }
}

/* What the engine holds; a fresh engine has every track at the default. */
const sent: string[] = new Array(TRACK_COUNT).fill('0 0 0');
/* The settings `sent` was last compared with: a change makes a new object. */
const seen: (AudioInput | null)[] = new Array(TRACK_COUNT).fill(null);

/** `ainp` per track that changed. Per tick. */
export function audioInputSyncTick(param: (k: string, v: string) => void): void {
    for (let t = 0; t < TRACK_COUNT; t++) {
        const a = inputs[t];
        if (seen[t] === a) continue;
        seen[t] = a;
        const v = a.mode + ' ' + a.gain + ' ' + a.mon;
        if (sent[t] === v) continue;
        sent[t] = v;
        param('ainp', t + ' ' + v);
    }
}

export function resetAudioInputSync(): void { sent.fill('0 0 0'); seen.fill(null); }
