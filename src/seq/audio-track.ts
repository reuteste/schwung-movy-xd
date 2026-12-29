/* audio-track.ts — AUDIO tracks (R5), the UI's half.
 *
 * An AUDIO track records the Move's input into its clips and plays them back
 * through its FX 1 / FX 2, mixer and sends. The engine does the audio
 * (movy-dsp audio_bank.rs, seq-core engine/audio.rs); a clip only carries the
 * number of the take it plays, so undo, copy and scenes need nothing here.
 *
 * Recording is the ordinary Rec on the selected slot: it starts on the next
 * bar, stops after REC LEN bars or, without REC LEN, at the end of the bar
 * Rec is pressed again in. While the track is armed its input is heard
 * through its FX (monitoring).
 *
 * Status: `audp=<seq>` moves when a waveform does (the take's peaks come from
 * `audpk_<t>_<slot>` as `<steps>:<hex>`, fetched on a change only), `ain=<0-999>` is the input
 * level while armed, `aerr=<n>` counts recordings refused for memory. */

import { paramGet } from '../host/param.js';
import { seqToast } from './render.js';
import { seqState } from './state.js';
import { captureSound, applySound } from '../sound/sound-record.js';
import { setTrackType, trackTypeSnapshot } from '../track/track-type.js';
import { beginEdit, CLOSE, endEdit } from '../undo/group.js';
import { recordUiOp } from '../undo/record.js';
import { appState } from '../app/state.js';

let wavesSeq = '';
let inLevel = -1;
let lastErr = '';

/** An engine status field this module owns. */
export function audioStatusField(key: string, val: string): void {
    if (key === 'audp') wavesSeq = val;
    else if (key === 'ain') inLevel = Number(val) || 0;
    else if (key === 'aerr') {
        if (lastErr !== '' && val !== lastErr) seqToast('NOT ENOUGH MEMORY TO RECORD');
        lastErr = val;
    }
}

/** Called before each status parse: `ain` is only sent while armed. */
export function audioStatusBegin(): void { inLevel = -1; }

/** The input level 0-999 while an audio track is armed, else -1. */
export function audioInputLevel(): number { return inLevel; }

export function audioWavesSeq(): string { return wavesSeq; }

/** A clip's take: its length in steps (0 while it records) and waveform
 *  (0-255 a column), or null when it has no audio. */
export type AudioTakeWave = { steps: number; peaks: number[] };
const cache = new Map<string, AudioTakeWave | null>();

export function audioWave(track: number, slot: number): AudioTakeWave | null {
    const key = wavesSeq + ':' + track + '_' + slot;
    if (!cache.has(key)) {
        if (cache.size > 64) cache.clear();
        const v = paramGet('audpk_' + track + '_' + slot) ?? '';
        const colon = v.indexOf(':');
        const hex = v.slice(colon + 1);
        const peaks: number[] = [];
        for (let i = 0; i + 1 < hex.length; i += 2) peaks.push(parseInt(hex.slice(i, i + 2), 16) || 0);
        cache.set(key, peaks.length ? { steps: Number(v.slice(0, Math.max(0, colon))) || 0, peaks } : null);
    }
    return cache.get(key) ?? null;
}

/** Whether switching `t` to AUDIO costs something to confirm: a synth or
 *  clips on it. */
export function audioNeedsConfirm(t: number, synthLoaded: boolean): boolean {
    return synthLoaded || (seqState.session[t]?.exist ?? 0) !== 0;
}

/** TYPE → AUDIO, as one undoable edit: the synth and MIDI FX are unloaded,
 *  FX 1 / FX 2 stay. Undo brings them back. */
export function makeAudioTrack(t: number): void {
    const beforeType = JSON.stringify(trackTypeSnapshot());
    const before = captureSound(t, '');
    const after = { ...before, comp: before.comp.filter((c) => c.c !== 'synth' && !c.c.startsWith('midi_fx')), synth: '' };
    beginEdit({ key: 'tracktype:' + t, verb: 'TYPE', target: 'T' + (t + 1), detail: 'AUDIO',
                close: CLOSE.IMMEDIATE, seq: false });
    if (after.comp.length !== before.comp.length) {
        applySound(t, after);
        recordUiOp('sound', JSON.stringify({ t, rec: before }), JSON.stringify({ t, rec: after }));
        for (const m of appState.trackModels[t] ?? []) (m as { reload?: () => void } | undefined)?.reload?.();
    }
    setTrackType(t, 'audio');
    recordUiOp('tracktype', beforeType, JSON.stringify(trackTypeSnapshot()));
    endEdit();
}

export function resetAudioTrack(): void {
    cache.clear();
    wavesSeq = '';
    inLevel = -1;
    lastErr = '';
}
